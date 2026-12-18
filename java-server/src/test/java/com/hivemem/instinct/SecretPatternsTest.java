package com.hivemem.instinct;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

class SecretPatternsTest {

    @ParameterizedTest
    @ValueSource(strings = {
            "-----BEGIN " + "RSA PRIVATE KEY-----\nZmFrZS1ib2R5\n-----END " + "RSA PRIVATE KEY-----",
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
            "{\"password\": \"Sup3rSecretValue99\"}",
            "{'api_key': '0a1b2c3d4e5f6a7b'}",
            "{\"client_secret\" : \"0a1b2c3d4e5f6a7b\"}",
            "body {\\\"token\\\": \\\"0a1b2c3d4e5f6a7b\\\"}",
            "'password' => 'Sup3rSecretValue99'",
            "password => Sup3rSecretValue99",
            "token gh" + "o_" + "0123456789abcdefghijABCDEFGHIJ012345 here",
            "token gh" + "s_" + "0123456789abcdefghijABCDEFGHIJ0123456789 here",
            "token github" + "_pat_" + "0123456789abcdefghijAB_0123456789abcdefghijABCDEFGHIJ here",
            "token xox" + "b-" + "000000000000-000000000000-abcdefghijABCDEFGHIJ here"})
    void realLookingSecretsMatch(String text) {
        assertThat(SecretPatterns.containsSecret(text)).isTrue();
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "Do not add bearer headers to same-origin calls",
            "Write a risk-assessment first",
            "Use the password manager",
            "Check the task-notification text",
            "Rotate the secret: ask the admin first",
            "Keep the \"password\": \"the one from the vault\" line",
            "Set \"token\": \"required\" in the form",
            "Write 'api_key': 'your-api-key-here' in examples",
            "Map password => ask the admin",
            "The token \\\"name\\\": \\\"alice\\\" stays",
            "Use a github" + "_pat_" + "style name for the variable",
            "Name the bot token xox" + "b-like-tokens-are-called"})
    void rulesTalkingAboutSecretsPassIntact(String text) {
        assertThat(SecretPatterns.containsSecret(text)).isFalse();
        assertThat(SecretPatterns.scrub(text)).isEqualTo(text);
    }

    @ParameterizedTest
    @ValueSource(strings = {"Authorization: Bearer abcdef0123456789abcdef", "api_key=0a1b2c3d4e5f6a7b",
            "postgres" + "://user:pw@host/db", "{\"password\": \"Sup3rSecretValue99\"}",
            "body {\\\"token\\\": \\\"0a1b2c3d4e5f6a7b\\\"}", "password => Sup3rSecretValue99"})
    void scrubRemovesTheValue(String text) {
        String out = SecretPatterns.scrub(text);
        assertThat(SecretPatterns.containsSecret(out)).isFalse();
        assertThat(out).doesNotContain("Sup3rSecretValue99").doesNotContain("0a1b2c3d4e5f6a7b");
        assertThat(out).contains("[redacted]");
    }

    @ParameterizedTest
    @ValueSource(strings = {"a-", "a_", "secret-", "a", "a.", "-----BEGIN ", "bearer "})
    void aLongInputDoesNotOverflowTheStack(String unit) {
        String text = unit.repeat(400_000 / unit.length());

        assertThat(SecretPatterns.containsSecret(text)).isFalse();
        assertThat(SecretPatterns.containsSecret(text + " token=0a1b2c3d4e5f6a7b")).isTrue();
    }

    @Test
    void scrubRemovesAWholePemBlock() {
        String pem = "before\n-----BEGIN " + "RSA PRIVATE KEY-----\nZmFrZS1ib2R5\nbW9yZS1ib2R5\n-----END "
                + "RSA PRIVATE KEY-----\nafter";
        String out = SecretPatterns.scrub(pem);
        assertThat(out).doesNotContain("ZmFrZS1ib2R5").doesNotContain("bW9yZS1ib2R5").doesNotContain("-----END");
        assertThat(out).startsWith("before").endsWith("after");
    }

    @ParameterizedTest
    @ValueSource(strings = {""})
    void emptyAndNullAreHarmless(String text) {
        assertThat(SecretPatterns.containsSecret(text)).isFalse();
        assertThat(SecretPatterns.containsSecret(null)).isFalse();
        assertThat(SecretPatterns.scrub(null)).isNull();
    }
}
