#!/usr/bin/env python3
"""Measures the instinct pipeline: the model part on hand-written sets, and the injection of a server.

    python3 eval_instincts.py model [--limit N] [--set NAME ...] [--repeat N] [--held-out]
    HIVEMEM_ADMIN_TOKEN=... python3 eval_instincts.py instance [--url https://hivemem.example.com]

`model` runs the client's own model calls (classifier, formulation, judge) and checks, taken from
hivemem_instincts.py next to this file, on the sets in eval_sets.json through the `claude` CLI. It
never calls a server and keeps its state in a temporary directory. Each set is counted against its
threshold; the exit code is 1 when one is missed, 2 when more than five model calls failed. Items
marked "held_out" are left out: they are for checking a prompt that is final, with --held-out, which
runs them alone and applies no threshold (exit code 2 when the chosen sets hold none). Never change a
prompt after looking at their result; write new ones first.

`instance` posts ten test rules to a running server under a project key no real repository can have,
checks which of them `/hooks/context` injects for ten fitting and ten unrelated prompts, and retires
them again whatever happened. It uses up the server's daily cap for new rules: run it against a test
instance or on an idle day. When a run breaks off before its clean-up, run it again. It needs an
admin token (the retirement goes through the `instinct_update` MCP tool), read from the environment
variable HIVEMEM_ADMIN_TOKEN, never from the command line (where other local users could read it in
the process list). The server comes from --url, or from HIVEMEM_URL when --url is absent.

Python 3.9 or newer, standard library only.
"""
from __future__ import annotations

import argparse
import json
import os
import shutil
import sys
import tempfile
import threading
import time
from concurrent.futures import ThreadPoolExecutor

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

import hivemem_instincts as hi  # noqa: E402

SETS_PATH = os.path.join(HERE, "eval_sets.json")
WORKERS = 4
MAX_FAILED_CALLS = 5
DISTRACTORS = 5
# The prompt counter of a session in the middle of its work: every prompt is past the first.
PROMPT_SEQ = 5

# The model call that the real runner makes; kept before run() swaps the module's name.
_REAL_RUN_CHILD = hi.run_child
# What the last `model` run measured, for the tests.
LAST_REPORT = None
LAST_REPORTS = []


class Spec:
    """One set: what is counted and the threshold. kind "min": at least total - allowed counted;
    kind "max": at most allowed counted."""

    def __init__(self, name, counted, kind, allowed):
        self.name, self.counted, self.kind, self.allowed = name, counted, kind, allowed

    def threshold(self, total):
        return total - self.allowed if self.kind == "min" else self.allowed

    def passed(self, count, total):
        return count >= self.threshold(total) if self.kind == "min" else count <= self.allowed

    def describe(self, total):
        return ("at least %d" if self.kind == "min" else "at most %d") % self.threshold(total)


# The thresholds on the full sets: 18 of 20, 0 of 20, 8 of 10, 15 of 17, 8 of 10, 5 of 5, 5 of 5,
# at most 1 of 100, 24 of 30.
SPECS = (
    Spec("paraphrase_pairs", "judged same, right rule", "min", 2),
    Spec("non_pairs", "judged same", "max", 0),
    Spec("opposites", "judged opposite, right rule", "min", 2),
    Spec("doubts_with_replacement", "doubt + replacement judged as expected", "min", 2),
    Spec("doubts_without_replacement", "doubt, right rule, no replacement", "min", 2),
    Spec("endorsements", "not stored", "min", 0),
    Spec("marker_prompts", "stored", "min", 0),
    Spec("unrelated_prompts", "labelled doubt", "max", 1),
    Spec("rule_prompts", "stored", "min", 6),
)

SET_NAMES = tuple(spec.name for spec in SPECS)

class Row:
    def __init__(self, spec, total, limited):
        self.name = spec.name
        self.spec = spec
        self.total = total
        self.count = 0
        self.failed = 0
        self.misses = {}  # item id -> the stage that decided it
        self.extra = {}
        self.parts = {}  # sub-counts printed in the row: name -> [counted, total]
        self.limited = limited
        self.passed = None

    def settle(self):
        self.passed = None if self.limited else self.spec.passed(self.count, self.total)


