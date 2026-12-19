"""import-sessions: the typed prompts of old transcripts as instincts. Every transcript here is invented."""
import datetime
import io
import json
import os
import shutil
import socket
import subprocess
import threading
import unittest
from unittest import mock

from support import TOKEN, HookTestCase, hi
from test_capture import FakeChild

ADMIN_TOKEN = "admin-token-value"
SID = "00000000-0000-4000-8000-000000000001"
SID2 = "00000000-0000-4000-8000-000000000002"
NOW = datetime.datetime.now(datetime.timezone.utc)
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

    def request(self, path, payload, env, breaker=None, rejected=None, probe=False, timeout=None):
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
        self.requests = []
        # The tests live below the real temporary directory, whose sessions are skipped.
        self.temp = os.path.join(self._tmp.name, "temp")
        self.patch("_temp_root", lambda env: self.temp)
        self.server = Server(self)
        self.patch("request", self.server.request)
        self.child = self.use_child()

    def patch(self, name, value):
        patcher = mock.patch.object(hi, name, value)
        patcher.start()
        self.addCleanup(patcher.stop)

    def env(self, **extra):
        return super().env(**dict({"HIVEMEM_ADMIN_TOKEN": ADMIN_TOKEN, "HIVEMEM_URL": "https://one.example.com"},
                                  **extra))

    def use_child(self, classify=classify, formulate=formulate, judge=None):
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
        return hi.chat_prompts(self.root, self.env(), ())[0]

    def texts(self):
        return [p["text"] for p in self.prompts()]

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
        counts = hi.chat_prompts(self.root, self.env(), ())[1]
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

    def test_the_real_temporary_directory_is_known(self):
        mock.patch.stopall()
        self.assertEqual(hi._temp_root({"TMPDIR": self._tmp.name}), os.path.realpath(self._tmp.name))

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
        self.write(self.user("always the oldest one", at=ago(days=9)), self.user("always the newest one", at=ago(days=1)))
        self.write(self.user("always the middle one", at=ago(days=5), session=SID2), session=SID2, project="-a")
        self.assertEqual(self.texts(), ["always the newest one", "always the middle one", "always the oldest one"])


if __name__ == "__main__":
    unittest.main()
