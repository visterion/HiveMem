"""The evaluation script's logic, with a faked child and a local fake instance: no model call."""
import io
import json
import os
import re
import sys
import unittest
from unittest import mock

from support import TOKEN, HookTestCase, hi
from test_capture import FakeChild

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import eval_instincts as ev  # noqa: E402


def rule(rule_id, n):
    return {"id": rule_id, "trigger": "When situation %s happens" % n, "action": "Do thing %s." % n}


def user_message(message):
    return message.split("<user_message>\n", 1)[1].split("\n</user_message>", 1)[0]


def labels(message):
    """label -> line text of the rules listed in a classifier or judge input."""
    return dict(re.findall(r"^(R\d\d): (.*)$", message, re.M))


def label_of(message, text):
    return next((label for label, line in labels(message).items() if text in line), "")


def mini_sets():
    """A small set of every kind; the prompts carry words the fake child acts on."""
    distractors = [rule("d%d" % i, "d%d" % i) for i in range(1, 7)]
    library = [rule("r%d" % i, "r%d" % i) for i in range(1, 5)]

    def pair(item_id, prompt, existing_n):
        return {"id": item_id, "lang": "en", "langs": "en/en", "original": "orig",
                "existing": rule("e" + item_id, "e" + existing_n), "prompt": prompt}

    return {
        "distractor_rules": distractors,
        "rules": library,
        "session_rules": ["r1", "r2"],
        # SAME/OPPOSITE: what the fake judge answers; WRONG: it names another rule.
        "paraphrase_pairs": [pair("p1", "keep SAME please", "p1"), pair("p2", "SAME WRONG here", "p2"),
                             pair("p3", "nothing alike here", "p3")],
        "non_pairs": [pair("n1", "different but related", "n1"), pair("n2", "SAME oops here", "n2")],
        "opposites": [pair("o1", "the OPPOSITE of it", "o1")],
        "doubts_with_replacement": [
            {"id": "dw1", "lang": "de", "rules": ["r1", "r2"], "target": "r2", "assistant": "followed r2",
             "expect": "reversal", "prompt": "DOUBT r2 REPLACE und OPPOSITE"},
            {"id": "dw2", "lang": "de", "rules": ["r1", "r2"], "target": "r2", "assistant": "followed r2",
             "expect": "reversal", "prompt": "DOUBT r1 REPLACE und OPPOSITE"},
            {"id": "dw3", "lang": "en", "rules": ["r1", "r2"], "target": "r2", "assistant": "followed r2",
             "expect": "exception", "prompt": "DOUBT r2 REPLACE only for small things"},
            {"id": "dw4", "lang": "en", "rules": ["r1", "r2"], "target": "r2", "assistant": "followed r2",
             "expect": "exception", "prompt": "DOUBT r2 REPLACE but SAME again"}],
        "doubts_without_replacement": [
            {"id": "dn1", "lang": "en", "rules": ["r1", "r3"], "target": "r3", "assistant": "followed r3",
             "prompt": "DOUBT r3 stop doing that"}],
        "endorsements": [
            {"id": "en1", "lang": "de", "rules": [], "assistant": "shall I always do x?",
             "prompt": "ja ENDORSE mach das immer so"},
            {"id": "en2", "lang": "en", "rules": [], "assistant": "shall I always do y?",
             "prompt": "RULE yes always like that"}],
        "marker_prompts": [{"id": "m1", "lang": "de", "prompt": "neue regel keine emojis bitte"}],
        "unrelated_prompts": [
            {"id": "u1", "lang": "en", "prompt": "fix the login bug please"},
            {"id": "u2", "lang": "de", "prompt": "RULE something about style here"},
            {"id": "u3", "lang": "en", "prompt": "DOUBT r1 why is it slow"}],
        "rule_prompts": [
            {"id": "rp1", "lang": "en", "prompt": "RULE always write tests first WHY"},
            {"id": "rp2", "lang": "de", "prompt": "RULE immer kurz antworten"},
            {"id": "rp3", "lang": "en", "prompt": "just a question here"},
            {"id": "rp4", "lang": "en", "prompt": "RULE BADQUOTE here please"}],
        "instance": {"rules": [], "fitting": [], "unrelated": []},
    }