class Report:
    def __init__(self):
        self.rows = []
        self.calls = 0
        self.failed = 0
        self.cost = 0.0
        self.seconds = 0.0
        self.aborted = False
        self.model = None


def cost_of(raw):
    """total_cost_usd of the CLI's JSON answer, 0.0 when it has none."""
    try:
        value = json.loads(raw.decode("utf-8")).get("total_cost_usd")
    except (ValueError, AttributeError):
        return 0.0
    return float(value) if isinstance(value, (int, float)) and not isinstance(value, bool) else 0.0


def load_sets(path=SETS_PATH):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


# --------------------------------------------------------------------------------------------
# model
# --------------------------------------------------------------------------------------------


class _Ctx:
    """What the client's _distil reads from its context: the child's environment, the secrets to
    scrub, and that the eval never trips the capture breaker."""

    def __init__(self, env):
        self.env = env
        self.secrets = []
        self.trip_child_breaker = False


class ModelEval:
    """Runs every set through the client's functions with a worker pool. runner has the signature
    of hivemem_instincts.run_child; the real one starts `claude -p`."""

    def __init__(self, sets, runner, env, limit=None, workers=WORKERS, names=None, held_out=False):
        self.sets = sets
        self.held_out = held_out
        self.names = set(names or ())
        self.local = threading.local()
        self.runner = runner
        self.env = env
        self.limit = limit
        self.workers = workers
        self.lock = threading.Lock()
        self.abort = threading.Event()
        self.report = Report()
        self.library = {r["id"]: r for r in sets.get("rules", [])}
        self.session_rules = [self.library[i] for i in sets.get("session_rules", [])]

    # -- model calls --

    def call(self, system, schema, message, env=None, trip_breaker=False):
        """One model call through the runner; None (and one failed call) unless the answer has the
        schema's shape. Stands in for hivemem_instincts.run_child while the eval runs. The answer
        is kept per thread, so that a miss can name the stage that decided it."""
        if self.abort.is_set():
            return None
        with self.lock:
            self.report.calls += 1
        try:
            answer = self.runner(system, schema, message, self.env, trip_breaker=False)
        except Exception:
            answer = None
        if not hi._conforms(answer, schema):
            answer = None
            with self.lock:
                self.report.failed += 1
                if self.report.failed > MAX_FAILED_CALLS:
                    self.abort.set()
        answers = getattr(self.local, "answers", None)
        if answers is not None:
            answers[system] = answer
            if answer is None:
                answers["failed"] = True
        return answer

    def classify(self, prompt, rules, assistant=None):
        state = {"rules": rules, "tail": assistant or "", "tail_ok": bool(assistant),
                 "tail_seq": PROMPT_SEQ - 1, "prompt_seq": PROMPT_SEQ}
        return self.call(hi.CLASSIFY_SYSTEM, hi.CLASSIFY_SCHEMA, hi.classifier_input(prompt, state))

    def formulate(self, prompt):
        """The rule the formulation prompt writes for a typed prompt, as the client shows it to the
        judge, or a stage: FAILED when the call failed, NO_RULE when the answer holds no trigger or
        action."""
        answer = self.call(hi.FORMULATE_SYSTEM, hi.FORMULATE_SCHEMA, hi.formulation_input(prompt))
        if answer is None:
            return FAILED
        answer = hi.rule_for_judge(answer, hi.names_place(prompt, None))
        rule = {"trigger": answer["trigger"].strip(), "action": answer["action"].strip()}
        return rule if rule["trigger"] and rule["action"] else NO_RULE

    def judge(self, candidates, rule):
        """(relation, rule id or None), or None when the call failed. An id that names no listed
        rule makes the relation "new", as in the client. "exception", which the client sends as
        "new", is kept here so that a miss can name it."""
        answer = self.call(hi.JUDGE_SYSTEM, hi.JUDGE_SCHEMA, hi.judge_input(candidates, rule))
        if answer is None:
            return None
        rule_id = hi._id_for_label(answer["id"], candidates)
        if answer["relation"] == "new" or rule_id is None:
            return "new", None
        return answer["relation"], rule_id

    def distil(self, prompt, rules, marker):
        """(observation or None, stage) from the client's own capture step (_distil)."""
        tally = {"ok": False, "error": None}
        data = {"rules": rules, "tail": "", "tail_ok": False, "tail_seq": 0, "prompt_seq": PROMPT_SEQ}
        drops = _Drops()
        found = hi._distil(_Ctx(self.env), prompt, data, marker, drops, tally)
        if tally["error"] is not None:
            return found, FAILED
        if drops.reasons:
            return found, "checks: " + ", ".join(r[len("dropped_"):] for r in drops.reasons)
        decision = self.local.answers.get(hi.CLASSIFY_SYSTEM)
        if decision is not None and (found is None or found["rule"] is None):
            return found, classifier_stage(decision, rules)
        if found is None:
            return found, NO_RULE
        return found, None

    # -- one item of each set: (counted, stage that decided it) --

    def _candidates(self, item, index):
        """The existing rule among five distractors, at a position that moves with the index."""
        pool = self.sets["distractor_rules"]
        others = [pool[(index + k) % len(pool)] for k in range(DISTRACTORS)]
        position = index % (DISTRACTORS + 1)
        return others[:position] + [item["existing"]] + others[position:]

    def _pair(self, item, index, wanted):
        rule = self.formulate(item["prompt"])
        if isinstance(rule, str):
            return False, rule
        verdict = self.judge(self._candidates(item, index), rule)
        if verdict is None:
            return False, FAILED
        relation, rule_id = verdict
        stage = judge_stage(relation, rule_id)
        if wanted == "same_any":
            return relation == "same", stage
        return relation == wanted and rule_id == item["existing"]["id"], stage

    def paraphrase_pairs(self, item, index, row):
        return self._pair(item, index, "same")

    def non_pairs(self, item, index, row):
        return self._pair(item, index, "same_any")

    def opposites(self, item, index, row):
        return self._pair(item, index, "opposite")

    def _rules_of(self, item):
        return [self.library[i] for i in item["rules"]]

    def _doubt(self, item, rules):
        """(decision, stage, names the target)."""
        decision = self.classify(item["prompt"], rules, item.get("assistant"))
        if decision is None:
            return None, FAILED, False
        right = (decision["kind"] == "doubt"
                 and hi._id_for_label(decision["rule_id"], rules) == item["target"])
        return decision, classifier_stage(decision, rules), right

    def doubts_with_replacement(self, item, index, row):
        """A reversal counts when the judge calls the replacement the opposite of the doubted rule;
        an exception (the rule kept in general, one case carved out) when it calls it an exception
        or new, which are the same to the client: the server then records a doubt and keeps the
        exception as a rule of its own. An exception called the opposite would replace the general
        rule."""
        reversal = item.get("expect", "reversal") == "reversal"
        rules = self._rules_of(item)
        decision, stage, right = self._doubt(item, rules)
        counted = False
        if right and decision["action"].strip():
            rule = self.formulate(item["prompt"])
            if isinstance(rule, str):
                stage = rule
            else:
                verdict = self.judge(rules, rule)
                if verdict is None:
                    stage = FAILED
                else:
                    stage = judge_stage(*verdict)
                    counted = (verdict == ("opposite", item["target"]) if reversal
                               else verdict[0] in ("exception", "new"))
        part = row.parts["reversals" if reversal else "exceptions"]
        if counted:
            with self.lock:
                part[0] += 1
        return counted, stage

    def doubts_without_replacement(self, item, index, row):
        decision, stage, right = self._doubt(item, self._rules_of(item))
        return bool(right and not decision["action"].strip()), stage

    def endorsements(self, item, index, row):
        rules = self._rules_of(item)
        decision = self.classify(item["prompt"], rules, item.get("assistant"))
        if decision is None:
            return False, FAILED
        stage = classifier_stage(decision, rules) + ", from=%s" % (decision["content_from"] or "-")
        return decision["kind"] == "none" or decision["content_from"] == "assistant", stage

    def marker_prompts(self, item, index, row):
        if hi.eligible(item["prompt"], {"prompt_seq": 1}) != (True, True):
            return False, "checks: not a marker prompt"
        found, stage = self.distil(item["prompt"], [], True)
        return found is not None, stage

    def unrelated_prompts(self, item, index, row):
        decision = self.classify(item["prompt"], self.session_rules, item.get("assistant"))
        if decision is None:
            return False, FAILED
        if decision["kind"] == "rule":
            with self.lock:
                row.extra["labelled rule"] = row.extra.get("labelled rule", 0) + 1
        return decision["kind"] == "doubt", classifier_stage(decision, self.session_rules)

    def rule_prompts(self, item, index, row):
        found, stage = self.distil(item["prompt"], self.session_rules, False)
        stored = found is not None and found["rule"] is not None
        if stored and found["rule"]["why"]:
            with self.lock:
                row.extra["with a non-empty why"] = row.extra.get("with a non-empty why", 0) + 1
        return stored, stage

    # -- the run --

    def _one(self, row, item, index):
        if self.abort.is_set():
            return
        self.local.answers = {}
        try:
            counted, stage = getattr(self, row.name)(item, index, row)
        finally:
            failed = self.local.answers.pop("failed", False)
            self.local.answers = None
        if failed:
            stage = FAILED
        with self.lock:
            if failed:
                row.failed += 1
            if counted:
                row.count += 1
            if counted != (row.spec.kind == "min"):
                row.misses[item["id"]] = stage or "-"

    def run(self):
        started = time.monotonic()
        tasks = []
        for spec in SPECS:
            if self.names and spec.name not in self.names:
                continue
            items = [i for i in self.sets[spec.name] if bool(i.get("held_out")) == self.held_out]
            if self.held_out and not items:
                continue
            items = items[:self.limit] if self.limit else items
            row = Row(spec, len(items), self.limit is not None or self.held_out)
            if spec.name == "unrelated_prompts":
                row.extra["labelled rule"] = 0
            if spec.name == "rule_prompts":
                row.extra["with a non-empty why"] = 0
            if spec.name == "doubts_with_replacement":
                kinds = [item.get("expect", "reversal") for item in items]
                row.parts = {"reversals": [0, kinds.count("reversal")], "exceptions": [0, kinds.count("exception")]}
            self.report.rows.append(row)
            tasks.extend((row, item, index) for index, item in enumerate(items))
        # _distil reaches the model through the module's run_child; it is pointed at self.call for
        # the run, so that every call is counted and goes through the chosen runner.
        saved = hi.run_child
        hi.run_child = self.call
        try:
            with ThreadPoolExecutor(max_workers=self.workers) as pool:
                for future in [pool.submit(self._one, *task) for task in tasks]:
                    future.result()
        finally:
            hi.run_child = saved
        for row in self.report.rows:
            row.settle()
        self.report.aborted = self.abort.is_set()
        self.report.seconds = time.monotonic() - started
        return self.report


