import time
import unittest

from support import hi


def state(seq):
    return {"prompt_seq": seq, "tail": "", "tail_seq": 0, "tail_ok": False, "rules": []}


class EligibilityTest(unittest.TestCase):
    def test_first_prompt_of_a_session_is_not_eligible(self):
        self.assertEqual(hi.eligible("please always run the linter before committing", state(1)), (False, False))

    def test_second_prompt_with_enough_words_is_eligible(self):
        self.assertEqual(hi.eligible("please always run the linter before committing", state(2)), (True, False))

    def test_german_marker_as_first_prompt_is_eligible_with_marker(self):
        self.assertEqual(hi.eligible("neue Regel immer Tests zuerst", state(1)), (True, True))

    def test_english_marker_with_colon(self):
        self.assertEqual(hi.eligible("New rule: keep commits small", state(5)), (True, True))

    def test_marker_variants(self):
        for prompt in ("  NEUER Regel: kurz", "neuen regel bitte", "new   RULE x"):
            with self.subTest(prompt=prompt):
                self.assertEqual(hi.eligible(prompt, state(1)), (True, True))

    def test_marker_must_be_a_whole_word(self):
        self.assertEqual(hi.eligible("new rules are listed in the changelog", state(3)), (True, False))
        self.assertEqual(hi.eligible("a new rule for x", state(3)), (True, False))

    def test_two_words_are_not_eligible(self):
        self.assertEqual(hi.eligible("fix tests", state(4)), (False, False))

    def test_meta_phrases_are_not_eligible(self):
        for prompt in ("ok weiter", "Wie geht es!", "thank you.", "danke schön"):
            with self.subTest(prompt=prompt):
                self.assertEqual(hi.eligible(prompt, state(4)), (False, False))

    def test_three_word_meta_phrase_is_caught_by_the_list(self):
        # "wie geht es" has three words, so only the copied META list keeps it out.
        self.assertEqual(hi.eligible("wie geht es", state(4)), (False, False))
        self.assertEqual(hi.eligible("wie geht das", state(4)), (True, False))

    def test_prompts_starting_with_command_characters_are_not_eligible(self):
        for prompt in ("<note>always use tabs here</note>", "/review the whole branch please",
                       "!ls -la the folder now", "   /commit with a long message"):
            with self.subTest(prompt=prompt):
                self.assertEqual(hi.eligible(prompt, state(4)), (False, False))

    def test_words_are_counted_after_pasted_blocks_are_replaced(self):
        pasted = 'see <pasted_content id="1">one two three four five</pasted_content>'
        # "see [pasted text]" has three words; the pasted words do not count.
        self.assertEqual(hi.eligible(pasted, state(4)), (True, False))
        self.assertEqual(hi.eligible('<pasted_content id="1">a b c d</pasted_content>', state(4)), (False, False))


class StripPastedTest(unittest.TestCase):
    def test_a_closed_block_becomes_a_placeholder(self):
        prompt = '<pasted_content id="1">secret text</pasted_content> use this always'
        self.assertEqual(hi.strip_pasted(prompt), "[pasted text] use this always")

    def test_several_blocks(self):
        prompt = 'a <pasted_content id="1">x</pasted_content> b <pasted_content id="2">\ny\n</pasted_content> c'
        self.assertEqual(hi.strip_pasted(prompt), "a [pasted text] b [pasted text] c")

    def test_an_unclosed_tag_swallows_the_rest(self):
        self.assertEqual(hi.strip_pasted('keep this <pasted_content id="9">never closed and more'),
                         "keep this [pasted text]")

    def test_a_prompt_without_blocks_is_unchanged(self):
        self.assertEqual(hi.strip_pasted("plain text < not a tag"), "plain text < not a tag")

    def test_an_unclosed_tag_before_200000_characters_is_fast(self):
        prompt = "word " * 3 + "<pasted_content id=\"1\">" + "<pasted_content " * 12500
        started = time.monotonic()
        self.assertEqual(hi.strip_pasted(prompt), "word word word [pasted text]")
        self.assertLess(time.monotonic() - started, 1.0)

    def test_many_closed_blocks_in_200000_characters_are_fast(self):
        prompt = "<pasted_content>a</pasted_content>" * 6000
        started = time.monotonic()
        self.assertEqual(hi.strip_pasted(prompt), "[pasted text]" * 6000)
        self.assertLess(time.monotonic() - started, 1.0)


if __name__ == "__main__":
    unittest.main()
