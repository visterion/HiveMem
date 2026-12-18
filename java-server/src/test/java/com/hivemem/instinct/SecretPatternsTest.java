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
            "AWS_SECRET_ACCESS_KEY=0a1b2c3d4e5f6a7b8c9d0e1f"})
    void realLookingSecretsMatch(String text) {
        assertThat(SecretPatterns.containsSecret(text)).isTrue();
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "Do not add bearer headers to same-origin calls",
            "Write a risk-assessment first",
            "Use the password manager",
            "Check the task-notification text",
            "Rotate the secret: ask the admin first"})
    void rulesTalkingAboutSecretsPassIntact(String text) {
        assertThat(SecretPatterns.containsSecret(text)).isFalse();
        assertThat(SecretPatterns.scrub(text)).isEqualTo(text);
    }

    @ParameterizedTest
    @ValueSource(strings = {"Authorization: Bearer abcdef0123456789abcdef", "api_key=0a1b2c3d4e5f6a7b",
            "postgres" + "://user:pw@host/db"})
    void scrubRemovesTheValue(String text) {
        String out = SecretPatterns.scrub(text);
        assertThat(SecretPatterns.containsSecret(out)).isFalse();
        assertThat(out).contains("[redacted]");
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
