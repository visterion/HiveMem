package com.hivemem.instinct;

import static org.assertj.core.api.Assertions.assertThat;

import com.hivemem.auth.AuthPrincipal;
import com.hivemem.auth.AuthRole;
import com.hivemem.auth.RateLimiter;
import com.hivemem.auth.TokenService;
import com.hivemem.auth.support.FixedTokenService;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.mockito.Mockito;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.web.client.HttpStatusCodeException;
import org.springframework.web.client.RestTemplate;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/** The tools {@code instincts} and {@code instinct_update} over {@code /mcp}, one token per role. */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@Import(InstinctToolsIntegrationTest.TokenConfig.class)
class InstinctToolsIntegrationTest extends InstinctTestSupport {

    @LocalServerPort int port;
    @Autowired ObjectMapper mapper;
    @MockitoSpyBean InstinctRepository repository;
    @Autowired InstinctService service;
    @Autowired RateLimiter rateLimiter;

    private final RestTemplate http = new RestTemplate();
    private final AuthPrincipal principal = new AuthPrincipal("it", AuthRole.ADMIN);

    @BeforeEach
    void resetRateLimits() {
        rateLimiter.clearAll();
    }

    // ---- instincts: listing ----

    @Test
    void listFiltersByStatus() throws Exception {
        UUID on = rule("on trigger", "on action", "proj-a");
        UUID off = rule("off trigger", "off action", "proj-a");
        UUID superseded = rule("superseded trigger", "superseded action", "proj-a");
        UUID retired = rule("retired trigger", "retired action", "proj-a");
        repository.setOffSince(off, OffsetDateTime.now());
        repository.supersede(superseded, on);
        repository.retire(retired, "manual");

        assertThat(ids(list("{}"))).containsExactly(on);
        assertThat(ids(list("{\"status\":\"on\"}"))).containsExactly(on);
        assertThat(ids(list("{\"status\":\"off\"}"))).containsExactlyInAnyOrder(off, superseded);
        assertThat(ids(list("{\"status\":\"retired\"}"))).containsExactly(retired);
        assertThat(ids(list("{\"status\":\"all\"}"))).containsExactlyInAnyOrder(on, off, superseded, retired);
    }

    @Test
    void listFiltersByProjectKeyAndKeepsGlobalOnes() throws Exception {
        UUID a = rule("trigger a", "action a", "proj-a");
        UUID b = rule("trigger b", "action b", "proj-b");
        UUID global = rule("trigger g", "action g", null);

        assertThat(ids(list("{\"project_key\":\"proj-a\"}"))).containsExactlyInAnyOrder(a, global);
        assertThat(ids(list("{\"project_key\":\"proj-b\"}"))).containsExactlyInAnyOrder(b, global);
        assertThat(ids(list("{}"))).containsExactlyInAnyOrder(a, b, global);
    }

    @Test
    void listIsOrderedByStrengthThenNewestSupportAndClampsTheLimit() throws Exception {
        OffsetDateTime now = OffsetDateTime.now();
        UUID older = rule("older trigger", "older action", "proj-a");
        UUID newer = rule("newer trigger", "newer action", "proj-a");
        UUID strong = rule("strong trigger", "strong action", "proj-a");
        setSupportAge(older, 3);
        setSupportAge(newer, 1);
        setSupportAge(strong, 2);
        repository.upsertEvidence(strong, "support", "s2", now.minusDays(2).toLocalDate(), now.minusDays(2), null,
                null, "", null, "it");

        JsonNode all = list("{\"status\":\"all\"}");
        assertThat(ids(all)).containsExactly(strong, newer, older);
        assertThat(all.get(0).path("strength").asInt()).isGreaterThan(all.get(1).path("strength").asInt());
        assertThat(ids(list("{\"status\":\"all\",\"limit\":2}"))).containsExactly(strong, newer);
        // above the maximum is clamped, not refused
        assertThat(list("{\"status\":\"all\",\"limit\":100000}")).hasSize(3);
    }

