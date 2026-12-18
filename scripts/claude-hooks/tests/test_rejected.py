"""A server that refuses the token or the address: few requests, and a line at session start."""
import json
import os
import stat
import unittest
from unittest import mock

from support import HookTestCase, hi
from test_capture import SID, FakeChild, classified

DIGEST_PATH, CONTEXT_PATH = "/hooks/instincts/digest", "/hooks/context"
DIGEST = {"hookSpecificOutput": {"hookEventName": "SessionStart", "additionalContext": "the digest"}}
CELLS = {"hookSpecificOutput": {"hookEventName": "UserPromptSubmit", "additionalContext": "the cells"}}
REFUSED = ("HiveMem: the server is refusing this address for now (429) \u2014 context and instincts pause; "
           "a rejected hook token is the usual cause")


def rejected(status):
    return "HiveMem: hook token rejected (%d) \u2014 context and instincts are off on this machine" % status


class LimitedInstance:
    """Answers like the server's limiter: the fifth 401 in a row bans the address for 900 s, each
    failure renews the 900 s a count is kept for, and a valid token clears it."""

    def __init__(self, clock, valid=()):
        self.clock, self.valid = clock, set(valid)
        self.count, self.last, self.sent = 0, 0.0, []

    def answer(self, token):
        if self.clock.now - self.last >= 900:
            self.count = 0
        if self.count >= 5:
            status = 429
        elif token in self.valid:
            self.count, status = 0, 200
        else:
            self.count, self.last, status = self.count + 1, self.clock.now, 401
        self.sent.append((self.clock.now, status))
        return status


class Clock:
    def __init__(self):
        self.now = 1_000_000.0

    def __call__(self):
        return self.now


class RejectedCase(HookTestCase):
    def setUp(self):
        super().setUp()
        self.start_instance()
        self.child = FakeChild(classify=classified())
        patcher = mock.patch.object(hi, "run_child", self.child)
        patcher.start()
        self.addCleanup(patcher.stop)

    def session_start(self, env=None, session=SID):
        out = self.run_hook("session-start", {"session_id": session, "cwd": self._tmp.name}, env)[1]
        return json.loads(out) if out else None

    def context(self, env=None, session=SID, prompt="how do we tag a release"):
        out = self.run_hook("context", {"session_id": session, "cwd": self._tmp.name, "prompt": prompt}, env)[1]
        return json.loads(out) if out else None

    def capture(self, env=None, session=SID):
        self.run_hook("capture", {"session_id": session, "cwd": self._tmp.name,
                                  "prompt": "from now on always run the formatter before you commit anything"}, env)

    def paths(self):
        return [r["path"] for r in self.instance.requests]

    def queued(self):
        return hi.Outbox(self.outbox_dir).entries()

    def record(self):
        return os.path.join(self.state_dir, "breaker-rejected")

    def let_the_pause_pass(self, seconds=301):
        """Moves every time in the record back, as if the pause had passed."""
        with open(self.record()) as f:
            data = json.load(f)
        data["failures"] = [t - seconds for t in data["failures"]]
        for own in data["tokens"].values():
            own["until"] -= seconds
        with open(self.record(), "w") as f:
            json.dump(data, f)


