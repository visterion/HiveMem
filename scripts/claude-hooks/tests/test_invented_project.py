"""A project the formulation step adds although the user named none: removed from the rule's text,
and no reason to make the rule narrower than the one it replaces. All texts here are invented."""
import json
import os
import time
import unittest
from unittest import mock

from support import hi
from test_capture import CaptureCase, FakeChild, classified, session_rule
from test_import import ImportCase

PROMPT = "stop squashing the branches, keep every single commit from now on"
NAMED = "stop squashing the branches in this repo, keep every single commit"
QUOTE = "keep every single commit"
INVENTED = {"trigger": "When merging a branch in this project", "action": "In this repository, keep every commit.",
            "why": "The history of this project matters.", "scope": "project", "quote": QUOTE}


class NamesProjectTest(unittest.TestCase):
    def test_words_for_a_project_or_a_place(self):
        for text in ("im Projekt bitte immer so", "in allen Projekten", "das Testprojekt", "for this project only",
                     "both projects", "in the repo", "unsere Repos", "every repository", "the monorepo",
                     "our codebase", "the code base", "die Codebasis", "hier nie wieder", "hierfür bitte tabs",
                     "don't do that here", "here's the thing"):
            with self.subTest(text=text):
                self.assertTrue(hi.names_project(text))

    def test_words_that_only_look_like_one(self):
        for text in ("write the report first", "reports as csv", "where is it", "there is no need", "adhere to it",
                     "die Hierarchie flach halten", "keep the hierarchy flat", "nur die tests vom modul", "", PROMPT):
            with self.subTest(text=text):
                self.assertFalse(hi.names_project(text))

    def test_a_pasted_block_names_nothing(self):
        paste = '<pasted_content id="a1">\nour project, here\n</pasted_content id="a1">'
        self.assertFalse(hi.names_project("keep every commit\n" + paste))


class PhraseTest(unittest.TestCase):
    def check(self, cases):
        for text, expected in cases.items():
            with self.subTest(text=text):
                rule = hi.without_invented_project({"trigger": text, "action": text, "why": text}, PROMPT)
                self.assertEqual((rule["trigger"], rule["action"], rule["why"]), (expected, expected, text))

    def test_the_phrase_goes_and_the_sentence_stays_sound(self):
        self.check({
            "for changes in this project": "for changes",
            "When writing CSV files in this project": "When writing CSV files",
            "When committing code for this project": "When committing code",
            "When working on this project": "When working",
            "When working within the current codebase": "When working",
            "Use commas in this project.": "Use commas.",
            "Use commas in this repository, never semicolons.": "Use commas, never semicolons.",
            "Use commas in this project for CSV files.": "Use commas for CSV files.",
            "Use commas in this project and never semicolons.": "Use commas and never semicolons.",
            "Do not use semicolons in this project anymore.": "Do not use semicolons anymore.",
            "When a file in this repo is renamed": "When a file is renamed",
            "When, in this project, a commit is large": "When a commit is large",
            "If a build fails, in this project, run it again.": "If a build fails, run it again.",
            "When writing CSV files, in this project": "When writing CSV files",
            "Use commas (in this project).": "Use commas.",
            "Use commas (in this project) in lists.": "Use commas in lists.",
            "In this project, use commas.": "Use commas.",
            "For this repository: use commas.": "Use commas.",
            "In this project always use commas.": "Always use commas.",
            "Use commas. In this project, never use semicolons.": "Use commas. Never use semicolons.",
            "Use commas in this project across all tables in this repository.": "Use commas across all tables.",
            "Use commas in this specific project.": "Use commas.",
        })

    def test_a_text_that_would_break_is_kept(self):
        self.check({text: text for text in (
            "", "In this project", "When in this project", "When working outside this project",
            "Save logs in this project directory.", "Follow the rules in this project's handbook.",
            "Use commas in this project and its tables.", "Use commas in this project or another one.",
            "Use commas in lists and in this project.", "Use commas only in this project.",
            "Use commas in this project only.", "Match the style used in this project.",
            "When a file is in this project", "In this project directory, use commas.",
            "Never store logs in the repository.", "Use commas in project files.")})

    def test_a_project_the_user_named_stays(self):
        self.assertEqual(hi.without_invented_project(INVENTED, NAMED), INVENTED)

    def test_a_text_over_the_length_limit_costs_nothing(self):
        text = "x, in this project, " * 40000
        started = time.monotonic()
        self.assertEqual(hi.without_invented_project(dict(INVENTED, trigger=text), PROMPT)["trigger"], text)
        self.assertLess(time.monotonic() - started, 1.0)

    def test_only_trigger_and_action_change(self):
        self.assertEqual(hi.without_invented_project(INVENTED, PROMPT),
                         dict(INVENTED, trigger="When merging a branch", action="Keep every commit."))