    @Test
    void listCarriesTheFieldsOfOneRuleAndTheFiveNewestEvidenceRows() throws Exception {
        UUID id = rule("keep it short", "answer briefly", "proj-a");
        OffsetDateTime now = OffsetDateTime.now();
        setSupportAge(id, 30);
        for (int i = 1; i <= 7; i++) {
            repository.upsertEvidence(id, "support", "s" + i, now.minusDays(10 - i).toLocalDate(),
                    now.minusDays(10 - i), null, null, "said it " + i, null, "it");
        }
        repository.upsertEvidence(id, "doubt", "d1", now.toLocalDate(), now.plusSeconds(1), null, null, "", null,
                "it");

        JsonNode rule = list("{\"status\":\"all\"}").get(0);
        assertThat(rule.path("id").asText()).isEqualTo(id.toString());
        assertThat(rule.path("scope_kind").asText()).isEqualTo("project");
        assertThat(rule.path("project_label").asText()).isEqualTo("Project A");
        assertThat(rule.path("trigger").asText()).isEqualTo("keep it short");
        assertThat(rule.path("action").asText()).isEqualTo("answer briefly");
        assertThat(rule.path("why").asText()).isEmpty();
        assertThat(rule.path("support_rows").asInt()).isEqualTo(8);
        assertThat(rule.path("doubt_rows").asInt()).isEqualTo(1);
        assertThat(rule.path("source").asText()).isEqualTo("user_rule");
        assertThat(rule.has("strength")).isTrue();
        assertThat(rule.path("on").asBoolean()).isTrue();
        assertThat(rule.has("retired_reason")).isFalse();
        assertThat(rule.has("superseded_by")).isFalse();
        JsonNode evidence = rule.path("evidence");
        assertThat(evidence).hasSize(5);
        assertThat(evidence.get(0).path("kind").asText()).isEqualTo("doubt");
        assertThat(evidence.get(1).path("quote").asText()).isEqualTo("said it 7");
        assertThat(evidence.get(0).path("observed_on").asText()).isEqualTo(now.toLocalDate().toString());
    }

    @Test
    void listShowsTheRetiredReasonAndTheReplacement() throws Exception {
        UUID old = rule("old trigger", "old action", "proj-a");
        UUID replacement = rule("new trigger", "new action", "proj-a");
        repository.supersede(old, replacement);
        repository.retire(replacement, "manual");

        JsonNode all = list("{\"status\":\"all\"}");
        JsonNode oldRule = byId(all, old);
        assertThat(oldRule.path("superseded_by").asText()).isEqualTo(replacement.toString());
        assertThat(byId(all, replacement).path("retired_reason").asText()).isEqualTo("manual");
    }

    @Test
    void listRefusesAnUnknownStatus() throws Exception {
        JsonNode response = call("admin-token", "instincts", "{\"status\":\"bogus\"}");
        assertThat(response.path("error").path("code").asInt()).isEqualTo(-32602);
    }

    // ---- instinct_update ----

    @Test
    void retireSetsTheManualReasonAndIsRepeatable() throws Exception {
        UUID id = rule("retire me", "act", "proj-a");

        JsonNode result = update(id, "retire", "");
        assertThat(result.path("retired_reason").asText()).isEqualTo("manual");
        assertThat(result.path("on").asBoolean()).isFalse();
        OffsetDateTime first = retiredAt(id);
        assertThat(first).isNotNull();
        assertThat(reason(id)).isEqualTo("manual");

        update(id, "retire", "");
        assertThat(retiredAt(id)).isEqualTo(first);
        assertThat(reason(id)).isEqualTo("manual");
    }

    @Test
    void retireTurnsADormantRetirementIntoAManualOne() throws Exception {
        UUID id = rule("dormant one", "act", "proj-a");
        repository.retire(id, "dormant");
        OffsetDateTime first = retiredAt(id);

        update(id, "retire", "");
        assertThat(reason(id)).isEqualTo("manual");
        assertThat(retiredAt(id)).isAfter(first);
        OffsetDateTime manual = retiredAt(id);
        update(id, "retire", "");
        assertThat(retiredAt(id)).isEqualTo(manual);
    }

