"""import-sessions: the typed prompts of old transcripts as instincts. Every transcript here is invented."""
import datetime
import io
import json
import os
import shutil
import socket
import subprocess
import sys
import threading
import time
import unittest
from unittest import mock

from support import TOKEN, HookTestCase, hi
from test_capture import FakeChild

import hivemem_instincts_import as imp

ADMIN_TOKEN = "admin-token-value"
SID = "00000000-0000-4000-8000-000000000001"
SID2 = "00000000-0000-4000-8000-000000000002"
NOW = datetime.datetime.now(datetime.timezone.utc)
NEW = {"relation": "new", "id": ""}
ORIGINAL_RUN_CHILD = hi.run_child
ORIGINAL_REQUEST, ORIGINAL_TEMP_ROOTS = hi.request, imp._temp_roots
SERVER_LIMIT = datetime.timedelta(days=14)


def uid(n):
    return "10000000-0000-4000-8000-%012d" % n


def rule_id(n):
    return "20000000-0000-4000-8000-%012d" % n


def ago(**delta):
    return (NOW - datetime.timedelta(**delta)).strftime("%Y-%m-%dT%H:%M:%S.000Z")


def typed_part(message):
    return message.split("<user_message>\n", 1)[1].rsplit("\n</user_message>", 1)[0]


def decide(kind="rule", content_from="user", action="Do the thing.", quote=""):
    return {"kind": kind, "rule_id": "", "trigger": "", "action": action, "why": "", "scope": "global",
            "content_from": content_from, "quote": quote}


def classify(message):
    """A prompt holding "always" or "never" states a rule; everything else is nothing."""
    text = typed_part(message)
    return decide() if "always" in text.lower() or "never" in text.lower() else decide("none", "", "")


def formulate(message, scope="global"):
    text = typed_part(message)
    return {"trigger": "When " + text[:60], "action": text[:100], "why": "", "scope": scope, "quote": text[:100]}


class Server:
    """Stands in for nearby, observe and the instincts tool: keeps the rules it is sent."""

    def __init__(self, case):
        self.case = case
        self.rules = {}
        self.off, self.retired = [], []
        self.sent = []
        self.stop_after = None  # observe fails from this many accepted ones on

    def request(self, path, payload, env, breaker=None, rejected=None, probe=False, timeout=None, connect=None):
        self.case.timeouts.add((timeout, connect))
        self.case.requests.append((path, payload, env.get("HIVEMEM_HOOK_TOKEN"), env.get("HIVEMEM_URL")))
        if path == "/mcp":
            status = payload["params"]["arguments"]["status"]
            rules = [{"id": i} for i in {"off": self.off, "retired": self.retired}[status]]
            return 200, {"jsonrpc": "2.0", "id": 1, "result": {"content": [{"type": "text",
                                                                            "text": json.dumps(rules)}]}}
        if path == "/hooks/instincts/nearby":
            return 200, {"items": list(self.rules.values())}
        if self.stop_after is not None and len(self.sent) >= self.stop_after:
            return 503, None
        self.sent.append(payload)
        if payload["relation"] == "same":
            ident, created = payload["instinct_id"], False
        else:
            ident, created = rule_id(len(self.rules) + 1), True
            self.add(ident, payload["trigger"], payload["action"], payload["scope"], payload.get("project_label"))
        return 200, {"accepted": True, "reason": None, "instinct_id": ident, "created": created,
                     "on": ident not in self.off + self.retired}

    def add(self, ident, trigger="When testing", action="Keep it short.", scope="global", label=None):
        self.rules[ident] = {"id": ident, "trigger": trigger, "action": action, "scope_kind": scope,
                             "project_label": label}


class SessionsCase(HookTestCase):
    def setUp(self):
        super().setUp()
        self.root = os.path.join(self._tmp.name, "projects")
        os.makedirs(self.root)
        self.repo = self.make_repo("demo", "git@example.com:team/demo.git")
        self.count = 0
        self.requests, self.timeouts = [], set()
        self.patch("IMPORT_RETRY_WAIT", 0)
        # The tests live below the real temporary directory, whose sessions are skipped.
        self.temp = os.path.join(self._tmp.name, "temp")
        self.patch("_temp_roots", lambda env: [self.temp])
        self.server = Server(self)
        self.patch("request", self.server.request)
        self.child = self.use_child()

    def patch(self, name, value):
        patcher = mock.patch.object(imp if hasattr(imp, name) else hi, name, value)
        patcher.start()
        self.addCleanup(patcher.stop)

    def env(self, **extra):
        return super().env(**dict({"HIVEMEM_ADMIN_TOKEN": ADMIN_TOKEN, "HIVEMEM_URL": "https://one.example.com"},
                                  **extra))

    def use_child(self, classify=classify, formulate=formulate, judge=NEW):
        child = FakeChild(classify=classify, formulate=formulate, judge=judge)
        self.patch("run_child", child)
        return child

    def user(self, text, at=None, uuid=None, session=SID, cwd=None, source="typed", **fields):
        self.count += 1
        entry = {"type": "user", "uuid": uuid or uid(self.count), "sessionId": session,
                 "timestamp": at or ago(hours=100 - self.count), "cwd": cwd or self.repo, "isSidechain": False,
                 "origin": {"kind": "human"}, "promptSource": source,
                 "message": {"role": "user", "content": text}}
        entry.update(fields)
        return {k: v for k, v in entry.items() if v is not None}

    def queued(self, text, at=None, uuid=None, session=SID, attachment=None, **fields):
        self.count += 1
        held = {"type": "queued_command", "commandMode": "prompt", "humanTurn": True, "origin": {"kind": "human"},
                "prompt": text}
        held.update(attachment or {})
        entry = {"type": "attachment", "uuid": uuid or uid(self.count), "sessionId": session, "cwd": self.repo,
                 "timestamp": at or ago(hours=100 - self.count), "isSidechain": False,
                 "attachment": {k: v for k, v in held.items() if v is not None}}
        entry.update(fields)
        return entry

    def said(self, *blocks, **fields):
        content = [{"type": "text", "text": b} if isinstance(b, str) else b for b in blocks]
        return dict({"type": "assistant", "uuid": "a", "sessionId": SID, "isSidechain": False,
                     "message": {"role": "assistant", "content": content}}, **fields)

    def opening(self, session=SID, **fields):
        """The first prompt of a session, which is never eligible."""
        return self.user("hello to this new session", session=session, at=ago(days=300), **fields)

    def write(self, *entries, session=SID, project="-demo", opening=True):
        directory = os.path.join(self.root, project)
        os.makedirs(directory, exist_ok=True)
        path = os.path.join(directory, session + ".jsonl")
        lines = [e if isinstance(e, str) else json.dumps(e, ensure_ascii=False) for e in entries]
        if opening:
            lines.insert(0, json.dumps(self.opening(session, uuid="opening-" + session)))
        with open(path, "w", encoding="utf-8") as f:
            f.write("\n".join(lines) + "\n")
        return path

    def prompts(self, **options):
        return imp.chat_prompts(self.root, self.env(), ())[0]

    def texts(self):
        return [p["text"] for p in self.prompts()]

    def run_all(self, *args, **options):
        """Reads and sends in one go."""
        return self.run_sessions("--unreviewed", *args, **options)

    def run_sessions(self, *args, env=None, root=True):
        out, err = io.StringIO(), io.StringIO()
        argv = ["import-sessions"] + (["--root", self.root] if root else []) + list(args)
        code = hi.main(argv, io.StringIO(""), out, env if env is not None else self.env(), stderr=err)
        return code, out.getvalue(), err.getvalue()

    def lines(self, out):
        return [json.loads(line) for line in out.splitlines() if line.startswith("{")]

    def record_path(self):
        return os.path.join(self.outbox_dir, "imported-chats.json")

    def record(self):
        with open(self.record_path(), encoding="utf-8") as f:
            return json.load(f)