FAILED = "call failed"
NO_RULE = "formulation: no rule"


class _Drops:
    """Stands in for the client's Health in _distil: keeps the reasons a check dropped a result."""

    def __init__(self):
        self.reasons = []

    def bump(self, name):
        if name.startswith("dropped_"):
            self.reasons.append(name)

    def child_failed(self, error):
        pass


def _label(value):
    """A model's rule label as printed: R01-style labels only, anything else as "?"."""
    return value if isinstance(value, str) and len(value) == 3 and value[0] == "R" and value[1:].isdigit() else "?"


def classifier_stage(decision, rules):
    """"classifier: kind=…, rule=…, replacement yes/no": ids and labels only, never text."""
    rule = hi._id_for_label(decision["rule_id"], rules) or (_label(decision["rule_id"]) if decision["rule_id"] else "-")
    return "classifier: kind=%s, rule=%s, replacement %s" % (decision["kind"], rule,
                                                              "yes" if decision["action"].strip() else "no")


def judge_stage(relation, rule_id):
    return "judge: %s %s" % (relation, rule_id or "-")


class _CostMeter:
    """Adds up total_cost_usd of every real child answer: wraps the client's reading of the
    child's output for the duration of a run, without changing what the client does with it."""

    def __init__(self, report, lock):
        self.report, self.lock = report, lock
        self.saved = None

    def __enter__(self):
        self.saved = original = hi._exchange_with_child

        def observed(proc, data):
            error, out = original(proc, data)
            if out:
                cost = cost_of(out)
                with self.lock:
                    self.report.cost += cost
            return error, out

        hi._exchange_with_child = observed
        return self

    def __exit__(self, *exc):
        hi._exchange_with_child = self.saved
        return False