    @Test
    void restoreLiftsTheRetirementAndLetsEarlierDoubtsLapse() throws Exception {
        UUID id = rule("restore me", "act", "proj-a");
        OffsetDateTime now = OffsetDateTime.now();
        instinctTestDsl.execute("UPDATE instinct_evidence SET observed_at = now() - interval '2 days'");
        repository.upsertEvidence(id, "doubt", "d1", now.minusDays(1).toLocalDate(), now.minusDays(1), null, null,
                "", null, "it");
        repository.setOffSince(id, now.minusDays(1));
        repository.retire(id, "manual");

        JsonNode result = update(id, "restore", "");

        assertThat(retiredAt(id)).isNull();
        assertThat(reason(id)).isNull();
        assertThat(instinctTestDsl.fetchOne("SELECT off_since FROM instincts WHERE id = ?", id)
                .get(0)).isNull();
        assertThat(result.path("on").asBoolean()).isTrue();
        assertThat(result.path("doubt_rows").asInt()).isEqualTo(1);
        assertThat(result.path("support_rows").asInt()).isEqualTo(2);
        assertThat(result.path("strength").asInt()).isEqualTo(80);
        // the marker row: support, tool session of the caller, empty quote
        var marker = instinctTestDsl.fetchOne("""
                SELECT session_id, quote, observed_at FROM instinct_evidence
                WHERE instinct_id = ? AND session_id LIKE 'tool:%'""", id);
        assertThat(marker.get("session_id", String.class)).isEqualTo("tool:admin-1");
        assertThat(marker.get("quote", String.class)).isEmpty();
    }

    @Test
    void restoreOfASupersededRuleLiftsTheSupersessionAndDoubtsTheReplacement() throws Exception {
        UUID old = rule("old way", "old act", "proj-a");
        UUID replacement = rule("new way", "new act", "proj-a");
        repository.supersede(old, replacement);

        update(old, "restore", "");

        assertThat(instinctTestDsl.fetchOne("SELECT superseded_by FROM instincts WHERE id = ?", old).get(0))
                .isNull();
        assertThat(instinctTestDsl.fetchCount(org.jooq.impl.DSL.table("instinct_evidence"),
                org.jooq.impl.DSL.condition("instinct_id = ? AND kind = 'doubt' AND opposed_by = ?",
                        replacement, old))).isEqualTo(1);
    }

    @Test
    void editChangesTheTextAndReEmbedsOnlyWhenTheTriggerChanges() throws Exception {
        UUID id = rule("semantic first", "first act", "proj-a");
        String before = vectorOf(id);
        int calls = recordingEmbeddingClient.calls.get();

        JsonNode result = update(id, "edit", "\"action\":\"second act\",\"why\":\"because\"");
        assertThat(result.path("action").asText()).isEqualTo("second act");
        assertThat(result.path("why").asText()).isEqualTo("because");
        assertThat(result.path("trigger").asText()).isEqualTo("semantic first");
        assertThat(vectorOf(id)).isEqualTo(before);
        assertThat(recordingEmbeddingClient.calls.get()).isEqualTo(calls);

        result = update(id, "edit", "\"trigger\":\"keyword second\"");
        assertThat(result.path("trigger").asText()).isEqualTo("keyword second");
        assertThat(result.path("action").asText()).isEqualTo("second act");
        assertThat(vectorOf(id)).isNotEqualTo(before);
        assertThat(recordingEmbeddingClient.calls.get()).isEqualTo(calls + 1);
        assertThat(instinctTestDsl.fetchOne("SELECT trigger_text FROM instincts WHERE id = ?", id).get(0))
                .isEqualTo("keyword second");
    }

    @Test
    void editScopeMovesBetweenProjectAndGlobal() throws Exception {
        UUID id = rule("scoped rule", "act", "proj-a");

        assertThat(update(id, "edit", "\"scope_kind\":\"global\"").path("scope_kind").asText())
                .isEqualTo("global");
        assertThat(update(id, "edit", "\"scope_kind\":\"project\"").path("scope_kind").asText())
                .isEqualTo("project");

        UUID noKey = rule("rule without key", "act", null);
        JsonNode refused = call("admin-token", "instinct_update", "{\"id\":\"" + noKey
                + "\",\"decision\":\"edit\",\"scope_kind\":\"project\"}");
        assertThat(refused.path("error").path("code").asInt()).isEqualTo(-32602);
        assertThat(instinctTestDsl.fetchOne("SELECT scope_kind FROM instincts WHERE id = ?", noKey).get(0))
                .isEqualTo("global");
    }

