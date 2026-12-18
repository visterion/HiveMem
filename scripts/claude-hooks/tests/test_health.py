import json
import os
import threading
import unittest
from unittest import mock

from support import HookTestCase, hi
from test_capture import PROMPT, SID, FakeChild

DATE_RE = r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d$"


class HealthTest(HookTestCase):
    def setUp(self):
        super().setUp()
        self.health = hi.Health(self.state_dir)

    def test_a_fresh_snapshot_has_the_defaults(self):
        self.assertEqual(self.health.snapshot(), {
            "consecutive_failures": 0, "failing_since": None, "last_ok_at": None, "last_error": None,
            "eligible_since_ok": 0,
            "today": {"prompts_seen": 0, "classified": 0, "rules": 0, "doubts": 0, "dropped": 0, "failed": 0}})

    def test_bump_counts_reasons_into_their_totals(self):
        self.health.bump("prompts_seen")
        self.health.bump("dropped_quote")
        self.health.bump("dropped_quote")
        self.health.bump("dropped_assistant")
        today = self.health.snapshot()["today"]
        self.assertEqual((today["prompts_seen"], today["dropped"]), (1, 3))
        self.assertEqual(self.health.reasons(), {"dropped_quote": 2, "dropped_assistant": 1})

    def test_child_failures_and_success(self):
        self.health.bump("eligible")
        self.health.child_failed("child_exit")
        self.health.bump("eligible")
        self.health.child_failed("child_timeout")
        snapshot = self.health.snapshot()
        self.assertEqual((snapshot["consecutive_failures"], snapshot["last_error"], snapshot["eligible_since_ok"],
                          snapshot["today"]["failed"]), (2, "child_timeout", 2, 2))
        self.assertRegex(snapshot["failing_since"], DATE_RE)
        first_failure = snapshot["failing_since"]
        self.health.child_failed("no_output")
        self.assertEqual(self.health.snapshot()["failing_since"], first_failure)
        self.assertEqual(self.health.reasons(), {"failed_child": 3})
        self.health.child_ok()
        snapshot = self.health.snapshot()
        self.assertEqual((snapshot["consecutive_failures"], snapshot["failing_since"], snapshot["last_error"],
                          snapshot["eligible_since_ok"], snapshot["today"]["classified"]), (0, None, None, 0, 1))
        self.assertRegex(snapshot["last_ok_at"], DATE_RE)

    def test_today_resets_when_the_date_changes(self):
        self.health.bump("prompts_seen")
        self.health.child_failed("child_exit")
        path = os.path.join(self.state_dir, "health.json")
        with open(path) as f:
            raw = json.load(f)
        raw["today"]["date"] = "2000-01-01"
        with open(path, "w") as f:
            json.dump(raw, f)
        self.assertEqual(self.health.snapshot()["today"]["prompts_seen"], 0)
        self.assertEqual(self.health.reasons(), {})
        self.health.bump("prompts_seen")
        snapshot = self.health.snapshot()
        self.assertEqual((snapshot["today"]["prompts_seen"], snapshot["today"]["failed"]), (1, 0))
        self.assertEqual(snapshot["consecutive_failures"], 1)

    def test_a_corrupt_file_is_replaced(self):
        os.makedirs(self.state_dir)
        with open(os.path.join(self.state_dir, "health.json"), "w") as f:
            f.write("{not json")
        self.health.bump("prompts_seen")
        self.assertEqual(self.health.snapshot()["today"]["prompts_seen"], 1)

    def test_concurrent_bumps_lose_nothing(self):
        def work():
            for _ in range(25):
                hi.Health(self.state_dir).bump("prompts_seen")

        threads = [threading.Thread(target=work) for _ in range(4)]
        for t in threads:
            t.start()
        for t in threads:
            t.join(20)
        self.assertEqual(self.health.snapshot()["today"]["prompts_seen"], 100)

    def test_status_prints_the_counters(self):
        self.health.bump("prompts_seen")
        self.health.bump("dropped_quote")
        self.health.child_failed("child_missing")
        hi.Outbox(self.outbox_dir).put({"kind": "doubt", "doubted_id": "x"})
        code, out = self.run_hook("status", None, raw_stdin="")
        self.assertEqual(code, 0)
        printed = json.loads(out)
        self.assertEqual(printed["health"], self.health.snapshot())
        self.assertEqual(printed["health"]["last_error"], "child_missing")
        self.assertEqual(printed["reasons"], {"dropped_quote": 1, "failed_child": 1})
        self.assertEqual(printed["outbox"], 1)

    def test_status_prints_the_project_of_the_working_directory(self):
        repo = self.make_repo("proj", "git@example.com:team/gadget.git")
        with mock.patch.object(hi.os, "getcwd", return_value=repo):
            _, out = self.run_hook("status", None, raw_stdin="")
        printed = json.loads(out)
        self.assertEqual((printed["project_key"], printed["project_label"]), hi.project_key(repo))
        self.assertEqual(printed["project_label"], "gadget")
        with mock.patch.object(hi.os, "getcwd", return_value=self._tmp.name):
            _, out = self.run_hook("status", None, raw_stdin="")
        printed = json.loads(out)
        self.assertEqual((printed["project_key"], printed["project_label"]), (None, None))

    def test_status_works_without_a_server_configuration(self):
        env = {"HIVEMEM_INSTINCT_STATE_DIR": self.state_dir, "HIVEMEM_INSTINCT_OUTBOX_DIR": self.outbox_dir,
               "HOME": self._tmp.name}
        code, out = self.run_hook("status", None, env=env, raw_stdin="")
        self.assertEqual(json.loads(out)["outbox"], 0)

    def test_five_failed_children_are_reported_in_the_digest(self):
        instance = self.start_instance()
        instance.routes["/hooks/instincts/digest"] = (200, {"hookSpecificOutput": {"additionalContext": ""}})
        hi.State(self.state_dir).save(SID, dict(hi.State(self.state_dir).load(SID), prompt_seq=1))
        with mock.patch.object(hi, "run_child", FakeChild(classify=None)):
            for _ in range(5):
                self.run_hook("capture", {"session_id": SID, "prompt": PROMPT, "cwd": self._tmp.name})
        self.run_hook("session-start", {"session_id": SID, "cwd": self._tmp.name, "source": "startup"})
        health = instance.requests[-1]["body"]["health"]
        self.assertEqual(health["consecutive_failures"], 5)
        self.assertEqual(health["last_error"], "no_output")
        self.assertEqual(health["eligible_since_ok"], 5)
        self.assertEqual(health["today"], {"prompts_seen": 5, "classified": 0, "rules": 0, "doubts": 0,
                                           "dropped": 0, "failed": 5})
        self.assertRegex(health["failing_since"], DATE_RE)
        self.assertIsNone(health["last_ok_at"])


if __name__ == "__main__":
    unittest.main()
