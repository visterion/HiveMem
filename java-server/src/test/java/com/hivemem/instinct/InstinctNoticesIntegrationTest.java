package com.hivemem.instinct;

import static org.assertj.core.api.Assertions.assertThat;

import com.hivemem.auth.AuthPrincipal;
import com.hivemem.auth.AuthRole;
import com.hivemem.auth.RateLimiter;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.jooq.Record;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.client.RestTemplate;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/** Notices in the {@code systemMessage} of hook answers, and the capture warning of the digest. */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@Import(InstinctHooksControllerIntegrationTest.TokenConfig.class)
class InstinctNoticesIntegrationTest extends InstinctTestSupport {

    private static final String TRIGGER = "When naming a feature branch";
    private static final String ACTION = "Start it with the ticket number.";
    private static final String QUOTE = "branch names start with the ticket number";
    private static final String NEW_TRIGGER = "When naming a feature branch for a hotfix";
    private static final String NEW_ACTION = "Start it with hotfix and the date.";
    private static final String FILE = "feedback_branch_names.md";

    @LocalServerPort int port;
    @Autowired ObjectMapper mapper;
    @Autowired RateLimiter rateLimiter;
    @Autowired InstinctService service;
    @Autowired InstinctRepository repository;
    @Autowired InstinctProperties properties;

    private final RestTemplate http = new RestTemplate();
    private final AuthPrincipal principal = new AuthPrincipal("hook-test", AuthRole.ADMIN);

    @BeforeEach
    void resetRateLimits() {
        rateLimiter.clearAll();
    }

    @AfterEach
    void restoreLanguage() {
        properties.setNoticeLanguage("en");
    }

    @Test
    void newInstinctIsAnnouncedOnce() {
        UUID id = rule(TRIGGER, ACTION, QUOTE, "user_rule", null);

        assertThat(notices(context())).containsExactly("HiveMem learned: \"" + QUOTE + "\" → " + ACTION);
        assertThat(notices(context())).isEmpty();
        assertThat(notices(digest(Map.of("session_id", "s-start")))).isEmpty();
        assertThat(instinctRow(id).get("announced_at", OffsetDateTime.class)).isNotNull();
    }

    @Test
    void digestAnswersCarryNoticesToo() {
        rule(TRIGGER, ACTION, QUOTE, "user_rule", null);

        assertThat(notices(digest(Map.of("session_id", "s-start"))))
                .containsExactly("HiveMem learned: \"" + QUOTE + "\" → " + ACTION);
        assertThat(notices(context())).isEmpty();
    }

    @Test
    void doubtIsAnnouncedOnce() {
        UUID id = rule(TRIGGER, ACTION, QUOTE, "user_rule", null);
        context();

        assertThat(doubt(id).accepted()).isTrue();

        assertThat(notices(context())).containsExactly("HiveMem scaled down: " + ACTION + " (you questioned it)");
        assertThat(notices(context())).isEmpty();
        assertThat(instinctTestDsl.fetchOne(
                "SELECT announced_at FROM instinct_evidence WHERE instinct_id = ? AND kind = 'doubt'", id)
                .get(0, OffsetDateTime.class)).isNotNull();
    }

    @Test
    void supersessionIsAnnouncedOnce() {
        UUID old = rule(TRIGGER, ACTION, QUOTE, "user_rule", null);
        context();

        ObserveResult replacement = replace(old);
        assertThat(instinctRow(old).get("superseded_by", UUID.class)).isEqualTo(replacement.instinctId());

        assertThat(notices(context())).containsExactly(
                "HiveMem learned: \"rather the hotfix scheme\" → " + NEW_ACTION,
                "HiveMem replaced: " + ACTION + " → " + NEW_ACTION);
        assertThat(notices(context())).isEmpty();
        assertThat(instinctRow(old).get("superseded_announced_at", OffsetDateTime.class)).isNotNull();
    }

    @Test
    void importedInstinctIsMarkedAnnouncedWithoutALearnedLine() {
        UUID id = rule(TRIGGER, ACTION, QUOTE, "import", FILE);

        assertThat(notices(context())).isEmpty();
        assertThat(instinctRow(id).get("announced_at", OffsetDateTime.class)).isNotNull();
    }