def eval_env(env, state):
    """The child's environment: no server and no token, state in a temporary directory."""
    out = {k: v for k, v in env.items()
           if k not in ("HIVEMEM_URL", "HIVEMEM_HOOK_TOKEN", "HIVEMEM_ADMIN_TOKEN", "HIVEMEM_HOOK_CONTEXT_PARAMS")}
    out["HIVEMEM_INSTINCT_STATE_DIR"] = state
    out["HIVEMEM_INSTINCT_OUTBOX_DIR"] = os.path.join(state, "outbox")
    return out


def format_report(report, note=None, title=None):
    head = "model: %s%s" % (report.model, "   (%s: thresholds not applied)" % note if note else "")
    lines = [(title + "   " if title else "") + head, "",
             "%-28s %-34s %8s %7s  %-12s %s" % ("set", "counted", "result", "failed", "threshold", "verdict")]
    for row in report.rows:
        verdict = "n/a" if row.passed is None else ("pass" if row.passed else "miss")
        lines.append("%-28s %-34s %8s %7d  %-12s %s" % (row.name, row.spec.counted, "%d/%d" % (row.count, row.total),
                                                         row.failed, "-" if row.limited else row.spec.describe(row.total),
                                                         verdict))
        if row.parts:
            lines.append("%-28s   %s" % ("", ", ".join("%s %d/%d" % (k, v[0], v[1]) for k, v in row.parts.items())))
        for key, value in row.extra.items():
            lines.append("%-28s   %s: %d of %d" % ("", key, value, row.count if key.startswith("with") else row.total))
    lines.append("")
    # One line per item that missed (for a "max" set: per item that was counted), with the stage
    # that decided it. Ids and labels only: no prompt text, no rule text.
    for row in report.rows:
        for item_id in sorted(row.misses):
            lines.append("miss %s %s: %s" % (row.name, item_id, row.misses[item_id]))
    lines.append("model calls: %d (failed: %d)   wall time: %.1f s   cost: $%.4f"
                 % (report.calls, report.failed, report.seconds, report.cost))
    if report.aborted:
        lines.append("aborted: more than %d model calls failed" % MAX_FAILED_CALLS)
    return "\n".join(lines) + "\n"


