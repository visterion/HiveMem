import random
import string
import time
import unittest

from support import hi

# Credential-shaped fixtures are assembled from parts so that no credential-shaped literal
# sits in the source (the repository's pre-commit hook would rightly refuse it).
PEM_OPEN = "-----BEGIN " + "RSA PRIVATE KEY-----"
PEM_CLOSE = "-----END " + "RSA PRIVATE KEY-----"

SECRETS = [
    PEM_OPEN + "\nZmFrZS1ib2R5\n" + PEM_CLOSE,
    "token gh" + "p_" + "0123456789abcdefghijABCDEFGHIJ012345 here",
    "key AK" + "IA" + "ABCDEFGHIJKLMNOP end",
    "use s" + "k-" + "0123456789abcdefghij0123456789abcdefghij now",
    "jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJhbGljZSJ9.c2lnbmF0dXJl",
    "postgres" + "://user:pw@host/db",
    "Authorization: Bearer abcdef0123456789abcdef",
    "api_key=0a1b2c3d4e5f6a7b",
    "export OPENAI_API_KEY=0a1b2c3d4e5f6a7b8c9d",
    "DB_PASSWORD=Sup3rSecretValue99",
    "client_secret=0a1b2c3d4e5f6a7b8c",
    "AWS_SECRET_ACCESS_KEY=0a1b2c3d4e5f6a7b8c9d0e1f",
    '{"password": "Sup3rSecretValue99"}',
    "{'api_key': '0a1b2c3d4e5f6a7b'}",
    '{"client_secret" : "0a1b2c3d4e5f6a7b"}',
    'body {\\"token\\": \\"0a1b2c3d4e5f6a7b\\"}',
    "'password' => 'Sup3rSecretValue99'",
    "password => Sup3rSecretValue99",
    "token gh" + "o_" + "0123456789abcdefghijABCDEFGHIJ012345 here",
    "token gh" + "s_" + "0123456789abcdefghijABCDEFGHIJ0123456789 here",
    "token github" + "_pat_" + "0123456789abcdefghijAB_0123456789abcdefghijABCDEFGHIJ here",
    "token xox" + "b-" + "000000000000-000000000000-abcdefghijABCDEFGHIJ here",
]

HARMLESS = [
    "Do not add bearer headers to same-origin calls",
    "Write a risk-assessment first",
    "Use the password manager",
    "Check the task-notification text",
    "Rotate the secret: ask the admin first",
    'Keep the "password": "the one from the vault" line',
    'Set "token": "required" in the form',
    "Write 'api_key': 'your-api-key-here' in examples",
    "Map password => ask the admin",
    'The token \\"name\\": \\"alice\\" stays',
    "Use a github" + "_pat_" + "style name for the variable",
    "Name the bot token xox" + "b-like-tokens-are-called",
]


