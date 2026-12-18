"""import-memories: auto-memory feedback files as instincts. All file content here is invented."""
import datetime
import io
import json
import os
import socket
import subprocess
import time
import unittest
from unittest import mock

from support import TOKEN, HookTestCase, hi
from test_capture import FakeChild

ORIGINAL_RUN_CHILD = hi.run_child

UUID1 = "00000000-0000-0000-0000-0000000000a1"
ACCEPTED = {"accepted": True, "reason": None, "instinct_id": UUID1, "created": True, "support_rows": 1,
            "strength": 40, "on": True, "scope_kind": "global"}
PROJECT = "-work-demo"
BODY_A = "Always run the formatter before committing changes.\n\nWhy: reviews stay small."
BODY_B = "Never deploy on a Friday afternoon.\n\nWhy: nobody is around to watch it."
MTIME = 1765000000  # a fixed modification time, so that observed_at can be compared


def formulated(text):
    """A formulation answer whose quote is the first line of the body handed to the model."""
    body = text.split("\n", 1)[1].rsplit("\n", 1)[0]
    first = body.split("\n", 1)[0]
    return {"trigger": "When working on " + first[:20], "action": "Follow: " + first[:60], "why": "",
            "scope": "global", "quote": first}


def front(kind="feedback", nested=False, newline="\n"):
    if nested:
        lines = ["---", "name: invented", "description: an invented note", "metadata:", "  node_type: memory",
                 "  type: " + kind, "  modified: 2026-01-01", "---"]
    else:
        lines = ["---", "name: invented", "description: an invented note", "type: " + kind, "---"]
    return newline.join(lines) + newline


class ImportCase(HookTestCase):
    def setUp(self):
        super().setUp()
        self.instance = self.start_instance()
        self.instance.routes["/hooks/instincts/nearby"] = (200, {"items": []})
        self.instance.routes["/hooks/instincts/observe"] = (200, ACCEPTED)
        self.root = os.path.join(self._tmp.name, "projects")
        os.makedirs(self.root)
        # The filesystem PROJECT ("-work-demo") is resolved against: a repository at <fs>/work/demo.
        self.fs = os.path.join(self._tmp.name, "fs")
        patcher = mock.patch.object(hi, "IMPORT_FS_ROOT", self.fs)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.repo = os.path.join(self.fs, "work", "demo")
        os.makedirs(self.repo)
        subprocess.run(["git", "init", "-q", self.repo], check=True)
        subprocess.run(["git", "-C", self.repo, "remote", "add", "origin", "git@example.com:team/demo.git"], check=True)
        self.child = self.use_child()

    def use_child(self, formulate=formulated, judge=None):
        child = FakeChild(formulate=formulate, judge=judge)
        patcher = mock.patch.object(hi, "run_child", child)
        patcher.start()
        self.addCleanup(patcher.stop)
        return child

    def write(self, name, body, project=PROJECT, head=None, raw=None):
        directory = os.path.join(self.root, project, "memory")
        os.makedirs(directory, exist_ok=True)
        path = os.path.join(directory, name)
        with open(path, "wb") as f:
            f.write(raw if raw is not None else ((front() if head is None else head) + body).encode("utf-8"))
        os.utime(path, (MTIME, MTIME))
        return path

    def run_import(self, *args, env=None):
        out, err = io.StringIO(), io.StringIO()
        argv = ["import-memories", "--root", self.root] + list(args)
        code = hi.main(argv, io.StringIO(""), out, env if env is not None else self.env(), stderr=err)
        return code, out.getvalue(), err.getvalue()

    def record(self):
        with open(os.path.join(self.outbox_dir, "imported.json"), encoding="utf-8") as f:
            return json.load(f)

    def observed(self):
        return [r["body"] for r in self.instance.requests if r["path"] == "/hooks/instincts/observe"]

    def paths(self):
        return [r["path"] for r in self.instance.requests]


