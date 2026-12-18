"""A project the formulation step adds although the user named none: hidden from the judge, kept in
what is stored, and no reason to make a rule narrower than the one it replaces. All texts here are
invented."""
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


class ProjectWordsTest(unittest.TestCase):
    def test_words_for_a_project_or_a_place(self):
        for text in ("im Projekt bitte immer so", "in allen Projekten", "das Testprojekt", "for this project only",
                     "both projects", "in the repo", "unsere Repos", "every repository", "the monorepo",
                     "our codebase", "the code base", "die Codebasis", "hier nie wieder", "hierfür bitte tabs",
                     "don't do that here", "here's the thing", "in my workspace"):
            with self.subTest(text=text):
                self.assertTrue(hi.names_place(text))

    def test_words_that_only_look_like_one(self):
        for text in ("write the report first", "reports as csv", "where is it", "there is no need", "adhere to it",
                     "die Hierarchie flach halten", "keep the hierarchy flat", "nur die tests vom modul", "", PROMPT):
            with self.subTest(text=text):
                self.assertFalse(hi.names_place(text))

    def test_a_pasted_block_names_nothing(self):
        paste = '<pasted_content id="a1">\nour project, here\n</pasted_content id="a1">'
        self.assertFalse(hi.names_place("keep every commit\n" + paste))


class NamesPlaceTest(unittest.TestCase):
    def test_places(self):
        for text in ("in this app use tabs", "for this tool only", "in these scripts", "in the current service",
                     "in diesem Modul bitte tabs", "für dieses Tool", "im aktuellen Paket", "in der aktuellen App",
                     "in demo-shop never squash", "bei Demo-Shop nie squashen", "in this repo", "hier nicht",
                     "auf diesem Server nie", "bei diesem Dienst nie", "on this server", "within this service",
                     "inside this package"):
            with self.subTest(text=text):
                self.assertTrue(hi.names_place(text, "demo-shop"))

    def test_no_place(self):
        for text in (PROMPT, "nur die tests vom modul das du geändert hast", "use this instead", "dieses squashen lassen",
                     "the demo-shops are fine", "stop this", "hör auf jedes mal zu squashen", "bei bugfixes immer"):
            with self.subTest(text=text):
                self.assertFalse(hi.names_place(text, "demo-shop"))
        for label in (None, ""):
            self.assertFalse(hi.names_place(PROMPT, label))


class PhraseTest(unittest.TestCase):
    def check(self, cases):
        for text, expected in cases.items():
            with self.subTest(text=text):
                rule = hi.rule_for_judge({"trigger": text, "action": text, "why": text}, False)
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
            "When creating or editing any CSV file in this workspace": "When creating or editing any CSV file",
            "When committing to this repository": "When committing",
            "When adding a table to the current project": "When adding a table",
        })

    def test_a_text_that_would_break_is_kept(self):
        self.check({text: text for text in (
            "", "In this project", "When in this project", "When working outside this project",
            "Save logs in this project directory.", "Follow the rules in this project's handbook.",
            "Use commas in this project and its tables.", "Use commas in this project or another one.",
            "Use commas in lists and in this project.", "Use commas only in this project.",
            "Use commas in this project only.", "Match the style used in this project.",
            "When a file is in this project", "In this project directory, use commas.",
            "Never store logs in the repository.", "Use commas in project files.",
            "When editing files related to this project")})

    def test_only_a_text_known_to_name_no_place_is_cut(self):
        for place_named in (True, None):
            self.assertEqual(hi.rule_for_judge(INVENTED, place_named), INVENTED)

    def test_a_text_over_the_length_limit_costs_nothing(self):
        text = "x, in this project, " * 40000
        started = time.monotonic()
        self.assertEqual(hi.rule_for_judge(dict(INVENTED, trigger=text), False)["trigger"], text)
        self.assertLess(time.monotonic() - started, 1.0)

    def test_only_trigger_and_action_change(self):
        self.assertEqual(hi.rule_for_judge(INVENTED, False),
                         dict(INVENTED, trigger="When merging a branch", action="Keep every commit."))


class CaptureTest(CaptureCase):
    def new_rule(self, prompt, **fields):
        """(the new rule as the judge saw it, the observation sent)."""
        self.instance.requests.clear()
        self.seed()
        child = FakeChild(formulate=dict(INVENTED, **fields), classify=classified(), judge={"relation": "new", "id": ""})
        with mock.patch.object(hi, "run_child", child):
            self.capture(prompt)
        judged = child.messages(hi.JUDGE_SYSTEM)[0].split("<new_rule>\n", 1)[1].split("\n</new_rule>", 1)[0]
        return judged, self.observed()[0]

    def test_only_the_judge_sees_the_text_without_the_phrase(self):
        for prompt in (PROMPT, "new rule: " + PROMPT):
            with self.subTest(prompt=prompt):
                judged, sent = self.new_rule(prompt)
                self.assertEqual(judged, "When merging a branch -> Keep every commit.")
                self.assertEqual({k: sent[k] for k in ("trigger", "action", "why")},
                                 {k: INVENTED[k] for k in ("trigger", "action", "why")})
                self.assertEqual(self.instance.requests[0]["body"]["text"], INVENTED["trigger"])

    def test_the_judge_sees_a_project_that_the_user_named(self):
        self.assertEqual(self.new_rule(NAMED)[0], "%s -> %s" % (INVENTED["trigger"], INVENTED["action"]))

    def test_a_place_that_belongs_to_the_verb_is_stored(self):
        for action in ("Keep all notes in this project.", "Install tools for this project, never system-wide.",
                       "Store build output inside this repository.", "Stay within this project when searching."):
            with self.subTest(action=action):
                self.assertEqual(self.new_rule(PROMPT, action=action)[1]["action"], action)