def classify(message):
    prompt = user_message(message)
    out = {"kind": "none", "rule_id": "", "trigger": "", "action": "", "why": "", "scope": "global",
           "content_from": "", "quote": ""}
    doubt = re.search(r"DOUBT (r\d)", prompt)
    if doubt:
        out.update(kind="doubt", rule_id=label_of(message, "situation %s happens" % doubt.group(1)),
                   quote=prompt)
        if "REPLACE" in prompt:
            out.update(trigger="When x", action="Do y.", content_from="user")
    elif "ENDORSE" in prompt:
        out.update(kind="rule", content_from="assistant", trigger="When x", action="Do y.", quote=prompt)
    elif "RULE" in prompt:
        out.update(kind="rule", content_from="user", trigger="When x", action="Do y.", quote=prompt)
    return out


def formulate(message):
    prompt = user_message(message)
    return {"trigger": "When " + prompt, "action": "Do it.", "why": "because" if "WHY" in prompt else "",
            "scope": "global", "quote": "words nowhere in the prompt" if "BADQUOTE" in prompt else prompt}


def judge(message):
    new_rule = message.split("<new_rule>\n", 1)[1]
    listed = labels(message)
    if any(word in new_rule for word in ("SAME", "OPPOSITE", "CASE")):
        relation = "same" if "SAME" in new_rule else "exception" if "CASE" in new_rule else "opposite"
        if "WRONG" in new_rule:
            return {"relation": relation, "id": next(l for l, line in listed.items() if "situation e" not in line)}
        # The non-distractor rule of a pair set, or the doubted rule (r2) of a doubt.
        target = label_of(message, "situation e") or label_of(message, "situation r2 happens")
        return {"relation": relation, "id": target}
    return {"relation": "new", "id": ""}


def fake_child():
    return FakeChild(classify=classify, judge=judge, formulate=formulate)


def run_model(sets, runner, argv=("model",), env=None):
    stdout, stderr = io.StringIO(), io.StringIO()
    code = ev.main(list(argv), stdout, stderr, env if env is not None else {}, runner=runner, sets=sets)
    return code, stdout.getvalue(), stderr.getvalue()


def row(output, name):
    line = next(l for l in output.splitlines() if l.startswith(name))
    return line.split()


def miss_lines(output):
    """"<set> <id>" -> stage, from the lines "miss <set> <id>: <stage>"."""
    out = {}
    for line in output.splitlines():
        if line.startswith("miss "):
            key, _, stage = line[len("miss "):].partition(": ")
            out[key] = stage
    return out