class SelectionTest(ImportCase):
    def test_only_feedback_files_in_a_memory_directory_are_read(self):
        self.write("top.md", BODY_A)
        self.write("nested.md", BODY_B, head=front(nested=True))
        self.write("user.md", "I like tea and invented things.", head=front("user"))
        self.write("MEMORY.md", "- [Top](top.md) an index line", head=front())
        self.write("notes.txt", BODY_A)
        os.makedirs(os.path.join(self.root, PROJECT, "other"))
        with open(os.path.join(self.root, PROJECT, "other", "loose.md"), "w") as f:
            f.write(front() + "Loose rule outside the memory directory.")
        code, out, _ = self.run_import("--dry-run")
        self.assertEqual(code, 0)
        self.assertEqual(sorted(self.child.messages(hi.FORMULATE_SYSTEM)), sorted([
            "<user_message>\n" + BODY_A + "\n</user_message>", "<user_message>\n" + BODY_B + "\n</user_message>"]))
        self.assertEqual(self.child.calls[0]["schema"], hi.FORMULATE_SCHEMA)

    def test_the_body_is_cut_to_1500_characters_and_surrounding_blank_lines_go(self):
        body = "Keep commits small and focused always. " + "x" * 3000
        self.write("long.md", "\n\n" + body + "\n\n")
        self.run_import("--dry-run")
        message = self.child.messages(hi.FORMULATE_SYSTEM)[0]
        self.assertEqual(message, "<user_message>\n" + body[:1500] + "\n</user_message>")

    def test_a_body_holding_a_configured_token_is_skipped_as_a_secret(self):
        for token_env in ({}, {"HIVEMEM_ADMIN_TOKEN": "admin-token-value"}):
            with self.subTest(env=token_env):
                token = token_env.get("HIVEMEM_ADMIN_TOKEN", TOKEN)
                self.write("tok.md", "Keep commits small, here is " + token + " for later.")
                code, out, _ = self.run_import("--dry-run", env=self.env(**token_env))
                self.assertEqual(code, 0)
                self.assertNotIn(token, out)
                self.assertIn("secret: 1", out)
        self.assertEqual(self.child.calls, [])

    def test_dry_run_prints_one_line_per_file_and_sends_nothing(self):
        self.write("top.md", BODY_A)
        self.write("nested.md", BODY_B, head=front(nested=True))
        code, out, _ = self.run_import("--dry-run")
        self.assertEqual(code, 0)
        lines = [json.loads(line) for line in out.splitlines() if line.startswith("{")]
        self.assertEqual(sorted(line["file"] for line in lines), [PROJECT + "/nested.md", PROJECT + "/top.md"])
        sent = {line["file"]: line["observe"] for line in lines}
        self.assertEqual(sent[PROJECT + "/top.md"]["source"], "import")
        self.assertEqual(sent[PROJECT + "/top.md"]["scope"], "project")
        self.assertEqual(sent[PROJECT + "/top.md"]["project_label"], "demo")
        self.assertIs(sent[PROJECT + "/top.md"]["marker"], False)
        self.assertEqual(sent[PROJECT + "/top.md"]["quote"], BODY_A.split("\n")[0])
        self.assertEqual(self.instance.requests, [])
        self.assertEqual(self.child.messages(hi.JUDGE_SYSTEM), [])
        self.assertFalse(os.path.exists(os.path.join(self.outbox_dir, "imported.json")))

    def test_a_missing_root_exits_zero(self):
        out, err = io.StringIO(), io.StringIO()
        code = hi.main(["import-memories", "--root", os.path.join(self._tmp.name, "absent")], io.StringIO(""),
                       out, self.env(), stderr=err)
        self.assertEqual(code, 0)
        self.assertEqual(self.instance.requests, [])
        self.assertIn("absent", out.getvalue() + err.getvalue())

    def test_an_unknown_option_is_an_error(self):
        code, _, err = self.run_import("--bogus")
        self.assertNotEqual(code, 0)
        self.assertIn("--bogus", err)