class ParserTest(SessionsCase):
    def test_only_transcripts_at_the_top_of_a_project_directory_are_read(self):
        self.write(self.user("always keep the notes short"))
        self.write(self.user("always from a subagent folder", session=SID2), session=SID2,
                   project=os.path.join("-demo", SID))
        with open(os.path.join(self.root, "loose.jsonl"), "w") as f:
            f.write(json.dumps(self.user("always from the root itself")))
        outside = os.path.join(self._tmp.name, "elsewhere")
        os.makedirs(outside)
        with open(os.path.join(outside, "x.jsonl"), "w") as f:
            f.write(json.dumps(self.opening()) + "\n" + json.dumps(self.user("always from outside the root")))
        os.symlink(outside, os.path.join(self.root, "-linked"))
        os.symlink(os.path.join(outside, "x.jsonl"), os.path.join(self.root, "-demo", "y.jsonl"))
        os.mkfifo(os.path.join(self.root, "-demo", "pipe.jsonl"))
        self.assertEqual(self.texts(), ["always keep the notes short"])

    def test_malformed_lines_are_skipped(self):
        self.write("{broken", "", "[1, 2]", "null", '{"type": "user", "origin": 3, "message": 4}',
                   '{"type": "attachment", "attachment": []}',
                   self.user("always without a time", timestamp="yesterday"),
                   self.user("always without an id", uuid=7), self.user("always keep the notes short"))
        self.assertEqual(self.texts(), ["always keep the notes short"])

    def test_which_user_entries_count(self):
        good = [self.user("always one is typed"), self.user("always two is queued", source="queued"),
                self.user("always three is remote", source="sdk", clientPlatform="ios"),
                self.user([{"type": "text", "text": "always four"}, {"type": "image", "source": {}},
                           {"type": "text", "text": "in blocks"}])]
        bad = [self.user("always from claude -p", source="sdk"),
               self.user("always suggested", source="suggestion_accepted"),
               self.user("always from a peer", origin={"kind": "peer"}),
               self.user("always a notification", origin={"kind": "task-notification"}),
               self.user("always from the older format", origin=None),
               self.user("always meta text", isMeta=True), self.user("always a summary", isCompactSummary=True),
               self.user("always a side chain", isSidechain=True),
               self.user("always a tool result", toolUseResult={"stdout": "x"}),
               self.user([{"type": "tool_result", "content": "always output"}])]
        bad += [self.user("always flagged " + flag, **{flag: True})
                for flag in ("textNotTyped", "mayNotBeTyped", "hostSaysNotTyped", "fromConnector")]
        self.write(*(bad + good))
        self.assertEqual(sorted(self.texts()), ["always four\nin blocks", "always one is typed",
                                                "always three is remote", "always two is queued"])
        counts = imp.chat_prompts(self.root, self.env(), ())[1]
        self.assertEqual(counts["without origin"], 1)

    def test_which_queued_commands_count(self):
        good = [self.queued("always one while it works"),
                self.queued([{"type": "text", "text": "always two in blocks"}, {"type": "image"}]),
                self.queued("always three with the origin outside", attachment={"origin": None},
                            origin={"kind": "human"})]
        bad = [self.queued("always a task", attachment={"commandMode": "task-notification"}),
               self.queued("always no human turn", attachment={"humanTurn": None}),
               self.queued("always a peer", attachment={"origin": {"kind": "peer"}}),
               self.queued("always a notification", attachment={"origin": {"kind": "task-notification"}}),
               self.queued("always without any origin", attachment={"origin": None}),
               self.queued("always meta", attachment={"isMeta": True}),
               self.queued("always flagged inside", attachment={"textNotTyped": True}),
               self.queued("always flagged outside", fromConnector=True),
               self.queued("always side chain", isSidechain=True),
               self.queued("always another attachment", attachment={"type": "file"})]
        self.write(*(bad + good))
        self.assertEqual(sorted(p["text"] for p in self.prompts()),
                         ["always one while it works", "always three with the origin outside", "always two in blocks"])
        self.assertEqual({p["shape"] for p in self.prompts()}, {"queued_command"})

    def test_a_queued_command_that_became_a_user_entry_counts_once(self):
        self.write(self.queued("always keep the notes short", uuid=uid(70)),
                   self.user("always keep the notes short", uuid=uid(71), source="queued"))
        self.write(self.queued("always keep the notes short", uuid=uid(72), session=SID2), session=SID2)
        self.assertEqual(sorted((p["session"], p["uuid"]) for p in self.prompts()), [(SID, uid(71)), (SID2, uid(72))])

    def test_the_same_uuid_in_a_resumed_copy_counts_once(self):
        entry = self.user("always keep the notes short")
        self.write(entry)
        self.write(entry, self.user("always add a date to it", session=SID2), session=SID2)
        self.assertEqual(sorted(self.texts()), ["always add a date to it", "always keep the notes short"])

    def test_sessions_below_the_temporary_directory_are_skipped(self):
        self.write(self.user("always in a scratch session"), opening=False)
        self.write(self.opening(SID2, cwd=os.path.join(self.temp, "job")),
                   self.user("always in a temporary session", session=SID2), session=SID2, opening=False)
        self.write(self.opening("s3"), self.user("always moved to a scratch folder", session="s3",
                                                 cwd=os.path.join(self.temp, "x")), session="s3", opening=False)
        self.assertEqual(self.texts(), ["always moved to a scratch folder"])

    def test_the_temporary_directories_are_tmp_and_tmpdir(self):
        self.assertEqual(ORIGINAL_TEMP_ROOTS({"TMPDIR": self._tmp.name}),
                         [os.path.realpath("/tmp"), os.path.realpath(self._tmp.name)])
        self.assertEqual(ORIGINAL_TEMP_ROOTS({}), [os.path.realpath("/tmp")])

    def test_unusable_entries_are_skipped_and_counted(self):
        bad = [self.user("always in a bad folder", cwd="/work/\x00x"),
               self.user("always in a bad folder", cwd="/w/\ud800"),
               self.user("always with half a character \ud83d"), self.user("always with a \x00 in it"),
               self.user("always long ago", at="1970-01-01T00:00:00Z"),
               self.user("always out of range", at="0001-01-01T00:00:00Z"),
               self.user("always in the future", at="2999-01-01T00:00:00Z"), self.user("always no time", at="soon"),
               self.queued("always half a character \udc00")]
        lines = [json.dumps(entry) for entry in bad]
        self.write(*(lines + [json.dumps(self.said("half \ud83d")), json.dumps(self.user("always the good one"))]))
        prompts, counts = imp.chat_prompts(self.root, self.env(), ())
        self.assertEqual([p["text"] for p in prompts], ["always the good one"])
        self.assertEqual(counts["unusable"], len(bad))
        code, out, err = self.run_sessions("--dry-run")
        self.assertEqual((code, len(self.lines(out))), (0, 1), err)
        self.assertIn("unusable entries: 9", err)

    def test_a_model_answer_with_half_a_character_is_dropped(self):
        self.use_child(formulate=lambda m: dict(formulate(m), why="half \ud83d"))
        self.write(self.user("always write long notes"))
        code, out, _ = self.run_sessions("--unreviewed")
        self.assertEqual((code, self.server.sent), (0, []))
        self.assertIn("dropped: 1", out)

    def test_eligibility_is_that_of_live_capture(self):
        self.write(self.user("always first in the session"), self.user("ok"), self.user("too short"),
                   self.user("/clear always this"), self.user("<system-reminder>always x</system-reminder>"),
                   self.user("always second in the session"), opening=False)
        self.write(self.user("new rule: first is fine", session=SID2), session=SID2, opening=False)
        self.assertEqual(sorted((p["text"], p["marker"]) for p in self.prompts()),
                         [("always second in the session", False), ("new rule: first is fine", True)])

    def test_the_assistant_text_before_a_prompt_is_kept_scrubbed_and_cut(self):
        secret = "password=" + "9f8e7d6c5b4a3f2e"  # credential-shaped on purpose, built at run time
        self.write(self.said("An older text."), self.said("x" * 2000 + " the last text " + secret),
                   self.said({"type": "tool_use", "input": {"command": "TOOL INPUT"}}),
                   self.said("API Error: 500", isApiErrorMessage=True),
                   self.said("text of a subagent", isSidechain=True),
                   self.user([{"type": "tool_result", "content": "TOOL OUTPUT"}], origin=None, toolUseResult={"a": 1}),
                   self.user("always keep the notes short"))
        tail = self.prompts()[0]["tail"]
        self.assertEqual(len(tail), hi.TAIL_CHARS)
        self.assertTrue(tail.endswith("the last text " + hi.REDACTED), tail[-60:])

    def test_newest_first_over_all_files(self):
        self.write(self.user("always the oldest one", at=ago(days=9)),
                   self.user("always the newest one", at=ago(days=1)))
        self.write(self.user("always the middle one", at=ago(days=5), session=SID2), session=SID2, project="-a")
        self.assertEqual(self.texts(), ["always the newest one", "always the middle one", "always the oldest one"])