class RejectedTokenTest(RejectedCase):
    def test_one_session_start_and_four_rules_send_at_most_two_requests(self):
        self.instance.default = (401, {"error": "no"})
        self.assertEqual(self.session_start(), {"systemMessage": rejected(401)})
        self.capture()  # the first prompt of a session is not classified
        for _ in range(4):
            self.context()
            self.capture()
            self.run_hook("stop", {"session_id": SID, "last_assistant_message": "done"})
        self.run_hook("session-end", {"session_id": SID})
        self.assertLessEqual(len(self.instance.requests), 2)
        self.assertEqual(len(self.queued()), 4, "the rules wait for a token that works")

    def test_any_hook_stops_every_other_one(self):
        hooks = {"context": self.context, "capture": self.capture,
                 "flush": lambda: self.run_hook("flush", None)}
        for status in (401, 403, 429):
            for name, hook in hooks.items():
                with self.subTest(status=status, first=name):
                    env_dir = os.path.join(self._tmp.name, "%d-%s" % (status, name))
                    self.state_dir, self.outbox_dir = env_dir + "-s", env_dir + "-o"
                    hi.Outbox(self.outbox_dir).put({"session_id": "s", "rule": None, "doubted_id": "d", "quote": "q"})
                    hi.State(self.state_dir).save(SID, {"prompt_seq": 1, "tail": "", "tail_seq": 0, "tail_ok": False,
                                                        "rules": []})
                    self.instance.requests.clear()
                    self.instance.default = (status, {})
                    hook()
                    self.assertEqual(len(self.instance.requests), 1)
                    self.capture()
                    self.run_hook("stop", {"session_id": SID, "last_assistant_message": "done"})
                    self.run_hook("flush", None)
                    if not (status == 403 and name != "context"):
                        self.context()
                    self.assertEqual(len(self.instance.requests), 1)

    def test_many_sessions_start_one_extra_attempt_and_all_say_why(self):
        self.instance.default = (401, {})
        self.context()
        for n in range(6):
            self.assertEqual(self.session_start(session="s-%d" % n), {"systemMessage": rejected(401)})
        self.assertEqual(len(self.instance.requests), 2)

    def test_a_refused_address_has_a_line_of_its_own(self):
        self.instance.default = (429, {})
        self.assertEqual(self.session_start(), {"systemMessage": REFUSED})
        self.assertEqual(self.session_start(), {"systemMessage": REFUSED})
        self.assertEqual(self.session_start(), {"systemMessage": REFUSED})
        self.assertEqual(len(self.instance.requests), 2)

    def test_the_server_is_asked_again_after_the_pause(self):
        self.instance.default = (401, {})
        self.context()
        self.let_the_pause_pass()
        self.context()
        self.context()
        self.assertEqual(len(self.instance.requests), 2)

    def test_a_success_at_session_start_ends_the_pause(self):
        self.instance.default = (401, {})
        self.context()
        self.instance.default = (200, CELLS)
        self.assertIsNone(self.context())
        self.assertEqual(self.session_start(), CELLS)
        self.assertEqual(self.context(), CELLS)

    def test_a_corrected_token_is_noticed_by_every_hook(self):
        self.instance.default = (401, {})
        self.session_start()
        self.session_start()
        self.instance.default = (200, CELLS)
        self.assertEqual(self.context(self.env(HIVEMEM_HOOK_TOKEN="corrected-token")), CELLS)
        self.assertIsNone(self.context(), "a session that still has the old token goes on pausing")
        self.assertEqual(len(self.instance.requests), 3)

    def test_the_token_is_not_written_down(self):
        self.instance.default = (401, {})
        self.context()
        with open(self.record()) as f:
            self.assertNotIn("hook-token", f.read())
        self.assertEqual(stat.S_IMODE(os.stat(self.record()).st_mode), 0o600)

    def test_a_damaged_record_is_ignored(self):
        self.instance.default = (200, CELLS)
        os.makedirs(self.state_dir)
        for text in ("", "[]", "{", '{"failures": "x", "tokens": 3}', '{"tokens": {"a": 1}, "failures": [null]}'):
            with self.subTest(text=text):
                with open(self.record(), "w") as f:
                    f.write(text)
                self.assertEqual(self.context(), CELLS)

    def test_a_missing_endpoint_is_no_rejection(self):
        self.instance.default = (404, {})
        self.session_start()
        self.context()
        self.assertEqual(self.paths(), [DIGEST_PATH, CONTEXT_PATH])
        self.assertFalse(os.path.exists(self.record()))


class ReaderTokenTest(RejectedCase):
    """/hooks/context serves every role; the instinct endpoints refuse all but hook and admin."""

    def setUp(self):
        super().setUp()
        self.instance.default = (403, {})
        self.instance.routes[CONTEXT_PATH] = (200, CELLS)

    def test_a_403_from_the_digest_does_not_stop_the_context(self):
        self.assertEqual(self.session_start(), {"systemMessage": rejected(403)})
        for _ in range(3):
            self.assertEqual(self.context(), CELLS)
            self.capture()
        self.assertEqual(self.paths(), [DIGEST_PATH] + [CONTEXT_PATH] * 3)

    def test_a_context_answer_does_not_open_the_instinct_endpoints_again(self):
        self.session_start()
        self.context()
        self.session_start()
        self.session_start()
        self.assertEqual(self.paths().count(DIGEST_PATH), 2)

    def test_a_403_from_the_context_stops_both(self):
        self.instance.routes[CONTEXT_PATH] = (403, {})
        self.context()
        self.session_start()
        self.context()
        self.assertEqual(self.paths(), [CONTEXT_PATH, DIGEST_PATH])


    def test_an_earlier_refusal_of_another_kind_does_not_widen_the_403(self):
        for status in (429, 401):
            for pause_passed in (True, False):
                with self.subTest(status=status, pause_passed=pause_passed):
                    self.state_dir = os.path.join(self._tmp.name, "%d-%s" % (status, pause_passed))
                    self.instance.routes[CONTEXT_PATH] = (status, {})
                    self.assertIsNone(self.context())
                    if pause_passed:
                        self.let_the_pause_pass()
                    self.instance.routes[CONTEXT_PATH] = (200, CELLS)
                    self.assertEqual(self.session_start(), {"systemMessage": rejected(403)})
                    self.assertEqual(self.context(), CELLS)