class DeliveryTest(ImportCase):
    def test_each_file_goes_through_formulation_nearby_judge_and_observe(self):
        self.instance.routes["/hooks/instincts/nearby"] = (200, {"items": [
            {"id": UUID1, "trigger": "When committing code", "action": "Format first."}]})
        child = self.use_child(judge={"relation": "same", "id": "R01"})
        self.write("top.md", BODY_A)
        code, out, _ = self.run_import()
        self.assertEqual(code, 0)
        self.assertEqual(self.paths(), ["/hooks/instincts/nearby", "/hooks/instincts/observe"])
        self.assertEqual(len(child.messages(hi.FORMULATE_SYSTEM)), 1)
        self.assertEqual(child.messages(hi.JUDGE_SYSTEM), [
            "<existing_rules>\nR01: When committing code -> Format first.\n</existing_rules>\n<new_rule>\n"
            "When working on Always run the forma -> Follow: Always run the formatter before committing changes.\n"
            "</new_rule>"])
        body = self.observed()[0]
        expected_time = datetime.datetime.fromtimestamp(MTIME).astimezone().isoformat(timespec="seconds")
        expected = {"kind": "support", "relation": "same", "instinct_id": UUID1, "marker": False,
                    "source": "import", "source_ref": "top.md", "scope": "project",
                    "project_key": hi.project_key(self.repo)[0], "project_label": "demo",
                    "session_id": "import:%s:%s/top.md" % (socket.gethostname(), PROJECT),
                    "machine": socket.gethostname(), "quote": BODY_A.split("\n")[0], "observed_at": expected_time}
        self.assertEqual({k: body.get(k) for k in expected}, expected)
        self.assertEqual(self.instance.requests[0]["body"]["project_key"], body["project_key"])
        self.assertIn("top.md", out)

    def test_no_nearby_items_means_new_without_a_judge_call(self):
        self.write("top.md", BODY_A)
        self.run_import()
        self.assertEqual(self.child.messages(hi.JUDGE_SYSTEM), [])
        self.assertEqual(self.observed()[0]["relation"], "new")

    def test_the_admin_token_is_used_and_the_hook_token_is_the_fallback(self):
        self.write("top.md", BODY_A)
        self.run_import(env=self.env(HIVEMEM_ADMIN_TOKEN="admin-token"))
        self.assertEqual({r["headers"]["Authorization"] for r in self.instance.requests}, {"Bearer admin-token"})
        self.instance.requests.clear()
        self.run_import("--force")
        self.assertEqual({r["headers"]["Authorization"] for r in self.instance.requests}, {"Bearer " + TOKEN})

    def test_a_second_run_skips_recorded_files_and_force_posts_the_same_keys(self):
        self.write("top.md", BODY_A)
        self.write("nested.md", BODY_B, head=front(nested=True))
        self.assertEqual(self.run_import()[0], 0)
        first = sorted(b["session_id"] for b in self.observed())
        self.assertEqual(len(first), 2)
        self.instance.requests.clear()
        code, out, _ = self.run_import()
        self.assertEqual(code, 0)
        self.assertEqual(self.instance.requests, [])
        self.assertIn("already imported", out)
        code, out, _ = self.run_import("--dry-run")
        self.assertEqual(sorted(json.loads(line)["skipped"] for line in out.splitlines() if line.startswith("{")),
                         ["already imported", "already imported"])
        self.assertEqual(self.instance.requests, [])
        code, _, _ = self.run_import("--force")
        self.assertEqual(sorted(b["session_id"] for b in self.observed()), first)

    def test_a_changed_file_is_imported_again(self):
        path = self.write("top.md", BODY_A)
        self.run_import()
        self.instance.requests.clear()
        os.utime(path, (MTIME + 60, MTIME + 60))
        self.run_import()
        self.assertEqual(len(self.observed()), 1)

    def test_the_record_holds_path_size_and_mtime_in_a_private_directory(self):
        path = self.write("top.md", BODY_A)
        self.run_import()
        record = self.record()
        entry = record["files"][os.path.abspath(path)]
        self.assertEqual(entry["size"], os.stat(path).st_size)
        self.assertEqual(entry["mtime_ns"], os.stat(path).st_mtime_ns)
        self.assertEqual(os.stat(self.outbox_dir).st_mode & 0o777, 0o700)
        self.assertFalse(os.path.exists(os.path.join(self.state_dir, "imported.json")))

    def test_a_file_with_a_secret_is_skipped_and_counted(self):
        secret = "api_key=" + "9f8e7d6c5b4a3f2e"  # credential-shaped on purpose, built at run time
        self.write("leak.md", "Use the service with " + secret + " always.")
        self.write("top.md", BODY_A)
        code, out, err = self.run_import()
        self.assertEqual(code, 0)
        self.assertEqual(len(self.child.messages(hi.FORMULATE_SYSTEM)), 1)
        self.assertEqual([b["source_ref"] for b in self.observed()], ["top.md"])
        self.assertNotIn("9f8e7d6c5b4a3f2e", out + err)
        self.assertIn("leak.md", err)
        self.assertIn("secret: 1", out)

    def test_a_quote_not_in_the_body_skips_the_file(self):
        self.use_child(formulate=lambda m: dict(formulated(m), quote="words the file never had"))
        self.write("top.md", BODY_A)
        code, _, err = self.run_import()
        self.assertEqual(code, 0)
        self.assertEqual(self.observed(), [])
        self.assertIn("quote", err)

    def test_a_short_quote_falls_back_to_the_start_of_the_body(self):
        self.use_child(formulate=lambda m: dict(formulated(m), quote="formatter"))
        long_body = "Always run the formatter " + "and then check the result carefully " * 10
        self.write("top.md", long_body)
        self.run_import()
        self.assertEqual(self.observed()[0]["quote"], long_body[:200].strip())