class VerdictTest(SessionsCase):
    """The classify and formulate step."""

    def test_the_classifier_sees_the_scrubbed_text_before_and_no_rules(self):
        self.write(self.said("I will now run the suite."), self.user("always run the short suite first"))
        self.assertEqual(self.run_sessions("--dry-run")[0], 0)
        self.assertEqual(self.child.messages(hi.CLASSIFY_SYSTEM), [
            "<active_rules>\n\n</active_rules>\n<assistant_previous_message>\nI will now run the suite.\n"
            "</assistant_previous_message>\n<user_message>\nalways run the short suite first\n</user_message>"])
        self.assertEqual({c["options"].get("trip_breaker") for c in self.child.calls}, {False})

    def test_tool_output_and_secrets_reach_no_model_and_no_output(self):
        secret = "api_key=" + "9f8e7d6c5b4a3f2e"  # credential-shaped on purpose, built at run time
        self.write(self.said("Fine.", {"type": "tool_use", "input": {"command": "TOOL INPUT"}}),
                   self.user([{"type": "tool_result", "content": "TOOL OUTPUT"}], origin=None),
                   self.user("always call it with %s and %s please" % (secret, ADMIN_TOKEN)),
                   self.user("always run the short suite first"))
        self.server.add(rule_id(90))
        self.use_child()
        code, out, err = self.run_all()
        self.assertEqual(code, 0, err)
        with open(self.record_path(), encoding="utf-8") as f:
            everything = json.dumps([c["message"] for c in hi.run_child.calls]) + json.dumps(
                [r[1] for r in self.requests]) + out + err + f.read()
        for text in ("9f8e7d6c5b4a3f2e", ADMIN_TOKEN, "TOOL INPUT", "TOOL OUTPUT"):
            self.assertNotIn(text, everything)
        self.assertEqual(len(self.server.sent), 1)

    def test_a_marked_prompt_skips_the_classifier_and_is_sent_without_the_marker(self):
        self.write(self.user("new rule: keep the notes short"))
        self.run_all()
        self.assertEqual(self.child.messages(hi.CLASSIFY_SYSTEM), [])
        self.assertIs(self.server.sent[0]["marker"], False)

    def test_a_doubt_with_a_replacement_is_a_rule_and_a_pure_one_is_reported(self):
        def classify(message):
            text = typed_part(message)
            return decide("doubt", action="Use tabs." if "instead" in text else "", quote=text)

        self.use_child(classify=classify)
        self.write(self.user("I do not want that any more", at="2026-01-02T12:00:00.000Z"),
                   self.user("use tabs instead of spaces please"))
        for args in (("--dry-run",), ()):
            with self.subTest(args=args):
                code, out, err = self.run_all(*args)
                self.assertEqual(code, 0, err)
                self.assertIn({"doubt": "I do not want that any more", "date": "2026-01-02", "project": "demo",
                               "uuid": uid(1)}, self.lines(out))
                self.assertIn("doubt without a rule: 1", out)
        self.assertEqual([b["quote"] for b in self.server.sent], ["use tabs instead of spaces please"])

    def test_words_that_only_endorse_the_assistant_are_dropped(self):
        self.use_child(classify=decide(content_from="assistant"))
        self.write(self.user("yes always do it like that"))
        code, out, _ = self.run_all()
        self.assertEqual((code, self.server.sent), (0, []))
        self.assertIn("dropped: 1", out)

    def test_a_quote_that_was_not_typed_is_dropped(self):
        self.use_child(formulate=lambda m: dict(formulate(m), quote="words nobody ever typed"))
        self.write(self.user("always run the short suite first"))
        _, out, _ = self.run_all()
        self.assertEqual(self.server.sent, [])
        self.assertIn("dropped: 1", out)

    def test_a_failing_model_is_asked_twice_then_the_run_stops_and_keeps_its_verdicts(self):
        self.write(self.user("always the older failing one"), self.user("always the newer one"))
        self.use_child(classify=lambda m: None if "failing" in m else classify(m))
        self.patch("CHAT_WORKERS", 1)
        code, out, err = self.run_all()
        self.assertEqual(code, 1)
        self.assertEqual(len([m for m in hi.run_child.messages(hi.CLASSIFY_SYSTEM) if "failing" in m]), 2)
        self.assertIn(uid(1), err)
        self.assertNotIn("/hooks/instincts/observe", {r[0] for r in self.requests},
                         "nothing older than an unread statement may be sent before it is read")
        child = self.use_child()
        self.assertEqual(self.run_all()[0], 0)
        self.assertEqual([typed_part(m) for m in child.messages(hi.CLASSIFY_SYSTEM)], ["always the older failing one"])
        self.assertEqual(len(self.server.sent), 2)

    def test_at_most_four_model_calls_run_at_once(self):
        lock, running, most = threading.Lock(), [0], [0]

        def slow(message):
            with lock:
                running[0] += 1
                most[0] = max(most[0], running[0])
            threading.Event().wait(0.02)
            with lock:
                running[0] -= 1
            return classify(message)

        self.use_child(classify=slow)
        self.write(*[self.user("always keep note number %d" % n) for n in range(12)])
        self.assertEqual(self.run_sessions("--dry-run")[0], 0)
        self.assertTrue(1 < most[0] <= 4, most[0])