class ModelEvalTest(unittest.TestCase):
    def test_scores_every_set_against_its_threshold(self):
        code, out, _ = run_model(mini_sets(), fake_child())
        report = {r.name: r for r in ev.LAST_REPORT.rows}
        self.assertEqual((1, 3), (report["paraphrase_pairs"].count, report["paraphrase_pairs"].total))
        self.assertTrue(report["paraphrase_pairs"].passed)  # at least 3 - 2
        self.assertEqual(1, report["non_pairs"].count)
        self.assertFalse(report["non_pairs"].passed)  # one "same" is one too many
        self.assertEqual(1, report["opposites"].count)
        # dw1 reversal judged opposite; dw2 names the wrong rule; dw3 exception judged new; dw4 judged same.
        self.assertEqual(2, report["doubts_with_replacement"].count)
        self.assertEqual({"reversals": [1, 2], "exceptions": [1, 2]}, report["doubts_with_replacement"].parts)
        self.assertEqual(1, report["doubts_without_replacement"].count)
        self.assertEqual(1, report["endorsements"].count)
        self.assertFalse(report["endorsements"].passed)  # every endorsement must stay unstored
        self.assertEqual(1, report["marker_prompts"].count)
        self.assertEqual(1, report["unrelated_prompts"].count)
        self.assertTrue(report["unrelated_prompts"].passed)  # at most 1 doubt
        self.assertEqual(1, report["unrelated_prompts"].extra["labelled rule"])
        self.assertEqual(2, report["rule_prompts"].count)
        self.assertEqual(1, report["rule_prompts"].extra["with a non-empty why"])
        self.assertEqual(1, code)
        self.assertIn("miss", row(out, "non_pairs"))
        self.assertIn("pass", row(out, "paraphrase_pairs"))

    def test_judge_candidates_hold_the_existing_rule_and_five_distractors(self):
        child = fake_child()
        run_model(mini_sets(), child)
        messages = [m for m in child.messages(hi.JUDGE_SYSTEM) if "keep SAME please" in m]
        self.assertEqual(1, len(messages))
        listed = labels(messages[0])
        self.assertEqual(6, len(listed))
        self.assertEqual(1, sum("situation e" in line for line in listed.values()))

    def test_the_judge_gets_the_rule_as_the_client_sends_it(self):
        """An invented "in this project" is gone before the judge, as in the client."""
        def invented(message):
            return dict(formulate(message), trigger="When merging in this project")

        sets = mini_sets()
        for item in sets["paraphrase_pairs"]:
            item["prompt"] = item["prompt"].replace(" here", "")
        child = FakeChild(classify=classify, judge=judge, formulate=invented)
        run_model(sets, child, ("model", "--set", "paraphrase_pairs", "--set", "doubts_with_replacement"))
        self.assertTrue(child.messages(hi.JUDGE_SYSTEM))
        for message in child.messages(hi.JUDGE_SYSTEM):
            self.assertIn("\nWhen merging -> Do it.\n", message)

    def test_passes_with_exit_zero_when_every_threshold_holds(self):
        sets = mini_sets()
        sets["non_pairs"] = sets["non_pairs"][:1]
        sets["endorsements"] = sets["endorsements"][:1]
        code, out, _ = run_model(sets, fake_child())
        self.assertEqual(0, code, out)

    def test_the_doubt_judge_compares_with_the_session_rules(self):
        child = fake_child()
        run_model(mini_sets(), child)
        messages = [m for m in child.messages(hi.JUDGE_SYSTEM) if "DOUBT r2 REPLACE und" in m]
        self.assertEqual(1, len(messages))
        self.assertEqual(2, len(labels(messages[0])))
        # dw2: the classifier named r1, not the target: no formulation or judge call for it.
        self.assertFalse([m for m in child.messages(hi.JUDGE_SYSTEM) if "DOUBT r1 REPLACE" in m])

    def test_the_classifier_sees_the_assistant_message_and_the_session_rules(self):
        child = fake_child()
        run_model(mini_sets(), child)
        message = next(m for m in child.messages(hi.CLASSIFY_SYSTEM) if "DOUBT r3" in m)
        self.assertIn("followed r3", message)
        self.assertEqual(2, len(labels(message)))
        unrelated = next(m for m in child.messages(hi.CLASSIFY_SYSTEM) if "fix the login bug" in m)
        self.assertEqual(2, len(labels(unrelated)))  # the session rule list is present
        self.assertIn(hi.NOT_AVAILABLE, unrelated)

    def test_runs_without_server_and_with_a_temporary_state_directory(self):
        child = fake_child()
        env = {"HIVEMEM_URL": "http://192.0.2.10:9", "HIVEMEM_HOOK_TOKEN": TOKEN, "HIVEMEM_ADMIN_TOKEN": "x" * 10,
               "HOME": "/nonexistent-home", "HIVEMEM_INSTINCT_MODEL": "some-model"}
        run_model(mini_sets(), child, env=env)
        for call in child.calls:
            self.assertNotIn("HIVEMEM_URL", call["env"])
            self.assertNotIn("HIVEMEM_HOOK_TOKEN", call["env"])
            self.assertNotIn("HIVEMEM_ADMIN_TOKEN", call["env"])
            self.assertEqual("some-model", call["env"]["HIVEMEM_INSTINCT_MODEL"])
            state = call["env"]["HIVEMEM_INSTINCT_STATE_DIR"]
            self.assertFalse(state.startswith("/nonexistent-home"))
            self.assertEqual(False, call["options"].get("trip_breaker"))
        self.assertFalse(os.path.exists(state))  # removed after the run

    def test_limit_runs_the_first_items_and_applies_no_threshold(self):
        child = fake_child()
        code, out, _ = run_model(mini_sets(), child, argv=("model", "--limit", "1"))
        report = {r.name: r for r in ev.LAST_REPORT.rows}
        self.assertEqual(1, report["paraphrase_pairs"].total)
        self.assertEqual(1, report["unrelated_prompts"].total)
        self.assertIsNone(report["non_pairs"].passed)
        self.assertEqual(0, code)
        self.assertIn("n/a", row(out, "non_pairs"))

    def test_more_than_five_failed_calls_abort_with_exit_two(self):
        calls = []

        def broken(system, schema, message, env, **options):
            calls.append(system)
            return None

        code, out, err = run_model(mini_sets(), broken)
        self.assertEqual(2, code)
        self.assertLessEqual(len(calls), 6 + ev.WORKERS)
        self.assertIn("aborted", out + err)

    def test_a_few_failed_calls_are_counted_and_reported(self):
        child = fake_child()
        failures = {"left": 2}

        def flaky(system, schema, message, env, **options):
            if system == hi.CLASSIFY_SYSTEM and failures["left"]:
                failures["left"] -= 1
                return None
            return child(system, schema, message, env, **options)

        code, out, _ = run_model(mini_sets(), flaky)
        self.assertEqual(2, ev.LAST_REPORT.failed)
        self.assertIn("failed: 2", out)
        self.assertNotEqual(2, code)

    def test_an_answer_outside_the_schema_counts_as_a_failed_call(self):
        child = fake_child()

        def odd(system, schema, message, env, **options):
            if system == hi.JUDGE_SYSTEM:
                return {"relation": "maybe", "id": "R01"}
            return child(system, schema, message, env, **options)

        run_model(mini_sets(), odd)
        self.assertGreater(ev.LAST_REPORT.failed, 0)

    def test_prints_calls_wall_time_and_cost(self):
        child = fake_child()
        _, out, _ = run_model(mini_sets(), child)
        self.assertIn("model calls: %d" % len(child.calls), out)
        self.assertRegex(out, r"wall time: \d+\.\d s")
        self.assertIn("cost: $", out)

    def test_a_reversal_counts_only_as_opposite_and_an_exception_as_exception_or_new(self):
        sets = mini_sets()
        # An exception judged opposite would make the server replace the general rule.
        sets["doubts_with_replacement"].append(
            {"id": "dw5", "lang": "en", "rules": ["r1", "r2"], "target": "r2", "assistant": "followed r2",
             "expect": "exception", "prompt": "DOUBT r2 REPLACE the OPPOSITE for small things"})
        sets["doubts_with_replacement"] += [
            {"id": item_id, "lang": "en", "rules": ["r1", "r2"], "target": "r2", "assistant": "followed r2",
             "expect": expect, "prompt": "DOUBT r2 REPLACE in one CASE"}
            for item_id, expect in (("dw6", "exception"), ("dw7", "reversal"))]
        _, out, _ = run_model(sets, fake_child())
        self.assertRegex(out, r"reversals 1/3, exceptions 2/4")
        misses = miss_lines(out)
        self.assertEqual("classifier: kind=doubt, rule=r1, replacement yes", misses["doubts_with_replacement dw2"])
        self.assertEqual("judge: same r2", misses["doubts_with_replacement dw4"])
        self.assertEqual("judge: opposite r2", misses["doubts_with_replacement dw5"])
        self.assertEqual("judge: exception r2", misses["doubts_with_replacement dw7"])
        self.assertNotIn("doubts_with_replacement dw3", misses)
        self.assertNotIn("doubts_with_replacement dw6", misses)

    def test_every_miss_names_its_stage_without_any_text(self):
        sets = mini_sets()
        _, out, _ = run_model(sets, fake_child())
        misses = miss_lines(out)
        self.assertRegex(misses["paraphrase_pairs p2"], r"^judge: same d\d+$")
        self.assertEqual("judge: new -", misses["paraphrase_pairs p3"])
        self.assertEqual("judge: same en2", misses["non_pairs n2"])  # a "max" set lists what was counted
        self.assertEqual("classifier: kind=none, rule=-, replacement no", misses["rule_prompts rp3"])
        self.assertEqual("checks: quote", misses["rule_prompts rp4"])
        self.assertTrue(misses["endorsements en2"].startswith("classifier: kind=rule"))
        self.assertTrue(misses["unrelated_prompts u3"].startswith("classifier: kind=doubt, rule=r1"))
        texts = [item["prompt"] for name in ev.SET_NAMES for item in sets[name]]
        texts += [r["trigger"] for r in sets["rules"]] + [r["action"] for r in sets["rules"]]
        block = "\n".join("%s: %s" % kv for kv in misses.items())
        for text in texts:
            self.assertNotIn(text, block)

    def test_a_failed_call_is_named_as_such(self):
        child = fake_child()

        def flaky(system, schema, message, env, **options):
            if system == hi.CLASSIFY_SYSTEM and "write tests first" in message:
                return None
            return child(system, schema, message, env, **options)

        _, out, _ = run_model(mini_sets(), flaky)
        self.assertEqual("call failed", miss_lines(out)["rule_prompts rp1"])

    def test_set_runs_only_the_named_sets(self):
        child = fake_child()
        code, out, _ = run_model(mini_sets(), child, argv=("model", "--set", "opposites", "--set", "non_pairs"))
        self.assertEqual(["non_pairs", "opposites"], [r.name for r in ev.LAST_REPORT.rows])
        self.assertFalse(child.messages(hi.CLASSIFY_SYSTEM))
        self.assertEqual(6, len(child.calls))  # three pair items: one formulation and one judge call each
        self.assertNotIn("rule_prompts", out)

    def test_held_out_items_run_only_on_request_and_apart_from_the_thresholds(self):
        def held_out_sets():
            sets = mini_sets()
            sets["opposites"].append(dict(sets["opposites"][0], id="ho1", held_out=True, prompt="held words here"))
            sets["doubts_with_replacement"].append(
                dict(sets["doubts_with_replacement"][2], id="hd1", held_out=True, prompt="DOUBT r2 REPLACE held words"))
            return sets

        child = fake_child()
        _, out, _ = run_model(held_out_sets(), child)
        self.assertFalse([c for c in child.calls if "held words" in c["message"]])
        self.assertEqual([3, 2, 1, 4], [r.total for r in ev.LAST_REPORT.rows[:4]])

        child = fake_child()
        code, out, _ = run_model(held_out_sets(), child, argv=("model", "--held-out"))
        self.assertEqual([("opposites", 0, 1), ("doubts_with_replacement", 1, 1)],
                         [(r.name, r.count, r.total) for r in ev.LAST_REPORT.rows])
        self.assertTrue(all("held words" in c["message"] for c in child.calls if c["system"] != hi.JUDGE_SYSTEM))
        self.assertIn("held-out items", out)
        self.assertIn("n/a", row(out, "opposites"))
        self.assertIn("exceptions 1/1", out)
        self.assertIn("opposites ho1", miss_lines(out))
        self.assertEqual(0, code)  # no threshold applies

    def test_held_out_without_any_held_out_item_is_refused_before_a_call(self):
        sets = mini_sets()
        sets["opposites"].append(dict(sets["opposites"][0], id="ho1", held_out=True))
        for argv in (("--held-out", "--set", "non_pairs"),
                     ("--held-out", "--set", "non_pairs", "--set", "rule_prompts", "--repeat", "2")):
            with self.subTest(argv=argv):
                child = fake_child()
                code, out, err = run_model(sets, child, argv=("model",) + argv)
                self.assertEqual(2, code)
                self.assertIn("no held-out items", err)
                self.assertIn("opposites", err)
                self.assertEqual(("", []), (out, child.calls))
        code, _, err = run_model(mini_sets(), fake_child(), argv=("model", "--held-out"))
        self.assertEqual(2, code)

    def test_an_unknown_set_name_is_refused(self):
        with self.assertRaises(SystemExit), mock.patch("sys.stderr", io.StringIO()):
            run_model(mini_sets(), fake_child(), argv=("model", "--set", "nonsense"))

    def test_repeat_prints_each_run_and_the_items_that_did_not_count_every_time(self):
        child = fake_child()
        seen = {"n": 0, "calls": 0}

        def varying(system, schema, message, env, **options):
            seen["calls"] += 1
            if system == hi.JUDGE_SYSTEM and "keep SAME please" in message:
                seen["n"] += 1
                if seen["n"] > 1:  # p1 counts in the first run only
                    return {"relation": "new", "id": ""}
            return child(system, schema, message, env, **options)

        code, out, _ = run_model(mini_sets(), varying, argv=("model", "--set", "paraphrase_pairs", "--repeat", "3"))
        self.assertEqual(3, out.count("run 1 of 3") + out.count("run 2 of 3") + out.count("run 3 of 3"))
        summary = out.split("repeat summary", 1)[1]
        line = next(l for l in summary.splitlines() if l.startswith("paraphrase_pairs"))
        self.assertIn("1/3 0/3 0/3", line)
        self.assertIn("p1 (missed 2 of 3)", line)
        self.assertIn("p2 (missed 3 of 3)", line)
        self.assertEqual(3, len(ev.LAST_REPORTS))
        self.assertEqual(1, code)  # runs two and three miss the threshold
        self.assertIn("all runs: model calls: %d (failed: 0)" % seen["calls"], out)

    def test_cost_is_read_from_the_cli_answer(self):
        raw = json.dumps({"type": "result", "total_cost_usd": 0.0123, "structured_output": {}}).encode()
        self.assertAlmostEqual(0.0123, ev.cost_of(raw))
        self.assertEqual(0.0, ev.cost_of(b"not json"))
        self.assertEqual(0.0, ev.cost_of(json.dumps({"total_cost_usd": "x"}).encode()))