class StopTest(ImportCase):
    def test_the_daily_cap_stops_the_import(self):
        self.instance.routes["/hooks/instincts/observe"] = (200, {"accepted": False, "reason": "daily_cap"})
        for n in range(3):
            self.write("rule%d.md" % n, "Rule number %d is to keep the build green." % n)
        self.write("rule9.md", "A user note, not feedback.", head=front("user"))
        code, _, err = self.run_import()
        self.assertNotEqual(code, 0)
        self.assertEqual(len(self.observed()), 1)
        self.assertIn("3 files remain", err)
        self.assertIn("admin token", err)
        self.assertFalse(os.path.exists(os.path.join(self.outbox_dir, "imported.json")))

    def test_another_refusal_skips_the_file_and_goes_on(self):
        self.instance.routes["/hooks/instincts/observe"] = (200, {"accepted": False, "reason": "invalid"})
        self.write("a.md", BODY_A)
        self.write("b.md", BODY_B)
        code, _, err = self.run_import()
        self.assertEqual(code, 0)
        self.assertEqual(len(self.observed()), 2)
        self.assertIn("invalid", err)
        self.assertFalse(os.path.exists(os.path.join(self.outbox_dir, "imported.json")))

    def test_a_failed_model_call_stops_and_keeps_what_was_recorded(self):
        answers = iter([True, False])
        self.use_child(formulate=lambda m: formulated(m) if next(answers) else None)
        self.write("a.md", BODY_A)
        self.write("b.md", BODY_B)
        code, _, err = self.run_import()
        self.assertNotEqual(code, 0)
        self.assertIn("model", err)
        record = self.record()
        self.assertEqual([os.path.basename(p) for p in record["files"]], ["a.md"])

    def test_an_unreachable_server_stops_the_import(self):
        self.write("a.md", BODY_A)
        env = self.env(HIVEMEM_URL="http://127.0.0.1:9")
        code, _, err = self.run_import(env=env)
        self.assertNotEqual(code, 0)
        self.assertIn("server", err)

    def test_without_a_server_configuration_only_a_dry_run_works(self):
        self.write("a.md", BODY_A)
        env = {k: v for k, v in self.env().items() if k != "HIVEMEM_HOOK_TOKEN"}
        code, _, err = self.run_import(env=env)
        self.assertNotEqual(code, 0)
        self.assertIn("HIVEMEM_ADMIN_TOKEN", err)
        self.assertEqual(self.run_import("--dry-run", env=env)[0], 0)


class ProjectScopeTest(ImportCase):
    """An imported rule always belongs to the project its memory file belongs to; the model's
    scope is ignored."""

    def test_a_global_answer_is_sent_with_the_project_scope(self):
        for scope in ("global", "project"):
            with self.subTest(scope=scope):
                self.instance.requests.clear()
                self.use_child(formulate=lambda m, scope=scope: dict(formulated(m), scope=scope))
                self.write("top.md", BODY_A)
                self.run_import("--force")
                body = self.observed()[0]
                self.assertEqual((body["scope"], body["project_label"]), ("project", "demo"))
                self.assertEqual(body["project_key"], hi.project_key(self.repo)[0])

    def test_a_project_that_is_not_a_repository_is_skipped_even_for_a_global_answer(self):
        os.makedirs(os.path.join(self.fs, "work", "plain"))
        self.write("top.md", BODY_A, project="-work-plain")
        code, _, err = self.run_import()
        self.assertEqual(code, 0)
        self.assertEqual(self.observed(), [])
        self.assertIn("project not found on this machine", err)

    def test_an_unresolvable_project_is_skipped_never_widened(self):
        self.write("top.md", BODY_A, project="-work-absent")
        code, _, err = self.run_import()
        self.assertEqual(code, 0)
        self.assertEqual(self.observed(), [])
        self.assertIn("project not found on this machine", err)