class DryRunTest(SessionsCase):
    def test_a_dry_run_prints_the_rules_and_needs_no_server(self):
        self.write(self.user("always run the short suite first. " + "More of the story. " * 20, at=ago(days=2)),
                   self.user("just a question about things"))
        env = {k: v for k, v in self.env().items() if not k.endswith("_TOKEN") and k != "HIVEMEM_URL"}
        code, out, err = self.run_sessions("--dry-run", env=env)
        self.assertEqual(code, 0, err)
        self.assertEqual(self.requests, [])
        line, = self.lines(out)
        self.assertEqual({k: line[k] for k in ("uuid", "date", "project", "scope")},
                         {"uuid": uid(1), "date": ago(days=2)[:10], "project": "demo", "scope": "global"})
        self.assertEqual(set(line), {"uuid", "date", "project", "scope", "trigger", "action", "why", "quote"})
        self.assertNotIn("More of the story. " * 10, out + err)
        self.assertIn("no rule: 1", out)
        self.assertEqual(self.run_all(env=env)[0], 1)

    def test_the_real_run_after_it_makes_no_second_model_call(self):
        self.write(self.user("always run the short suite first"), self.user("just a question about things"),
                   self.user("I said never push on a Friday, with more words"))
        self.run_sessions("--dry-run")
        with open(self.record_path(), encoding="utf-8") as f:
            stored = f.read()
        self.assertEqual(os.stat(self.record_path()).st_mode & 0o777, 0o600)
        self.assertNotIn("just a question", stored)
        self.assertEqual(json.loads(stored)["servers"], {})
        child = self.use_child()
        code, out, _ = self.run_sessions()
        self.assertEqual((code, len(self.server.sent)), (0, 2))
        self.assertEqual({c["system"] for c in child.calls}, {hi.JUDGE_SYSTEM})
        self.assertEqual(self.record()["verdicts"], {})

    def test_another_model_makes_the_cached_verdicts_void(self):
        self.write(self.user("always run the short suite first"))
        self.run_sessions("--dry-run")
        child = self.use_child()
        self.run_sessions("--dry-run", env=self.env(HIVEMEM_INSTINCT_MODEL="other"))
        self.assertEqual(len(child.calls), 2)

    def test_a_cached_quote_is_checked_against_the_tokens_of_the_real_run(self):
        self.write(self.user("always send %s along" % ADMIN_TOKEN))
        self.run_sessions("--dry-run", env={k: v for k, v in self.env().items() if not k.endswith("_TOKEN")})
        code, out, err = self.run_all()
        self.assertEqual((code, self.server.sent), (0, []))
        self.assertNotIn(ADMIN_TOKEN, out + err)

    def test_excluded_prompts_are_left_out_and_then_finished(self):
        self.write(self.user("always run the short suite first"), self.user("never push on a Friday"))
        listing = os.path.join(self._tmp.name, "exclude.txt")
        with open(listing, "w") as f:
            f.write("# not this one\n\n%s\n" % uid(1))
        _, out, _ = self.run_sessions("--dry-run", "--exclude", listing)
        self.assertEqual([line["uuid"] for line in self.lines(out)], [uid(2)])
        _, out, _ = self.run_all("--exclude", listing)
        self.assertEqual([b["quote"] for b in self.server.sent], ["never push on a Friday"])
        self.assertIn("excluded: 1", out)
        child = self.use_child()
        self.run_all()
        self.assertEqual((child.calls, len(self.server.sent)), ([], 1))

    def test_an_exclude_file_that_names_no_prompt_stops_the_run(self):
        self.write(self.user("always run the short suite first"))
        listing = os.path.join(self._tmp.name, "exclude.txt")
        with open(listing, "w") as f:
            f.write("not-a-known-id\n")
        code, _, err = self.run_all("--exclude", listing)
        self.assertEqual((code, self.requests, self.child.calls), (2, [], []))
        self.assertIn("not-a-known-id", err)
        self.assertEqual(self.run_all("--exclude", listing + ".missing")[0], 2)


class SelectionTest(SessionsCase):
    def test_days_and_until_bound_the_time(self):
        self.write(self.user("always the oldest one", at=ago(days=9)),
                   self.user("always the middle one", at=ago(days=5)),
                   self.user("always the newest one", at=ago(days=1)))
        _, out, _ = self.run_sessions("--dry-run", "--days", "7", "--until", ago(days=3))
        self.assertEqual([line["quote"] for line in self.lines(out)], ["always the middle one"])

    def test_the_limit_caps_the_prompts_read_and_sends_nothing_older(self):
        self.write(*[self.user("always keep note number %d" % n, at=ago(days=n)) for n in (1, 2, 3)])
        code, out, _ = self.run_all("--limit", "2")
        self.assertEqual([b["quote"][-1] for b in self.server.sent], ["1", "2"])
        self.assertIn("1 prompts left", out)
        self.assertEqual(len(self.child.messages(hi.CLASSIFY_SYSTEM)), 2)

    def test_a_cached_verdict_never_overtakes_a_newer_unread_prompt(self):
        older = self.user("always the older one", at=ago(days=5))
        self.write(older)
        self.run_sessions("--dry-run")
        self.write(older, self.user("always the newer one", at=ago(days=2)),
                   self.user("always the newest one", at=ago(days=1)))
        self.run_all("--limit", "1")
        self.assertEqual([b["quote"] for b in self.server.sent], ["always the newest one"])

    def test_usage_errors(self):
        for args in (("--bogus",), ("--days", "x"), ("--days", "-1"), ("--limit",), ("--limit", "0"),
                     ("--until", "soon")):
            with self.subTest(args=args):
                code, _, err = self.run_all(*args)
                self.assertEqual(code, 2)
                self.assertIn(args[0], err)

    def test_an_unknown_format_says_so_and_fails(self):
        self.write(self.user("always from the older format", origin=None), self.said("Hello."),
                   self.user("always with another field", promptSource=None), opening=False)
        code, out, err = self.run_sessions("--dry-run")
        self.assertEqual(code, 1)
        self.assertIn("format", err)
        self.assertEqual(out, "")

    def test_chats_whose_entries_are_all_unusable_count_as_an_unknown_format(self):
        self.write(self.user("always write long notes", at="day 12"), opening=False)
        code, _, err = self.run_sessions("--dry-run")
        self.assertEqual(code, 1)
        self.assertIn("format", err)

    def test_a_missing_root_exits_zero(self):
        shutil.rmtree(self.root)
        code, out, _ = self.run_sessions("--dry-run")
        self.assertEqual(code, 0)
        self.assertIn("no transcripts", out)

    def test_the_default_root_follows_the_claude_config_directory(self):
        self.write(self.user("always run the short suite first"))
        os.makedirs(os.path.join(self._tmp.name, ".claude"))
        os.symlink(self.root, os.path.join(self._tmp.name, ".claude", "projects"))
        config = os.path.join(self._tmp.name, "config")
        os.makedirs(os.path.join(config, "projects"))
        _, out, _ = self.run_sessions("--dry-run", root=False)
        self.assertEqual(len(self.lines(out)), 1)
        code, _, err = self.run_sessions("--dry-run", root=False, env=self.env(CLAUDE_CONFIG_DIR=config))
        self.assertEqual(code, 1, err)


