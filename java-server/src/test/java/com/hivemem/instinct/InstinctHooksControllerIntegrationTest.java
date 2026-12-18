package com.hivemem.instinct;

import static org.assertj.core.api.Assertions.assertThat;

import com.hivemem.auth.AuthPrincipal;
import com.hivemem.auth.AuthRole;
import com.hivemem.auth.RateLimiter;
import com.hivemem.auth.TokenService;
import com.hivemem.auth.support.FixedTokenService;
import java.util.ArrayList;
import java.util.Collections;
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
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.client.HttpStatusCodeException;
import org.springframework.web.client.RestTemplate;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/** HTTP -> AuthFilter -> InstinctHooksController -> service -> Postgres, with one token per role. */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@Import(InstinctHooksControllerIntegrationTest.TokenConfig.class)
class InstinctHooksControllerIntegrationTest extends InstinctTestSupport {

    static final int DIMENSION = 1024;

    @LocalServerPort int port;
    @Autowired ObjectMapper mapper;
    @Autowired InstinctRepository repository;
    @Autowired RateLimiter rateLimiter;

    private final RestTemplate http = new RestTemplate();

    @BeforeEach
    void resetRateLimits() {
        rateLimiter.clearAll();
    }

    @Test
    void hookAndAdminMayObserve() throws Exception {
        for (String token : List.of("hook-token", "admin-token")) {
            ResponseEntity<String> r = post("/hooks/instincts/observe", observeBody("rule of " + token.replace("-token", " caller"), "do it"),
                    token);
            assertThat(r.getStatusCode().value()).isEqualTo(200);
            JsonNode body = mapper.readTree(r.getBody());
            assertThat(body.path("accepted").asBoolean()).isTrue();
            assertThat(body.path("created").asBoolean()).isTrue();
            assertThat(body.path("scope_kind").asText()).isEqualTo("global");
        }
    }

    @Test
    void refusedObservationIsStillHttp200() throws Exception {
        ResponseEntity<String> r = post("/hooks/instincts/observe",
                "{\"kind\":\"support\",\"session_id\":\"s1\",\"trigger\":\"\",\"action\":\"\"}", "hook-token");
        assertThat(r.getStatusCode().value()).isEqualTo(200);
        JsonNode body = mapper.readTree(r.getBody());
        assertThat(body.path("accepted").asBoolean()).isFalse();
        assertThat(body.path("reason").asText()).isEqualTo("invalid");
    }

    @Test
    void ownBearerTokenInATextFieldIsRefusedAndNothingIsStored() throws Exception {
        for (String field : List.of("trigger", "action", "why", "quote")) {
            java.util.Map<String, String> fields = new java.util.LinkedHashMap<>(
                    java.util.Map.of("kind", "support", "session_id", "s1", "trigger", "t", "action", "a"));
            fields.put(field, "see hook-token here");
            String json = mapper.writeValueAsString(fields);
            ResponseEntity<String> r = post("/hooks/instincts/observe", json, "hook-token");
            assertThat(r.getStatusCode().value()).isEqualTo(200);
            JsonNode body = mapper.readTree(r.getBody());
            assertThat(body.path("accepted").asBoolean()).as(field).isFalse();
            assertThat(body.path("reason").asText()).as(field).isEqualTo("secret_detected");
        }
        assertThat(instinctTestDsl.fetchCount(org.jooq.impl.DSL.table("instincts"))).isZero();
    }

    @Test
    void malformedBodyIsBadRequest() {
        assertThat(statusOf("/hooks/instincts/observe", "{not json", "hook-token")).isEqualTo(400);
    }

    @Test
    void embeddingFailureIsAServerError() {
        int status = statusOf("/hooks/instincts/observe", observeBody("will explode", "x"), "hook-token");
        assertThat(status).isBetween(500, 599);
    }

    @Test
    void readerWriterAndAgentAreRefused() {
        for (String token : List.of("reader-token", "writer-token", "agent-token")) {
            assertThat(statusOf("/hooks/instincts/observe", observeBody("t", "a"), token)).as(token).isEqualTo(403);
            assertThat(statusOf("/hooks/instincts/nearby", "{\"project_key\":\"p\",\"text\":\"t\"}", token))
                    .as(token).isEqualTo(403);
        }
    }