class SecretFixTest(ImportCase):
    def test_the_hook_token_stays_a_secret_when_an_admin_token_is_set(self):
        for token in (TOKEN, "admin-token-value"):
            with self.subTest(token=token):
                self.instance.requests.clear()
                self.write("tok.md", "Keep commits small and use " + token + " for the server.")
                self.write("top.md", BODY_A)
                code, out, err = self.run_import("--force", env=self.env(HIVEMEM_ADMIN_TOKEN="admin-token-value"))
                self.assertEqual(code, 0)
                self.assertIn("secret: 1", out)
                self.assertIn("tok.md", err)
                for message in self.child.messages(hi.FORMULATE_SYSTEM) + self.child.messages(hi.JUDGE_SYSTEM):
                    self.assertNotIn(token, message)
                for r in self.instance.requests:
                    self.assertNotIn(token, json.dumps(r["body"]))
                self.assertEqual([b["source_ref"] for b in self.observed()], ["top.md"])

    def test_a_secret_straddling_the_fallback_cut_is_never_sent(self):
        secret = "api_key=" + "9f8e7d6c5b4a3f2e"  # credential-shaped on purpose, built at run time
        body = "Keep the formatter on. " + "y" * (189 - len("Keep the formatter on. ")) + " " + secret + " end."
        self.assertLess(body.index(secret), 200)
        self.assertGreater(body.index(secret) + len(secret), 200)
        self.use_child(formulate=lambda m: dict(formulated(m), quote="formatter"))
        self.write("cut.md", body)
        code, out, _ = self.run_import()
        self.assertEqual(code, 0)
        self.assertEqual(self.observed(), [])
        self.assertIn("secret: 1", out)


class ResolverTest(unittest.TestCase):
    def setUp(self):
        import tempfile
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.fs = self._tmp.name

    def make(self, *parts):
        path = os.path.join(self.fs, *parts)
        os.makedirs(path)
        return path

    def test_plain_path(self):
        path = self.make("srv", "work", "demo")
        self.assertEqual(hi.resolve_project_dir("-srv-work-demo", self.fs), path)

    def test_dash_underscore_and_dot_inside_a_name(self):
        for name in ("my-tool", "my_tool", "my.tool"):
            with self.subTest(name=name):
                path = self.make("p", name)
                self.assertEqual(hi.resolve_project_dir("-p-my-tool", self.fs), path)
                os.rmdir(path)

    def test_a_hidden_directory(self):
        path = self.make("home", ".config", "demo")
        self.assertEqual(hi.resolve_project_dir("-home--config-demo", self.fs), path)

    def test_a_separator_that_leads_nowhere_falls_back_to_a_literal(self):
        self.make("srv", "app")  # /srv/app exists, but the project is /srv/app-two
        path = self.make("srv", "app-two")
        self.assertEqual(hi.resolve_project_dir("-srv-app-two", self.fs), path)

    def test_no_match(self):
        self.make("srv")
        self.assertIsNone(hi.resolve_project_dir("-srv-absent", self.fs))
        self.assertIsNone(hi.resolve_project_dir("not-encoded", self.fs))
        self.assertIsNone(hi.resolve_project_dir("", self.fs))

    def test_a_file_is_not_a_project_directory(self):
        self.make("srv")
        open(os.path.join(self.fs, "srv", "demo"), "w").close()
        self.assertIsNone(hi.resolve_project_dir("-srv-demo", self.fs))

    def test_a_component_with_ten_underscores_resolves(self):
        path = self.make("p", "a_b_c_d_e_f_g_h_i_j_k")
        started = time.monotonic()
        self.assertEqual(hi.resolve_project_dir("-p-a-b-c-d-e-f-g-h-i-j-k", self.fs), path)
        self.assertLess(time.monotonic() - started, 1)

    def test_a_dot_dot_shape_never_resolves(self):
        self.make("srv")
        self.make("etc2")
        self.assertIsNone(hi.resolve_project_dir("-srv----etc2", self.fs))

    def test_an_ambiguous_pair_resolves_to_the_nested_path(self):
        nested = self.make("a", "b")
        self.make("a-b")
        # Entries are tried in sorted order, depth first: "a" before "a-b", so a/b wins.
        self.assertEqual(hi.resolve_project_dir("-a-b", self.fs), nested)

    def test_a_symlink_is_followed_only_when_it_stays_under_the_root(self):
        target = self.make("real", "demo")
        os.symlink(os.path.join(self.fs, "real"), os.path.join(self.fs, "link"))
        self.assertEqual(hi.resolve_project_dir("-link-demo", self.fs), os.path.join(self.fs, "link", "demo"))
        self.assertTrue(os.path.isdir(target))
        import tempfile
        outside = tempfile.mkdtemp()
        self.addCleanup(os.rmdir, outside)  # cleanups run last-in first-out: demo goes first
        self.addCleanup(os.rmdir, os.path.join(outside, "demo"))
        os.mkdir(os.path.join(outside, "demo"))
        os.symlink(outside, os.path.join(self.fs, "away"))
        self.assertIsNone(hi.resolve_project_dir("-away-demo", self.fs))
        os.symlink(os.path.join(outside, "demo"), os.path.join(self.fs, "awaydemo"))
        self.assertIsNone(hi.resolve_project_dir("-awaydemo", self.fs))

    def test_gives_up_after_2000_listed_entries(self):
        for n in range(2100):
            os.mkdir(os.path.join(self.fs, "a%04d" % n))
        self.make("b")
        started = time.monotonic()
        self.assertIsNone(hi.resolve_project_dir("-b", self.fs))
        self.assertLess(time.monotonic() - started, 5)

    def test_a_small_directory_is_within_the_bound(self):
        for n in range(100):
            os.mkdir(os.path.join(self.fs, "a%04d" % n))
        path = self.make("b")
        self.assertEqual(hi.resolve_project_dir("-b", self.fs), path)