class SendTest(SessionsCase):
    def judge(self, relation, **options):
        return self.use_child(judge={"relation": relation, "id": "R01"}, **options)

    def test_the_observation(self):
        said = ago(days=2)
        self.write(self.user("always run the short suite first", at=said))
        code, out, err = self.run_all()
        self.assertEqual(code, 0, err)
        machine = socket.gethostname()
        body, = self.server.sent
        self.assertEqual(imp._chat_time(body.pop("observed_at")), imp._chat_time(said))
        self.assertEqual(body, {
            "kind": "support", "relation": "new", "marker": False, "source": "import", "scope": "global",
            "trigger": "When always run the short suite first", "action": "always run the short suite first", "why": "",
            "quote": "always run the short suite first", "machine": machine, "project_label": "demo",
            "project_key": hi.project_key(self.repo)[0],
            "session_id": "import:%s:chat/%s/%s" % (machine, SID, uid(1))})
        self.assertNotIn("source_ref", body)
        self.assertEqual({r[2] for r in self.requests}, {ADMIN_TOKEN})
        self.assertIn("imported: 1", out)

    def test_the_newest_statement_wins_over_an_older_opposite(self):
        def formulate_notes(message):
            return dict(formulate(message), trigger="When writing notes")

        self.judge("opposite", formulate=formulate_notes)
        self.write(self.user("always write long notes", at=ago(days=9)))
        self.write(self.user("never write long notes", at=ago(days=1), session=SID2), session=SID2, project="-z")
        code, out, _ = self.run_all()
        self.assertEqual(code, 0)
        self.assertEqual([b["quote"] for b in self.server.sent], ["never write long notes"])
        self.assertIn("contradicts: 1", out)
        line, = [text for text in out.splitlines() if "contradicts an existing rule" in text]
        self.assertIn("always write long notes", line)
        self.assertIn("never write long notes", line)
        self.assertNotIn("NEWER", out)

    def test_an_opposite_newer_than_the_imported_statement_is_pointed_out(self):
        older = self.user("always write long notes", at=ago(days=9))
        self.write(older)
        self.run_all()
        self.judge("opposite")
        self.write(older, self.user("never write long notes", at=ago(days=1)))
        _, out, _ = self.run_all()
        self.assertEqual(len(self.server.sent), 1)
        line, = [text for text in out.splitlines() if "NEWER statement not applied, change by hand" in text]
        self.assertIn("always write long notes", line)
        self.assertIn("never write long notes", line)

    def test_an_opposite_blocks_only_where_the_stored_rule_is_on_and_applies(self):
        cases = [("global", None, [], False), ("project", "demo", [], False), ("project", None, [], False),
                 ("project", "other", [], True), ("global", None, [rule_id(90)], True)]
        for n, (scope, label, off, sent) in enumerate(cases):
            with self.subTest(scope=scope, label=label, off=off):
                self.server.sent, self.server.rules, self.server.off = [], {}, off
                self.server.add(rule_id(90), scope=scope, label=label)
                self.judge("opposite")
                self.write(self.user("always write long notes"))
                self.run_all("--force")
                self.assertEqual([(b["relation"], b.get("instinct_id")) for b in self.server.sent],
                                 [("new", None)] if sent else [])

    def test_a_rule_switched_off_or_retired_is_not_supported_but_reported(self):
        for state in ("off", "retired"):
            with self.subTest(state=state):
                self.server.off, self.server.retired = [], []
                setattr(self.server, state, [rule_id(90)])
                self.server.add(rule_id(90))
                self.judge("same")
                self.write(self.user("always write long notes"))
                _, out, _ = self.run_all("--force")
                self.assertEqual(self.server.sent, [])
                self.assertIn("matches a switched-off or retired rule, not active", out)

    def test_an_observe_answer_that_is_not_on_is_reported_and_remembered(self):
        self.write(self.user("always write long notes", at=ago(days=1)),
                   self.user("always write long notes ok", at=ago(days=2)))
        self.judge("same")
        real = self.server.request

        def off(path, *args, **kw):
            status, data = real(path, *args, **kw)
            return status, dict(data, on=False) if path.endswith("observe") else data

        self.patch("request", off)
        _, out, _ = self.run_all()
        self.assertEqual(len(self.server.sent), 1)
        self.assertIn("not active: 2", out)

    def test_one_support_row_per_session_and_rule(self):
        self.write(*[self.user("always write long notes %d" % n, at=ago(days=n)) for n in (1, 2)])
        self.write(self.user("always write long notes 3", at=ago(days=3), session=SID2),
                   self.user("always write long notes 4", at=ago(days=4), session=SID2), session=SID2)
        self.judge("same")
        _, out, _ = self.run_all("--limit", "3")
        self.assertEqual([b["quote"][-1] for b in self.server.sent], ["1", "3"])
        self.assertIn("same chat: 1", out)
        self.run_all()  # number 4: the record remembers the session of number 3
        self.assertEqual(len(self.server.sent), 2)

    def test_a_project_rule_without_a_project_is_skipped_never_widened(self):
        plain = os.path.join(self._tmp.name, "plain-folder")
        os.makedirs(plain)
        self.use_child(formulate=lambda m: formulate(m, "project"))
        self.write(self.user("always write long notes", cwd=plain), self.user("never push on a Friday"))
        for args in (("--dry-run",), ()):
            _, out, _ = self.run_all(*args)
            skipped, = [line for line in self.lines(out) if "skipped" in line]
            self.assertEqual((skipped["project"], skipped["uuid"]), ("plain-folder", uid(1)))
            self.assertIn("project not found: 1", out)
        self.assertEqual([(b["scope"], b["project_label"]) for b in self.server.sent], [("project", "demo")])

    def test_old_statements_keep_their_order_behind_the_server_limit(self):
        days = (1, 12, 20, 100, 200)
        self.write(*[self.user("always keep note number %d" % n, at=ago(days=n)) for n in days])
        self.run_all("--limit", "4")
        later = hi.time.time() + 7200  # resumed two hours later
        with mock.patch.object(hi.time, "time", lambda: later):
            self.run_all()
        times = [imp._chat_time(b["observed_at"]) for b in self.server.sent]
        self.assertEqual(len(times), 5)
        self.assertEqual(times, sorted(times, reverse=True))
        self.assertEqual(len(set(times)), 5)
        self.assertEqual(times[1], imp._chat_time(ago(days=12)))
        self.assertGreater(times[-1], (NOW - SERVER_LIMIT).timestamp() + 3600)

    def test_a_stopped_run_resumes_without_sending_twice(self):
        self.write(*[self.user("always keep note number %d" % n, at=ago(days=n)) for n in (1, 2, 3)])
        self.server.stop_after = 1
        code, _, err = self.run_all()
        self.assertEqual(code, 1)
        self.assertIn("stopped", err)
        self.server.stop_after = None
        child = self.use_child()
        self.assertEqual(self.run_all()[0], 0)
        self.assertEqual([b["quote"][-1] for b in self.server.sent], ["1", "2", "3"])
        self.assertEqual(child.messages(hi.CLASSIFY_SYSTEM) + child.messages(hi.FORMULATE_SYSTEM), [])
        before = len(self.requests)
        self.assertEqual(self.run_all()[0], 0)
        self.assertEqual(len(self.requests), before)
        self.run_all("--force")
        self.assertEqual(len(self.server.sent), 6)

    def test_progress_goes_to_stderr_every_25_prompts(self):
        self.write(*[self.user("a question with number %d" % n) for n in range(60)])
        _, out, err = self.run_sessions("--dry-run")
        self.assertEqual([line for line in err.splitlines() if "25 of 60" in line or "50 of 60" in line],
                         ["read 25 of 60 prompts", "read 50 of 60 prompts"])
        self.assertNotIn(" of 60", out)

    def test_only_one_run_at_a_time(self):
        self.write(self.user("always write long notes"))
        os.makedirs(self.outbox_dir)
        with hi._locked(self.record_path() + ".lock", 0):
            code, _, err = self.run_all()
        self.assertEqual((code, self.child.calls), (1, []))
        self.assertIn("another", err)

    def test_an_unexpected_error_is_not_silent(self):
        self.write(self.user("always write long notes"))
        with mock.patch.object(hi, "_atomic_write", side_effect=OSError(28, "No space left on device")):
            code, _, err = self.run_all()
        self.assertEqual(code, 1)
        self.assertIn("stopped", err)