    @Test
    void editRefusesEmptyOverlongAndSecretInput() throws Exception {
        UUID id = rule("plain rule", "plain act", "proj-a");
        String longText = "x".repeat(401);
        String secret = "gh" + "p_" + "a1B2".repeat(9);
        List<String> bodies = List.of(
                "{\"id\":\"" + id + "\",\"decision\":\"edit\"}",
                "{\"id\":\"" + id + "\",\"decision\":\"edit\",\"trigger\":\"" + "x".repeat(301) + "\"}",
                "{\"id\":\"" + id + "\",\"decision\":\"edit\",\"action\":\"" + longText + "\"}",
                "{\"id\":\"" + id + "\",\"decision\":\"edit\",\"why\":\"" + longText + "\"}",
                "{\"id\":\"" + id + "\",\"decision\":\"edit\",\"action\":\"use " + secret + "\"}",
                "{\"id\":\"" + id + "\",\"decision\":\"edit\",\"why\":\"use " + secret + "\"}");
        for (String body : bodies) {
            JsonNode response = call("admin-token", "instinct_update", body);
            assertThat(response.path("error").path("code").asInt()).as(body.substring(0, 60)).isEqualTo(-32602);
            // the message names no rule text
            assertThat(response.path("error").path("message").asText()).doesNotContain(secret).doesNotContain("xxx");
        }
        assertThat(instinctTestDsl.fetchOne("SELECT action_text FROM instincts WHERE id = ?", id).get(0))
                .isEqualTo("plain act");
    }

    @Test
    void anUnknownIdIsAToolErrorThatNamesOnlyTheId() throws Exception {
        UUID unknown = UUID.randomUUID();
        JsonNode response = call("admin-token", "instinct_update",
                "{\"id\":\"" + unknown + "\",\"decision\":\"retire\"}");
        assertThat(response.path("result").path("isError").asBoolean()).isTrue();
        assertThat(response.path("result").path("content").get(0).path("text").asText())
                .contains(unknown.toString());
        response = call("admin-token", "instinct_update",
                "{\"id\":\"" + unknown + "\",\"decision\":\"edit\",\"action\":\"secret words\"}");
        assertThat(response.path("result").path("isError").asBoolean()).isTrue();
        assertThat(response.path("result").path("content").get(0).path("text").asText())
                .doesNotContain("secret words");
    }

    @Test
    void theToolsWriteNoOpsLogRow() throws Exception {
        UUID id = rule("quiet rule", "act", "proj-a");
        int before = instinctTestDsl.fetchCount(org.jooq.impl.DSL.table("ops_log"));
        update(id, "edit", "\"action\":\"changed\"");
        update(id, "retire", "");
        update(id, "restore", "");
        list("{}");
        assertThat(instinctTestDsl.fetchCount(org.jooq.impl.DSL.table("ops_log"))).isEqualTo(before);
    }

    // ---- instance tokens in rule text ----