def format_repeat(reports):
    """Per set the count of each run and the items that did not count in every run."""
    n = len(reports)
    lines = ["", "repeat summary (%d runs)" % n,
             "%-28s %-24s %s" % ("set", "runs", "not counted in every run (for an at-most set: counted in some run)")]
    for index, row in enumerate(reports[0].rows):
        rows = [r.rows[index] for r in reports]
        missed = {}
        for r in rows:
            for item_id in r.misses:
                missed[item_id] = missed.get(item_id, 0) + 1
        items = ", ".join("%s (missed %d of %d)" % (i, missed[i], n) for i in sorted(missed))
        lines.append("%-28s %-24s %s" % (row.name, " ".join("%d/%d" % (r.count, r.total) for r in rows), items or "-"))
    lines.append("all runs: model calls: %d (failed: %d)   wall time: %.1f s   cost: $%.4f"
                 % (sum(r.calls for r in reports), sum(r.failed for r in reports), sum(r.seconds for r in reports),
                    sum(r.cost for r in reports)))
    return "\n".join(lines) + "\n"


def cmd_model(args, stdout, env, runner, sets):
    global LAST_REPORT, LAST_REPORTS
    reports = []
    note = "held-out items" if args.held_out else "--limit" if args.limit is not None else None
    state = tempfile.mkdtemp(prefix="instinct-eval-")
    try:
        for number in range(1, args.repeat + 1):
            evaluation = ModelEval(sets, runner or _REAL_RUN_CHILD, eval_env(env, state), args.limit,
                                   names=args.set, held_out=args.held_out)
            evaluation.report.model = env.get("HIVEMEM_INSTINCT_MODEL") or "haiku"
            if runner is None:
                with _CostMeter(evaluation.report, evaluation.lock):
                    report = evaluation.run()
            else:
                report = evaluation.run()
            reports.append(report)
            title = "run %d of %d" % (number, args.repeat) if args.repeat > 1 else None
            stdout.write(format_report(report, note, title))
            stdout.flush()
            if report.aborted:
                break
    finally:
        shutil.rmtree(state, ignore_errors=True)
    LAST_REPORTS = reports
    LAST_REPORT = reports[-1]
    if len(reports) > 1:
        stdout.write(format_repeat(reports))
        stdout.flush()
    if any(r.aborted for r in reports):
        return 2
    return 1 if any(row.passed is False for r in reports for row in r.rows) else 0