    @Test
    void scaleDownAndReplacementOfAnImportedInstinctNameItsFile() {
        UUID imported = rule(TRIGGER, ACTION, QUOTE, "import", FILE);
        context();
        assertThat(doubt(imported).accepted()).isTrue();

        assertThat(notices(context())).containsExactly(
                "HiveMem scaled down: " + ACTION + " (you questioned it) — still in auto-memory file " + FILE);

        replace(imported);
        assertThat(notices(context())).contains(
                "HiveMem replaced: " + ACTION + " → " + NEW_ACTION + " — still in auto-memory file " + FILE);
    }

    @Test
    void atMostFiveLinesPerAnswerAndTheRestWait() {
        for (int i = 0; i < 7; i++) {
            pendingRule("Action " + i + ".", "quote " + i);
        }

        List<String> first = notices(context());
        List<String> second = notices(context());

        assertThat(first).hasSize(5);
        assertThat(second).hasSize(2);
        assertThat(notices(context())).isEmpty();
        Set<String> all = new HashSet<>(first);
        all.addAll(second);
        assertThat(all).hasSize(7);
    }

    @Test
    void twoConcurrentRequestsDeliverEachNoticeExactlyOnce() throws Exception {
        for (int round = 0; round < 3; round++) {
            instinctTestDsl.execute("DELETE FROM instinct_evidence");
            instinctTestDsl.execute("DELETE FROM instincts");
            List<String> expected = new ArrayList<>();
            for (int i = 0; i < 8; i++) {
                pendingRule("Round " + round + " action " + i + ".", "round " + round + " quote " + i);
                expected.add("HiveMem learned: \"round " + round + " quote " + i + "\" → Round " + round
                        + " action " + i + ".");
            }

            CountDownLatch ready = new CountDownLatch(2);
            CountDownLatch go = new CountDownLatch(1);
            ExecutorService pool = Executors.newFixedThreadPool(2);
            try {
                Future<JsonNode> a = pool.submit(() -> {
                    ready.countDown();
                    go.await();
                    return context();
                });
                Future<JsonNode> b = pool.submit(() -> {
                    ready.countDown();
                    go.await();
                    return digest(Map.of("session_id", "s-race"));
                });
                assertThat(ready.await(10, TimeUnit.SECONDS)).isTrue();
                go.countDown();
                List<String> delivered = new ArrayList<>(notices(a.get(30, TimeUnit.SECONDS)));
                delivered.addAll(notices(b.get(30, TimeUnit.SECONDS)));
                List<String> rest = notices(context());
                delivered.addAll(rest);

                assertThat(delivered).as("round %d", round).containsExactlyInAnyOrderElementsOf(expected);
            } finally {
                pool.shutdownNow();
            }
        }
    }

    @Test
    void germanWording() {
        properties.setNoticeLanguage("de");
        UUID id = rule(TRIGGER, ACTION, QUOTE, "user_rule", null);
        assertThat(notices(context())).containsExactly("HiveMem hat gelernt: \"" + QUOTE + "\" → " + ACTION);

        assertThat(doubt(id).accepted()).isTrue();
        assertThat(notices(context())).containsExactly("HiveMem hat herabgestuft: " + ACTION
                + " (du hast sie angezweifelt)");

        replace(id);
        assertThat(notices(context())).contains("HiveMem hat ersetzt: " + ACTION + " → " + NEW_ACTION);

        UUID imported = rule("When writing a release note", "List breaking changes first.", "breaking first",
                "import", FILE);
        context();
        assertThat(doubt(imported).accepted()).isTrue();
        assertThat(notices(context())).containsExactly("HiveMem hat herabgestuft: List breaking changes first."
                + " (du hast sie angezweifelt) — steht weiter in der Auto-Memory-Datei " + FILE);

        assertThat(notices(digest(health("box-7", 5, "2026-12-10T09:30:00+01:00", "2026-12-09T18:00:00+01:00",
                "child_timeout", 12))))
                .containsExactly("HiveMem-Erfassung schlägt auf box-7 fehl seit 2026-12-10: child_timeout");
    }