class ScrubTest(unittest.TestCase):
    def test_real_looking_secrets_match(self):
        for text in SECRETS:
            with self.subTest(text=text[:20]):
                self.assertTrue(hi.contains_secret(text))

    def test_rules_talking_about_secrets_pass_intact(self):
        for text in HARMLESS:
            with self.subTest(text=text):
                self.assertFalse(hi.contains_secret(text))
                self.assertEqual(hi.scrub(text), text)

    def test_scrub_removes_the_value(self):
        for text in ("Authorization: Bearer abcdef0123456789abcdef", "api_key=0a1b2c3d4e5f6a7b",
                     "postgres" + "://user:pw@host/db", '{"password": "Sup3rSecretValue99"}',
                     'body {\\"token\\": \\"0a1b2c3d4e5f6a7b\\"}', "password => Sup3rSecretValue99"):
            with self.subTest(text=text):
                out = hi.scrub(text)
                self.assertFalse(hi.contains_secret(out))
                self.assertNotIn("Sup3rSecretValue99", out)
                self.assertNotIn("0a1b2c3d4e5f6a7b", out)
                self.assertIn("[redacted]", out)

    def test_scrub_removes_a_whole_pem_block(self):
        pem = "before\n" + PEM_OPEN + "\nZmFrZS1ib2R5\nbW9yZS1ib2R5\n" + PEM_CLOSE + "\nafter"
        out = hi.scrub(pem)
        for leaked in ("ZmFrZS1ib2R5", "bW9yZS1ib2R5", "-----END"):
            self.assertNotIn(leaked, out)
        self.assertTrue(out.startswith("before"))
        self.assertTrue(out.endswith("after"))

    def test_unterminated_pem_block_is_removed_to_the_end(self):
        out = hi.scrub("before\n" + PEM_OPEN + "\nZmFrZS1ib2R5\nmore text")
        self.assertEqual(out, "before\n[redacted]")

    def test_empty_and_none_are_harmless(self):
        self.assertFalse(hi.contains_secret(""))
        self.assertFalse(hi.contains_secret(None))
        self.assertIsNone(hi.scrub(None))
        self.assertEqual(hi.scrub(""), "")

    def test_the_configured_token_is_removed_wherever_it_occurs(self):
        text = "see hook-token, and xhook-tokenx too"
        out = hi.scrub(text, extra=["hook-token"])
        self.assertNotIn("hook-token", out)
        self.assertTrue(hi.contains_secret(text, extra=["hook-token"]))
        self.assertFalse(hi.contains_secret(text))

    def test_an_empty_or_tiny_configured_value_does_not_wreck_the_text(self):
        self.assertEqual(hi.scrub("a b c", extra=["", None, "a"]), "a b c")

    def assert_fully_redacted(self, secret, before="see ", after=" and more"):
        text = before + secret + after
        self.assertTrue(hi.contains_secret(text))
        out = hi.scrub(text)
        self.assertFalse(hi.contains_secret(out))
        for i in range(len(secret) - 7):
            self.assertNotIn(secret[i:i + 8], out)
        self.assertTrue(out.startswith(before.rstrip()))
        self.assertTrue(out.endswith(after))

    @staticmethod
    def run_of(n, alphabet=string.ascii_letters + string.digits, seed=7):
        rng = random.Random(seed)
        return "".join(rng.choice(alphabet) for _ in range(n))

    def test_a_jwt_of_any_length_is_redacted_in_full(self):
        for payload in (800, 20000):
            with self.subTest(payload=payload):
                jwt = "eyJ" + self.run_of(20) + "." + self.run_of(payload, seed=8) + "." + self.run_of(40, seed=9)
                self.assert_fully_redacted(jwt)

    def test_a_long_bearer_value_is_redacted_in_full(self):
        self.assert_fully_redacted("Bearer " + self.run_of(5000))

    def test_a_long_sk_value_is_redacted_in_full(self):
        self.assert_fully_redacted("s" + "k-" + self.run_of(5000))

    def test_a_long_key_value_is_redacted_in_full(self):
        for n in (400, 5000):
            with self.subTest(n=n):
                self.assert_fully_redacted("api_key=" + self.run_of(n) + "7")

    def test_a_long_password_in_a_url_is_redacted_in_full(self):
        self.assert_fully_redacted("postgres" + "://user:" + self.run_of(600) + "@host/db")

    def test_a_key_name_inside_a_digit_free_value_is_still_found(self):
        real = "abcd1234efgh5678"
        shapes = [
            "password=my-secret-token: " + real,
            "api_key=some-long-token=" + real,
            'secret="my-long-password: ' + real + '"',
            "pwd=the-secret-token-password: " + real,
            "token: my-password-secret: other-secret-token: " + real,
        ]
        for text in shapes:
            with self.subTest(text=text):
                self.assertTrue(hi.contains_secret(text))
                out = hi.scrub(text)
                for i in range(len(real) - 7):
                    self.assertNotIn(real[i:i + 8], out)

    def test_prose_with_key_names_stays_intact(self):
        for text in ("token: please rotate the secret every month", "password=my-secret-token: rotate it",
                     "the secret token password policy"):
            with self.subTest(text=text):
                self.assertFalse(hi.contains_secret(text))
                self.assertEqual(hi.scrub(text), text)

    def test_a_digit_free_value_is_not_a_secret_however_long(self):
        text = "password=" + "a" * 5000
        self.assertFalse(hi.contains_secret(text))
        self.assertEqual(hi.scrub(text), text)

    def test_pathological_input_returns_within_a_second(self):
        units = ["a-", "secret=", '"secret": ', "secret\\", "xox" + "b-0", "a.", "eyJaaaaa-", "eyJ" + "a" * 50 + ".", "x://a:", "a"]
        for unit in units:
            text = unit * (200000 // len(unit))
            self.check_fast(unit, text)
        for name, text in (("nested keys then a value", "secret=" * 28000 + "abcd1234efgh5678"),
                           ("hyphenated keys then a value", "token-" * 33000 + ": abcd1234efgh5678"),
                           ("eyJ run", "eyJ" + "a" * 200000), ("bearer run", "bearer " + "a" * 200000),
                           ("sk run", "sk-" + "a" * 200000), ("url run", "x://a:b" + "c" * 200000),
                           ("key run", "password=" + "a" * 200000)):
            self.check_fast(name, text)

    def check_fast(self, name, text):
        with self.subTest(case=name):
            started = time.monotonic()
            hi.scrub(text)
            hi.contains_secret(text)
            self.assertLess(time.monotonic() - started, 1.0)


if __name__ == "__main__":
    unittest.main()