class FailureTest(SessionsCase):
    """The server, the judge or the user ends a run."""

    def failing(self, path, failures, status=0):
        real, left = self.server.request, [failures]

        def request(asked, *args, **kw):
            if asked == path and left[0]:
                left[0] -= 1
                return status, None
            return real(asked, *args, **kw)

        self.patch("request", request)

    def test_requests_wait_long_and_are_tried_twice(self):
        self.write(self.user("always write long notes"))
        for path in ("/mcp", "/hooks/instincts/nearby", "/hooks/instincts/observe"):
            for status in (0, 502):
                with self.subTest(path=path, status=status):
                    self.server.sent = []
                    self.failing(path, 1, status)
                    code, _, err = self.run_all("--force")
                    self.assertEqual((code, len(self.server.sent)), (0, 1), err)
                    self.failing(path, 2, status)
                    code, _, err = self.run_all("--force")
                    self.assertEqual(code, 1)
                    self.assertIn("server", err)
                    self.assertNotIn("model", err)
        self.assertEqual(self.timeouts, {(30.0, 10.0)})

    def test_a_refusal_is_not_tried_again(self):
        self.write(self.user("always write long notes"))
        self.failing("/hooks/instincts/observe", 1, 403)
        self.assertEqual(self.run_all()[0], 1)
        self.assertEqual(self.server.sent, [])

    def test_the_judge_is_asked_twice_and_its_failure_names_the_prompt(self):
        self.server.add(rule_id(90))
        answers = [None, NEW]
        self.use_child(judge=lambda m: answers.pop(0))
        self.write(self.user("always write long notes"))
        self.assertEqual(self.run_all()[0], 0)
        self.use_child(judge=None)
        code, _, err = self.run_all("--force")
        self.assertEqual(code, 1)
        self.assertIn("model", err)
        self.assertIn(uid(1), err)
        self.assertIn("--exclude", err)
        self.assertNotIn("server", err)
        self.assertEqual(len(hi.run_child.messages(hi.JUDGE_SYSTEM)), 2)

    def test_a_model_pause_of_the_hooks_does_not_stop_the_judge(self):
        self.server.add(rule_id(90))

        def judge(message):
            hi.Breaker(self.state_dir, hi.CHILD_BREAKER).trip()
            return NEW

        self.use_child(judge=judge)
        self.write(self.user("always write long notes"), self.user("always write short notes"))
        self.assertEqual(self.run_all()[0], 0)
        self.assertEqual(len(self.server.sent), 2)

    def test_an_interrupt_keeps_the_verdicts_and_ends_the_children(self):
        real_exchange = hi._exchange_with_child
        for error in (KeyboardInterrupt, MemoryError):
            with self.subTest(error=error):
                self.use_child()
                path = self.write(*[self.user("always keep note number %d" % n) for n in range(8)])
                bin_dir = os.path.join(self._tmp.name, "bin-" + error.__name__)
                os.makedirs(bin_dir)
                with open(os.path.join(bin_dir, "claude"), "w") as f:
                    f.write("#!/bin/sh\nexec sleep 30\n")
                os.chmod(os.path.join(bin_dir, "claude"), 0o700)
                self.patch("run_child", ORIGINAL_RUN_CHILD)
                started = threading.Event()

                def exchange(proc, data):
                    if len(hi._children) == imp.CHAT_WORKERS:
                        started.set()
                    return real_exchange(proc, data)

                self.patch("_exchange_with_child", exchange)

                def interrupted(*args, **kw):
                    self.assertTrue(started.wait(10))
                    raise error

                before = time.monotonic()
                with mock.patch("concurrent.futures.wait", interrupted):
                    code, _, err = self.run_sessions("--dry-run", env=self.env(
                        PATH=bin_dir + os.pathsep + os.environ["PATH"]))
                self.assertEqual(code, 1)
                self.assertIn("stopp", err)
                self.assertLess(time.monotonic() - before, 10)
                self.assertEqual(hi._children, set())
                self.assertTrue(os.path.exists(path))

    def test_calls_that_have_ended_before_an_interrupt_are_stored(self):
        self.write(*[self.user("always keep note number %d" % n) for n in range(4)])

        def interrupted(futures, **kw):
            for future in futures:
                future.result()
            raise KeyboardInterrupt

        with mock.patch("concurrent.futures.wait", interrupted):
            code, _, _ = self.run_sessions("--dry-run")
        self.assertEqual((code, len(self.record()["verdicts"])), (1, 4))

    def test_an_interrupted_judge_leaves_no_child(self):
        self.patch("run_child", ORIGINAL_RUN_CHILD)
        seen = []

        def exchange(proc, data):
            seen.append(proc)
            raise KeyboardInterrupt

        self.patch("_exchange_with_child", exchange)
        bin_dir = os.path.join(self._tmp.name, "bin")
        os.makedirs(bin_dir)
        os.symlink(shutil.which("cat"), os.path.join(bin_dir, "claude"))
        with self.assertRaises(KeyboardInterrupt):
            hi.run_child("s", "{}", "m", self.env(PATH=bin_dir + os.pathsep + os.environ["PATH"]))
        self.assertIsNotNone(seen[0].returncode)
        self.assertEqual(hi._children, set())


class AnyServerTest(SessionsCase):
    def test_each_server_has_its_own_record(self):
        self.write(self.user("always write long notes"))
        self.run_all()
        self.run_all(env=self.env(HIVEMEM_URL="https://ONE.example.com/"))
        self.assertEqual(len(self.server.sent), 1)
        self.run_all(env=self.env(HIVEMEM_URL="https://two.example.com"))
        self.assertEqual(len(self.server.sent), 2)
        self.assertNotIn("example.com", json.dumps(self.record()))

    def test_the_target_host_is_printed_before_the_first_request(self):
        self.write(self.user("always write long notes"))
        out = io.StringIO()
        real, seen = self.server.request, []

        def watched(*args, **kw):
            seen.append(out.getvalue())
            return real(*args, **kw)

        self.patch("request", watched)
        hi.main(["import-sessions", "--unreviewed", "--root", self.root], io.StringIO(""), out,
                self.env(HIVEMEM_URL="https://user:pw@one.example.com:8443/base"), stderr=io.StringIO())
        self.assertIn("one.example.com:8443", seen[0])
        self.assertNotIn("pw", out.getvalue())

    def test_a_server_without_the_feature_stops_the_run(self):
        self.write(self.user("always write long notes"))
        missing = {"jsonrpc": "2.0", "id": 1, "error": {"code": -32601, "message": "Tool not found"}}
        failed = {"jsonrpc": "2.0", "id": 1, "result": {"isError": True, "content": []}}
        for answer, said in (((200, missing), "hivemem.instincts.enabled"),
                             ((200, failed), "hivemem.instincts.enabled"),
                             ((404, None), "404"), ((401, None), "token rejected (401)"), ((0, None), "not available"),
                             ((200, None), "hivemem.instincts.enabled")):
            with self.subTest(answer=answer):
                self.patch("request", lambda *args, **kw: answer)
                code, _, err = self.run_all()
                self.assertEqual(code, 1)
                self.assertIn(said, err)
        self.assertEqual(self.child.calls, [], "the server is asked before an hour of model calls")


class WireTest(SessionsCase):
    def test_a_run_against_a_real_connection(self):
        self.patch("request", ORIGINAL_REQUEST)
        instance = self.start_instance()
        instance.routes["/mcp"] = (200, {"result": {"content": [{"type": "text", "text": "[]"}]}}, 0.3)
        instance.routes["/hooks/instincts/nearby"] = (200, {"items": []})
        instance.routes["/hooks/instincts/observe"] = (200, {"accepted": True, "instinct_id": rule_id(1), "on": True})
        self.write(self.user("always write long notes"))
        with mock.patch.object(hi, "TOTAL_TIMEOUT", 0.2):  # an import waits longer than a hook
            code, out, err = self.run_all(env=self.env(HIVEMEM_URL=instance.url))
        self.assertEqual(code, 0, err)
        self.assertEqual([r["path"] for r in instance.requests],
                         ["/mcp"] * 2 + ["/hooks/instincts/nearby"] + ["/mcp"] * 2
                         + ["/hooks/instincts/nearby", "/hooks/instincts/observe"])
        self.assertEqual({r["headers"]["Authorization"] for r in instance.requests}, {"Bearer " + ADMIN_TOKEN})


    def test_a_narrow_output_encoding_ends_no_run(self):
        self.write(self.user("new rule: caf\u00e9 notes stay \u2192 short", at=ago(days=3)))
        self.run_sessions("--dry-run")
        env = dict(self.env(), PATH=os.environ.get("PATH", ""), PYTHONIOENCODING="ascii", HIVEMEM_URL="")
        code = ("import sys; sys.path.insert(0, %r); import hivemem_instincts as hi, hivemem_instincts_import as imp; "
                "imp._temp_roots = lambda env: []; "
                "sys.argv[1:] = ['import-sessions', '--dry-run', '--root', %r]; hi._entry()"
                % (os.path.dirname(hi.__file__), self.root))
        proc = subprocess.run([sys.executable, "-c", code], env=env, capture_output=True, text=True, timeout=20)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertIn("\\u2192", proc.stdout)

    def test_the_script_runs_without_site(self):
        self.write(self.opening(cwd="/work/demo"), self.user("always write long notes", at=ago(days=3)), opening=False)
        env = dict(self.env(), PATH=os.environ.get("PATH", ""), TMPDIR=self.temp)
        proc = subprocess.run([sys.executable, "-S", hi.__file__, "import-sessions", "--dry-run", "--root", self.root,
                               "--until", ago(days=9)], env=env, capture_output=True, text=True, timeout=20)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertIn("rules: 0", proc.stdout)