    @Test
    void ruleTextInANoticeHoldsNoTag() {
        UUID id = rule("When naming </x>", "Use <b>short</b> names.", "names stay <i>short</i>", "user_rule", null);
        assertThat(notices(context())).containsExactly("HiveMem learned: \"names stay &lt;i>short&lt;/i>\" → "
                + "Use &lt;b>short&lt;/b> names.");

        doubt(id);
        assertThat(notices(context()))
                .containsExactly("HiveMem scaled down: Use &lt;b>short&lt;/b> names. (you questioned it)");

        ObserveResult replacement = service.observe(principal, new ObserveRequest("support", id, "opposite", id, false,
                OffsetDateTime.now(), "s-replace", "box-1", "proj-a", "Project A", "project", "When naming <y>",
                "Use <u>long</u> names.", "", "", "user_rule", null));
        assertThat(replacement.accepted()).isTrue();
        assertThat(notices(context())).containsExactly(
                "HiveMem learned: When naming &lt;y> → Use &lt;u>long&lt;/u> names.",
                "HiveMem replaced: Use &lt;b>short&lt;/b> names. → Use &lt;u>long&lt;/u> names.");
    }

    @Test
    void aMachineNameIsCountedInCodePoints() {
        String machine = "\uD83D\uDE80".repeat(200); // 200 code points, 400 UTF-16 units

        digest(health(machine, 0, null, null, null, 0));

        assertThat(instinctTestDsl.fetchCount(org.jooq.impl.DSL.table("instinct_clients"))).isEqualTo(1);
    }

    @Test
    void fiveConsecutiveFailuresRaiseTheCaptureWarning() {
        Map<String, Object> body = health("box-7", 5, "2026-12-10T09:30:00+01:00", "2026-12-09T18:00:00+01:00",
                "child_timeout", 12);
        @SuppressWarnings("unchecked")
        Map<String, Object> snapshot = (Map<String, Object>) body.get("health");
        snapshot.put("unknown_key", "ignored");

        JsonNode answer = digest(body);

        assertThat(notices(answer))
                .containsExactly("HiveMem capture is failing on box-7 since 2026-12-10: child_timeout");
        Record client = instinctTestDsl.fetchOne(
                "SELECT last_seen_at, counters::text AS counters FROM instinct_clients WHERE machine = 'box-7'");
        assertThat(client).isNotNull();
        assertThat(client.get("last_seen_at", OffsetDateTime.class)).isNotNull();
        JsonNode counters = mapper.readTree(client.get("counters", String.class));
        assertThat(counters.path("consecutive_failures").asInt()).isEqualTo(5);
        assertThat(counters.path("last_error").asText()).isEqualTo("child_timeout");
        assertThat(counters.path("today").path("prompts_seen").asInt()).isEqualTo(20);
        assertThat(counters.has("unknown_key")).isFalse();

        assertThat(notices(digest(health("box-7", 4, "2026-12-10T09:30:00+01:00", null, "child_timeout", 12))))
                .isEmpty();
        assertThat(notices(context())).as("the warning belongs to the digest answer").isEmpty();
    }

    @Test
    void theCaptureWarningCountsAgainstTheFiveLines() {
        for (int i = 0; i < 6; i++) {
            pendingRule("Action " + i + ".", "quote " + i);
        }

        List<String> lines = notices(digest(health("box-7", 6, "2026-12-10T09:30:00+01:00", null, "child_exit",
                3)));

        assertThat(lines).hasSize(5);
        assertThat(lines.get(0)).isEqualTo("HiveMem capture is failing on box-7 since 2026-12-10: child_exit");
        assertThat(notices(context())).hasSize(2);
    }

    @Test
    void nothingClassifiedForThreeDaysRaisesTheCaptureWarning() {
        OffsetDateTime lastOk = OffsetDateTime.now(ZoneOffset.ofHours(1)).minusDays(4);

        assertThat(notices(digest(health("box-8", 0, null, lastOk.toString(), null, 3))))
                .containsExactly("HiveMem capture is failing on box-8 since " + lastOk.toLocalDate()
                        + ": no_classification");
        assertThat(notices(digest(health("box-8", 0, null, lastOk.toString(), null, 0)))).isEmpty();
        assertThat(notices(digest(health("box-8", 0, null, lastOk.plusDays(2).toString(), null, 9)))).isEmpty();
    }