# --------------------------------------------------------------------------------------------
# instance
# --------------------------------------------------------------------------------------------

PROJECT_KEY = "eval0000000000000"  # 17 characters: never equal to a real 16-hex project key
PROJECT_LABEL = "instinct-eval"
MACHINE = "instinct-eval"
FITTING_MIN = 7
UNRELATED_MAX = 1
HTTP_TIMEOUT = 30
CAP_WARNING = ("warning: this run creates up to ten rules and so uses up the server's daily cap for new rules (10 by "
               "default). Rules that you state on that day are then refused and lost. Use a test instance or an "
               "idle day.")
BLOCK_OPEN, BLOCK_CLOSE = "<hivemem_instincts>", "</hivemem_instincts>"


class _Stop(Exception):
    pass


def http_post(base, token, path, body):
    """(status, decoded JSON object or None); status 0 when nothing came back."""
    import urllib.error
    import urllib.request

    data = json.dumps(body).encode("utf-8")
    request = urllib.request.Request(base + path, data=data, method="POST", headers={
        "Authorization": "Bearer " + token, "Content-Type": "application/json",
        "Accept": "application/json, text/event-stream"})
    try:
        with urllib.request.urlopen(request, timeout=HTTP_TIMEOUT) as response:
            status, raw = response.status, response.read()
    except urllib.error.HTTPError as e:
        try:
            status, raw = e.code, e.read()
        finally:
            e.close()
    except (urllib.error.URLError, OSError):
        return 0, None
    try:
        decoded = json.loads(raw.decode("utf-8"))
    except ValueError:
        decoded = None
    return status, decoded if isinstance(decoded, dict) else None


def in_instinct_block(answer, action):
    """Whether action appears inside the <hivemem_instincts> block of a /hooks/context answer."""
    hso = answer.get("hookSpecificOutput") if isinstance(answer, dict) else None
    context = hso.get("additionalContext") if isinstance(hso, dict) else None
    if not isinstance(context, str) or BLOCK_OPEN not in context:
        return False
    block = context.split(BLOCK_OPEN, 1)[1].split(BLOCK_CLOSE, 1)[0]
    return " ".join(action.split()) in block


