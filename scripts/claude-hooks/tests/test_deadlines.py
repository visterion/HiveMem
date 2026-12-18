import os
import threading
import time
import unittest
from unittest import mock

from support import HookTestCase, RawServer, hi

SID = "session-one"
PROMPT = {"hook_event_name": "UserPromptSubmit", "session_id": SID, "prompt": "hello there"}


class DeadlineTest(HookTestCase):
    def assert_gives_up(self, url, limit, command="context", cwd=True):
        env = self.env(HIVEMEM_URL=url)
        hook_input = dict(PROMPT, cwd=self._tmp.name) if cwd else dict(PROMPT)
        started = time.monotonic()
        result = self.run_hook(command, hook_input, env)
        elapsed = time.monotonic() - started
        self.assertEqual(result, (0, ""))
        self.assertLess(elapsed, limit)
        self.assertTrue(hi.Breaker(self.state_dir).open())

    def serve(self, mode):
        server = RawServer(mode)
        self.addCleanup(server.close)
        return server.url

    def test_dripped_headers_are_cut_off_at_the_total_budget(self):
        self.assert_gives_up(self.serve("drip_headers"), 2.3)

    def test_a_dripped_body_is_cut_off_at_the_total_budget(self):
        self.assert_gives_up(self.serve("drip_body"), 2.3)

    def test_a_server_that_never_answers_is_cut_off_at_the_total_budget(self):
        self.assert_gives_up(self.serve("silent"), 2.3)

    def test_the_session_start_call_is_bound_the_same_way(self):
        self.assert_gives_up(self.serve("drip_body"), 2.3, command="session-start")

    def test_a_hanging_resolver_is_cut_off_at_the_connect_budget(self):
        release = threading.Event()
        self.addCleanup(release.set)
        with mock.patch("socket.getaddrinfo", lambda *a, **k: release.wait(5) and []):
            # No cwd: the project-key git calls must not count against the measured span.
            self.assert_gives_up("http://resolver-hangs.example.com:9", 0.6, cwd=False)

    def test_a_fast_server_still_works(self):
        instance = self.start_instance()
        instance.routes["/hooks/context"] = (200, {"hookSpecificOutput": {"additionalContext": "<ctx>"}})
        code, out = self.run_hook("context", dict(PROMPT, cwd=self._tmp.name))
        self.assertEqual(code, 0)
        self.assertIn("<ctx>", out)
        self.assertFalse(hi.Breaker(self.state_dir).open())


if __name__ == "__main__":
    unittest.main()