class CaptureTest(CaptureCase):
    def rule_child(self):
        return self.use_child(formulate=INVENTED, classify=classified(), judge={"relation": "new", "id": ""})

    def test_nearby_the_judge_and_the_server_get_the_text_without_the_phrase(self):
        self.seed()
        child = self.rule_child()
        self.capture(PROMPT)
        self.assertEqual(self.instance.requests[0]["body"]["text"], "When merging a branch")
        self.assertIn("<new_rule>\nWhen merging a branch -> Keep every commit.\n</new_rule>",
                      child.messages(hi.JUDGE_SYSTEM)[0])
        body = self.observed()[0]
        self.assertEqual((body["trigger"], body["action"], body["why"]),
                         ("When merging a branch", "Keep every commit.", INVENTED["why"]))

    def test_the_marker_path_does_the_same(self):
        self.rule_child()
        self.capture("new rule: " + PROMPT)
        self.assertEqual(self.observed()[0]["trigger"], "When merging a branch")

    def test_a_named_project_stays_in_the_text(self):
        self.seed()
        self.rule_child()
        self.capture(NAMED)
        self.assertEqual(self.observed()[0]["trigger"], INVENTED["trigger"])


class ReplacementScopeTest(CaptureCase):
    """A replacement narrower than the global rule it replaces would leave other projects with neither."""

    def setUp(self):
        super().setUp()
        self.old = session_rule(1)

    def observe(self, prompt=PROMPT, scope_kind="global", relation="opposite", judged=None, doubt=True, env=None):
        self.instance.requests.clear()
        self.instance.routes["/hooks/instincts/nearby"] = (200, {"items": [
            dict(judged or self.old, scope_kind=scope_kind, project_label=None, similarity=0.9)]})
        self.seed(rules=[self.old])
        child = FakeChild(classify=classified(kind="doubt", rule_id="R01") if doubt else classified(),
                          formulate=INVENTED, judge={"relation": relation, "id": "R01"})
        with mock.patch.object(hi, "run_child", child):
            self.capture(prompt, env)
        observed = self.observed()
        return observed[0]["scope"] if observed else None

    def test_a_replacement_of_a_global_rule_is_global(self):
        self.assertEqual(self.observe(), "global")

    def test_everything_else_keeps_the_scope_the_model_chose(self):
        for name, options in {"a project was named": {"prompt": NAMED},
                              "the old rule is a project's": {"scope_kind": "project"},
                              "scope unknown": {"scope_kind": None}, "an exception": {"relation": "exception"},
                              "no doubt, so nothing is replaced": {"doubt": False},
                              "another rule was judged": {"judged": session_rule(2)}}.items():
            with self.subTest(name):
                self.assertEqual(self.observe(**options), "project")

    def test_it_holds_for_an_observation_that_waited_in_the_outbox(self):
        self.assertIsNone(self.observe(env=self.env(HIVEMEM_URL="http://127.0.0.1:9")))
        with mock.patch.object(hi, "run_child", FakeChild(judge={"relation": "opposite", "id": "R01"})):
            os.unlink(os.path.join(self.state_dir, "breaker-capture"))
            self.run_hook("flush", None)
        body = self.observed()[0]
        self.assertEqual((body["scope"], body["doubted_id"]), ("global", self.old["id"]))
        self.assertNotIn("project_named", body)

    def test_an_entry_queued_by_an_older_version_keeps_its_scope(self):
        self.observe(env=self.env(HIVEMEM_URL="http://127.0.0.1:9"))
        outbox = hi.Outbox(self.outbox_dir)
        entry = outbox.entries()[0]
        del entry["project_named"]
        with open(outbox.path, "w") as f:
            f.write(json.dumps(entry) + "\n")
        with mock.patch.object(hi, "run_child", FakeChild(judge={"relation": "opposite", "id": "R01"})):
            os.unlink(os.path.join(self.state_dir, "breaker-capture"))
            self.run_hook("flush", None)
        self.assertEqual(self.observed()[0]["scope"], "project")


class ImportTest(ImportCase):
    def imported(self, body):
        self.use_child(formulate=INVENTED)
        self.write("a.md", body)
        self.run_import()
        return self.observed()[0]

    def test_a_file_that_names_no_project(self):
        sent = self.imported("Do not squash.\n\nAlways keep every single commit.")
        self.assertEqual((sent["trigger"], sent["action"], sent["scope"]),
                         ("When merging a branch", "Keep every commit.", "project"))

    def test_a_file_that_names_one(self):
        sent = self.imported("Do not squash in this repo.\n\nAlways keep every single commit.")
        self.assertEqual((sent["trigger"], sent["action"]), (INVENTED["trigger"], INVENTED["action"]))


if __name__ == "__main__":
    unittest.main()