    @Test
    void captureTimesWithAnOffsetWithZOrWithoutAnOffsetAreAccepted() {
        Map<String, String> forms = new LinkedHashMap<>();
        forms.put("box-offset", "2026-12-10T09:30:00+01:00");
        forms.put("box-zulu", "2026-12-10T23:30:00Z");
        forms.put("box-local", "2026-12-10T09:30:00");
        for (Map.Entry<String, String> form : forms.entrySet()) {
            assertThat(notices(digest(health(form.getKey(), 5, form.getValue(), null, "child_error", 0))))
                    .as(form.getValue())
                    .containsExactly("HiveMem capture is failing on " + form.getKey()
                            + " since 2026-12-10: child_error");
            JsonNode counters = mapper.readTree(clientCounters(form.getKey()));
            assertThat(counters.path("consecutive_failures").asInt()).as(form.getValue()).isEqualTo(5);
            assertThat(counters.path("failing_since").asString()).as(form.getValue()).startsWith("2026-12-10T");
        }

        OffsetDateTime lastOk = OffsetDateTime.now(ZoneOffset.UTC).minusDays(4).withNano(0);
        String date = lastOk.toLocalDate().toString();
        for (String value : List.of(lastOk.toString(), lastOk.toLocalDateTime().toString(),
                lastOk.toLocalDateTime() + "Z")) {
            assertThat(notices(digest(health("box-silent", 0, null, value, null, 2)))).as(value)
                    .containsExactly("HiveMem capture is failing on box-silent since " + date
                            + ": no_classification");
        }
    }

    @Test
    void machineLongerThan200CharactersIsTreatedAsAbsent() {
        String machine = "m".repeat(201);

        JsonNode answer = digest(health(machine, 5, "2026-12-10T09:30:00+01:00", null, "child_timeout", 0));

        assertThat(notices(answer)).isEmpty();
        assertThat(instinctTestDsl.fetchCount(org.jooq.impl.DSL.table("instinct_clients"))).isZero();
    }