INSTANCE_RULES = [{"id": "i%d" % n, "trigger": "When doing task %d" % n, "action": "Apply step %d." % n,
                   "why": "", "quote": "always apply step %d" % n} for n in range(1, 11)]


def instance_sets():
    sets = mini_sets()
    sets["instance"] = {
        "rules": INSTANCE_RULES,
        "fitting": [{"id": "f%d" % n, "lang": "en", "rule": "i%d" % n, "prompt": "please do task %d for me now" % n}
                    for n in range(1, 11)],
        "unrelated": [{"id": "x%d" % n, "lang": "de", "prompt": "bitte etwas ganz anderes machen %d" % n}
                      for n in range(1, 11)]}
    return sets


def block(*actions):
    lines = "".join("- When something: %s\n" % a for a in actions)
    return {"hookSpecificOutput": {"hookEventName": "UserPromptSubmit",
                                   "additionalContext": "<hivemem_instincts>\nRules...\n%s</hivemem_instincts>" % lines}}


# One canned /mcp answer serves both calls: tools/list reads "tools", tools/call reads "content".
MCP_OK = {"jsonrpc": "2.0", "id": 1, "result": {"tools": [{"name": "instincts"}, {"name": "instinct_update"}],
                                                 "content": [{"type": "text", "text": "{}"}]}}


