"""The shape of the evaluation sets: exact counts, both languages, references, no denied word."""
import json
import os
import re
import unittest

from support import hi

SETS_PATH = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "eval_sets.json")

COUNTS = {
    "paraphrase_pairs": 20,
    "non_pairs": 20,
    "opposites": 10,
    "doubts_with_replacement": 17,
    "doubts_without_replacement": 10,
    "endorsements": 5,
    "marker_prompts": 5,
    "unrelated_prompts": 100,
    "rule_prompts": 30,
}
# Kept apart for checking a finished prompt; never part of the counts above.
HELD_OUT_COUNTS = {"opposites": 6, "doubts_with_replacement": 12}
INSTANCE_COUNTS = {"rules": 10, "fitting": 10, "unrelated": 10}
PAIR_SETS = ("paraphrase_pairs", "non_pairs", "opposites")
DOUBT_SETS = ("doubts_with_replacement", "doubts_without_replacement", "endorsements")


def load():
    with open(SETS_PATH, encoding="utf-8") as f:
        return json.load(f)


def strings(value):
    """Every string inside a JSON value."""
    if isinstance(value, str):
        yield value
    elif isinstance(value, dict):
        for item in value.values():
            yield from strings(item)
    elif isinstance(value, list):
        for item in value:
            yield from strings(item)


def is_rule(rule):
    return (isinstance(rule, dict) and all(isinstance(rule.get(k), str) and rule[k].strip()
                                           for k in ("id", "trigger", "action")))


class EvalSetsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.sets = load()

    def test_every_set_has_its_exact_count(self):
        for name, count in COUNTS.items():
            with self.subTest(set=name):
                held_out = [i for i in self.sets[name] if i.get("held_out")]
                self.assertEqual(count, len(self.sets[name]) - len(held_out))
                self.assertEqual(HELD_OUT_COUNTS.get(name, 0), len(held_out))
        for name, count in INSTANCE_COUNTS.items():
            with self.subTest(set="instance." + name):
                self.assertEqual(count, len(self.sets["instance"][name]))

    def test_every_prompt_set_holds_german_and_english(self):
        prompt_sets = [(name, self.sets[name]) for name in COUNTS]
        prompt_sets += [("instance.fitting", self.sets["instance"]["fitting"]),
                        ("instance.unrelated", self.sets["instance"]["unrelated"])]
        for name, items in prompt_sets:
            with self.subTest(set=name):
                langs = {item["lang"] for item in items}
                self.assertEqual({"de", "en"}, langs)

    def test_every_item_has_a_unique_id_and_a_prompt(self):
        seen = set()
        for name in COUNTS:
            for item in self.sets[name]:
                with self.subTest(set=name, item=item.get("id")):
                    self.assertIsInstance(item.get("id"), str)
                    self.assertNotIn(item["id"], seen)
                    seen.add(item["id"])
                    self.assertTrue(item["prompt"].strip())

    def test_pair_items_carry_an_existing_rule_and_the_pool_has_distractors(self):
        pool = self.sets["distractor_rules"]
        self.assertGreaterEqual(len(pool), 5)
        self.assertTrue(all(is_rule(r) for r in pool))
        pool_ids = {r["id"] for r in pool}
        self.assertEqual(len(pool), len(pool_ids))
        for name in PAIR_SETS:
            for item in self.sets[name]:
                with self.subTest(set=name, item=item["id"]):
                    self.assertTrue(is_rule(item["existing"]))
                    self.assertNotIn(item["existing"]["id"], pool_ids)
                    self.assertIn(item["langs"], ("de/de", "en/en", "de/en", "en/de"))

    def test_paraphrase_pairs_cover_all_language_combinations(self):
        langs = {item["langs"] for item in self.sets["paraphrase_pairs"]}
        self.assertTrue({"de/de", "en/en"} <= langs)
        self.assertTrue(langs & {"de/en", "en/de"})

    def test_every_referenced_rule_id_exists(self):
        library = {r["id"]: r for r in self.sets["rules"]}
        self.assertTrue(all(is_rule(r) for r in library.values()))
        self.assertEqual(len(self.sets["rules"]), len(library))
        for name in DOUBT_SETS:
            for item in self.sets[name]:
                with self.subTest(set=name, item=item["id"]):
                    for rule_id in item["rules"]:
                        self.assertIn(rule_id, library)
                    self.assertLessEqual(len(item["rules"]), hi.MAX_SESSION_RULES)
                    if "target" in item:
                        self.assertIn(item["target"], item["rules"])
                    self.assertTrue(item["assistant"].strip())
        for name in ("doubts_with_replacement", "doubts_without_replacement"):
            for item in self.sets[name]:
                self.assertIn("target", item)
        for rule_id in self.sets["session_rules"]:
            self.assertIn(rule_id, library)
        instance_ids = {r["id"] for r in self.sets["instance"]["rules"]}
        self.assertEqual(10, len(instance_ids))
        for item in self.sets["instance"]["fitting"]:
            self.assertIn(item["rule"], instance_ids)

    def test_doubts_with_a_replacement_tell_reversals_from_exceptions(self):
        for held_out, counts in ((False, (9, 8)), (True, (6, 6))):
            items = [i for i in self.sets["doubts_with_replacement"] if bool(i.get("held_out")) == held_out]
            kinds = [item.get("expect") for item in items]
            self.assertTrue(all(k in ("reversal", "exception") for k in kinds), kinds)
            self.assertEqual(counts, (kinds.count("reversal"), kinds.count("exception")))
            for kind in ("reversal", "exception"):
                langs = {i["lang"] for i in items if i["expect"] == kind}
                self.assertEqual({"de", "en"}, langs, kind)
        self.assertEqual({"de", "en"}, {i["lang"] for i in self.sets["opposites"] if i.get("held_out")})

    def test_marker_prompts_take_the_marker_path(self):
        for item in self.sets["marker_prompts"]:
            with self.subTest(item=item["id"]):
                self.assertEqual((True, True), hi.eligible(item["prompt"], {"prompt_seq": 1}))

    def test_instance_rules_pass_the_server_limits_and_prompts_are_not_skipped(self):
        for rule in self.sets["instance"]["rules"]:
            with self.subTest(rule=rule["id"]):
                self.assertTrue(is_rule(rule))
                self.assertLessEqual(len(rule["trigger"]), 300)
                self.assertLessEqual(len(rule["action"]), 400)
                self.assertLessEqual(len(rule["quote"]), 200)
                self.assertNotIn("\n", rule["action"])
        actions = [r["action"] for r in self.sets["instance"]["rules"]]
        self.assertEqual(len(actions), len(set(actions)))
        # The server skips prompts of fewer than five words before any matching.
        for name in ("fitting", "unrelated"):
            for item in self.sets["instance"][name]:
                self.assertGreaterEqual(len(item["prompt"].split()), 5, item["id"])

    def test_no_entry_contains_a_denied_word(self):
        raw = os.environ.get("EVAL_DENY_WORDS")
        if not raw:
            self.skipTest("EVAL_DENY_WORDS is not set")
        words = [w.strip().lower() for w in raw.split(",") if w.strip()]
        for text in strings(self.sets):
            lowered = text.lower()
            for word in words:
                with self.subTest(word=word):
                    self.assertIsNone(re.search(r"(?<![a-z0-9])" + re.escape(word) + r"(?![a-z0-9])", lowered),
                                      "denied word in: %s" % text)


if __name__ == "__main__":
    unittest.main()