    @Test
    void importMarkingDoesNotWaitForARowLockedElsewhere() throws Exception {
        UUID imported = rule(TRIGGER, ACTION, QUOTE, "import", FILE);
        CountDownLatch locked = new CountDownLatch(1);
        CountDownLatch release = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            Future<?> holder = pool.submit(() -> instinctTestDsl.transaction(cfg -> {
                org.jooq.impl.DSL.using(cfg).execute("SELECT id FROM instincts WHERE id = ? FOR UPDATE", imported);
                locked.countDown();
                release.await(20, TimeUnit.SECONDS);
            }));
            assertThat(locked.await(10, TimeUnit.SECONDS)).isTrue();

            Future<JsonNode> answer = pool.submit(this::context);
            assertThat(notices(answer.get(5, TimeUnit.SECONDS))).isEmpty();
            assertThat(instinctRow(imported).get("announced_at", OffsetDateTime.class))
                    .as("skipped while locked").isNull();

            release.countDown();
            holder.get(10, TimeUnit.SECONDS);
            context();
            assertThat(instinctRow(imported).get("announced_at", OffsetDateTime.class)).isNotNull();
        } finally {
            release.countDown();
            pool.shutdownNow();
        }
    }

    @Test
    void malformedHealthIsTreatedAsAbsent() {
        digest(health("box-9", 1, null, null, null, 0));
        String first = clientCounters("box-9");
        assertThat(first).isNotNull();

        Map<String, Object> notAnObject = new LinkedHashMap<>(Map.of("session_id", "s-start", "machine", "box-9",
                "health", "broken"));
        Map<String, Object> wrongType = health("box-9", 5, "2026-12-10T09:30:00+01:00", null, "child_timeout", 0);
        @SuppressWarnings("unchecked")
        Map<String, Object> snapshot = (Map<String, Object>) wrongType.get("health");
        snapshot.put("consecutive_failures", "many");
        Map<String, Object> badDate = health("box-9", 5, "yesterday", null, "child_timeout", 0);

        for (Map<String, Object> body : List.of(notAnObject, wrongType, badDate)) {
            ResponseEntity<String> r = post("/hooks/instincts/digest", mapper.writeValueAsString(body));
            assertThat(r.getStatusCode().value()).isEqualTo(200);
            assertThat(notices(mapper.readTree(r.getBody()))).isEmpty();
        }
        assertThat(clientCounters("box-9")).as("an absent snapshot keeps the last one").isEqualTo(first);
    }

    // ---- helpers ----

    private UUID rule(String trigger, String action, String quote, String source, String sourceRef) {
        ObserveResult r = service.observe(principal, new ObserveRequest("support", null, "new", null,
                "import".equals(source), OffsetDateTime.now(),
                // An import has its own key, as the client builds it; it never shares a session id.
                "import".equals(source) ? "import:box-1:-work-demo/" + sourceRef : "s-rule",
                "box-1", "proj-a", "Project A", "project",
                trigger, action, "", quote, source, sourceRef));
        assertThat(r.accepted()).isTrue();
        return r.instinctId();
    }

    /** An unannounced rule written directly, past the daily cap of observe. */
    private void pendingRule(String action, String quote) {
        UUID id = repository.insert("global", null, null, TRIGGER, action, "", "user_rule", null,
                unitVector(), "it");
        OffsetDateTime at = OffsetDateTime.now();
        repository.upsertEvidence(id, "support", "s-pending", at.toLocalDate(), at, "box-1", null, quote, null,
                "it");
    }

    private ObserveResult doubt(UUID id) {
        return service.observe(principal, new ObserveRequest("doubt", null, null, id, false, OffsetDateTime.now(),
                "s-doubt", "box-1", "proj-a", "Project A", "project", null, null, null, "not sure about that",
                null, null));
    }

    /** A replacement rule that supersedes {@code old}: the classifier doubts it, the judge calls it opposite. */
    private ObserveResult replace(UUID old) {
        ObserveResult r = service.observe(principal, new ObserveRequest("support", old, "opposite", old, false,
                OffsetDateTime.now(), "s-replace", "box-1", "proj-a", "Project A", "project", NEW_TRIGGER,
                NEW_ACTION, "", "rather the hotfix scheme", "user_rule", null));
        assertThat(r.accepted()).isTrue();
        return r;
    }

    private Record instinctRow(UUID id) {
        return instinctTestDsl.fetchOne(
                "SELECT announced_at, superseded_by, superseded_announced_at FROM instincts WHERE id = ?", id);
    }

    private String clientCounters(String machine) {
        Record r = instinctTestDsl.fetchOne("SELECT counters::text AS c FROM instinct_clients WHERE machine = ?",
                machine);
        return r == null ? null : r.get("c", String.class);
    }

    private static Map<String, Object> health(String machine, int failures, String failingSince, String lastOkAt,
                                              String lastError, int eligibleSinceOk) {
        Map<String, Object> today = new LinkedHashMap<>();
        today.put("prompts_seen", 20);
        today.put("classified", 0);
        today.put("rules", 0);
        today.put("doubts", 0);
        today.put("dropped", 1);
        today.put("failed", failures);
        Map<String, Object> snapshot = new LinkedHashMap<>();
        snapshot.put("consecutive_failures", failures);
        snapshot.put("failing_since", failingSince);
        snapshot.put("last_ok_at", lastOkAt);
        snapshot.put("last_error", lastError);
        snapshot.put("eligible_since_ok", eligibleSinceOk);
        snapshot.put("today", today);
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("session_id", "s-start");
        body.put("cwd", "/work/demo");
        body.put("source", "startup");
        body.put("machine", machine);
        body.put("health", snapshot);
        return body;
    }

    private static Float[] unitVector() {
        List<Float> v = new ArrayList<>(Collections.nCopies(1024, 0f));
        v.set(0, 1f);
        return v.toArray(Float[]::new);
    }

    private static List<String> notices(JsonNode answer) {
        if (!answer.has("systemMessage")) {
            return List.of();
        }
        return answer.path("systemMessage").asText().lines().toList();
    }

    /** A skipped prompt: no embedding call, notices only. */
    private JsonNode context() {
        ResponseEntity<String> r = post("/hooks/context",
                "{\"hook_event_name\":\"UserPromptSubmit\",\"prompt\":\"ok\",\"session_id\":\"s-notice\"}");
        assertThat(r.getStatusCode().value()).isEqualTo(200);
        return mapper.readTree(r.getBody());
    }

    private JsonNode digest(Map<String, ?> body) {
        ResponseEntity<String> r = post("/hooks/instincts/digest", mapper.writeValueAsString(body));
        assertThat(r.getStatusCode().value()).isEqualTo(200);
        return mapper.readTree(r.getBody());
    }

    private ResponseEntity<String> post(String path, String body) {
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_JSON);
        headers.set(HttpHeaders.AUTHORIZATION, "Bearer hook-token");
        return http.exchange("http://localhost:" + port + path, HttpMethod.POST, new HttpEntity<>(body, headers),
                String.class);
    }
}