class RobustnessTest(ImportCase):
    def test_broken_files_are_reported_and_skipped(self):
        self.write("no-front.md", "", raw=b"Just text without any front matter here.")
        self.write("unterminated.md", "", raw=b"---\ntype: feedback\nname: x\nNo closing line at all.")
        self.write("empty.md", "   \n")
        self.write("latin1.md", "", raw=(front() + "Caf\xe9 rules apply.").encode("latin-1"))
        self.write("huge.md", "Keep it small. " * 100000)
        os.makedirs(os.path.join(self.root, PROJECT, "memory", "folder.md"))
        outside = os.path.join(self._tmp.name, "outside.md")
        with open(outside, "w") as f:
            f.write(front() + "A rule that lives outside the root entirely.")
        os.symlink(outside, os.path.join(self.root, PROJECT, "memory", "link.md"))
        crlf = self.write("crlf.md", "", raw=(front(newline="\r\n") + "Windows line endings work.\r\n").encode())
        unreadable = self.write("locked.md", BODY_B)
        real_open = open

        def guarded_open(path, *args, **kwargs):
            if path == unreadable:
                raise PermissionError(13, "Permission denied")
            return real_open(path, *args, **kwargs)

        with mock.patch("builtins.open", guarded_open):
            code, out, err = self.run_import("--dry-run")
        self.assertEqual(code, 0)
        for name in ("no-front.md", "unterminated.md", "empty.md", "latin1.md", "huge.md", "folder.md",
                     "link.md", "locked.md"):
            self.assertIn(name, out + err, name)
        self.assertEqual(self.child.messages(hi.FORMULATE_SYSTEM),
                         ["<user_message>\nWindows line endings work.\n</user_message>"])
        self.assertTrue(os.path.exists(crlf))

    def test_an_unreadable_root_entry_does_not_stop_the_run(self):
        open(os.path.join(self.root, "stray-file"), "w").close()
        self.write("top.md", BODY_A)
        code, _, _ = self.run_import()
        self.assertEqual(code, 0)
        self.assertEqual(len(self.observed()), 1)


class FrontMatterTest(unittest.TestCase):
    def test_top_level_and_metadata(self):
        meta, body = hi.parse_front_matter("---\nname: a\ntype: 'feedback'\n---\nbody\n")
        self.assertEqual((meta["type"], body), ("feedback", "body\n"))
        meta, _ = hi.parse_front_matter("---\nmetadata:\n  type: \"feedback\"\n  other: x\nname: n\n---\n")
        self.assertEqual(meta["metadata"], {"type": "feedback", "other": "x"})
        self.assertTrue(hi.is_feedback(meta))

    def test_without_or_unterminated(self):
        self.assertIsNone(hi.parse_front_matter("no front matter"))
        self.assertIsNone(hi.parse_front_matter("---\ntype: feedback\n"))
        self.assertFalse(hi.is_feedback({"type": "user", "metadata": {"type": "project"}}))

    def test_only_the_first_level_under_metadata_counts(self):
        meta, _ = hi.parse_front_matter("---\ntype: project\nmetadata:\n  origin:\n    type: feedback\n---\nx")
        self.assertFalse(hi.is_feedback(meta))
        self.assertNotIn("type", meta["metadata"])
        self.assertNotIn("origin", meta["metadata"])
        meta, _ = hi.parse_front_matter("---\nmetadata:\n  origin:\n    kind: x\n  type: feedback\n---\nx")
        self.assertTrue(hi.is_feedback(meta))
        meta, _ = hi.parse_front_matter("---\nmetadata:\n    type: user\n  type: feedback\n---\nx")
        self.assertEqual(meta["metadata"], {"type": "user"})

    def test_indented_lines_belong_only_to_metadata(self):
        meta, _ = hi.parse_front_matter("---\nname: n\n  type: feedback\n---\nx")
        self.assertFalse(hi.is_feedback(meta))