class UntriedTokenTest(RejectedCase):
    """A token that was never sent waits behind four 401s of others: one more would be the server's fifth."""

    def four_refusals(self):
        self.instance.default = (401, {})
        for token in ("wrong-1", "wrong-2", "wrong-3", "wrong-4"):
            self.session_start(self.env(HIVEMEM_HOOK_TOKEN=token))
        self.assertEqual(len(self.instance.requests), 4)
        self.instance.default = (200, CELLS)

    def test_it_is_not_called_rejected(self):
        self.four_refusals()
        line = self.session_start()["systemMessage"]
        self.assertNotIn("hook token rejected", line)
        self.assertIn("was not sent", line)
        self.assertIn("at most 16 min", line)
        self.assertEqual(len(self.instance.requests), 4, "a fifth 401 would ban the address")
        self.assertEqual(self.session_start(self.env(HIVEMEM_HOOK_TOKEN="wrong-1")), {"systemMessage": rejected(401)})

    def test_the_line_counts_down_and_then_the_token_is_sent(self):
        self.four_refusals()
        self.let_the_pause_pass(700)
        self.assertIn("at most 5 min", self.session_start()["systemMessage"])
        self.let_the_pause_pass(261)
        self.assertEqual(self.session_start(), CELLS)


class LimiterTest(RejectedCase):
    """The pauses against the server's rule for a ban, on a clock the test moves."""

    def setUp(self):
        super().setUp()
        self.clock = Clock()

    def attempt(self, server, token, path=CONTEXT_PATH, probe=False):
        gate = hi.Rejected(self.state_dir, self.env(HIVEMEM_HOOK_TOKEN=token), clock=self.clock)
        if gate.allow(path, probe):
            gate.settle(path, server.answer(token))

    def test_a_rejected_token_never_gets_the_address_banned(self):
        server = LimitedInstance(self.clock)
        for minute in range(8 * 60):
            for _ in range(3):
                self.attempt(server, "old")
                self.attempt(server, "old", DIGEST_PATH, probe=True)
            self.clock.now += 60
        self.assertEqual({status for _, status in server.sent}, {401})
        times = [at for at, _ in server.sent]
        self.assertTrue(all(sum(1 for t in times if at <= t < at + 300) <= 2 for at in times))
        self.assertGreater(len(times), 20, "it goes on asking now and then")

    def test_changing_to_another_wrong_token_does_not_get_it_banned(self):
        server = LimitedInstance(self.clock)
        for minute in range(8 * 60):
            for token in ("old", "wrong", "wrong too"):
                self.attempt(server, token, DIGEST_PATH, probe=True)
                self.attempt(server, token)
            self.clock.now += 60
        self.assertNotIn(429, {status for _, status in server.sent})

    def test_old_sessions_beside_a_corrected_one_stay_paused(self):
        server = LimitedInstance(self.clock, valid=["new"])
        for minute in range(60):
            self.attempt(server, "old")
            self.attempt(server, "new")
            self.clock.now += 60
        statuses = [status for _, status in server.sent]
        self.assertEqual(statuses.count(200), 60)
        self.assertLessEqual(statuses.count(401), 12)

    def test_only_one_hook_takes_the_attempt_after_the_pause(self):
        server = LimitedInstance(self.clock)
        self.attempt(server, "old")
        self.clock.now += 301
        gates = [hi.Rejected(self.state_dir, self.env(HIVEMEM_HOOK_TOKEN="old"), clock=self.clock) for _ in range(5)]
        self.assertEqual([g.allow(CONTEXT_PATH) for g in gates], [True, False, False, False, False])

    def test_a_clock_that_went_backwards_does_not_keep_the_pause(self):
        server = LimitedInstance(self.clock)
        self.attempt(server, "old")
        self.clock.now -= 100000
        self.assertTrue(hi.Rejected(self.state_dir, self.env(HIVEMEM_HOOK_TOKEN="old"), clock=self.clock)
                        .allow(CONTEXT_PATH))

    def test_an_unwritable_directory_does_not_raise(self):
        blocker = os.path.join(self._tmp.name, "file")
        open(blocker, "w").close()
        gate = hi.Rejected(os.path.join(blocker, "sub"), self.env(), clock=self.clock)
        self.assertTrue(gate.allow(CONTEXT_PATH))
        gate.settle(CONTEXT_PATH, 401)
        gate.settle(CONTEXT_PATH, 200)


if __name__ == "__main__":
    unittest.main()