class ReviewTest(SessionsCase):
    """A real run sends what a dry run has shown, and nothing else."""

    def test_only_rules_a_dry_run_has_shown_are_sent(self):
        seen = self.user("always write long notes")
        self.write(seen)
        code, out, _ = self.run_sessions()
        self.assertEqual((code, self.child.calls, self.server.sent), (0, [], []))
        self.assertIn("not reviewed: 1", out)
        self.run_sessions("--dry-run")
        self.write(seen, self.user("never push on a Friday"))  # typed during the review
        child = self.use_child()
        for args in ((), ("--limit", "5")):
            code, out, _ = self.run_sessions(*args)
            self.assertEqual((code, child.calls), (0, []))
            self.assertEqual([b["quote"] for b in self.server.sent], ["always write long notes"])
            self.assertIn("not reviewed: 1", out)
            self.assertIn("--dry-run", out)

    def test_verdicts_of_a_dry_run_that_stopped_before_printing_are_not_sent(self):
        self.write(self.user("always the older failing one"), self.user("always the newer one"))
        self.use_child(classify=lambda m: None if "failing" in m else classify(m))
        self.patch("CHAT_WORKERS", 1)
        code, out, _ = self.run_sessions("--dry-run")
        self.assertEqual((code, self.lines(out)), (1, []))
        _, out, _ = self.run_sessions()
        self.assertEqual(self.server.sent, [])
        self.assertIn("not reviewed: 2", out)

    def test_a_verdict_stored_without_a_mark_counts_as_shown(self):
        self.write(self.user("always write long notes"))
        self.run_sessions("--dry-run")
        self.assertNotIn("unseen", self.record()["verdicts"][uid(1)])

    def test_a_rule_left_out_of_the_dry_run_is_not_sent(self):
        self.write(self.user("always write long notes", at=ago(days=20)),
                   self.user("never push on a Friday", at=ago(days=1)))
        self.run_all("--limit", "1")
        self.run_sessions("--dry-run", "--days", "7")
        self.run_sessions()
        self.assertEqual([b["quote"] for b in self.server.sent], ["never push on a Friday"])

    def test_a_dry_run_without_a_server_says_what_it_cannot_know(self):
        self.write(self.user("always write long notes"))
        _, _, err = self.run_sessions("--dry-run", env=self.env(HIVEMEM_URL=""))
        self.assertIn("HIVEMEM_URL", err)
        _, _, err = self.run_sessions("--dry-run")
        self.assertNotIn("HIVEMEM_URL", err)

    def test_the_prompts_left_leave_out_finished_and_excluded_ones(self):
        entries = [self.user("always keep note number %d" % n, at=ago(days=n)) for n in (1, 2, 3, 4)]
        self.write(entries[2])
        self.run_all()
        self.write(*entries)
        listing = os.path.join(self._tmp.name, "exclude.txt")
        with open(listing, "w") as f:
            f.write(uid(4))
        _, out, _ = self.run_sessions("--dry-run", "--limit", "1", "--exclude", listing)
        self.assertIn("1 prompts left", out)

    def test_a_dropped_answer_is_named_without_its_text(self):
        self.use_child(formulate=lambda m: dict(formulate(m), quote="words nobody ever typed"))
        self.write(self.user("always write long notes", at="2026-01-02T12:00:00.000Z"))
        _, out, err = self.run_sessions("--dry-run")
        self.assertEqual(self.lines(out), [{"uuid": uid(1), "date": "2026-01-02", "project": "demo",
                                             "dropped": "quote"}])
        self.assertNotIn("long notes", out + err)


