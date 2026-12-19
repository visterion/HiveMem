import json
import os
import time
import unittest

from support import HookTestCase, hi

SID = "session-one"


def rule(n):
    return {"id": "00000000-0000-0000-0000-%012d" % n, "trigger": "trigger %d" % n, "action": "action %d" % n}


class StateTest(HookTestCase):
    def setUp(self):
        super().setUp()
        self.state = hi.State(self.state_dir)

    def hook(self, command, **fields):
        return self.run_hook(command, dict({"session_id": SID, "cwd": self._tmp.name}, **fields))

    def test_a_fresh_session_has_the_defaults(self):
        self.assertEqual(self.state.load(SID), {"prompt_seq": 0, "tail": "", "tail_seq": 0, "tail_ok": False, "rules": []})

    def test_save_then_load_round_trips_and_leaves_no_temporary_file(self):
        data = {"prompt_seq": 3, "tail": "t", "tail_seq": 2, "tail_ok": True, "rules": [rule(1)]}
        self.state.save(SID, data)
        self.assertEqual(self.state.load(SID), data)
        self.assertEqual([n for n in os.listdir(self.state_dir) if n.endswith(".tmp")], [])

    def test_the_state_directory_is_private(self):
        self.state.save(SID, {})
        self.assertEqual(os.stat(self.state_dir).st_mode & 0o777, 0o700)

    def test_stop_stores_tail_capped_and_scrubbed(self):
        self.state.save(SID, dict(self.state.load(SID), prompt_seq=4))
        secret = "api_key=" + "0a1b2c3d4e5f6a7b"  # credential-shaped on purpose, built at run time
        message = "x" * 3000 + " " + secret + " hook-token end"
        self.assertEqual(self.hook("stop", last_assistant_message=message), (0, ""))
        data = self.state.load(SID)
        self.assertEqual(len(data["tail"]), 1200)
        self.assertTrue(data["tail"].endswith("[redacted] [redacted] end"))
        self.assertNotIn("0a1b2c3d4e5f6a7b", data["tail"])
        self.assertEqual((data["tail_seq"], data["tail_ok"], data["prompt_seq"]), (4, True, 4))

    def test_stop_without_last_assistant_message(self):
        self.state.save(SID, dict(self.state.load(SID), prompt_seq=2, tail="old", tail_ok=True))
        self.assertEqual(self.hook("stop"), (0, ""))
        data = self.state.load(SID)
        self.assertEqual((data["tail"], data["tail_ok"], data["tail_seq"]), ("", False, 2))

    def test_interrupt_marks_tail_unavailable(self):
        self.hook("stop", last_assistant_message="done")
        self.assertTrue(self.state.load(SID)["tail_ok"])
        self.assertEqual(self.hook("interrupt"), (0, ""))
        data = self.state.load(SID)
        self.assertFalse(data["tail_ok"])
        self.assertEqual(data["tail"], "done")

    def test_merge_keeps_twelve_most_recent(self):
        self.state.merge_rules(SID, [rule(n) for n in range(1, 11)])
        self.state.merge_rules(SID, [rule(n) for n in range(11, 16)])
        ids = [r["id"] for r in self.state.load(SID)["rules"]]
        self.assertEqual(ids, [rule(n)["id"] for n in range(4, 16)])

    def test_a_rule_received_again_counts_as_most_recent(self):
        self.state.merge_rules(SID, [rule(1), rule(2)])
        self.state.merge_rules(SID, [rule(1)])
        self.assertEqual([r["id"] for r in self.state.load(SID)["rules"]], [rule(2)["id"], rule(1)["id"]])

    def test_empty_answer_does_not_clear_rules(self):
        self.state.merge_rules(SID, [rule(1)])
        for empty in ([], None, "x", [{"id": 5}]):
            self.state.merge_rules(SID, empty)
        self.assertEqual(len(self.state.load(SID)["rules"]), 1)

    def test_sweep_removes_files_older_than_48h(self):
        self.state.save("old", {})
        self.state.save("fresh", {})
        past = time.time() - 49 * 3600
        os.utime(os.path.join(self.state_dir, "session-old.json"), (past, past))
        self.assertEqual(self.state.sweep(), 1)
        self.assertEqual(sorted(os.listdir(self.state_dir)), ["session-fresh.json"])

    def test_sweep_leaves_other_files_alone(self):
        os.makedirs(self.state_dir)
        path = os.path.join(self.state_dir, "health.json")
        open(path, "w").close()
        past = time.time() - 500 * 3600
        os.utime(path, (past, past))
        self.state.sweep()
        self.assertTrue(os.path.exists(path))

    def test_session_end_deletes_the_file(self):
        self.hook("stop", last_assistant_message="done")
        self.assertTrue(os.path.exists(self.state._path(SID)))
        self.assertEqual(self.hook("session-end"), (0, ""))
        self.assertEqual([n for n in os.listdir(self.state_dir) if n.startswith("session-")], [])

    def test_session_end_without_a_file_is_fine(self):
        self.assertEqual(self.hook("session-end"), (0, ""))

    def test_a_session_id_cannot_leave_the_state_directory(self):
        self.state.save("../../evil", {"prompt_seq": 1})
        names = os.listdir(self.state_dir)
        self.assertEqual(len(names), 1)
        self.assertTrue(names[0].startswith("session-") and "/" not in names[0])
        self.assertEqual(self.state.load("../../evil")["prompt_seq"], 1)

    def test_session_ids_that_differ_only_in_punctuation_do_not_share_a_file(self):
        self.state.save("a.b", {"prompt_seq": 1})
        self.state.save("ab", {"prompt_seq": 2})
        self.state.save("a_b", {"prompt_seq": 3})
        self.assertEqual([self.state.load(i)["prompt_seq"] for i in ("a.b", "ab", "a_b")], [1, 2, 3])
        long_a, long_b = "x" * 300 + "a", "x" * 300 + "b"
        self.state.save(long_a, {"prompt_seq": 4})
        self.state.save(long_b, {"prompt_seq": 5})
        self.assertEqual((self.state.load(long_a)["prompt_seq"], self.state.load(long_b)["prompt_seq"]), (4, 5))

    def test_an_existing_directory_is_tightened_to_0700(self):
        os.makedirs(self.state_dir, mode=0o755)
        os.chmod(self.state_dir, 0o755)
        self.state.save(SID, {})
        self.assertEqual(os.stat(self.state_dir).st_mode & 0o777, 0o700)
        os.chmod(self.state_dir, 0o755)
        hi.Breaker(self.state_dir).trip()
        self.assertEqual(os.stat(self.state_dir).st_mode & 0o777, 0o700)

    def test_sweep_never_removes_the_lock_of_a_live_session(self):
        self.state.update(SID, lambda d: d.update(prompt_seq=1))
        lock = os.path.join(self.state_dir, [n for n in os.listdir(self.state_dir) if n.endswith(".lock")][0])
        past = time.time() - 100 * 3600
        os.utime(lock, (past, past))
        self.state.sweep()
        self.assertTrue(os.path.exists(lock))

    def test_sweep_removes_an_old_orphan_lock_but_not_a_fresh_one(self):
        os.makedirs(self.state_dir)
        old, fresh = (os.path.join(self.state_dir, n) for n in ("session-old.lock", "session-new.lock"))
        for path in (old, fresh):
            open(path, "w").close()
        past = time.time() - 100 * 3600
        os.utime(old, (past, past))
        self.state.sweep()
        self.assertEqual(os.listdir(self.state_dir), ["session-new.lock"])

    def test_sweep_removes_the_lock_together_with_an_old_session_file(self):
        self.state.update(SID, lambda d: d.update(prompt_seq=1))
        past = time.time() - 100 * 3600
        for n in os.listdir(self.state_dir):
            os.utime(os.path.join(self.state_dir, n), (past, past))
        self.state.sweep()
        self.assertEqual(os.listdir(self.state_dir), [])

    def test_a_corrupted_state_file_is_replaced(self):
        os.makedirs(self.state_dir)
        path = self.state._path(SID)
        for junk in ("{not json", "[1,2]", '{"prompt_seq": "x", "rules": 5, "tail_ok": "yes"}'):
            with open(path, "w") as f:
                f.write(junk)
            self.assertEqual(self.state.load(SID)["rules"], [])
            self.assertEqual(self.state.load(SID)["prompt_seq"], 0)
        self.hook("stop", last_assistant_message="fresh")
        with open(path) as f:
            self.assertEqual(json.load(f)["tail"], "fresh")

    def test_concurrent_updates_are_not_lost(self):
        import threading

        def bump():
            for _ in range(25):
                # The lock wait is short on purpose and a starved thread may time out on a slow
                # machine. That raises and changes nothing, so it is tried again: what must never
                # happen is an update that reports success and is lost.
                for _ in range(100):
                    try:
                        self.state.update(SID, lambda d: d.update(prompt_seq=d["prompt_seq"] + 1))
                        break
                    except BlockingIOError:
                        pass

        threads = [threading.Thread(target=bump) for _ in range(4)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        self.assertEqual(self.state.load(SID)["prompt_seq"], 100)


if __name__ == "__main__":
    unittest.main()
