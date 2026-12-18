import os
import re
import unittest

from support import HookTestCase, hi

SPELLINGS = [
    "git@example.com:owner/repo.git",
    "https://example.com/owner/repo",
    "https://user:pw@example.com/owner/repo.git",
    "ssh://git@example.com/owner/repo/",
    "HTTPS://EXAMPLE.com/owner/repo.git",
]


class ProjectKeyTest(HookTestCase):
    def test_all_spellings_of_one_remote_give_the_same_key(self):
        keys = set()
        for i, url in enumerate(SPELLINGS):
            repo = self.make_repo("r%d" % i, url)
            key, label = hi.project_key(repo)
            self.assertRegex(key, r"^[0-9a-f]{16}$")
            self.assertEqual(label, "repo")
            keys.add(key)
        self.assertEqual(len(keys), 1)

    def test_a_port_is_not_part_of_the_key(self):
        a = hi.project_key(self.make_repo("a", "ssh://git@example.com:2222/owner/repo.git"))
        b = hi.project_key(self.make_repo("b", "git@example.com:owner/repo.git"))
        self.assertEqual(a, b)

    def test_different_repositories_differ(self):
        a = hi.project_key(self.make_repo("a", "https://example.com/owner/one"))[0]
        b = hi.project_key(self.make_repo("b", "https://example.com/owner/two"))[0]
        self.assertNotEqual(a, b)

    def test_a_repository_without_remote_uses_the_main_worktree_path(self):
        repo = self.make_repo("plain")
        key, label = hi.project_key(repo)
        self.assertRegex(key, r"^[0-9a-f]{16}$")
        self.assertEqual(label, "plain")
        self.assertEqual(hi.project_key(repo + "/")[0], key)

    def test_a_directory_outside_any_repository_has_no_project(self):
        import os

        outside = os.path.join(self._tmp.name, "outside")
        os.makedirs(outside)
        self.assertEqual(hi.project_key(outside), (None, None))
        self.assertEqual(hi.project_key(os.path.join(outside, "missing")), (None, None))
        self.assertEqual(hi.project_key(None), (None, None))

    def old_git_on_path(self):
        """Puts a git first on PATH that refuses --path-format (added in git 2.31), like an old git."""
        import shutil
        import stat
        from unittest import mock

        real = shutil.which("git")
        wrapper_dir = os.path.join(self._tmp.name, "oldgit")
        os.makedirs(wrapper_dir)
        wrapper = os.path.join(wrapper_dir, "git")
        with open(wrapper, "w") as f:
            f.write('#!/bin/sh\nfor a in "$@"; do case "$a" in --path-format*) echo "unknown option" >&2; exit 129;; esac; done\nexec %s "$@"\n' % real)
        os.chmod(wrapper, os.stat(wrapper).st_mode | stat.S_IXUSR)
        patcher = mock.patch.dict(os.environ, {"PATH": wrapper_dir + os.pathsep + os.environ["PATH"]})
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_a_linked_worktree_without_origin_has_the_key_of_the_main_repository(self):
        import subprocess

        self.old_git_on_path()
        repo = self.make_repo("main-repo")
        identity = ["-c", "user.name=t", "-c", "user.email=t@example.com"]
        subprocess.run(["git", "-C", repo, *identity, "commit", "-q", "--allow-empty", "-m", "x"], check=True)
        linked = os.path.join(self._tmp.name, "linked")
        subprocess.run(["git", "-C", repo, "worktree", "add", "-q", linked], check=True)
        self.assertEqual(hi.project_key(linked), hi.project_key(repo))
        self.assertEqual(hi.project_key(linked)[1], "main-repo")
        sub = os.path.join(repo, "sub")
        os.makedirs(sub)
        self.assertEqual(hi.project_key(sub), hi.project_key(repo))

    def test_the_answer_is_cached_per_cwd(self):
        import os
        import subprocess

        repo = self.make_repo("cached", "https://example.com/owner/repo")
        first = hi.project_key(repo, self.state_dir)
        subprocess.run(["git", "-C", repo, "remote", "set-url", "origin", "https://example.com/other/thing"],
                       check=True)
        self.assertEqual(hi.project_key(repo, self.state_dir), first)
        self.assertNotEqual(hi.project_key(repo), first)
        self.assertTrue(os.path.exists(os.path.join(self.state_dir, "projects.json")))

    def test_normalize_remote(self):
        self.assertEqual(hi.normalize_remote("git@Example.com:owner/repo.git"), "example.com/owner/repo")
        self.assertIsNone(hi.normalize_remote(""))
        self.assertIsNone(hi.normalize_remote("https://example.com/"))


if __name__ == "__main__":
    unittest.main()