    @Test
    void anImportNeedsTheAdminRole() throws Exception {
        String body = "{\"kind\":\"support\",\"source\":\"import\",\"session_id\":\"import:box-1:p/rule.md\","
                + "\"trigger\":\"When importing\",\"action\":\"Do it.\"}";
        for (String token : List.of("hook-token", "reader-token", "writer-token", "agent-token")) {
            assertThat(statusOf("/hooks/instincts/observe", body, token)).as(token).isEqualTo(403);
        }
        // The role is checked before the request's content: an invalid or secret-bearing import is a 403 too.
        assertThat(statusOf("/hooks/instincts/observe", "{\"source\":\"import\",\"quote\":\"hook-token\"}",
                "hook-token")).isEqualTo(403);
        assertThat(instinctTestDsl.fetchCount(org.jooq.impl.DSL.table("instincts"))).isZero();

        ResponseEntity<String> admin = post("/hooks/instincts/observe", body, "admin-token");

        assertThat(mapper.readTree(admin.getBody()).path("created").asBoolean()).isTrue();
    }

    @Test
    void nearbyTextIsCountedInCodePoints() {
        String emoji = "\uD83D\uDE80"; // one code point, two UTF-16 units
        assertThat(statusOf("/hooks/instincts/nearby", "{\"text\":\"" + emoji.repeat(300) + "\"}", "hook-token"))
                .isEqualTo(200);
        assertThat(statusOf("/hooks/instincts/nearby", "{\"text\":\"" + emoji.repeat(301) + "\"}", "hook-token"))
                .isEqualTo(400);
    }

    @Test
    void noBearerIsUnauthorized() {
        assertThat(statusOf("/hooks/instincts/observe", observeBody("t", "a"), null)).isEqualTo(401);
        assertThat(statusOf("/hooks/instincts/nearby", "{\"text\":\"t\"}", null)).isEqualTo(401);
    }

    @Test
    void nearbyReturnsAtMostEightNearestOfTheWholeInstance() throws Exception {
        for (int i = 0; i < 10; i++) {
            insert(i % 2 == 0 ? "project" : "global", i % 2 == 0 ? "proj-" + i : null, "rule " + i,
                    vector(1f, 0f, 0f));
        }
        JsonNode items = nearby("semantic query", "hook-token");
        assertThat(items.size()).isEqualTo(8);
        List<String> scopes = new ArrayList<>();
        items.forEach(n -> scopes.add(n.path("scope_kind").asText()));
        assertThat(scopes).contains("project", "global");
        List<String> labels = new ArrayList<>();
        items.forEach(n -> labels.add(n.path("project_label").asText()));
        assertThat(labels.stream().filter(l -> !l.isEmpty() && !l.equals("null")).distinct().count())
                .isGreaterThanOrEqualTo(2);
        JsonNode first = items.get(0);
        assertThat(first.path("similarity").asDouble()).isBetween(0.99, 1.0);
        assertThat(first.has("id")).isTrue();
        assertThat(first.has("trigger")).isTrue();
        assertThat(first.has("action")).isTrue();
        assertThat(first.has("project_label")).isTrue();
    }

    @Test
    void nearbyOrdersBySimilarityHighestFirst() throws Exception {
        insert("global", null, "far", vector(0f, 1f, 0f));
        insert("global", null, "near", vector(1f, 0f, 0f));
        insert("global", null, "middle", vector(1f, 1f, 0f));
        JsonNode items = nearby("semantic query", "admin-token");
        assertThat(items.size()).isEqualTo(3);
        assertThat(items.get(0).path("trigger").asText()).isEqualTo("near");
        assertThat(items.get(1).path("trigger").asText()).isEqualTo("middle");
        assertThat(items.get(2).path("trigger").asText()).isEqualTo("far");
        assertThat(items.get(0).path("similarity").asDouble())
                .isGreaterThan(items.get(1).path("similarity").asDouble());
        assertThat(items.get(1).path("similarity").asDouble())
                .isGreaterThan(items.get(2).path("similarity").asDouble());
    }

    @Test
    void nearbyIncludesSwitchedOffAndRetiredRules() throws Exception {
        UUID off = insert("global", null, "switched off rule", vector(1f, 0f, 0f));
        UUID retired = insert("global", null, "retired rule", vector(1f, 0f, 0f));
        UUID superseded = insert("global", null, "superseded rule", vector(1f, 0f, 0f));
        UUID replacement = insert("global", null, "replacement rule", vector(1f, 0f, 0f));
        repository.setOffSince(off, java.time.OffsetDateTime.now());
        repository.retire(retired, "manual");
        repository.supersede(superseded, replacement);

        JsonNode items = nearby("semantic query", "hook-token");
        List<String> ids = new ArrayList<>();
        items.forEach(n -> ids.add(n.path("id").asText()));
        assertThat(ids).contains(off.toString(), retired.toString(), superseded.toString(),
                replacement.toString());
    }