class ReplacementScopeTest(CaptureCase):
    """A replacement narrower than the global rule it replaces would leave other projects with neither."""

    def setUp(self):
        super().setUp()
        self.old = session_rule(1)
        self.repo = self.make_repo("demo-shop", "git@example.com:team/demo-shop.git")

    def observe(self, prompt=PROMPT, scope_kind="global", relation="opposite", judged=None, doubt=True, env=None,
                **fields):
        self.instance.requests.clear()
        self.instance.routes["/hooks/instincts/nearby"] = (200, {"items": [
            dict(judged or self.old, scope_kind=scope_kind, project_label=None, similarity=0.9)]})
        self.seed(rules=[self.old])
        child = FakeChild(classify=classified(kind="doubt", rule_id="R01") if doubt else classified(),
                          formulate=dict(INVENTED, **fields), judge={"relation": relation, "id": "R01"})
        with mock.patch.object(hi, "run_child", child):
            self.capture(prompt, env, cwd=self.repo)
        self.judge_messages = child.messages(hi.JUDGE_SYSTEM)
        observed = self.observed()
        return observed[0]["scope"] if observed else None

    def test_a_replacement_of_a_global_rule_is_global(self):
        self.assertEqual(self.observe(), "global")

    def test_a_replacement_for_a_place_the_user_named_keeps_its_scope(self):
        for prompt in ("stop squashing in this app, keep every single commit",
                       "in diesem Modul nicht mehr squashen, keep every single commit",
                       "auf diesem Server nicht mehr squashen, keep every single commit",
                       "never squash in Demo-Shop again, keep every single commit"):
            with self.subTest(prompt=prompt):
                self.assertEqual(self.observe(prompt), "project")
                self.assertIn("<new_rule>\nWhen merging a branch in this project -> ", self.judge_messages[0])

    def test_the_judge_sees_a_place_the_user_named(self):
        """Cut, the rule would read as the opposite of the global one, which would then be gone everywhere."""
        for place in ("in this app", "in demo-shop"):
            with self.subTest(place=place):
                scope = self.observe(place + " stop asking me before a deploy, just run it", quote="just run it",
                                     trigger="When deploying in this project", action="Run the deploy without asking.")
                self.assertEqual(scope, "project")
                self.assertIn("<new_rule>\nWhen deploying in this project -> Run the deploy without asking.\n",
                              self.judge_messages[0])

    def test_a_workspace_that_only_the_model_named(self):
        trigger = "When creating or editing any CSV file in this workspace"
        scope = self.observe("keine semikolons mehr in csv dateien, wieder kommas", quote="wieder kommas",
                             trigger=trigger, action="Use commas.")
        self.assertEqual(scope, "global")
        self.assertIn("<new_rule>\nWhen creating or editing any CSV file -> Use commas.\n", self.judge_messages[0])
        self.assertEqual(self.observed()[0]["trigger"], trigger)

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
        self.assertEqual(hi.Outbox(self.outbox_dir).entries()[0]["rule"]["trigger"], INVENTED["trigger"])
        with mock.patch.object(hi, "run_child", FakeChild(judge={"relation": "opposite", "id": "R01"})) as child:
            os.unlink(os.path.join(self.state_dir, "breaker-capture"))
            self.run_hook("flush", None)
        self.assertIn("<new_rule>\nWhen merging a branch -> ", child.messages(hi.JUDGE_SYSTEM)[0])
        body = self.observed()[0]
        self.assertEqual((body["scope"], body["doubted_id"], body["trigger"]),
                         ("global", self.old["id"], INVENTED["trigger"]))
        self.assertNotIn("place_named", body)

    def test_an_entry_queued_by_an_older_version_keeps_its_scope(self):
        self.observe(env=self.env(HIVEMEM_URL="http://127.0.0.1:9"))
        outbox = hi.Outbox(self.outbox_dir)
        entry = outbox.entries()[0]
        del entry["place_named"]
        with open(outbox.path, "w") as f:
            f.write(json.dumps(entry) + "\n")
        with mock.patch.object(hi, "run_child", FakeChild(judge={"relation": "opposite", "id": "R01"})) as child:
            os.unlink(os.path.join(self.state_dir, "breaker-capture"))
            self.run_hook("flush", None)
        self.assertIn(INVENTED["trigger"], child.messages(hi.JUDGE_SYSTEM)[0])
        self.assertEqual(self.observed()[0]["scope"], "project")


class ImportTest(ImportCase):
    def judged(self, body):
        self.instance.routes["/hooks/instincts/nearby"] = (200, {"items": [session_rule(1)]})
        child = self.use_child(formulate=INVENTED, judge={"relation": "new", "id": ""})
        self.write("a.md", body)
        self.run_import()
        sent = self.observed()[0]
        self.assertEqual((sent["trigger"], sent["action"], sent["scope"]),
                         (INVENTED["trigger"], INVENTED["action"], "project"))
        self.assertNotIn("place_named", sent)
        return child.messages(hi.JUDGE_SYSTEM)[0]

    def test_a_file_that_names_no_project(self):
        self.assertIn("\nWhen merging a branch -> Keep every commit.\n",
                      self.judged("Do not squash.\n\nAlways keep every single commit."))

    def test_a_file_that_names_a_place(self):
        for place in ("in this repo", "in this app", "in demo"):  # demo: the label of the file's project
            with self.subTest(place=place):
                self.instance.requests.clear()
                self.assertIn(INVENTED["trigger"],
                              self.judged("Do not squash %s.\n\nAlways keep every single commit." % place))


if __name__ == "__main__":
    unittest.main()