class HeldBackTest(SessionsCase):
    """Two candidates, inactive rules and reports that outlive a stop."""

    def judge_by(self, answers):
        """answers: (text of the new rule, text of a listed rule) -> relation; the first listed match counts."""
        def judge(message):
            listed, new = message.split("</existing_rules>")
            for line in listed.splitlines():
                for (mine, other), relation in answers.items():
                    if mine in new and other in line:
                        return {"relation": relation, "id": line[:3]}
            return NEW

        return self.use_child(judge=judge)

    def test_an_opposite_that_does_not_block_hides_no_blocking_one(self):
        for off, label in (([rule_id(90)], None), ([], "other")):
            with self.subTest(off=off, label=label):
                shutil.rmtree(self.outbox_dir, ignore_errors=True)
                self.server.off, self.server.rules, self.server.sent = off, {}, []
                self.server.add(rule_id(90), action="first stored", scope="project" if label else "global", label=label)
                self.server.add(rule_id(91), action="second stored")
                self.judge_by({("long notes", "first stored"): "opposite", ("long notes", "second stored"): "opposite"})
                self.write(self.user("always write long notes"))
                _, out, _ = self.run_all("--force")
                self.assertEqual(self.server.sent, [])
                self.assertIn("second stored", out)
                self.judge_by({("long notes", "first stored"): "opposite", ("long notes", "second stored"): "same"})
                self.run_all("--force")
                self.assertEqual([(b["relation"], b["instinct_id"]) for b in self.server.sent], [("same", rule_id(91))])

    def test_the_same_rule_of_another_project_hides_no_blocking_opposite(self):
        for second, sent in (("opposite", []), ("new", [("same", rule_id(90))]), ("same", [("same", rule_id(90))])):
            with self.subTest(second=second):
                shutil.rmtree(self.outbox_dir, ignore_errors=True)
                self.server.rules, self.server.sent = {}, []
                self.server.add(rule_id(90), action="first stored", scope="project", label="other")
                self.server.add(rule_id(91), action="second stored")
                self.judge_by({("long notes", "first stored"): "same", ("long notes", "second stored"): second})
                self.write(self.user("always write long notes"))
                _, out, _ = self.run_all()
                self.assertEqual([(b["relation"], b["instinct_id"]) for b in self.server.sent], sent)
                self.assertEqual("contradicts an existing rule" in out, not sent)
                self.assertEqual(len(hi.run_child.messages(hi.JUDGE_SYSTEM)), 2)

    def test_the_same_rule_of_this_project_is_judged_once(self):
        self.server.add(rule_id(90), scope="project", label="demo")
        self.server.add(rule_id(91))
        self.use_child(judge={"relation": "same", "id": "R01"})
        self.write(self.user("always write long notes"))
        self.run_all()
        self.assertEqual(len(hi.run_child.messages(hi.JUDGE_SYSTEM)), 1)
        self.assertEqual([b["instinct_id"] for b in self.server.sent], [rule_id(90)])

    def test_a_dry_run_keeps_the_reports_of_a_stopped_run(self):
        self.use_child(classify=lambda m: decide("doubt", action="", quote=typed_part(m))
                       if "not want" in m else classify(m))
        self.write(self.user("I do not want that any more", at=ago(days=1)),
                   self.user("never push on a Friday", at=ago(days=3)))
        self.server.stop_after = 0
        self.assertEqual(self.run_all()[0], 1)
        self.assertEqual(self.run_sessions("--dry-run")[0], 0)
        self.server.stop_after = None
        self.assertIn("I do not want that any more", self.run_sessions()[1])

    def test_an_exclusion_outlives_a_stop_at_the_server_check(self):
        self.write(self.user("always write long notes"), self.user("never push on a Friday"))
        self.run_sessions("--dry-run")
        listing = os.path.join(self._tmp.name, "exclude.txt")
        with open(listing, "w") as f:
            f.write(uid(1))
        real = self.server.request
        self.patch("request", lambda *args, **kw: (403, None))
        self.assertEqual(self.run_sessions("--exclude", listing)[0], 1)
        self.patch("request", real)
        self.assertEqual(self.run_sessions()[0], 0)
        self.assertEqual([b["quote"] for b in self.server.sent], ["never push on a Friday"])

    def test_an_older_opposite_of_a_newer_statement_of_an_inactive_rule_is_held_back(self):
        self.server.add(rule_id(90), action="stored and off")
        self.server.off = [rule_id(90)]
        self.judge_by({("long notes", "stored and off"): "same", ("short notes", "stored and off"): "opposite"})
        newer = self.user("always write long notes", at=ago(days=1))
        older = self.user("always write short notes", at=ago(days=2))
        self.write(newer, older)
        for limits in ((), ("--limit", "1")):  # in one run, and over two
            with self.subTest(limits=limits):
                shutil.rmtree(self.outbox_dir, ignore_errors=True)
                out = self.run_all(*limits)[1] + self.run_all()[1]
                self.assertEqual(self.server.sent, [])
                self.assertIn("older than a statement of a switched-off or retired rule", out)
                self.assertIn("contradicts: 1", out)
        self.write(newer, self.user("always write short notes now", at=ago(hours=3)))
        self.run_all()
        self.assertEqual([b["relation"] for b in self.server.sent], ["new"])

    def test_reports_before_a_stop_are_given_again_until_a_run_ends(self):
        def decide_doubt(message):
            text = typed_part(message)
            return decide("doubt", action="", quote=text) if "not want" in text else classify(message)

        self.server.add(rule_id(90), action="Keep notes short.")

        def judge(message):
            new = message.split("</existing_rules>")[1]
            return {"relation": "opposite" if "When always write long" in new else "new", "id": "R01"}

        self.use_child(classify=decide_doubt, judge=judge)
        self.write(self.user("I do not want that any more", at=ago(days=1)),
                   self.user("always write long notes", at=ago(days=2)),
                   self.user("never push on a Friday", at=ago(days=3)))
        self.server.stop_after = 0
        self.assertEqual(self.run_all()[0], 1)
        self.assertEqual(self.run_all()[0], 1)
        self.server.stop_after = None
        code, out, _ = self.run_all()
        self.assertEqual(code, 0)
        self.assertIn("earlier run", out)
        self.assertIn("I do not want that any more", out)
        self.assertIn("contradicts an existing rule", out)
        _, out, _ = self.run_all()
        self.assertNotIn("long notes", out)
        self.assertNotIn("long notes", json.dumps(self.record()))

    def test_a_project_not_found_or_a_refusal_is_tried_again_without_a_model_call(self):
        gone = os.path.join(self._tmp.name, "later")
        self.use_child(formulate=lambda m: formulate(m, "project"))
        self.write(self.user("always write long notes", cwd=gone))
        _, out, _ = self.run_all()
        self.assertIn("project not found: 1", out)
        self.make_repo("later", "git@example.com:team/later.git")
        shutil.rmtree(self.state_dir, ignore_errors=True)  # the hook's cache of project keys
        real = self.server.request

        def refuse(path, *args, **kw):
            if path.endswith("observe"):
                return 200, {"accepted": False, "reason": "invalid"}
            return real(path, *args, **kw)

        child = self.use_child()
        self.patch("request", refuse)
        _, out, _ = self.run_all()
        self.assertIn("refused: 1", out)
        self.patch("request", real)
        self.run_all()
        self.assertEqual([b["project_label"] for b in self.server.sent], ["later"])
        self.assertEqual(child.calls, [])

    def test_the_place_named_by_the_user_reaches_the_judge(self):
        self.server.add(rule_id(90))
        self.use_child(formulate=lambda m: dict(formulate(m), action="Write long notes in this project."), judge=NEW)
        self.write(self.user("always write long notes"), self.user("always write long notes in demo"))
        self.run_all()
        said = [m.split("<new_rule>")[1] for m in hi.run_child.messages(hi.JUDGE_SYSTEM)]
        self.assertEqual(["in this project" in text for text in said], [True, False])

    def test_the_record_is_saved_after_each_rule(self):
        self.write(*[self.user("always keep note number %d" % n, at=ago(days=n)) for n in (1, 2)])
        real, done = self.server.request, []

        def request(path, *args, **kw):
            if path.endswith("observe"):
                done.append([len(server["done"]) for server in self.record()["servers"].values()])
            return real(path, *args, **kw)

        self.patch("request", request)
        self.run_all()
        self.assertEqual(done, [[], [1]])


class TokenTest(SessionsCase):
    def test_line_ends_around_the_token_are_removed(self):
        self.write(self.user("always write long notes"))
        self.assertEqual(self.run_all(env=self.env(HIVEMEM_ADMIN_TOKEN=ADMIN_TOKEN + "\r\n"))[0], 0)
        self.assertEqual({r[2] for r in self.requests}, {ADMIN_TOKEN})

    def test_any_other_control_character_is_refused(self):
        self.write(self.user("always write long notes"))
        for token in ("a\nb", "a\x1bb", "a b", "a\u00e4"):
            with self.subTest(token=token):
                code, out, err = self.run_all(env=self.env(HIVEMEM_ADMIN_TOKEN=token))
                self.assertEqual((code, self.requests, self.child.calls), (1, [], []))
                self.assertIn("HIVEMEM_ADMIN_TOKEN", err)
                self.assertNotIn(token, out + err)

    def test_a_token_without_the_hook_right_stops_before_the_model(self):
        self.write(self.user("always write long notes"))
        real = self.server.request
        self.patch("request", lambda path, *args, **kw: (403, None) if path.endswith("nearby")
                   else real(path, *args, **kw))
        code, _, err = self.run_all()
        self.assertEqual((code, self.child.calls), (1, []))
        self.assertIn("token rejected (403)", err)

    def test_a_full_list_of_inactive_rules_is_pointed_out(self):
        self.write(self.user("always write long notes"))
        self.server.off = [rule_id(n) for n in range(100, 300)]
        _, _, err = self.run_all()
        self.assertIn("only 200 rules that are off", err)


class ProjectTest(SessionsCase):
    def test_a_directory_that_is_gone_belongs_to_the_repository_above_it(self):
        key = hi.project_key(self.repo)
        self.assertEqual(imp._chat_project(os.path.join(self.repo, "gone", "deeper"), self.env(), None), key)
        self.assertEqual(imp._chat_project(self.repo, self.env(), None), key)
        self.assertEqual(imp._chat_project(os.path.join(self._tmp.name, "gone"), self.env(), None), (None, None))
        self.assertEqual(imp._chat_project(None, self.env(), None), (None, None))

    def test_a_home_directory_under_git_claims_no_vanished_project(self):
        subprocess.run(["git", "init", "-q", self._tmp.name], check=True)
        os.makedirs(os.path.join(self._tmp.name, "work"))
        for gone in (("gone",), ("work", "gone")):
            self.assertEqual(imp._chat_project(os.path.join(self._tmp.name, *gone), self.env(), None), (None, None))


if __name__ == "__main__":
    unittest.main()