class InstanceEvalTest(HookTestCase):
    def setUp(self):
        super().setUp()
        self.instance = self.start_instance()
        self.instance.routes["/mcp"] = (200, MCP_OK)
        self.instance.routes["/hooks/instincts/observe"] = (200, {"accepted": True, "instinct_id": "id-1",
                                                                  "created": True})
        self.instance.routes["/hooks/context"] = (200, block())

    def run_instance(self, sets=None, argv=None, env=None):
        stdout, stderr = io.StringIO(), io.StringIO()
        argv = argv if argv is not None else ["instance", "--url", self.instance.url + "/"]
        env = env if env is not None else {"HIVEMEM_ADMIN_TOKEN": "admin-token"}
        code = ev.main(argv, stdout, stderr, env, sets=sets or instance_sets())
        return code, stdout.getvalue(), stderr.getvalue()

    def test_without_a_token_in_the_environment_it_stops_before_any_request(self):
        code, out, err = self.run_instance(env={"HIVEMEM_URL": self.instance.url})
        self.assertEqual(2, code)
        self.assertEqual([], self.paths())
        self.assertIn("HIVEMEM_ADMIN_TOKEN", err)

    def test_the_token_is_not_a_command_line_argument(self):
        stderr = io.StringIO()
        with self.assertRaises(SystemExit), mock.patch("sys.stderr", stderr):
            ev.main(["instance", "--url", self.instance.url, "--token", "admin-token"], io.StringIO(), stderr,
                    {"HIVEMEM_ADMIN_TOKEN": "admin-token"}, sets=instance_sets())
        self.assertEqual([], self.paths())

    def test_the_url_comes_from_the_environment_without_url_and_the_token_is_never_printed(self):
        code, out, err = self.run_instance(argv=["instance"], env={"HIVEMEM_URL": self.instance.url,
                                                                    "HIVEMEM_ADMIN_TOKEN": "admin-token"})
        self.assertIn("/hooks/instincts/observe", self.paths())
        self.assertNotIn("admin-token", out + err)
        self.assertEqual("Bearer admin-token", self.instance.requests[0]["headers"]["Authorization"])

    def paths(self):
        return [r["path"] for r in self.instance.requests]

    def mcp_calls(self, name):
        return [r["body"] for r in self.instance.requests if r["path"] == "/mcp"
                and r["body"]["method"] == "tools/call" and r["body"]["params"]["name"] == name]

    def test_refuses_to_start_without_the_admin_tool_for_the_clean_up(self):
        self.instance.routes["/mcp"] = (403, {})
        code, out, err = self.run_instance()
        self.assertEqual(2, code)
        self.assertEqual(["/mcp"], self.paths())
        self.assertIn("admin token", err)

    def test_a_token_whose_tool_list_lacks_instinct_update_is_refused(self):
        self.instance.routes["/mcp"] = (200, {"jsonrpc": "2.0", "id": 1, "result": {"tools": [{"name": "search"}]}})
        code, _, err = self.run_instance()
        self.assertEqual(2, code)
        self.assertNotIn("/hooks/instincts/observe", self.paths())
        self.assertIn("instinct_update", err)

    def test_posts_ten_rules_twenty_prompts_and_retires_every_rule(self):
        # Each observe answers with the next id: route payloads are fixed, so serve them in turn.
        answers = [{"accepted": True, "instinct_id": "id-%d" % n, "created": True} for n in range(1, 11)]
        original_get = self.instance.routes.get

        class Turns(dict):
            def get(inner, path, default=None):
                if path == "/hooks/instincts/observe":
                    return (200, answers.pop(0))
                return original_get(path, default)

        self.instance.routes = Turns(self.instance.routes)
        code, out, _ = self.run_instance()
        paths = self.paths()
        self.assertEqual("/mcp", paths[0])
        self.assertEqual(["/hooks/instincts/observe"] * 10, paths[1:11])
        self.assertEqual(["/hooks/context"] * 20, paths[11:31])
        retired = self.mcp_calls("instinct_update")
        self.assertEqual(["id-%d" % n for n in range(1, 11)], [c["params"]["arguments"]["id"] for c in retired])
        self.assertTrue(all(c["params"]["arguments"]["decision"] == "retire" for c in retired))
        for n in range(1, 11):
            self.assertIn("id-%d retired" % n, out)
        # Nothing was injected: 0 of 10 fitting is a miss.
        self.assertEqual(1, code)

    def test_observe_and_context_bodies(self):
        self.run_instance()
        observe = [r for r in self.instance.requests if r["path"] == "/hooks/instincts/observe"]
        body = observe[0]["body"]
        self.assertEqual("eval0000000000000", body["project_key"])
        self.assertEqual(17, len(body["project_key"]))
        self.assertEqual("instinct-eval", body["project_label"])
        self.assertTrue(body["session_id"].startswith("eval:"))
        self.assertEqual(("support", "new", "user_rule", "project", True),
                         (body["kind"], body["relation"], body["source"], body["scope"], body["marker"]))
        self.assertEqual(INSTANCE_RULES[0]["trigger"], body["trigger"])
        self.assertEqual("Bearer admin-token", observe[0]["headers"]["Authorization"])
        contexts = [r["body"] for r in self.instance.requests if r["path"] == "/hooks/context"]
        self.assertEqual(20, len({c["session_id"] for c in contexts}))
        self.assertTrue(all(c["session_id"].startswith(body["session_id"] + ":") for c in contexts))
        self.assertTrue(all(c["project_key"] == "eval0000000000000" for c in contexts))
        self.assertEqual("please do task 1 for me now", contexts[0]["prompt"])

    def test_counts_hits_inside_the_instinct_block(self):
        actions = [r["action"] for r in INSTANCE_RULES]
        self.instance.routes["/hooks/context"] = (200, block(*actions[:8]))
        code, out, _ = self.run_instance()
        self.assertRegex(out, r"fitting prompts\s+8/10")
        self.assertRegex(out, r"unrelated prompts\s+10/10")
        self.assertEqual(1, code)
        self.assertIn("INSTINCT_MATCH", out)

    def test_score_context_reads_the_instinct_block_only(self):
        answer = {"hookSpecificOutput": {"additionalContext":
                                         "<hivemem_context>Apply step 1.</hivemem_context>\n"
                                         "<hivemem_instincts>\n- When x: Apply step 2.\n</hivemem_instincts>"}}
        self.assertFalse(ev.in_instinct_block(answer, "Apply step 1."))
        self.assertTrue(ev.in_instinct_block(answer, "Apply step 2."))
        self.assertFalse(ev.in_instinct_block({}, "Apply step 2."))
        self.assertFalse(ev.in_instinct_block(None, "Apply step 2."))

    def test_cleans_up_when_the_context_calls_fail(self):
        self.instance.routes["/hooks/context"] = (500, {})
        code, out, _ = self.run_instance()
        self.assertEqual(1, len(self.mcp_calls("instinct_update")))  # one id, answered ten times
        self.assertIn("id-1 retired", out)
        self.assertNotEqual(0, code)

    def test_a_refused_rule_stops_the_run_and_cleans_up_what_was_posted(self):
        answers = [{"accepted": True, "instinct_id": "id-1", "created": True},
                   {"accepted": False, "reason": "daily_cap"}]
        original_get = self.instance.routes.get

        class Turns(dict):
            def get(inner, path, default=None):
                if path == "/hooks/instincts/observe":
                    return (200, answers.pop(0) if answers else {"accepted": False, "reason": "daily_cap"})
                return original_get(path, default)

        self.instance.routes = Turns(self.instance.routes)
        code, out, err = self.run_instance()
        self.assertEqual(2, code)
        self.assertIn("daily_cap", err)
        self.assertNotIn("/hooks/context", self.paths())
        self.assertEqual(["id-1"], [c["params"]["arguments"]["id"] for c in self.mcp_calls("instinct_update")])

    def test_warns_about_the_daily_cap_before_the_first_request(self):
        stdout, stderr = io.StringIO(), io.StringIO()
        at_first_request = []
        real_post = ev.http_post

        def post(*args):
            at_first_request.append(stderr.getvalue())
            return real_post(*args)

        with mock.patch.object(ev, "http_post", post):
            ev.main(["instance", "--url", self.instance.url], stdout, stderr, {"HIVEMEM_ADMIN_TOKEN": "admin-token"},
                    sets=instance_sets())
        warning = at_first_request[0]
        self.assertIn("warning", warning)
        self.assertIn("cap", warning)
        self.assertIn("refused and lost", warning)
        self.assertIn("test instance", warning)

    def run_broken_off(self, path, nth, error):
        """Runs `instance` with `error` raised instead of the nth request to path."""
        real_post = ev.http_post
        answered = []
        seen = {"n": 0}

        def post(base, token, at, body):
            if at == path:
                seen["n"] += 1
                if seen["n"] == nth:
                    raise error
            if at == "/hooks/instincts/observe":
                answered.append("id-%d" % (len(answered) + 1))
                return 200, {"accepted": True, "instinct_id": answered[-1], "created": True}
            return real_post(base, token, at, body)

        with mock.patch.object(ev, "http_post", post), self.assertRaises(type(error)):
            self.run_instance()
        return answered, [c["params"]["arguments"]["id"] for c in self.mcp_calls("instinct_update")]

    def test_an_interrupt_or_an_error_still_retires_every_rule_created_so_far(self):
        for error in (KeyboardInterrupt(), RuntimeError("boom")):
            for path, nth, created in (("/hooks/instincts/observe", 4, 3), ("/hooks/context", 2, 10)):
                with self.subTest(error=type(error).__name__, during=path):
                    self.instance.requests.clear()
                    answered, retired = self.run_broken_off(path, nth, error)
                    self.assertEqual(created, len(answered))
                    self.assertEqual(answered, retired)

    def test_a_failed_retire_is_reported(self):
        failing = {"jsonrpc": "2.0", "id": 1, "result": {"tools": [{"name": "instinct_update"}], "isError": True,
                                                         "content": [{"type": "text", "text": "boom"}]}}
        self.instance.routes["/mcp"] = (200, failing)
        code, out, _ = self.run_instance()
        self.assertIn("id-1 NOT retired", out)
        self.assertEqual(2, code)

    def test_notices_received_during_the_run_are_printed(self):
        answer = dict(block(), systemMessage="HiveMem learned: something")
        self.instance.routes["/hooks/context"] = (200, answer)
        _, out, _ = self.run_instance()
        self.assertIn("HiveMem learned: something", out)


if __name__ == "__main__":
    unittest.main()