class FixRoundOneTest(ImportCase):
    def test_a_project_not_on_this_machine_is_skipped_before_the_model_call(self):
        self.write("top.md", BODY_A, project="-work-absent")
        code, _, err = self.run_import()
        self.assertEqual(code, 0)
        self.assertEqual(self.child.calls, [])
        self.assertIn("project not found on this machine", err)

    def test_a_failed_model_call_trips_no_breaker(self):
        patcher = mock.patch.object(hi, "run_child", hi.run_child.__wrapped__ if hasattr(hi.run_child, "__wrapped__")
                                    else ORIGINAL_RUN_CHILD)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.write("top.md", BODY_A)
        empty = os.path.join(self._tmp.name, "empty-path")
        os.mkdir(empty)
        code, _, err = self.run_import(env=self.env(PATH=empty))
        self.assertNotEqual(code, 0)
        self.assertIn("child_missing", err)
        self.assertFalse(os.path.exists(os.path.join(self.state_dir, "breaker-" + hi.CHILD_BREAKER)))
        self.assertFalse(hi.Breaker(self.state_dir, hi.CHILD_BREAKER).open())

    def test_a_missing_feature_on_nearby_stops_the_run(self):
        for status in (404, 405):
            with self.subTest(status=status):
                self.instance.requests.clear()
                self.instance.routes["/hooks/instincts/nearby"] = (status, {})
                self.write("a.md", BODY_A)
                self.write("b.md", BODY_B)
                code, _, err = self.run_import()
                self.assertNotEqual(code, 0)
                self.assertEqual(self.paths(), ["/hooks/instincts/nearby"])
                self.assertIn(str(status), err)

    def test_a_rejected_token_is_reported_with_its_status_and_stops(self):
        for path in ("/hooks/instincts/nearby", "/hooks/instincts/observe"):
            for status in (401, 403):
                with self.subTest(path=path, status=status):
                    self.instance.requests.clear()
                    self.instance.routes["/hooks/instincts/nearby"] = (200, {"items": []})
                    self.instance.routes["/hooks/instincts/observe"] = (200, ACCEPTED)
                    self.instance.routes[path] = (status, {})
                    self.write("a.md", BODY_A)
                    self.write("b.md", BODY_B)
                    code, _, err = self.run_import()
                    self.assertNotEqual(code, 0)
                    self.assertIn("token rejected (%d)" % status, err)
                    self.assertNotIn("not available", err)
                    self.assertEqual(len([p for p in self.paths() if p == path]), 1)

    def test_the_daily_cap_counts_only_files_still_to_import(self):
        self.write("z.md", BODY_A)  # recorded, and after the file where the cap stops the run
        self.run_import()
        self.instance.routes["/hooks/instincts/observe"] = (200, {"accepted": False, "reason": "daily_cap"})
        for n in range(2):
            self.write("rule%d.md" % n, "Rule number %d is to keep the build green." % n)
        code, _, err = self.run_import()
        self.assertNotEqual(code, 0)
        self.assertIn("2 files remain", err)

    def test_a_record_that_cannot_be_written_is_reported(self):
        self.write("a.md", BODY_A)
        with mock.patch.object(hi.ImportRecord, "add", side_effect=OSError(28, "No space left on device")):
            code, out, err = self.run_import()
        self.assertEqual(code, 0)
        self.assertEqual(len(self.observed()), 1)
        self.assertIn("a.md: imported but not recorded", out + err)
        self.assertNotIn("skipped -work-demo", out + err)

    def test_a_secret_in_the_file_or_directory_name_skips_the_file(self):
        secret = "api_key=" + "9f8e7d6c5b4a3f2e"  # credential-shaped on purpose, built at run time
        self.write(secret + ".md", BODY_A)
        os.makedirs(os.path.join(self.fs, "work", "x"))
        self.write("top.md", BODY_B, project="-work-" + TOKEN)
        code, out, err = self.run_import()
        self.assertEqual(code, 0)
        self.assertEqual(self.child.calls, [])
        self.assertEqual(self.observed(), [])
        self.assertIn("secret: 2", out)
        self.assertNotIn("9f8e7d6c5b4a3f2e", out + err)
        self.assertNotIn(TOKEN, out + err)

    def test_a_fifo_is_skipped_without_blocking(self):
        directory = os.path.join(self.root, PROJECT, "memory")
        os.makedirs(directory)
        os.mkfifo(os.path.join(directory, "pipe.md"))
        self.write("top.md", BODY_A)
        code, out, err = self.run_import()
        self.assertEqual(code, 0)
        self.assertIn("pipe.md: not a regular file", err)
        self.assertEqual(len(self.observed()), 1)

    def test_a_symlinked_memory_directory_is_skipped(self):
        outside = os.path.join(self._tmp.name, "elsewhere")
        os.makedirs(outside)
        with open(os.path.join(outside, "top.md"), "w") as f:
            f.write(front() + BODY_A)
        os.makedirs(os.path.join(self.root, PROJECT))
        os.symlink(outside, os.path.join(self.root, PROJECT, "memory"))
        code, _, err = self.run_import()
        self.assertEqual(code, 0)
        self.assertIn("top.md: links outside the root", err)
        self.assertEqual(self.observed(), [])

    def test_a_symlinked_project_directory_is_skipped(self):
        outside = os.path.join(self._tmp.name, "elsewhere-project")
        os.makedirs(os.path.join(outside, "memory"))
        with open(os.path.join(outside, "memory", "top.md"), "w") as f:
            f.write(front() + BODY_A)
        os.symlink(outside, os.path.join(self.root, PROJECT))
        code, _, err = self.run_import()
        self.assertEqual(code, 0)
        self.assertIn("top.md: links outside the root", err)
        self.assertEqual(self.observed(), [])

    def test_the_record_lives_in_the_durable_directory(self):
        self.write("a.md", BODY_A)
        self.run_import()
        self.assertTrue(os.path.exists(os.path.join(self.outbox_dir, "imported.json")))
        self.assertFalse(os.path.exists(os.path.join(self.state_dir, "imported.json")))
        # A new runtime directory (a reboot) changes nothing: the second run still skips the file.
        self.instance.requests.clear()
        code, out, _ = self.run_import(env=self.env(HIVEMEM_INSTINCT_STATE_DIR=os.path.join(self._tmp.name, "s2")))
        self.assertEqual(self.instance.requests, [])
        self.assertIn("already imported", out)