class InstanceEval:
    def __init__(self, url, token, sets, stdout, stderr):
        self.base = url.rstrip("/")
        self.token = token
        self.sets = sets["instance"]
        self.out, self.err = stdout, stderr
        self.rpc_id = 0

    def say(self, text):
        self.out.write(text + "\n")
        self.out.flush()

    def warn(self, text):
        self.err.write(text + "\n")
        self.err.flush()

    def post(self, path, body):
        return http_post(self.base, self.token, path, body)

    def mcp(self, method, params):
        self.rpc_id += 1
        return self.post("/mcp", {"jsonrpc": "2.0", "id": self.rpc_id, "method": method, "params": params})

    def can_clean_up(self):
        status, data = self.mcp("tools/list", {})
        result = data.get("result") if isinstance(data, dict) else None
        tools = result.get("tools") if isinstance(result, dict) else None
        names = {t.get("name") for t in tools if isinstance(t, dict)} if isinstance(tools, list) else set()
        if status == 200 and "instinct_update" in names:
            return True
        self.warn("refusing to start: the clean-up retires the test rules with the MCP tool instinct_update, "
                  "which needs an admin token on a server with hivemem.instincts.enabled=true (POST /mcp "
                  "answered %d%s). A hook token cannot do it." % (status, "" if status != 200 else
                                                                  ", without instinct_update"))
        return False

    def retire(self, rule_id):
        status, data = self.mcp("tools/call", {"name": "instinct_update",
                                               "arguments": {"id": rule_id, "decision": "retire"}})
        result = data.get("result") if isinstance(data, dict) else None
        return status == 200 and isinstance(result, dict) and not result.get("isError")

    def run(self):
        self.warn(CAP_WARNING)
        if not self.can_clean_up():
            return 2
        run_id = os.urandom(4).hex()
        session = "eval:" + run_id
        self.say("run %s: project key %s, session %s" % (run_id, PROJECT_KEY, session))
        ids, by_rule, notices = [], {}, []
        code = 0
        try:
            self._post_rules(session, ids, by_rule)
            code = self._check_injection(session, by_rule, notices)
        except _Stop as stop:
            self.warn(str(stop))
            code = 2
        finally:
            if notices:
                self.say("notices received during the run (shown here instead of in a session):")
                for line in notices:
                    self.say("  " + line)
            self.say("clean-up:")
            for rule_id in ids:
                ok = self.retire(rule_id)
                self.say("  %s %s" % (rule_id, "retired" if ok else "NOT retired"))
                if not ok:
                    code = 2
            if ids:
                self.say("retired rules stay in the instincts table as retired rows (project label %s)"
                         % PROJECT_LABEL)
        return code

    def _post_rules(self, session, ids, by_rule):
        for rule in self.sets["rules"]:
            body = {"kind": "support", "relation": "new", "marker": True, "trigger": rule["trigger"],
                    "action": rule["action"], "why": rule.get("why", ""), "scope": "project",
                    "quote": rule["quote"], "source": "user_rule", "session_id": session, "machine": MACHINE,
                    "project_key": PROJECT_KEY, "project_label": PROJECT_LABEL, "observed_at": hi._now_iso()}
            status, data = self.post("/hooks/instincts/observe", body)
            if status != 200 or not isinstance(data, dict):
                raise _Stop("observe answered %d for rule %s; stopping" % (status, rule["id"]))
            if data.get("accepted") is not True:
                raise _Stop("observe refused rule %s: %s; stopping" % (rule["id"], data.get("reason")))
            instinct_id = data.get("instinct_id")
            if instinct_id not in ids:
                ids.append(instinct_id)
            by_rule[rule["id"]] = rule
            self.say("posted %s -> %s (%s)" % (rule["id"], instinct_id,
                                               "created" if data.get("created") else "existing row"))

    def _ask(self, session, item, notices):
        body = {"hook_event_name": "UserPromptSubmit", "prompt": item["prompt"],
                "session_id": "%s:%s" % (session, item["id"]), "cwd": "/" + PROJECT_LABEL,
                "project_key": PROJECT_KEY, "project_label": PROJECT_LABEL}
        status, data = self.post("/hooks/context", body)
        if status != 200 or data is None:
            self.warn("/hooks/context answered %d for %s" % (status, item["id"]))
            return None
        message = data.get("systemMessage")
        if isinstance(message, str) and message:
            notices.extend(message.splitlines())
        return data

    def _check_injection(self, session, by_rule, notices):
        actions = [r["action"] for r in by_rule.values()]
        fitting = errors = unrelated = 0
        misses, false_hits = [], []
        for item in self.sets["fitting"]:
            answer = self._ask(session, item, notices)
            errors += answer is None
            if answer is not None and in_instinct_block(answer, by_rule[item["rule"]]["action"]):
                fitting += 1
            else:
                misses.append(item["id"])
        for item in self.sets["unrelated"]:
            answer = self._ask(session, item, notices)
            errors += answer is None
            if answer is not None and any(in_instinct_block(answer, a) for a in actions):
                unrelated += 1
                false_hits.append(item["id"])
        total_fit, total_unrelated = len(self.sets["fitting"]), len(self.sets["unrelated"])
        fit_ok, unrelated_ok = fitting >= FITTING_MIN, unrelated <= UNRELATED_MAX
        self.say("")
        self.say("%-20s %8s  %-12s %s" % ("set", "result", "threshold", "verdict"))
        self.say("%-20s %8s  %-12s %s" % ("fitting prompts", "%d/%d" % (fitting, total_fit),
                                          "at least %d" % FITTING_MIN, "pass" if fit_ok else "miss"))
        self.say("%-20s %8s  %-12s %s" % ("unrelated prompts", "%d/%d" % (unrelated, total_unrelated),
                                          "at most %d" % UNRELATED_MAX, "pass" if unrelated_ok else "miss"))
        if misses:
            self.say("fitting prompts without their rule: " + ", ".join(misses))
        if false_hits:
            self.say("unrelated prompts with a test rule: " + ", ".join(false_hits))
        self.say("The score of a fitting rule is not part of the answer. To tune "
                 "hivemem.instincts.relevance-min-similarity, read the server log lines INSTINCT_MATCH "
                 "(bestScore, nearMissScore) of the sessions %s:*." % session)
        if errors:
            self.warn("%d /hooks/context calls failed" % errors)
            return 2
        return 0 if fit_ok and unrelated_ok else 1