    private String tokenPlaintext(boolean revoked, boolean stored) {
        byte[] bytes = new byte[32];
        new java.security.SecureRandom().nextBytes(bytes);
        String plaintext = java.util.Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
        if (stored) {
            try {
                String hash = java.util.HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256")
                        .digest(plaintext.getBytes(java.nio.charset.StandardCharsets.UTF_8)));
                instinctTestDsl.execute("INSERT INTO api_tokens (token_hash, name, role, revoked_at) "
                        + "VALUES (?, ?, 'reader', ?::timestamptz)", hash, "it-" + UUID.randomUUID(),
                        revoked ? OffsetDateTime.now().minusDays(1) : null);
            } catch (java.security.NoSuchAlgorithmException e) {
                throw new IllegalStateException(e);
            }
        }
        return plaintext;
    }

    @org.junit.jupiter.api.AfterEach
    void removeTokenRows() {
        instinctTestDsl.execute("DELETE FROM oauth_tokens WHERE client_id LIKE 'it-client-%'");
        instinctTestDsl.execute("DELETE FROM oauth_clients WHERE client_id LIKE 'it-client-%'");
        instinctTestDsl.execute("DELETE FROM api_tokens WHERE name LIKE 'it-%'");
    }

    @Test
    void editRefusesAnInstanceTokenInAnyTextAndChangesNothing() throws Exception {
        UUID id = rule("plain rule", "plain act", "proj-a");
        String plain = tokenPlaintext(false, true);
        int calls = recordingEmbeddingClient.calls.get();
        for (String field : List.of("trigger", "action", "why")) {
            JsonNode response = call("admin-token", "instinct_update", "{\"id\":\"" + id
                    + "\",\"decision\":\"edit\",\"" + field + "\":\"see " + plain + " here\"}");
            assertThat(response.path("error").path("code").asInt()).as(field).isEqualTo(-32602);
            assertThat(response.path("error").path("message").asText()).as(field).isEqualTo("secret_detected");
        }
        assertThat(recordingEmbeddingClient.calls.get()).isEqualTo(calls);
        var row = instinctTestDsl.fetchOne("SELECT trigger_text, action_text, why FROM instincts WHERE id = ?", id);
        assertThat(row.get("trigger_text", String.class)).isEqualTo("plain rule");
        assertThat(row.get("action_text", String.class)).isEqualTo("plain act");
        assertThat(row.get("why", String.class)).isEmpty();
    }

    @Test
    void editRefusesARevokedInstanceTokenToo() throws Exception {
        UUID id = rule("plain rule", "plain act", "proj-a");
        String plain = tokenPlaintext(true, true);
        JsonNode response = call("admin-token", "instinct_update", "{\"id\":\"" + id
                + "\",\"decision\":\"edit\",\"why\":\"" + plain + "\"}");
        assertThat(response.path("error").path("message").asText()).isEqualTo("secret_detected");
    }

    @Test
    void editAcceptsALongRandomStringThatIsNoTokenOfTheInstance() throws Exception {
        UUID id = rule("plain rule", "plain act", "proj-a");
        String other = tokenPlaintext(false, false);
        JsonNode result = update(id, "edit", "\"why\":\"id " + other + "\"");
        assertThat(result.path("why").asText()).isEqualTo("id " + other);
    }

    @Test
    void observeRefusesAnInstanceTokenInEveryTextFieldAndStoresNothing() {
        String plain = tokenPlaintext(false, true);
        String revoked = tokenPlaintext(true, true);
        int calls = recordingEmbeddingClient.calls.get();
        for (String token : List.of(plain, revoked)) {
            for (String field : List.of("trigger", "action", "why", "quote")) {
                String t = "trigger".equals(field) ? "t " + token : "t";
                String a = "action".equals(field) ? "a " + token : "a";
                String w = "why".equals(field) ? "w " + token : "w";
                String q = "quote".equals(field) ? "q " + token : "q";
                ObserveResult r = service.observe(principal, new ObserveRequest("support", null, "new", null, false,
                        null, "s-1", "box-1", null, null, "global", t, a, w, q, null, null), "some-other-bearer");
                assertThat(r.accepted()).as(field).isFalse();
                assertThat(r.reason()).as(field).isEqualTo("secret_detected");
            }
        }
        assertThat(recordingEmbeddingClient.calls.get()).isEqualTo(calls);
        assertThat(instinctTestDsl.fetchCount(org.jooq.impl.DSL.table("instincts"))).isZero();
    }

    @Test
    void aTextWithoutAnyLongRunPerformsNoLookup() {
        Mockito.clearInvocations(repository);
        ObserveResult ok = service.observe(principal, new ObserveRequest("support", null, "new", null, false, null,
                "s-2", "box-1", null, null, "global", "short words only", "plain action", "", "q", null, null),
                "other");
        assertThat(ok.accepted()).isTrue();
        Mockito.verify(repository, Mockito.never()).anyApiTokenHash(Mockito.any());
        Mockito.verify(repository, Mockito.never()).anyOauthTokenHash(Mockito.any());

        ObserveResult withRun = service.observe(principal, new ObserveRequest("support", null, "new", null, false,
                null, "s-3", "box-1", null, null, "global", "has " + tokenPlaintext(false, false), "act2", "", "q",
                null, null), "other");
        assertThat(withRun.accepted()).isTrue();
        Mockito.verify(repository, Mockito.times(1)).anyApiTokenHash(Mockito.any());
        Mockito.verify(repository, Mockito.times(1)).anyOauthTokenHash(Mockito.any());
    }

    private String randomRun(int length) {
        byte[] bytes = new byte[length];
        new java.security.SecureRandom().nextBytes(bytes);
        String run = java.util.Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
        return run.substring(0, length);
    }

    /** A token of kind access or refresh of the OAuth subsystem, stored with the hash the instance uses. */
    private String oauthPlaintext(String kind) {
        String plaintext = randomRun(43);
        UUID user = instinctTestDsl.fetchOne("INSERT INTO api_tokens (token_hash, name, role) "
                + "VALUES (?, ?, 'reader') RETURNING id", randomRun(43), "it-" + UUID.randomUUID()).get(0, UUID.class);
        String client = "it-client-" + UUID.randomUUID();
        instinctTestDsl.execute("INSERT INTO oauth_clients (client_id, client_name, redirect_uris) "
                + "VALUES (?, 'it', ARRAY['https://example.com/cb'])", client);
        instinctTestDsl.execute("INSERT INTO oauth_tokens (kind, token_hash, client_id, user_token_id, scope, "
                + "expires_at) VALUES (?, ?, ?, ?, 'read', now() + interval '1 hour')", kind,
                com.hivemem.oauth.TokenHasher.sha256(plaintext), client, user);
        return plaintext;
    }

    private List<String> variantsOf(String token) {
        return List.of(token, "pre-" + token, token + "_suf", token + "-" + randomRun(43),
                randomRun(130) + token + randomRun(127));
    }

    private void assertEditAndObserveRefuse(String token) throws Exception {
        UUID id = rule("variant rule", "variant act", "proj-a");
        for (String text : variantsOf(token)) {
            JsonNode response = call("admin-token", "instinct_update", "{\"id\":\"" + id
                    + "\",\"decision\":\"edit\",\"why\":\"" + text + "\"}");
            assertThat(response.path("error").path("message").asText()).as("edit " + text.length())
                    .isEqualTo("secret_detected");
            ObserveResult r = service.observe(principal, new ObserveRequest("support", null, "new", null, false,
                    null, "s-v", "box-1", null, null, "global", "t", "a", text, "q", null, null), "other");
            assertThat(r.accepted()).as("observe " + text.length()).isFalse();
            assertThat(r.reason()).isEqualTo("secret_detected");
        }
        assertThat(instinctTestDsl.fetchOne("SELECT why FROM instincts WHERE id = ?", id).get(0)).isEqualTo("");
        assertThat(instinctTestDsl.fetchCount(org.jooq.impl.DSL.table("instincts"))).isEqualTo(1);
    }

    @Test
    void anApiTokenIsFoundInsideLongerRunsAndNextToOtherTokens() throws Exception {
        assertEditAndObserveRefuse(tokenPlaintext(false, true));
    }

    @Test
    void oauthAccessAndRefreshTokensAreRefusedLikeApiTokens() throws Exception {
        assertEditAndObserveRefuse(oauthPlaintext("access"));
        assertEditAndObserveRefuse(oauthPlaintext("refresh"));
    }

    @Test
    void sameShapedRandomStringsThatAreNoTokensAreAccepted() throws Exception {
        UUID id = rule("variant rule", "variant act", "proj-a");
        int n = 0;
        for (String text : variantsOf(randomRun(43))) {
            JsonNode result = update(id, "edit", "\"why\":\"" + text + "\"");
            assertThat(result.path("why").asText()).isEqualTo(text);
            ObserveResult r = service.observe(principal, new ObserveRequest("support", null, "new", null, false,
                    null, "s-r" + n, "box-1", null, null, "global", "t" + n, "a", text, "q", null, null), "other");
            assertThat(r.accepted()).isTrue();
            n++;
        }
    }

    // ---- listing bounds and edit duplicates ----

    @Test
    void anOnListingDoesNotComputeTheStateOfARetiredInstinct() throws Exception {
        UUID live = rule("live rule", "live act", "proj-a");
        UUID retired = rule("retired rule", "retired act", "proj-a");
        repository.retire(retired, "manual");
        Mockito.clearInvocations(repository);

        assertThat(ids(list("{\"status\":\"on\"}"))).containsExactly(live);
        Mockito.verify(repository, Mockito.never()).counts(Mockito.eq(retired), Mockito.any(), Mockito.anyInt());
        assertThat(ids(list("{\"status\":\"off\"}"))).isEmpty();
        Mockito.verify(repository, Mockito.never()).counts(Mockito.eq(retired), Mockito.any(), Mockito.anyInt());
        assertThat(ids(list("{\"status\":\"retired\"}"))).containsExactly(retired);
    }

    @Test
    void editRefusesATextThatDuplicatesAnotherInstinctOfTheSameScope() throws Exception {
        UUID older = rule("shared trigger", "shared action", "proj-a");
        UUID newer = rule("other trigger", "other action", "proj-a");

        JsonNode response = call("admin-token", "instinct_update", "{\"id\":\"" + newer
                + "\",\"decision\":\"edit\",\"trigger\":\"Shared  Trigger\",\"action\":\"shared action\"}");
        assertThat(response.path("error").path("code").asInt()).isEqualTo(-32602);
        assertThat(response.path("error").path("message").asText()).contains(older.toString());
        // the older twin is refused as well when it is edited towards the newer one
        response = call("admin-token", "instinct_update", "{\"id\":\"" + older
                + "\",\"decision\":\"edit\",\"trigger\":\"other trigger\",\"action\":\"other action\"}");
        assertThat(response.path("error").path("message").asText()).contains(newer.toString());
        assertThat(instinctTestDsl.fetchOne("SELECT trigger_text FROM instincts WHERE id = ?", newer).get(0))
                .isEqualTo("other trigger");
    }

    @Test
    void editRefusesAScopeChangeThatDuplicatesAGlobalInstinct() throws Exception {
        UUID global = rule("same words", "same act", null);
        UUID project = rule("same words", "same act", "proj-a");

        JsonNode response = call("admin-token", "instinct_update", "{\"id\":\"" + project
                + "\",\"decision\":\"edit\",\"scope_kind\":\"global\"}");
        assertThat(response.path("error").path("code").asInt()).isEqualTo(-32602);
        assertThat(response.path("error").path("message").asText()).contains(global.toString());
        assertThat(instinctTestDsl.fetchOne("SELECT scope_kind FROM instincts WHERE id = ?", project).get(0))
                .isEqualTo("project");
    }

    // ---- permissions ----

    @Test
    void aReaderMayListButNotUpdate() throws Exception {
        UUID id = rule("visible rule", "act", "proj-a");
        for (String token : List.of("reader-token", "writer-token", "agent-token", "admin-token")) {
            JsonNode response = call(token, "instincts", "{}");
            assertThat(response.path("result").path("content").get(0).path("text").asText()).as(token)
                    .contains(id.toString());
        }
        for (String token : List.of("reader-token", "writer-token", "agent-token")) {
            assertThat(statusOf(token, "instinct_update", "{\"id\":\"" + id + "\",\"decision\":\"retire\"}"))
                    .as(token).isEqualTo(403);
        }
        assertThat(retiredAt(id)).isNull();
    }

    @Test
    void aHookTokenHasNoTools() {
        assertThat(statusOf("hook-token", "instincts", "{}")).isEqualTo(403);
    }

    @Test
    void aRealmScopedTokenIsDeniedBothTools() throws Exception {
        UUID id = rule("scoped rule text", "act", "proj-a");
        for (String token : List.of("scoped-admin-token", "scoped-read-admin-token", "scoped-write-admin-token",
                "scoped-reader-token")) {
            assertThat(statusOf(token, "instincts", "{}")).as(token + " instincts").isEqualTo(403);
            assertThat(statusOf(token, "instinct_update", "{\"id\":\"" + id + "\",\"decision\":\"retire\"}"))
                    .as(token + " instinct_update").isEqualTo(403);
        }
        assertThat(retiredAt(id)).isNull();
    }

    @Test
    void bothToolsAreListedForTheRolesThatMayCallThem() throws Exception {
        assertThat(toolNames("reader-token")).contains("instincts").doesNotContain("instinct_update");
        assertThat(toolNames("writer-token")).contains("instincts").doesNotContain("instinct_update");
        assertThat(toolNames("admin-token")).contains("instincts", "instinct_update");
        assertThat(toolNames("hook-token")).isEmpty();
    }

    // ---- helpers ----

    private UUID rule(String trigger, String action, String projectKey) {
        ObserveResult r = service.observe(principal, new ObserveRequest("support", null, "new", null, false,
                null, "s-" + UUID.randomUUID(), "box-1", projectKey, projectKey == null ? null : "Project A",
                projectKey == null ? "global" : "project", trigger, action, "", "stated", null, null));
        assertThat(r.accepted()).isTrue();
        return r.instinctId();
    }

    private JsonNode list(String arguments) throws Exception {
        JsonNode response = call("admin-token", "instincts", arguments);
        return mapper.readTree(response.path("result").path("content").get(0).path("text").asText());
    }

    private JsonNode update(UUID id, String decision, String extraFields) throws Exception {
        String extra = extraFields.isEmpty() ? "" : "," + extraFields;
        JsonNode response = call("admin-token", "instinct_update",
                "{\"id\":\"" + id + "\",\"decision\":\"" + decision + "\"" + extra + "}");
        assertThat(response.path("result").path("isError").asBoolean()).as(response.toString()).isFalse();
        assertThat(response.has("error")).as(response.toString()).isFalse();
        return mapper.readTree(response.path("result").path("content").get(0).path("text").asText());
    }

    private static List<UUID> ids(JsonNode rules) {
        List<UUID> ids = new ArrayList<>();
        rules.forEach(r -> ids.add(UUID.fromString(r.path("id").asText())));
        return ids;
    }

    private static JsonNode byId(JsonNode rules, UUID id) {
        for (JsonNode r : rules) {
            if (r.path("id").asText().equals(id.toString())) {
                return r;
            }
        }
        throw new AssertionError("no rule " + id);
    }

    private void setSupportAge(UUID id, int days) {
        instinctTestDsl.execute("UPDATE instinct_evidence SET observed_at = now() - make_interval(days => ?) "
                + "WHERE instinct_id = ?", days, id);
    }

    private OffsetDateTime retiredAt(UUID id) {
        return instinctTestDsl.fetchOne("SELECT retired_at FROM instincts WHERE id = ?", id)
                .get(0, OffsetDateTime.class);
    }

    private String reason(UUID id) {
        return instinctTestDsl.fetchOne("SELECT retired_reason FROM instincts WHERE id = ?", id)
                .get(0, String.class);
    }

    private String vectorOf(UUID id) {
        return instinctTestDsl.fetchOne("SELECT embedding::text FROM instincts WHERE id = ?", id)
                .get(0, String.class);
    }

    private List<String> toolNames(String token) throws Exception {
        List<String> names = new ArrayList<>();
        try {
            JsonNode response = rpc(token, "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"tools/list\"}");
            response.path("result").path("tools").forEach(t -> names.add(t.path("name").asText()));
        } catch (HttpStatusCodeException e) {
            // a hook token is refused outright
        }
        return names;
    }

    private JsonNode call(String token, String tool, String arguments) throws Exception {
        return rpc(token, "{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"tools/call\",\"params\":{\"name\":\""
                + tool + "\",\"arguments\":" + arguments + "}}");
    }

    private int statusOf(String token, String tool, String arguments) {
        try {
            call(token, tool, arguments);
            return 200;
        } catch (HttpStatusCodeException e) {
            return e.getStatusCode().value();
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    private JsonNode rpc(String token, String body) throws Exception {
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_JSON);
        headers.set(HttpHeaders.AUTHORIZATION, "Bearer " + token);
        String json = http.exchange("http://localhost:" + port + "/mcp", HttpMethod.POST,
                new HttpEntity<>(body, headers), String.class).getBody();
        return mapper.readTree(json);
    }

    @TestConfiguration(proxyBeanMethods = false)
    static class TokenConfig {
        @Bean
        @Primary
        TokenService instinctToolsTokenService() {
            List<String> realms = List.of("some-realm");
            return new FixedTokenService(token -> switch (token) {
                case "hook-token" -> Optional.of(new AuthPrincipal("hook-1", AuthRole.HOOK));
                case "admin-token" -> Optional.of(new AuthPrincipal("admin-1", AuthRole.ADMIN));
                case "reader-token" -> Optional.of(new AuthPrincipal("reader-1", AuthRole.READER));
                case "writer-token" -> Optional.of(new AuthPrincipal("writer-1", AuthRole.WRITER));
                case "agent-token" -> Optional.of(new AuthPrincipal("agent-1", AuthRole.AGENT));
                case "scoped-admin-token" ->
                        Optional.of(new AuthPrincipal("scoped-1", AuthRole.ADMIN, null, realms, realms));
                case "scoped-read-admin-token" ->
                        Optional.of(new AuthPrincipal("scoped-2", AuthRole.ADMIN, null, realms, null));
                case "scoped-write-admin-token" ->
                        Optional.of(new AuthPrincipal("scoped-3", AuthRole.ADMIN, null, null, realms));
                case "scoped-reader-token" ->
                        Optional.of(new AuthPrincipal("scoped-4", AuthRole.READER, null, realms, null));
                default -> Optional.empty();
            });
        }
    }
}