class ContradictionTest(ImportCase):
    def test_a_file_the_judge_calls_an_exception_is_imported_as_new(self):
        self.instance.routes["/hooks/instincts/nearby"] = (200, {"items": [
            {"id": UUID1, "trigger": "When committing code", "action": "Format first."}]})
        self.use_child(judge={"relation": "exception", "id": "R01"})
        self.write("a.md", BODY_A)
        code, out, err = self.run_import()
        self.assertEqual(code, 0)
        body = self.observed()[0]
        self.assertEqual(body["relation"], "new")
        self.assertNotIn("instinct_id", body)
        self.assertIn("imported: 1", out)
        self.assertNotIn("contradicts", err)

    def test_a_file_the_judge_calls_opposite_is_not_imported(self):
        self.instance.routes["/hooks/instincts/nearby"] = (200, {"items": [
            {"id": UUID1, "trigger": "When committing code", "action": "Never run the formatter."}]})
        self.use_child(judge={"relation": "opposite", "id": "R01"})
        self.write("a.md", BODY_A)
        self.write("b.md", BODY_B)
        code, out, err = self.run_import()
        self.assertEqual(code, 0)
        self.assertIn("a.md: contradicts an existing rule (%s), not imported" % UUID1, err)
        self.assertEqual(self.observed(), [])
        self.assertFalse(os.path.exists(os.path.join(self.outbox_dir, "imported.json")))
        self.assertIn("skipped: 2", out)


if __name__ == "__main__":
    unittest.main()