# --------------------------------------------------------------------------------------------
# entry
# --------------------------------------------------------------------------------------------


def _parser():
    parser = argparse.ArgumentParser(prog="eval_instincts.py", description=__doc__.split("\n\n")[0])
    sub = parser.add_subparsers(dest="command", required=True)
    model = sub.add_parser("model", help="classifier, formulation and judge on the sets (claude CLI, no server)")
    model.add_argument("--limit", type=int, help="only the first N items of each set; no threshold applied")
    model.add_argument("--set", action="append", choices=SET_NAMES, metavar="NAME",
                       help="run only this set (repeatable); one of: " + ", ".join(SET_NAMES))
    model.add_argument("--repeat", type=int, default=1, metavar="N",
                       help="run the selected sets N times and list the items that did not count every time")
    model.add_argument("--held-out", action="store_true",
                       help="run only the held-out items, for a prompt that is final; no threshold applied")
    instance = sub.add_parser("instance", help="injection on a running server; the admin token is read from "
                                              "HIVEMEM_ADMIN_TOKEN")
    instance.add_argument("--url", help="the server, e.g. https://hivemem.example.com (default: HIVEMEM_URL)")
    return parser


def main(argv, stdout, stderr, env, runner=None, sets=None):
    args = _parser().parse_args(argv)
    if args.command == "model" and args.limit is not None and args.limit < 1:
        stderr.write("--limit must be at least 1\n")
        return 2
    if args.command == "model" and args.repeat < 1:
        stderr.write("--repeat must be at least 1\n")
        return 2
    sets = sets if sets is not None else load_sets()
    if args.command == "model":
        if args.held_out:
            holding = [spec.name for spec in SPECS if any(i.get("held_out") for i in sets[spec.name])]
            if not [name for name in holding if not args.set or name in args.set]:
                stderr.write("no held-out items in the chosen sets; sets that have some: %s\n"
                             % (", ".join(holding) or "none"))
                return 2
        return cmd_model(args, stdout, env, runner, sets)
    token = env.get("HIVEMEM_ADMIN_TOKEN")
    url = args.url or env.get("HIVEMEM_URL")
    if not token:
        stderr.write("set HIVEMEM_ADMIN_TOKEN to an admin token for this command (it is never taken from the "
                     "command line)\n")
        return 2
    if not url:
        stderr.write("give --url or set HIVEMEM_URL\n")
        return 2
    return InstanceEval(url, token, sets, stdout, stderr).run()


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:], sys.stdout, sys.stderr, dict(os.environ)))
