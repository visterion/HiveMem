import json
import os
import subprocess
import sys
import unittest

from support import HookTestCase

SCRIPT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "hivemem_instincts.py")
ANSWER = {"hookSpecificOutput": {"hookEventName": "UserPromptSubmit", "additionalContext": "<ctx>"}}
INPUT = json.dumps({"session_id": "s1", "cwd": "/", "prompt": "hello there"})


class EntryPointTest(HookTestCase):
    """The script as Claude Code starts it: a real process, real file descriptors."""

    def child_env(self, instance=True):
        env = {"PATH": os.environ.get("PATH", ""), "HOME": self._tmp.name,
               "GIT_CONFIG_GLOBAL": os.devnull, "GIT_CONFIG_NOSYSTEM": "1",
               "HIVEMEM_URL": self.instance.url if instance else "http://127.0.0.1:9",
               "HIVEMEM_HOOK_TOKEN": "hook-token", "HIVEMEM_INSTINCT_STATE_DIR": self.state_dir}
        return env

    def run_shell(self, redirects, args=("context",), stdin=INPUT):
        """Runs the script through sh so that a descriptor can be closed with <&- or >&-."""
        cmd = 'exec "$@" ' + redirects
        proc = subprocess.run(["sh", "-c", cmd, "sh", sys.executable, SCRIPT, *args], input=stdin,
                              capture_output=True, text=True, env=self.child_env(), timeout=20)
        return proc

    def setUp(self):
        super().setUp()
        self.start_instance().routes["/hooks/context"] = (200, ANSWER)

    def assert_quiet(self, proc):
        self.assertEqual(proc.returncode, 0)
        self.assertEqual(proc.stderr, "")

    def test_a_normal_run_prints_the_json(self):
        proc = self.run_shell("")
        self.assert_quiet(proc)
        self.assertEqual(json.loads(proc.stdout)["hookSpecificOutput"]["additionalContext"], "<ctx>")

    def test_the_script_works_without_site(self):
        proc = subprocess.run([sys.executable, "-S", SCRIPT, "context"], input=INPUT, capture_output=True,
                              text=True, env=self.child_env(), timeout=20)
        self.assert_quiet(proc)
        self.assertIn("<ctx>", proc.stdout)

    def test_stdin_closed(self):
        proc = self.run_shell("<&-", stdin=None)
        self.assert_quiet(proc)
        self.assertEqual(proc.stdout, "")

    def test_stdout_closed(self):
        self.assert_quiet(self.run_shell(">&-"))

    def test_stderr_closed(self):
        proc = self.run_shell("2>&-")
        self.assertEqual(proc.returncode, 0)

    def test_stdout_a_pipe_whose_reader_has_gone(self):
        proc = subprocess.Popen([sys.executable, SCRIPT, "context"], stdin=subprocess.PIPE,
                                stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=self.child_env())
        proc.stdout.close()
        _, err = proc.communicate(INPUT.encode(), timeout=20)
        self.assertEqual(proc.returncode, 0)
        self.assertEqual(err, b"")

    def test_no_subcommand(self):
        self.assert_quiet(self.run_shell("", args=()))

    def test_an_unknown_subcommand(self):
        self.assert_quiet(self.run_shell("", args=("bogus",)))

    def test_an_argument_that_is_not_valid_text(self):
        proc = subprocess.run([sys.executable, SCRIPT, b"\xff\xfe"], input=INPUT, capture_output=True,
                              text=True, env=self.child_env(), timeout=20)
        self.assert_quiet(proc)

    def test_binary_garbage_on_stdin(self):
        proc = subprocess.run([sys.executable, SCRIPT, "context"], input=b"\xff\xfe\x00{", capture_output=True,
                              env=self.child_env(), timeout=20)
        self.assertEqual((proc.returncode, proc.stdout, proc.stderr), (0, b"", b""))


if __name__ == "__main__":
    unittest.main()