    @Test
    void nearbySkipsRowsOfAnotherDimensionAndRowsWithoutVector() throws Exception {
        insert("global", null, "good", vector(1f, 0f, 0f));
        instinctTestDsl.execute("""
                INSERT INTO instincts (scope_kind, trigger_text, action_text, source, embedding, created_by)
                VALUES ('global', 'three dims', 'a', 'user_rule', '[1,0,0]'::vector, 'it')""");
        instinctTestDsl.execute("""
                INSERT INTO instincts (scope_kind, trigger_text, action_text, source, created_by)
                VALUES ('global', 'no vector', 'a', 'user_rule', 'it')""");

        JsonNode items = nearby("semantic query", "hook-token");
        List<String> triggers = new ArrayList<>();
        items.forEach(n -> triggers.add(n.path("trigger").asText()));
        assertThat(triggers).containsExactly("good");
    }

    @Test
    void nearbyTextIsCappedAtTheTriggerLengthBeforeAnyEmbeddingCall() throws Exception {
        recordingEmbeddingClient.calls.set(0);
        assertThat(statusOf("/hooks/instincts/nearby",
                "{\"project_key\":\"p\",\"text\":\"" + "a".repeat(301) + "\"}", "hook-token")).isEqualTo(400);
        assertThat(recordingEmbeddingClient.calls.get()).isZero();
        assertThat(statusOf("/hooks/instincts/nearby",
                "{\"project_key\":\"p\",\"text\":\"" + "a".repeat(300) + "\"}", "hook-token")).isEqualTo(200);
        assertThat(recordingEmbeddingClient.calls.get()).isEqualTo(1);
    }

    @Test
    void nearbyWithBlankTextIsBadRequest() {
        assertThat(statusOf("/hooks/instincts/nearby", "{\"project_key\":\"p\",\"text\":\"  \"}", "hook-token"))
                .isEqualTo(400);
        assertThat(statusOf("/hooks/instincts/nearby", "{\"project_key\":\"p\"}", "hook-token")).isEqualTo(400);
    }

    // ---- helpers ----

    private UUID insert(String scope, String projectKey, String trigger, Float[] vector) {
        return repository.insert(scope, projectKey, projectKey, trigger, "act", "", "user_rule", null, vector,
                "it");
    }

    private static Float[] vector(float a, float b, float c) {
        List<Float> v = new ArrayList<>(Collections.nCopies(DIMENSION, 0f));
        v.set(0, a);
        v.set(1, b);
        v.set(2, c);
        return v.toArray(Float[]::new);
    }

    private JsonNode nearby(String text, String token) throws Exception {
        ResponseEntity<String> r = post("/hooks/instincts/nearby",
                "{\"project_key\":\"p\",\"text\":\"" + text + "\"}", token);
        assertThat(r.getStatusCode().value()).isEqualTo(200);
        return mapper.readTree(r.getBody()).path("items");
    }

    private static String observeBody(String trigger, String action) {
        return "{\"kind\":\"support\",\"session_id\":\"s1\",\"trigger\":\"" + trigger + "\",\"action\":\""
                + action + "\"}";
    }

    private int statusOf(String path, String body, String token) {
        try {
            return post(path, body, token).getStatusCode().value();
        } catch (HttpStatusCodeException e) {
            return e.getStatusCode().value();
        }
    }

    private ResponseEntity<String> post(String path, String body, String token) {
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_JSON);
        if (token != null) {
            headers.set(HttpHeaders.AUTHORIZATION, "Bearer " + token);
        }
        return http.exchange("http://localhost:" + port + path, HttpMethod.POST,
                new HttpEntity<>(body, headers), String.class);
    }

    /** One token per role. */
    @TestConfiguration(proxyBeanMethods = false)
    static class TokenConfig {
        @Bean
        @Primary
        TokenService instinctTokenService() {
            return new FixedTokenService(token -> switch (token) {
                case "hook-token" -> Optional.of(new AuthPrincipal("hook-1", AuthRole.HOOK));
                case "admin-token" -> Optional.of(new AuthPrincipal("admin-1", AuthRole.ADMIN));
                case "reader-token" -> Optional.of(new AuthPrincipal("reader-1", AuthRole.READER));
                case "writer-token" -> Optional.of(new AuthPrincipal("writer-1", AuthRole.WRITER));
                case "agent-token" -> Optional.of(new AuthPrincipal("agent-1", AuthRole.AGENT));
                default -> Optional.empty();
            });
        }
    }
}
