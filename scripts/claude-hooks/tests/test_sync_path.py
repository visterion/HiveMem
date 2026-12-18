import io
import json
import os
import socket
import stat
import time
import unittest

from support import HookTestCase, hi

SID = "session-one"
RULE = {"id": "00000000-0000-0000-0000-000000000001", "trigger": "when asked to x", "action": "do y"}
ANSWER = {"hookSpecificOutput": {"hookEventName": "UserPromptSubmit", "additionalContext": "<ctx>"},
          "citedSources": [{"id": "c1"}], "systemMessage": "note", "sessionRules": [RULE]}
DIGEST = {"hookSpecificOutput": {"hookEventName": "SessionStart", "additionalContext": "<digest>"},
          "sessionRules": [RULE]}


class SyncPathTest(HookTestCase):
    def prompt_input(self, **fields):
        return dict({"hook_event_name": "UserPromptSubmit", "session_id": SID, "cwd": self._tmp.name,
                     "prompt": "hello there"}, **fields)

    def test_context_prints_the_server_answer_and_stores_session_rules(self):
        self.start_instance().routes["/hooks/context"] = (200, ANSWER)
        code, out = self.run_hook("context", self.prompt_input())
        self.assertEqual(code, 0)
        self.assertEqual(json.loads(out), {"hookSpecificOutput": ANSWER["hookSpecificOutput"], "systemMessage": "note"})
        self.assertEqual(hi.State(self.state_dir).load(SID)["rules"], [RULE])

    def test_context_does_not_change_the_prompt_counter(self):
        self.start_instance().routes["/hooks/context"] = (200, ANSWER)
        state = hi.State(self.state_dir)
        state.save(SID, dict(state.load(SID), prompt_seq=7))
        self.run_hook("context", self.prompt_input())
        self.assertEqual(state.load(SID)["prompt_seq"], 7)

    def test_context_omits_an_empty_system_message(self):
        answer = dict(ANSWER, systemMessage="")
        self.start_instance().routes["/hooks/context"] = (200, answer)
        _, out = self.run_hook("context", self.prompt_input())
        self.assertEqual(json.loads(out), {"hookSpecificOutput": ANSWER["hookSpecificOutput"]})

    def test_context_prints_nothing_when_there_is_nothing_to_say(self):
        empty = {"hookSpecificOutput": {"hookEventName": "UserPromptSubmit", "additionalContext": ""},
                 "citedSources": []}
        self.start_instance().routes["/hooks/context"] = (200, empty)
        self.assertEqual(self.run_hook("context", self.prompt_input()), (0, ""))

    def test_a_system_message_alone_is_printed(self):
        answer = {"hookSpecificOutput": {"hookEventName": "UserPromptSubmit", "additionalContext": ""},
                  "systemMessage": "heads up"}
        self.start_instance().routes["/hooks/context"] = (200, answer)
        _, out = self.run_hook("context", self.prompt_input())
        self.assertEqual(json.loads(out)["systemMessage"], "heads up")

    def test_context_sends_project_key_and_context_params(self):
        instance = self.start_instance()
        instance.routes["/hooks/context"] = (200, ANSWER)
        repo = self.make_repo("proj", "git@example.com:owner/repo.git")
        env = self.env(HIVEMEM_HOOK_CONTEXT_PARAMS="threshold=0.50&maxCells=3")
        self.run_hook("context", self.prompt_input(cwd=repo, transcript_path="/t.jsonl"), env)
        sent = instance.requests[0]
        self.assertEqual(sent["path"], "/hooks/context?threshold=0.50&maxCells=3")
        self.assertRegex(sent["body"]["project_key"], r"^[0-9a-f]{16}$")
        self.assertEqual(sent["body"]["project_label"], "repo")
        self.assertEqual(sent["body"]["prompt"], "hello there")
        self.assertEqual(sent["body"]["session_id"], SID)
        self.assertEqual(sent["body"]["transcript_path"], "/t.jsonl")

    def test_context_without_a_project_omits_the_key(self):
        instance = self.start_instance()
        instance.routes["/hooks/context"] = (200, ANSWER)
        self.run_hook("context", self.prompt_input(cwd=self._tmp.name))
        self.assertNotIn("project_key", instance.requests[0]["body"])
        self.assertNotIn("project_label", instance.requests[0]["body"])
        self.assertEqual(instance.requests[0]["path"], "/hooks/context")

    def test_session_start_says_when_the_token_is_rejected(self):
        for status in (401, 403):
            with self.subTest(status=status):
                self.start_instance().routes["/hooks/instincts/digest"] = (status, {"error": "no"})
                code, out = self.run_hook("session-start", {"session_id": SID, "cwd": self._tmp.name})
                self.assertEqual(code, 0)
                self.assertEqual(json.loads(out), {"systemMessage": "HiveMem: hook token rejected (%d) \u2014 "
                                                   "context and instincts are off on this machine" % status})
                self.assertEqual(out.count("\n"), 1)

    def test_session_start_stays_silent_on_other_errors(self):
        for status in (400, 404, 500):
            with self.subTest(status=status):
                self.start_instance().routes["/hooks/instincts/digest"] = (status, {"error": "no"})
                self.assertEqual(self.run_hook("session-start", {"session_id": SID, "cwd": self._tmp.name}), (0, ""))

    def test_context_stays_silent_when_the_token_is_rejected(self):
        for status in (401, 403):
            with self.subTest(status=status):
                self.start_instance().routes["/hooks/context"] = (status, {"error": "no"})
                self.assertEqual(self.run_hook("context", self.prompt_input()), (0, ""))

    def test_session_start_posts_digest_with_health_counters(self):
        instance = self.start_instance()
        instance.routes["/hooks/instincts/digest"] = (200, DIGEST)
        os.makedirs(self.state_dir)
        with open(os.path.join(self.state_dir, "health.json"), "w") as f:
            json.dump({"consecutive_failures": 3, "failing_since": "2026-12-17T10:00:00+01:00",
                       "last_ok_at": None, "last_error": "child_timeout", "eligible_since_ok": 9,
                       "today": {"date": time.strftime("%Y-%m-%d"), "prompts_seen": 5, "failed": 2}}, f)
        code, out = self.run_hook("session-start", {"session_id": SID, "cwd": self._tmp.name, "source": "startup"})
        self.assertEqual(code, 0)
        self.assertEqual(json.loads(out), {"hookSpecificOutput": DIGEST["hookSpecificOutput"]})
        sent = instance.requests[0]
        self.assertEqual(sent["path"], "/hooks/instincts/digest")
        body = sent["body"]
        self.assertEqual((body["session_id"], body["source"], body["machine"]), (SID, "startup", socket.gethostname()))
        self.assertEqual(body["health"], {
            "consecutive_failures": 3, "failing_since": "2026-12-17T10:00:00+01:00", "last_ok_at": None,
            "last_error": "child_timeout", "eligible_since_ok": 9,
            "today": {"prompts_seen": 5, "classified": 0, "rules": 0, "doubts": 0, "dropped": 0, "failed": 2}})
        self.assertEqual(hi.State(self.state_dir).load(SID)["rules"], [RULE])

    def test_session_start_health_defaults_and_day_rollover(self):
        snapshot = hi.health_snapshot(self.state_dir)
        self.assertEqual(snapshot["consecutive_failures"], 0)
        self.assertIsNone(snapshot["failing_since"])
        self.assertEqual(snapshot["today"], {k: 0 for k in hi.TODAY_KEYS})
        os.makedirs(self.state_dir)
        with open(os.path.join(self.state_dir, "health.json"), "w") as f:
            json.dump({"last_error": "bogus", "today": {"date": "1999-01-01", "failed": 4}}, f)
        snapshot = hi.health_snapshot(self.state_dir)
        self.assertIsNone(snapshot["last_error"])
        self.assertEqual(snapshot["today"]["failed"], 0)

    def test_session_start_sweeps_old_state_files(self):
        self.start_instance().routes["/hooks/instincts/digest"] = (200, DIGEST)
        state = hi.State(self.state_dir)
        state.save("ancient", {})
        past = time.time() - 49 * 3600
        os.utime(os.path.join(self.state_dir, "session-ancient.json"), (past, past))
        self.run_hook("session-start", {"session_id": SID})
        self.assertFalse(os.path.exists(os.path.join(self.state_dir, "session-ancient.json")))

    def test_session_start_sweeps_even_when_the_server_is_down(self):
        self.start_instance().default = (500, {})
        hi.State(self.state_dir).save("ancient", {})
        past = time.time() - 49 * 3600
        os.utime(os.path.join(self.state_dir, "session-ancient.json"), (past, past))
        self.assertEqual(self.run_hook("session-start", {"session_id": SID}), (0, ""))
        self.assertFalse(os.path.exists(os.path.join(self.state_dir, "session-ancient.json")))

    def test_every_subcommand_exits_0_with_empty_stdout_on_failures(self):
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            refused = "http://127.0.0.1:%d" % s.getsockname()[1]
        hi.TOTAL_TIMEOUT, saved = 0.3, hi.TOTAL_TIMEOUT
        self.addCleanup(setattr, hi, "TOTAL_TIMEOUT", saved)
        cases = {
            "refused": (None, refused),
            "timeout": ((200, ANSWER, 1.0), None),
            "invalid json": ((200, b"{not json"), None),
            "json array": ((200, b"[1]"), None),
            "401": ((401, {"error": "no"}), None),
            "404": ((404, {}), None),
            "405": ((405, {}), None),
            "500": ((500, {}), None),
        }
        instance = self.start_instance()
        for name, (route, url) in cases.items():
            for command in ("context", "session-start"):
                if (name, command) == ("401", "session-start"):
                    continue  # the one deliberate message: test_session_start_says_when_the_token_is_rejected
                with self.subTest(case=name, command=command):
                    if route is not None:
                        instance.default = route
                    env = self.env(HIVEMEM_URL=url or instance.url,
                                   HIVEMEM_INSTINCT_STATE_DIR=os.path.join(self._tmp.name, "s-" + name.replace(" ", "")))
                    self.assertEqual(self.run_hook(command, self.prompt_input(), env), (0, ""))

    def test_stop_interrupt_and_session_end_never_print(self):
        for command in ("stop", "interrupt", "session-end"):
            self.assertEqual(self.run_hook(command, {"session_id": SID, "last_assistant_message": "hi"}), (0, ""))

    def test_child_guard(self):
        instance = self.start_instance()
        env = self.env(HIVEMEM_INSTINCT_CHILD="1")
        for command in ("context", "session-start", "stop", "interrupt", "session-end"):
            self.assertEqual(self.run_hook(command, self.prompt_input(), env), (0, ""))
        self.assertEqual(instance.requests, [])
        self.assertFalse(os.path.exists(self.state_dir))

    def test_agent_id_in_input(self):
        instance = self.start_instance()
        for command in ("context", "session-start", "stop"):
            self.assertEqual(self.run_hook(command, self.prompt_input(agent_id="agent-1")), (0, ""))
        self.assertEqual(instance.requests, [])
        self.assertFalse(os.path.exists(self.state_dir))

    def test_missing_session_id_or_unknown_event(self):
        instance = self.start_instance()
        self.assertEqual(self.run_hook("context", {"prompt": "x"}), (0, ""))
        self.assertEqual(self.run_hook("context", {"session_id": "", "prompt": "x"}), (0, ""))
        self.assertEqual(self.run_hook("context", {"session_id": 5}), (0, ""))
        self.assertEqual(self.run_hook("bogus", self.prompt_input()), (0, ""))
        self.assertEqual(hi.main([], io.StringIO("{}"), io.StringIO(), self.env()), 0)
        self.assertEqual(instance.requests, [])

    def test_empty_or_unparsable_stdin(self):
        instance = self.start_instance()
        for raw in ("", "   ", "{broken", "null", "[1]", '"text"'):
            self.assertEqual(self.run_hook("context", None, raw_stdin=raw), (0, ""))
        self.assertEqual(instance.requests, [])

    def test_missing_configuration_does_nothing(self):
        instance = self.start_instance()
        for drop in ("HIVEMEM_URL", "HIVEMEM_HOOK_TOKEN"):
            env = self.env()
            del env[drop]
            self.assertEqual(self.run_hook("context", self.prompt_input(), env), (0, ""))
        self.assertEqual(self.run_hook("context", self.prompt_input(), {}), (0, ""))
        self.assertEqual(instance.requests, [])

    def test_open_breaker_keeps_the_sync_commands_off_the_network(self):
        instance = self.start_instance()
        instance.default = (500, {})
        self.run_hook("context", self.prompt_input())
        self.run_hook("context", self.prompt_input())
        self.run_hook("session-start", self.prompt_input())
        self.assertEqual(len(instance.requests), 1)

    def test_unwritable_state_dir_still_answers(self):
        self.start_instance().routes["/hooks/context"] = (200, ANSWER)
        blocker = os.path.join(self._tmp.name, "blocker")
        open(blocker, "w").close()
        env = self.env(HIVEMEM_INSTINCT_STATE_DIR=os.path.join(blocker, "state"))
        code, out = self.run_hook("context", self.prompt_input(), env)
        self.assertEqual(code, 0)
        self.assertEqual(json.loads(out)["hookSpecificOutput"]["additionalContext"], "<ctx>")

    @unittest.skipIf(os.geteuid() == 0, "root ignores directory permissions")
    def test_read_only_state_dir_still_answers(self):
        self.start_instance().routes["/hooks/context"] = (200, ANSWER)
        os.makedirs(self.state_dir)
        os.chmod(self.state_dir, stat.S_IRUSR | stat.S_IXUSR)
        self.addCleanup(os.chmod, self.state_dir, stat.S_IRWXU)
        code, out = self.run_hook("context", self.prompt_input())
        self.assertEqual(code, 0)
        self.assertIn("<ctx>", out)

    def test_corrupted_state_file_is_replaced(self):
        self.start_instance().routes["/hooks/context"] = (200, ANSWER)
        os.makedirs(self.state_dir)
        path = hi.State(self.state_dir)._path(SID)
        with open(path, "w") as f:
            f.write("\x00garbage{")
        code, out = self.run_hook("context", self.prompt_input())
        self.assertEqual(code, 0)
        self.assertIn("<ctx>", out)
        with open(path) as f:
            self.assertEqual(json.load(f)["rules"], [RULE])

    def test_a_url_prefix_is_kept(self):
        instance = self.start_instance()
        instance.routes["/base/hooks/context"] = (200, ANSWER)
        env = self.env(HIVEMEM_URL=instance.url + "/base/")
        _, out = self.run_hook("context", self.prompt_input(), env)
        self.assertIn("<ctx>", out)


if __name__ == "__main__":
    unittest.main()
