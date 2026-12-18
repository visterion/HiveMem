import os
import socket
import unittest

from support import HookTestCase, hi


class FakeClock:
    def __init__(self):
        self.now = 1000.0

    def __call__(self):
        return self.now


class BreakerTest(HookTestCase):
    def setUp(self):
        super().setUp()
        self.clock = FakeClock()
        self.breaker = hi.Breaker(self.state_dir, clock=self.clock)

    def post(self, breaker=None):
        return hi.request("/hooks/context", {"x": 1}, self.env(), breaker or self.breaker)

    def test_a_closed_breaker_lets_requests_through(self):
        self.start_instance().default = (200, {"ok": True})
        self.assertEqual(self.post(), (200, {"ok": True}))
        self.assertFalse(self.breaker.open())

    def test_refused_connection_trips_it(self):
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            port = s.getsockname()[1]
        env = self.env(HIVEMEM_URL="http://127.0.0.1:%d" % port)
        self.assertEqual(hi.request("/x", {}, env, self.breaker), (0, None))
        self.assertTrue(self.breaker.open())

    def test_timeout_trips_it(self):
        instance = self.start_instance()
        instance.routes["/hooks/context"] = (200, {}, 1.0)
        hi.TOTAL_TIMEOUT, saved = 0.3, hi.TOTAL_TIMEOUT
        self.addCleanup(setattr, hi, "TOTAL_TIMEOUT", saved)
        self.assertEqual(self.post(), (0, None))
        self.assertTrue(self.breaker.open())

    def test_a_5xx_answer_trips_it(self):
        self.start_instance().default = (503, {})
        self.assertEqual(self.post(), (503, None))
        self.assertTrue(self.breaker.open())

    def test_a_4xx_answer_does_not_trip_it(self):
        for status in (401, 404, 405):
            with self.subTest(status=status):
                self.start_instance().default = (status, {})
                self.assertEqual(self.post(), (status, None))
                self.assertFalse(self.breaker.open())

    def test_no_request_for_300_seconds(self):
        instance = self.start_instance()
        instance.default = (500, {})
        self.post()
        sent = len(instance.requests)
        self.clock.now += 299
        self.assertEqual(self.post(), (0, None))
        self.assertEqual(len(instance.requests), sent)

    def test_request_again_after_300_seconds(self):
        instance = self.start_instance()
        instance.default = (500, {})
        self.post()
        sent = len(instance.requests)
        self.clock.now += 301
        self.post()
        self.assertEqual(len(instance.requests), sent + 1)

    def test_breaker_state_is_shared_through_the_file(self):
        self.breaker.trip()
        self.assertTrue(hi.Breaker(self.state_dir, clock=self.clock).open())
        self.assertFalse(hi.Breaker(self.state_dir, name="other", clock=self.clock).open())

    def test_a_clock_that_went_backwards_does_not_keep_it_open(self):
        self.breaker.trip()
        self.clock.now -= 10000
        self.assertFalse(self.breaker.open())

    def test_an_unwritable_directory_does_not_raise(self):
        blocker = os.path.join(self._tmp.name, "file")
        open(blocker, "w").close()
        hi.Breaker(os.path.join(blocker, "sub"), clock=self.clock).trip()

    def test_the_request_carries_the_token_and_json(self):
        instance = self.start_instance()
        self.post()
        sent = instance.requests[0]
        self.assertEqual(sent["headers"]["Authorization"], "Bearer hook-token")
        self.assertEqual(sent["headers"]["Content-Type"], "application/json")
        self.assertEqual(sent["body"], {"x": 1})


if __name__ == "__main__":
    unittest.main()
