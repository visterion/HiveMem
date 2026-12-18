import json
import os
import subprocess
import sys
import time
import unittest
from unittest import mock

from support import hi
from test_capture import ACCEPTED, ITEMS, QUOTE, SID, UUID2, CaptureCase, FakeChild, classified

SAME_R02 = {"relation": "same", "id": "R02"}
SCRIPT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "hivemem_instincts.py")


def doubt_entry(n):
    return {"kind": "doubt", "doubted_id": "00000000-0000-0000-0000-%012d" % n, "rule": None, "marker": False,
            "quote": "quote %d" % n, "session_id": SID, "machine": "box", "observed_at": "2026-12-01T10:00:00+01:00"}


class OutboxTest(CaptureCase):
    def setUp(self):
        super().setUp()
        self.outbox = hi.Outbox(self.outbox_dir, drop=self.health.bump)

    def capture_rule(self, judge=None):
        self.seed(prompt_seq=1)
        child = FakeChild(classify=classified(), judge=judge or {"relation": "new", "id": ""})
        with mock.patch.object(hi, "run_child", child):
            self.assertEqual(self.capture(), (0, ""))

    def flush(self, judge=SAME_R02, env=None):
        with mock.patch.object(hi, "run_child", FakeChild(judge=judge)) as child:
            self.assertEqual(self.run_hook("flush", None, env=env, raw_stdin=""), (0, ""))
        return child

    # -- what is kept ------------------------------------------------------------------------

    def test_connect_failure_keeps_the_distilled_observation(self):
        env = dict(self.env(), HIVEMEM_URL="http://127.0.0.1:9")
        self.seed(prompt_seq=1)
        with mock.patch.object(hi, "run_child", FakeChild(classify=classified(), judge={"relation": "new", "id": ""})):
            self.capture(env=env)
        entries = self.outbox.entries()
        self.assertEqual(len(entries), 1)
        entry = entries[0]
        self.assertEqual(entry["kind"], "rule")
        self.assertEqual(entry["rule"], {"trigger": "When committing code",
                                         "action": "Run the formatter before every commit.", "why": "",
                                         "scope": "global"})
        self.assertEqual((entry["quote"], entry["session_id"], entry["marker"]), (QUOTE, SID, False))
        self.assertNotIn("relation", entry)
        self.assertIsInstance(entry["queued_at"], (int, float))

    def test_timeout_keeps_the_entry(self):
        self.instance.routes["/hooks/instincts/nearby"] = (200, {"items": ITEMS}, 1.0)
        with mock.patch.object(hi, "TOTAL_TIMEOUT", 0.3):
            self.capture_rule()
        self.assertEqual(len(self.outbox.entries()), 1)
        self.assertEqual(self.observed(), [])

    def test_5xx_on_nearby_or_observe_keeps_the_entry(self):
        for path in ("/hooks/instincts/nearby", "/hooks/instincts/observe"):
            with self.subTest(path=path):
                self.instance.routes[path] = (503, {})
                self.capture_rule()
                self.instance.routes[path] = (200, ACCEPTED if path.endswith("observe") else {"items": ITEMS})
                self.assertEqual(len(self.outbox.entries()), 1)
                os.unlink(os.path.join(self.state_dir, "breaker-capture"))
                self.flush()
                self.assertEqual(self.outbox.entries(), [])

    def test_failed_judge_call_keeps_the_entry_and_sends_nothing(self):
        self.seed(prompt_seq=1)
        with mock.patch.object(hi, "run_child", FakeChild(classify=classified(), judge=None)):
            self.capture()
        self.assertEqual(self.observed(), [])
        self.assertEqual(len(self.outbox.entries()), 1)
        self.flush(judge=None)
        self.assertEqual(self.observed(), [])
        self.assertEqual(len(self.outbox.entries()), 1)

    def test_a_judge_answer_of_the_wrong_shape_keeps_the_entry(self):
        self.seed(prompt_seq=1)
        with mock.patch.object(hi, "run_child", FakeChild(classify=classified(), judge={"relation": "maybe"})):
            self.capture()
        self.assertEqual(self.observed(), [])
        self.assertEqual(len(self.outbox.entries()), 1)

    # -- what is dropped ---------------------------------------------------------------------

    def test_4xx_or_rejection_drops_and_never_retries(self):
        for route, reason in (((400, {"error": "bad"}), "dropped_server"),
                              ((200, {"accepted": False, "reason": "daily_cap"}), "dropped_rejected")):
            with self.subTest(reason=reason):
                self.instance.routes["/hooks/instincts/observe"] = route
                self.capture_rule()
                self.assertEqual(self.outbox.entries(), [])
                self.assertEqual(self.health.reasons().get(reason), 1)
                self.instance.requests.clear()
                self.flush()
                self.assertEqual(self.instance.requests, [])

    def test_auth_timeout_and_rate_limit_answers_keep_the_entry(self):
        for path in ("/hooks/instincts/observe", "/hooks/instincts/nearby"):
            for status in (401, 403, 408, 429):
                with self.subTest(path=path, status=status):
                    self.instance.routes[path] = (status, {})
                    self.capture_rule()
                    self.assertEqual(len(self.outbox.entries()), 1)
                    self.instance.routes[path] = (200, ACCEPTED if path.endswith("observe") else {"items": ITEMS})
                    if status != 408:
                        self.flush()
                        self.assertEqual(len(self.outbox.entries()), 1, "a refused token pauses the drain too")
                        os.unlink(os.path.join(self.state_dir, "breaker-rejected"))
                    self.flush()
                    self.assertEqual(self.outbox.entries(), [])
        self.assertEqual(self.health.snapshot()["today"]["dropped"], 0)

    def test_a_kept_answer_is_not_retried_within_the_same_drain(self):
        for n in range(1, 4):
            self.outbox.put(doubt_entry(n))
        self.instance.routes["/hooks/instincts/observe"] = (429, {})
        self.flush()
        self.assertEqual(len(self.observed()), 1)
        self.assertEqual(len(self.outbox.entries()), 3)

    def test_other_4xx_drop(self):
        for status in (400, 409, 413, 422):
            with self.subTest(status=status):
                self.instance.routes["/hooks/instincts/observe"] = (status, {})
                self.capture_rule()
                self.assertEqual(self.outbox.entries(), [])
        self.assertEqual(self.health.reasons().get("dropped_server"), 4)

    # -- bounds of one drain and what is lost --------------------------------------------------

    def test_one_drain_handles_at_most_five_entries(self):
        for n in range(1, 8):
            self.outbox.put(doubt_entry(n))
        self.flush()
        self.assertEqual(len(self.observed()), 5)
        self.assertEqual([e["doubted_id"] for e in self.outbox.entries()],
                         [doubt_entry(n)["doubted_id"] for n in (6, 7)])

    def test_one_drain_stops_after_its_time(self):
        for n in range(1, 5):
            self.outbox.put(doubt_entry(n))
        self.instance.routes["/hooks/instincts/observe"] = (200, ACCEPTED, 0.15)
        with mock.patch.object(hi, "DRAIN_SECONDS", 0.2):
            self.flush()
        self.assertEqual(len(self.observed()), 2)
        self.assertEqual(len(self.outbox.entries()), 2)

    def test_an_evicted_entry_is_counted(self):
        outbox = hi.Outbox(self.outbox_dir, drop=self.health.bump)
        for n in range(1, 53):
            outbox.put(doubt_entry(n))
        self.assertEqual(self.health.reasons().get("dropped_evicted"), 2)
        self.assertEqual(self.health.snapshot()["today"]["dropped"], 2)

    def test_an_expired_entry_is_counted_once(self):
        self.outbox.put(doubt_entry(1))
        path = os.path.join(self.outbox_dir, "outbox.jsonl")
        with open(path) as f:
            line = json.loads(f.readline())
        line["queued_at"] = time.time() - 15 * 86400
        with open(path, "w") as f:
            f.write(json.dumps(line) + "\n")
        self.outbox.put(doubt_entry(2))
        self.flush()
        self.flush()
        self.assertEqual(self.health.reasons().get("dropped_expired"), 1)

    def age_lines(self, *ages, extra=""):
        """An outbox file whose entry n was queued ages[n] days ago."""
        self.outbox.put(doubt_entry(0))
        with open(self.outbox.path, "w") as f:
            for n, days in enumerate(ages):
                f.write(json.dumps(dict(doubt_entry(n), id="id-%d" % n, queued_at=time.time() - days * 86400)) + "\n")
            f.write(extra)

    def on_disk(self):
        with open(self.outbox.path) as f:
            return f.read()

    def test_any_hook_removes_expired_entries_from_the_disk(self):
        inputs = {"session-start": {}, "context": {"prompt": "hello"}, "capture": {"prompt": "ok"}, "interrupt": {},
                  "session-end": {}, "stop": {"last_assistant_message": "done"}}
        self.instance.routes["/hooks/instincts/observe"] = (503, {})  # so that nothing is sent
        for n, (command, fields) in enumerate(inputs.items()):
            with self.subTest(command=command):
                self.age_lines(15, 13, 20, extra='{"id": "broken", "quote": "cut off')
                self.run_hook(command, dict({"session_id": SID, "cwd": self._tmp.name}, **fields))
                self.assertNotIn("quote 0", self.on_disk())
                self.assertNotIn("quote 2", self.on_disk())
                self.assertNotIn("cut off", self.on_disk())
                self.assertIn("quote 1", self.on_disk())
                self.assertEqual(self.health.reasons().get("dropped_expired"), 2 * (n + 1))

    def test_expired_entries_go_while_the_server_is_away_and_when_nothing_else_is_left(self):
        self.age_lines(15)
        env = self.env(HIVEMEM_URL="http://127.0.0.1:9")
        self.run_hook("stop", {"session_id": SID, "last_assistant_message": "done"}, env)
        self.assertEqual(self.on_disk(), "")

    def test_an_outbox_without_expired_entries_is_not_rewritten(self):
        self.age_lines(1, 2)
        before = os.stat(self.outbox.path).st_ino
        self.run_hook("context", {"session_id": SID, "cwd": self._tmp.name, "prompt": "hello"})
        self.assertEqual(os.stat(self.outbox.path).st_ino, before)

    def test_a_held_lock_does_not_hold_up_a_hook(self):
        import fcntl

        self.age_lines(15)
        fd = os.open(os.path.join(self.outbox_dir, "outbox.lock"), os.O_RDWR | os.O_CREAT, 0o600)
        self.addCleanup(os.close, fd)
        fcntl.flock(fd, fcntl.LOCK_EX)
        started = time.monotonic()
        self.assertEqual(self.run_hook("context", {"session_id": SID, "cwd": self._tmp.name, "prompt": "hello"}), (0, ""))
        self.assertLess(time.monotonic() - started, 1.0)

    def test_an_observation_that_cannot_be_queued_is_counted(self):
        import fcntl

        self.instance.routes["/hooks/instincts/observe"] = (503, {})
        os.makedirs(self.outbox_dir, exist_ok=True)
        fd = os.open(os.path.join(self.outbox_dir, "outbox.lock"), os.O_RDWR | os.O_CREAT, 0o600)
        self.addCleanup(os.close, fd)
        fcntl.flock(fd, fcntl.LOCK_EX)
        with mock.patch.object(hi, "OUTBOX_LOCK_WAIT", 0.1):
            self.capture_rule()
        self.assertEqual(self.health.reasons().get("dropped_unqueued"), 1)

    def test_4xx_on_nearby_drops(self):
        self.instance.routes["/hooks/instincts/nearby"] = (400, {"error": "text is too long"})
        self.capture_rule()
        self.assertEqual(self.outbox.entries(), [])
        self.assertEqual(self.observed(), [])

    # -- draining ----------------------------------------------------------------------------

    def test_flush_runs_nearby_and_the_judge_again(self):
        self.instance.routes["/hooks/instincts/observe"] = (502, {})
        self.capture_rule(judge={"relation": "new", "id": ""})
        os.unlink(os.path.join(self.state_dir, "breaker-capture"))
        self.instance.routes["/hooks/instincts/observe"] = (200, ACCEPTED)
        self.instance.requests.clear()
        child = self.flush(judge={"relation": "same", "id": "R02"})
        self.assertEqual(self.paths(), ["/hooks/instincts/nearby", "/hooks/instincts/observe"])
        self.assertEqual(len(child.messages(hi.JUDGE_SYSTEM)), 1)
        body = self.observed()[0]
        self.assertEqual((body["relation"], body["instinct_id"], body["session_id"]), ("same", UUID2, SID))
        self.assertEqual(self.outbox.entries(), [])

    def test_stop_drains_the_outbox_after_storing_the_tail(self):
        self.outbox.put(doubt_entry(1))
        with mock.patch.object(hi, "run_child", FakeChild()):
            self.assertEqual(self.run_hook("stop", {"session_id": SID, "last_assistant_message": "done"}), (0, ""))
        self.assertEqual(self.state.load(SID)["tail"], "done")
        self.assertEqual([b["doubted_id"] for b in self.observed()], [doubt_entry(1)["doubted_id"]])
        self.assertEqual(self.outbox.entries(), [])

    def test_drain_stops_at_the_first_entry_that_must_wait(self):
        for n in range(1, 4):
            self.outbox.put(doubt_entry(n))
        self.instance.routes["/hooks/instincts/observe"] = (503, {})
        self.flush()
        self.assertEqual(len(self.observed()), 1)
        self.assertEqual([e["doubted_id"] for e in self.outbox.entries()],
                         [doubt_entry(n)["doubted_id"] for n in range(1, 4)])

    def test_the_51st_entry_evicts_the_oldest(self):
        for n in range(1, 52):
            self.outbox.put(doubt_entry(n))
        ids = [e["doubted_id"] for e in self.outbox.entries()]
        self.assertEqual(len(ids), 50)
        self.assertEqual(ids[0], doubt_entry(2)["doubted_id"])
        self.assertEqual(ids[-1], doubt_entry(51)["doubted_id"])

    def test_entries_older_than_14_days_are_dropped(self):
        self.outbox.put(doubt_entry(1))
        self.outbox.put(doubt_entry(2))
        path = os.path.join(self.outbox_dir, "outbox.jsonl")
        with open(path) as f:
            lines = [json.loads(line) for line in f]
        lines[0]["queued_at"] = time.time() - 15 * 86400
        with open(path, "w") as f:
            f.write("".join(json.dumps(line) + "\n" for line in lines))
        self.assertEqual([e["doubted_id"] for e in self.outbox.entries()], [doubt_entry(2)["doubted_id"]])
        self.flush()
        self.assertEqual([b["doubted_id"] for b in self.observed()], [doubt_entry(2)["doubted_id"]])

    def test_a_small_step_of_the_clock_backwards_keeps_the_entries(self):
        self.age_lines(-0.01, -0.9)
        self.assertEqual(len(self.outbox.entries()), 2)
        self.flush()
        self.assertEqual(len(self.observed()), 2)
        self.assertIsNone(self.health.reasons().get("dropped_expired"))

    def test_an_entry_more_than_a_day_ahead_is_dropped(self):
        self.age_lines(-1.1, 1)
        self.assertEqual([e["id"] for e in self.outbox.entries()], ["id-1"])

    def test_a_corrupted_line_is_skipped(self):
        self.outbox.put(doubt_entry(1))
        path = os.path.join(self.outbox_dir, "outbox.jsonl")
        with open(path, "a") as f:
            f.write('{"kind": "doubt", "doubted_\n[1, 2]\n"text"\n')
        self.outbox.put(doubt_entry(2))
        self.flush()
        self.assertEqual([b["doubted_id"] for b in self.observed()],
                         [doubt_entry(1)["doubted_id"], doubt_entry(2)["doubted_id"]])
        self.assertEqual(self.outbox.entries(), [])

    def test_an_entry_with_fields_of_the_wrong_type_is_dropped_and_does_not_block(self):
        path = os.path.join(self.outbox_dir, "outbox.jsonl")
        self.outbox.put(doubt_entry(1))
        broken = [dict(doubt_entry(2), kind="rule", rule=[1, 2]), dict(doubt_entry(3), doubted_id=7),
                  dict(doubt_entry(4), rule={"trigger": 5, "action": "x", "why": "", "scope": "global"}),
                  dict(doubt_entry(5), session_id=None)]
        with open(path, "a") as f:
            for n, entry in enumerate(broken):
                f.write(json.dumps(dict(entry, id="broken%d" % n, queued_at=time.time())) + "\n")
        self.outbox.put(doubt_entry(6))
        self.flush()
        self.flush()
        self.assertEqual([b["doubted_id"] for b in self.observed()],
                         [doubt_entry(1)["doubted_id"], doubt_entry(6)["doubted_id"]])
        self.assertEqual(self.outbox.entries(), [])
        self.assertEqual(self.health.reasons().get("dropped_corrupt"), 4)

    def test_an_entry_put_while_draining_survives(self):
        self.outbox.put(doubt_entry(1))

        def deliver(entry):
            hi.Outbox(self.outbox_dir).put(doubt_entry(2))
            return hi.DELIVERED

        self.outbox.drain(deliver)
        self.assertEqual([e["doubted_id"] for e in self.outbox.entries()], [doubt_entry(2)["doubted_id"]])

    def test_a_second_drain_while_one_runs_does_nothing(self):
        self.outbox.put(doubt_entry(1))
        seen = []

        def deliver(entry):
            hi.Outbox(self.outbox_dir).drain(lambda e: seen.append(("inner", e["doubted_id"])) or hi.DELIVERED)
            seen.append(("outer", entry["doubted_id"]))
            return hi.DELIVERED

        self.outbox.drain(deliver)
        self.assertEqual(seen, [("outer", doubt_entry(1)["doubted_id"])])

    def test_the_outbox_is_private(self):
        self.outbox.put(doubt_entry(1))
        self.assertEqual(os.stat(self.outbox_dir).st_mode & 0o777, 0o700)
        self.assertEqual(os.stat(os.path.join(self.outbox_dir, "outbox.jsonl")).st_mode & 0o777, 0o600)

    def test_outbox_location(self):
        self.assertEqual(hi.outbox_dir({"HIVEMEM_INSTINCT_OUTBOX_DIR": "/x/o", "XDG_STATE_HOME": "/s"}), "/x/o")
        self.assertEqual(hi.outbox_dir({"XDG_STATE_HOME": "/s", "HOME": "/h"}), "/s/hivemem-instincts")
        self.assertEqual(hi.outbox_dir({"HOME": "/h"}), "/h/.local/state/hivemem-instincts")

    def test_flush_without_a_server_configuration_does_nothing(self):
        self.outbox.put(doubt_entry(1))
        env = self.env()
        del env["HIVEMEM_URL"]
        self.assertEqual(self.run_hook("flush", None, env=env, raw_stdin=""), (0, ""))
        self.assertEqual(len(self.outbox.entries()), 1)

    def test_two_processes_draining_at_once_deliver_each_entry_once(self):
        for n in range(1, 11):
            self.outbox.put(doubt_entry(n))
        self.instance.routes["/hooks/instincts/observe"] = (200, ACCEPTED, 0.05)
        env = dict(os.environ, **self.env())
        procs = [subprocess.Popen([sys.executable, SCRIPT, "flush"], stdin=subprocess.DEVNULL,
                                  stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env) for _ in range(2)]
        for proc in procs:
            out, err = proc.communicate(timeout=30)
            self.assertEqual((proc.returncode, out, err), (0, b"", b""))
        delivered = [b["doubted_id"] for b in self.observed()]
        remaining = [e["doubted_id"] for e in self.outbox.entries()]
        self.assertEqual(len(delivered), len(set(delivered)))
        self.assertEqual(sorted(delivered + remaining), sorted(doubt_entry(n)["doubted_id"] for n in range(1, 11)))
        self.assertGreaterEqual(len(delivered), 5)


if __name__ == "__main__":
    unittest.main()
