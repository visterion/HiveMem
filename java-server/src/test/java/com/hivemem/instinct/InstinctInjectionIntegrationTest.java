package com.hivemem.instinct;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.hivemem.auth.AuthPrincipal;
import com.hivemem.auth.AuthRole;
import com.hivemem.auth.RateLimiter;
import com.hivemem.write.WriteToolService;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.jooq.DSLContext;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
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

/**
 * HTTP -> /hooks/context and /hooks/instincts/digest -> HookContextService and InstinctInjector ->
 * Postgres. Prompts containing "semantic" encode to the unit vector [1,0,0] (see
 * {@code FixedEmbeddingClient}), so the similarity of a rule is set by the vector stored with it.
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@Import({InstinctHooksControllerIntegrationTest.TokenConfig.class, InstinctInjectionIntegrationTest.ClockConfig.class})
@ExtendWith(OutputCaptureExtension.class)
class InstinctInjectionIntegrationTest extends InstinctTestSupport {

    static final int DIMENSION = 1024;
    static final MutableClock CLOCK = new MutableClock();

    private static final String PROMPT = "semantic question: how should the release branch be tagged";
    private static final String TRIGGER = "When tagging a release";
    private static final String ACTION = "Use a signed annotated tag.";

    @LocalServerPort int port;
    @Autowired ObjectMapper mapper;
    @Autowired RateLimiter rateLimiter;
    @Autowired WriteToolService writeToolService;
    @Autowired SpyInstinctRepository repository;
    @Autowired InstinctService service;

    private final RestTemplate http = new RestTemplate();

    @BeforeEach
    void resetState() {
        rateLimiter.clearAll();
        repository.failQueries(false);
        repository.resetCalls();
        instinctTestDsl.execute("TRUNCATE TABLE cell_references, references_, facts, tunnels, cells CASCADE");
    }

    @Test
    void instinctIsInjectedWhenNoCellPasses() throws Exception {
        UUID id = rule("global", null, null, TRIGGER, ACTION, "Unsigned tags were rejected.", vector(1f, 0f, 0f));

        JsonNode answer = context(session(), PROMPT, null, "/work/demo");

        String context = additionalContext(answer);
        assertThat(context).isEqualTo("""
                <hivemem_instincts>
                Rules the user gave in earlier sessions. Apply one when its situation fits.
                - When tagging a release: Use a signed annotated tag.
                  Why: Unsigned tags were rejected.
                </hivemem_instincts>""");
        assertThat(context).doesNotContain("<hivemem_context");
        assertThat(answer.path("citedSources").isArray()).isTrue();
        assertThat(answer.path("citedSources").size()).isZero();
        assertThat(awaitLastInjectedAt(id)).isNotNull();
        assertThat(repository.threadOf("markInjected")).as("written off the request thread")
                .isNotEqualTo(repository.threadOf("matchOn"));
    }

    @Test
    void failingInstinctQueryLeavesTheCellContextIntact(CapturedOutput output) throws Exception {
        seedCell();
        rule("global", null, null, TRIGGER, ACTION, "", vector(1f, 0f, 0f));
        repository.failQueries(true);
        String session = session();

        ResponseEntity<String> response = post("/hooks/context?threshold=0.0",
                contextBody(session, PROMPT, null, "/work/demo"), "hook-token");

        assertThat(response.getStatusCode().value()).isEqualTo(200);
        JsonNode answer = mapper.readTree(response.getBody());
        String context = additionalContext(answer);
        assertThat(context).startsWith("<hivemem_context turn=\"1\">");
        assertThat(context).doesNotContain("<hivemem_instincts>");
        assertThat(answer.path("citedSources").size()).isEqualTo(1);
        assertThat(answer.has("systemMessage")).isFalse();
        assertThat(answer.has("sessionRules")).isFalse();
        assertThat(output.getOut().lines().filter(l -> l.contains("INSTINCT_MATCH session=" + session)))
                .singleElement().asString()
                .endsWith("INSTINCT_MATCH session=" + session + " injected=0 error=IllegalStateException");
    }

    @Test
    void commonPromptRunsTwoInstinctQueries() throws Exception {
        UUID far = rule("global", null, null, "When writing a changelog", "Group entries by type.", "",
                vector(0f, 1f, 0f));
        instinctTestDsl.execute("UPDATE instincts SET announced_at = now() WHERE id = ?", far);
        repository.resetCalls();

        JsonNode answer = context(session(), PROMPT, null, null);

        assertThat(additionalContext(answer)).isEmpty();
        assertThat(repository.callsOnTheRequestPath()).containsExactlyInAnyOrderEntriesOf(
                Map.of("matchOn", 1, "pendingNotices", 1));
    }

    @Test
    void stateIsComputedOnlyForCandidatesAboutToBeAdmitted() throws Exception {
        List<String> ids = new ArrayList<>();
        for (int i = 1; i <= 5; i++) {
            UUID id = rule("global", null, null, TRIGGER + " " + i, "Action " + i + ".", "",
                    vector(1f, 0.1f * i, 0f));
            ids.add(id.toString());
        }
        instinctTestDsl.execute("UPDATE instincts SET announced_at = now()");
        repository.resetCalls();

        JsonNode answer = context(session(), PROMPT, null, null);

        assertThat(sessionRuleIds(answer)).containsExactly(ids.get(0), ids.get(1));
        assertThat(repository.calls("counts")).as("state computations").isEqualTo(2);
        assertThat(repository.calls("findById")).isEqualTo(2);

        // A rejected candidate before the admitted ones costs exactly one more.
        UUID off = rule("global", null, null, TRIGGER, "Doubted action.", "", vector(1f, 0f, 0f));
        for (int i = 1; i <= 3; i++) {
            OffsetDateTime at = OffsetDateTime.now().minusDays(i);
            repository.upsertEvidence(off, "doubt", "s-doubt-" + i, at.toLocalDate(), at, "box-1", null,
                    "not that", null, "it");
        }
        instinctTestDsl.execute("UPDATE instincts SET announced_at = now()");
        instinctTestDsl.execute("UPDATE instinct_evidence SET announced_at = now()");
        repository.resetCalls();

        assertThat(sessionRuleIds(context(session(), PROMPT, null, null))).containsExactly(ids.get(0), ids.get(1));
        assertThat(repository.calls("counts")).isEqualTo(3);
    }

    @Test
    void cellBlockComesFirstThenTheInstinctBlock() throws Exception {
        seedCell();
        rule("global", null, null, TRIGGER, ACTION, "", vector(1f, 0f, 0f));

        ResponseEntity<String> response = post("/hooks/context?threshold=0.0",
                contextBody(session(), PROMPT, null, "/work/demo"), "hook-token");

        String context = additionalContext(mapper.readTree(response.getBody()));
        assertThat(context).startsWith("<hivemem_context turn=\"1\">");
        assertThat(context).contains("</hivemem_context>\n<hivemem_instincts>\n");
        assertThat(context).endsWith("</hivemem_instincts>");
    }

    @Test
    void ruleWithAVectorOfAnotherDimensionIsSkipped() throws Exception {
        instinctTestDsl.execute("""
                INSERT INTO instincts (scope_kind, trigger_text, action_text, source, embedding, created_by)
                VALUES ('global', 'When tagging a release', 'Three dimensions.', 'user_rule', '[1,0,0]'::vector, 'it')""");
        UUID good = rule("global", null, null, TRIGGER, ACTION, "", vector(1f, 0f, 0f));

        JsonNode answer = context(session(), PROMPT, null, null);

        assertThat(sessionRuleIds(answer)).containsExactly(good.toString());
    }

    @Test
    void matchIsLoggedWithIdsAndScoresOnly(CapturedOutput output) throws Exception {
        UUID best = rule("global", null, null, TRIGGER, ACTION, "", vector(1f, 0f, 0f));
        UUID nearMiss = rule("global", null, null, "When writing a changelog", "Group entries by type.", "",
                vector(1f, 2.5f, 0f));
        String session = session();

        context(session, PROMPT, null, null);

        assertThat(output.getOut()).contains("INSTINCT_MATCH session=" + session + " injected=1 best=" + best
                + " bestScore=1.000 nearMiss=" + nearMiss + " nearMissScore=0.371");
        String matchLine = output.getOut().lines().filter(l -> l.contains("INSTINCT_MATCH session=" + session))
                .findFirst().orElseThrow();
        assertThat(matchLine).doesNotContain("tagging", "signed", "changelog", "semantic");
    }

    @Test
    void ruleOfAnotherProjectIsNeverInjected() throws Exception {
        rule("project", "key-beta", "beta", TRIGGER, "Use the beta tag scheme.", "", vector(1f, 0f, 0f));
        rule("project", "key-alpha", "alpha", TRIGGER, "Use the alpha tag scheme.", "", vector(1f, 0f, 0f));

        // With a key, only that key counts, whatever the directory is called.
        String withKey = additionalContext(context(session(), PROMPT, "key-alpha", "/work/beta"));
        assertThat(withKey).contains("Use the alpha tag scheme.").doesNotContain("beta tag scheme");

        String elsewhere = additionalContext(context(session(), PROMPT, "key-gamma", "/work/gamma"));
        assertThat(elsewhere).isEmpty();

        String digest = additionalContext(digest(Map.of("session_id", session(), "project_key", "key-alpha",
                "cwd", "/work/beta"), "hook-token"));
        assertThat(digest).contains("Use the alpha tag scheme.").doesNotContain("beta tag scheme");
    }

    @Test
    void withoutAKeyTheLabelOfCwdMatches() throws Exception {
        rule("project", "key-beta", "Beta", TRIGGER, "Use the beta tag scheme.", "", vector(1f, 0f, 0f));

        assertThat(additionalContext(context(session(), PROMPT, null, "/home/dev/beta/")))
                .contains("Use the beta tag scheme.");
        assertThat(additionalContext(context(session(), PROMPT, null, "/home/dev/gamma"))).isEmpty();
        assertThat(additionalContext(context(session(), PROMPT, null, null))).isEmpty();
    }

    @Test
    void atMostTwoPerPrompt() throws Exception {
        UUID best = rule("global", null, null, TRIGGER, "First action.", "", vector(1f, 0f, 0f));
        UUID second = rule("global", null, null, TRIGGER, "Second action.", "", vector(1f, 0.2f, 0f));
        UUID third = rule("global", null, null, TRIGGER, "Third action.", "", vector(1f, 0.5f, 0f));

        JsonNode answer = context(session(), PROMPT, null, null);

        assertThat(sessionRuleIds(answer)).containsExactly(best.toString(), second.toString());
        assertThat(additionalContext(answer)).contains("First action.", "Second action.")
                .doesNotContain("Third action.");
        assertThat(awaitLastInjectedAt(best)).isNotNull();
        assertThat(awaitLastInjectedAt(second)).isNotNull();
        assertThat(lastInjectedAt(third)).isNull();
    }

    @Test
    void sameRuleOncePerHourPerSession() throws Exception {
        rule("global", null, null, TRIGGER, ACTION, "", vector(1f, 0f, 0f));
        String session = session();

        assertThat(additionalContext(context(session, PROMPT, null, null))).contains(ACTION);
        assertThat(additionalContext(context(session, PROMPT, null, null))).doesNotContain(ACTION);
        assertThat(additionalContext(context(session(), PROMPT, null, null))).contains(ACTION);

        CLOCK.advance(Duration.ofMinutes(61));

        assertThat(additionalContext(context(session, PROMPT, null, null))).contains(ACTION);
    }

    @Test
    void atMostTenDifferentRulesPerSession() throws Exception {
        List<String> ids = new ArrayList<>();
        for (int i = 0; i < 12; i++) {
            ids.add(rule("global", null, null, TRIGGER + " number " + i, "Action " + i + ".", "",
                    vector(1f, 0.01f * i, 0f)).toString());
        }
        String session = session();

        Set<String> injected = new LinkedHashSet<>();
        for (int prompt = 0; prompt < 5; prompt++) {
            List<String> got = sessionRuleIds(context(session, PROMPT, null, null));
            assertThat(got).as("prompt %d", prompt).hasSize(2);
            injected.addAll(got);
        }
        assertThat(injected).containsExactlyElementsOf(ids.subList(0, 10));
        assertThat(sessionRuleIds(context(session, PROMPT, null, null))).isEmpty();

        CLOCK.advance(Duration.ofMinutes(61));

        // Rules of this session may come back; the two never injected stay out.
        assertThat(sessionRuleIds(context(session, PROMPT, null, null))).containsExactly(ids.get(0), ids.get(1));
        assertThat(sessionRuleIds(context(session(), PROMPT, null, null))).containsExactly(ids.get(0), ids.get(1));
    }

    @Test
    void ofAnOpposedPairOnlyTheOneStatedLast() throws Exception {
        UUID older = rule("global", null, null, TRIGGER, "Tag from the main branch.", "", vector(1f, 0f, 0f));
        UUID newer = rule("global", null, null, TRIGGER, "Tag from the release branch.", "",
                vector(1f, 0.3f, 0f));
        OffsetDateTime now = OffsetDateTime.now();
        support(older, "s-older", now.minusDays(2));
        support(newer, "s-newer", now.minusDays(1));
        // The judge called the newer statement the opposite of the older rule.
        repository.upsertEvidence(older, "doubt", "s-newer", now.minusDays(1).toLocalDate(),
                now.minusDays(1).plusNanos(1_000_000), "box-1", null, "rather this", newer, "it");

        assertThat(sessionRuleIds(context(session(), PROMPT, null, null))).containsExactly(newer.toString());
        assertThat(sessionRuleIds(digest(Map.of("session_id", session()), "hook-token")))
                .containsExactly(newer.toString());

        // The user states the older rule again: now it is the one stated last.
        support(older, "s-again", now.minusHours(1));

        assertThat(sessionRuleIds(context(session(), PROMPT, null, null))).containsExactly(older.toString());
        assertThat(sessionRuleIds(digest(Map.of("session_id", session()), "hook-token")))
                .containsExactly(older.toString());
    }

    @Test
    void anImportDoesNotCountAsStatedLast() throws Exception {
        UUID doubted = rule("global", null, null, TRIGGER, "Tag from the main branch.", "", vector(1f, 0f, 0f));
        UUID stated = rule("global", null, null, TRIGGER, "Tag from the release branch.", "",
                vector(1f, 0.3f, 0f));
        OffsetDateTime now = OffsetDateTime.now();
        support(doubted, "s-older", now.minusDays(3));
        support(stated, "s-newer", now.minusDays(2));
        oppose(doubted, stated, now.minusDays(2));
        // A note written down earlier is imported onto the older rule; nobody stated the rule again.
        support(doubted, "import:box-1:-work-demo/tagging.md", now.minusDays(1));

        assertThat(sessionRuleIds(context(session(), PROMPT, null, null))).containsExactly(stated.toString());
        assertThat(sessionRuleIds(digest(Map.of("session_id", session()), "hook-token")))
                .containsExactly(stated.toString());
    }

    @Test
    void aRuleKnownOnlyFromAnImportGivesWayToItsStatedOpposite() throws Exception {
        UUID imported = rule("global", null, null, TRIGGER, "Tag from the main branch.", "", vector(1f, 0f, 0f));
        UUID stated = rule("global", null, null, TRIGGER, "Tag from the release branch.", "",
                vector(1f, 0.3f, 0f));
        OffsetDateTime now = OffsetDateTime.now();
        support(stated, "s-newer", now.minusDays(2));
        oppose(imported, stated, now.minusDays(2));
        support(imported, "import:box-1:-work-demo/tagging.md", now.minusDays(1));

        assertThat(sessionRuleIds(context(session(), PROMPT, null, null))).containsExactly(stated.toString());
    }

    @Test
    void aRestoredGeneralRuleKeepsTheExceptionThatReplacedItOut() throws Exception {
        UUID general = rule("global", null, null, TRIGGER, "Ask before deleting anything.", "", vector(1f, 0f, 0f));
        UUID exception = rule("global", null, null, TRIGGER, "Delete temp files without asking.", "",
                vector(1f, 0.3f, 0f));
        OffsetDateTime now = OffsetDateTime.now();
        support(general, "s-general", now.minusDays(3));
        support(exception, "s-exception", now.minusDays(2));
        repository.supersede(general, exception);

        service.restore(new AuthPrincipal("admin-token", AuthRole.ADMIN), general);

        assertThat(sessionRuleIds(digest(Map.of("session_id", session()), "hook-token")))
                .containsExactly(general.toString());

        // Switched off, the general rule no longer stands in the exception's way.
        repository.setOffSince(general, now);
        assertThat(sessionRuleIds(digest(Map.of("session_id", session()), "hook-token")))
                .containsExactly(exception.toString());
    }

    /** The judge called the statement behind {@code statedId} the opposite of {@code doubtedId}. */
    private void oppose(UUID doubtedId, UUID statedId, OffsetDateTime at) {
        repository.upsertEvidence(doubtedId, "doubt", "s-newer", at.toLocalDate(), at.plusNanos(1_000_000), "box-1",
                null, "rather this", statedId, "it");
    }

    @Test
    void switchedOffSupersededAndRetiredRulesAreNotInjected() throws Exception {
        UUID off = rule("global", null, null, TRIGGER, "Switched off action.", "", vector(1f, 0f, 0f));
        repository.setOffSince(off, OffsetDateTime.now());
        UUID replaced = rule("global", null, null, TRIGGER, "Replaced action.", "", vector(1f, 0f, 0f));
        UUID replacement = rule("global", null, null, "When writing a changelog", "Replacement action.", "",
                vector(0f, 1f, 0f));
        repository.supersede(replaced, replacement);
        UUID retired = rule("global", null, null, TRIGGER, "Retired action.", "", vector(1f, 0f, 0f));
        repository.retire(retired, "manual");
        // Three counted doubts take the computed strength below the on threshold; off_since is not set.
        UUID doubted = rule("global", null, null, TRIGGER, "Doubted action.", "", vector(1f, 0f, 0f));
        for (int i = 1; i <= 3; i++) {
            OffsetDateTime at = OffsetDateTime.now().minusDays(i);
            repository.upsertEvidence(doubted, "doubt", "s-doubt-" + i, at.toLocalDate(), at, "box-1", null,
                    "not that", null, "it");
        }
        UUID on = rule("global", null, null, TRIGGER, "Standing action.", "", vector(1f, 0.4f, 0f));

        JsonNode answer = context(session(), PROMPT, null, null);

        assertThat(sessionRuleIds(answer)).containsExactly(on.toString());
        assertThat(additionalContext(answer)).contains("Standing action.")
                .doesNotContain("Switched off action.", "Replaced action.", "Retired action.", "Doubted action.");
        assertThat(sessionRuleIds(digest(Map.of("session_id", session()), "hook-token")))
                .containsExactlyInAnyOrder(on.toString(), replacement.toString());
    }

    @Test
    void sessionRulesAreReturnedWithIdTriggerAndAction() throws Exception {
        UUID id = rule("global", null, null, TRIGGER, ACTION, "a reason", vector(1f, 0f, 0f));
        String session = session();

        JsonNode digestRules = digest(Map.of("session_id", session), "hook-token").path("sessionRules");
        assertThat(digestRules.size()).isEqualTo(1);
        assertSessionRule(digestRules.get(0), id);
        assertThat(lastInjectedAt(id)).as("the digest does not count as an injection").isNull();

        // The digest does not count against the session caps: the rule is injected by relevance too.
        JsonNode contextRules = context(session, PROMPT, null, null).path("sessionRules");
        assertThat(contextRules.size()).isEqualTo(1);
        assertSessionRule(contextRules.get(0), id);
    }

    @Test
    void skippedPromptStillDeliversPendingNotices() throws Exception {
        UUID id = rule("global", null, null, TRIGGER, ACTION, "", vector(1f, 0f, 0f));
        support(id, "s-stated", OffsetDateTime.now().minusMinutes(5), "always sign the release tags");
        recordingEmbeddingClient.calls.set(0);

        JsonNode answer = context(session(), "ok", null, null);

        assertThat(additionalContext(answer)).isEmpty();
        assertThat(answer.path("systemMessage").asText())
                .isEqualTo("HiveMem learned: \"always sign the release tags\" → Use a signed annotated tag.");
        assertThat(answer.has("sessionRules")).isFalse();
        assertThat(recordingEmbeddingClient.calls.get()).isZero();
        assertThat(instinctTestDsl.fetchValue("SELECT announced_at FROM instincts WHERE id = ?", id)).isNotNull();
    }

    @Test
    void digestWorksWhileTheEmbeddingClientThrows() throws Exception {
        rule("global", null, null, TRIGGER, ACTION, "", vector(1f, 0f, 0f));
        recordingEmbeddingClient.failAll = true;
        assertThatThrownBy(() -> recordingEmbeddingClient.encodeQuery("anything"))
                .isInstanceOf(IllegalStateException.class);
        recordingEmbeddingClient.calls.set(0);

        JsonNode answer = digest(Map.of("session_id", session(), "cwd", "/work/demo"), "hook-token");

        assertThat(answer.path("hookSpecificOutput").path("hookEventName").asText()).isEqualTo("SessionStart");
        assertThat(additionalContext(answer)).isEqualTo("""
                <hivemem_instincts_digest>
                Standing rules from the user for this project:
                - Use a signed annotated tag. (when tagging a release)
                </hivemem_instincts_digest>""");
        assertThat(recordingEmbeddingClient.calls.get()).as("embedding calls").isZero();
    }

    @Test
    void digestListsFiveStrongestProjectRulesFirst() throws Exception {
        OffsetDateTime now = OffsetDateTime.now();
        UUID project100 = rated("project", "key-alpha", "Project rule at 100.", 3, now.minusDays(3));
        UUID global100 = rated("global", null, "Global rule at 100.", 3, now.minusDays(1));
        UUID project80 = rated("project", "key-alpha", "Project rule at 80.", 2, now.minusDays(3));
        UUID global80 = rated("global", null, "Global rule at 80.", 2, now.minusDays(1));
        UUID project60Older = rated("project", "key-alpha", "Older project rule at 60.", 1, now.minusDays(4));
        UUID project60Newer = rated("project", "key-alpha", "Newer project rule at 60.", 1, now.minusDays(2));
        rated("global", null, "Global rule at 60.", 1, now.minusHours(1));
        rated("project", "key-beta", "Other project rule at 100.", 3, now.minusDays(1));

        JsonNode answer = digest(Map.of("session_id", session(), "project_key", "key-alpha",
                "project_label", "alpha", "cwd", "/work/alpha"), "hook-token");

        assertThat(sessionRuleIds(answer)).containsExactly(project100.toString(), global100.toString(),
                project80.toString(), global80.toString(), project60Newer.toString());
        List<String> lines = additionalContext(answer).lines().filter(l -> l.startsWith("- ")).toList();
        assertThat(lines).containsExactly(
                "- Project rule at 100. (when tagging a release)",
                "- Global rule at 100. (when tagging a release)",
                "- Project rule at 80. (when tagging a release)",
                "- Global rule at 80. (when tagging a release)",
                "- Newer project rule at 60. (when tagging a release)");
        assertThat(lastInjectedAt(project60Older)).isNull();
    }

    @Test
    void digestAcceptsHookAndAdminAndRefusesOtherRoles() {
        String body = "{\"session_id\":\"" + session() + "\"}";
        assertThat(statusOf("/hooks/instincts/digest", body, "hook-token")).isEqualTo(200);
        assertThat(statusOf("/hooks/instincts/digest", body, "admin-token")).isEqualTo(200);
        for (String token : List.of("reader-token", "writer-token", "agent-token")) {
            assertThat(statusOf("/hooks/instincts/digest", body, token)).as(token).isEqualTo(403);
        }
        assertThat(statusOf("/hooks/instincts/digest", body, null)).isEqualTo(401);
    }

    // ---- helpers ----

    private UUID rule(String scope, String projectKey, String label, String trigger, String action, String why,
                      Float[] vector) {
        return repository.insert(scope, projectKey, label, trigger, action, why, "user_rule", null, vector, "it");
    }

    /** A rule with {@code supports} support rows on distinct sessions, the newest at {@code newest}. */
    private UUID rated(String scope, String projectKey, String action, int supports, OffsetDateTime newest) {
        UUID id = rule(scope, projectKey, projectKey, TRIGGER, action, "", vector(1f, 0f, 0f));
        for (int i = 0; i < supports; i++) {
            support(id, "s-" + i, newest.minusHours(i));
        }
        return id;
    }

    private void support(UUID id, String session, OffsetDateTime at) {
        support(id, session, at, "said so");
    }

    private void support(UUID id, String session, OffsetDateTime at, String quote) {
        repository.upsertEvidence(id, "support", session, at.toLocalDate(), at, "box-1", null, quote, null, "it");
    }

    private void seedCell() {
        writeToolService.addCell(new AuthPrincipal("integration-writer", AuthRole.WRITER),
                "semantic plan: release branch tagging for the demo", "eng", "facts", "releases", "system",
                List.of(), 1, "Release tagging plan for the demo (semantic)", List.of(), null, null,
                "committed", null, null);
    }

    /** Polls for the after-response write, up to five seconds. */
    private OffsetDateTime awaitLastInjectedAt(UUID id) throws InterruptedException {
        long deadline = System.nanoTime() + Duration.ofSeconds(5).toNanos();
        OffsetDateTime at = lastInjectedAt(id);
        while (at == null && System.nanoTime() < deadline) {
            Thread.sleep(20);
            at = lastInjectedAt(id);
        }
        return at;
    }

    private OffsetDateTime lastInjectedAt(UUID id) {
        return instinctTestDsl.fetchOne("SELECT last_injected_at FROM instincts WHERE id = ?", id)
                .get(0, OffsetDateTime.class);
    }

    private static void assertSessionRule(JsonNode rule, UUID id) {
        assertThat(rule.path("id").asText()).isEqualTo(id.toString());
        assertThat(rule.path("trigger").asText()).isEqualTo(TRIGGER);
        assertThat(rule.path("action").asText()).isEqualTo(ACTION);
        List<String> fields = new ArrayList<>();
        rule.propertyNames().forEach(fields::add);
        assertThat(fields).containsExactlyInAnyOrder("id", "trigger", "action");
    }

    private static List<String> sessionRuleIds(JsonNode answer) {
        List<String> ids = new ArrayList<>();
        answer.path("sessionRules").forEach(n -> ids.add(n.path("id").asText()));
        return ids;
    }

    private static String additionalContext(JsonNode answer) {
        return answer.path("hookSpecificOutput").path("additionalContext").asText();
    }

    private static String session() {
        return "it-" + UUID.randomUUID();
    }

    private static Float[] vector(float a, float b, float c) {
        List<Float> v = new ArrayList<>(Collections.nCopies(DIMENSION, 0f));
        v.set(0, a);
        v.set(1, b);
        v.set(2, c);
        return v.toArray(Float[]::new);
    }

    private String contextBody(String session, String prompt, String projectKey, String cwd) {
        Map<String, String> body = new LinkedHashMap<>();
        body.put("hook_event_name", "UserPromptSubmit");
        body.put("prompt", prompt);
        body.put("session_id", session);
        if (cwd != null) {
            body.put("cwd", cwd);
        }
        if (projectKey != null) {
            body.put("project_key", projectKey);
        }
        return mapper.writeValueAsString(body);
    }

    private JsonNode context(String session, String prompt, String projectKey, String cwd) {
        ResponseEntity<String> r = post("/hooks/context", contextBody(session, prompt, projectKey, cwd), "hook-token");
        assertThat(r.getStatusCode().value()).isEqualTo(200);
        return mapper.readTree(r.getBody());
    }

    private JsonNode digest(Map<String, String> body, String token) {
        ResponseEntity<String> r = post("/hooks/instincts/digest", mapper.writeValueAsString(body), token);
        assertThat(r.getStatusCode().value()).isEqualTo(200);
        return mapper.readTree(r.getBody());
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
        return http.exchange("http://localhost:" + port + path, HttpMethod.POST, new HttpEntity<>(body, headers),
                String.class);
    }

    /**
     * The session cache runs on a clock the tests move forward instead of sleeping, and the repository
     * is a spy that can be told to fail its read queries.
     */
    @TestConfiguration(proxyBeanMethods = false)
    static class ClockConfig {
        @Bean
        @Primary
        InstinctInjectionCache testInstinctInjectionCache(InstinctProperties properties) {
            return new InstinctInjectionCache(properties, CLOCK);
        }

        @Bean
        @Primary
        SpyInstinctRepository spyInstinctRepository(DSLContext dsl) {
            return new SpyInstinctRepository(dsl);
        }
    }

    /**
     * Delegates to the real repository; while told to fail, the match and the claim throw. The flag is
     * set through a method because the bean is wrapped in a proxy that delegates method calls only.
     */
    static class SpyInstinctRepository extends InstinctRepository {
        private volatile boolean failQueries;
        private final Map<String, java.util.concurrent.atomic.AtomicInteger> calls =
                new java.util.concurrent.ConcurrentHashMap<>();
        private final Map<String, String> threads = new java.util.concurrent.ConcurrentHashMap<>();

        SpyInstinctRepository(DSLContext dsl) {
            super(dsl);
        }

        public void failQueries(boolean fail) {
            this.failQueries = fail;
        }

        public void resetCalls() {
            calls.clear();
            threads.clear();
        }

        /** Calls per method since the last reset, the after-response {@code markInjected} left out. */
        public Map<String, Integer> callsOnTheRequestPath() {
            Map<String, Integer> result = new java.util.TreeMap<>();
            calls.forEach((name, n) -> {
                if (!"markInjected".equals(name)) {
                    result.put(name, n.get());
                }
            });
            return result;
        }

        public int calls(String method) {
            java.util.concurrent.atomic.AtomicInteger n = calls.get(method);
            return n == null ? 0 : n.get();
        }

        public String threadOf(String method) {
            return threads.get(method);
        }

        private void record(String method) {
            calls.computeIfAbsent(method, k -> new java.util.concurrent.atomic.AtomicInteger()).incrementAndGet();
            threads.put(method, Thread.currentThread().getName());
        }

        @Override
        public Matches matchOn(List<Float> vector, int dimension, String projectKey, String cwdLabel,
                               double minSimilarity, int limit) {
            record("matchOn");
            if (failQueries) {
                throw new IllegalStateException("instinct query failed");
            }
            return super.matchOn(vector, dimension, projectKey, cwdLabel, minSimilarity, limit);
        }

        @Override
        public PendingNotices pendingNotices() {
            record("pendingNotices");
            return super.pendingNotices();
        }

        @Override
        public List<Notice> claimNotices(int limit, PendingNotices pending) {
            record("claimNotices");
            if (failQueries) {
                throw new IllegalStateException("notice claim failed");
            }
            return super.claimNotices(limit, pending);
        }

        @Override
        public java.util.Optional<Instinct> findById(UUID id) {
            record("findById");
            return super.findById(id);
        }

        @Override
        public Counts counts(UUID instinctId, OffsetDateTime now, int lapseDays) {
            record("counts");
            return super.counts(instinctId, now, lapseDays);
        }

        @Override
        public Map<UUID, List<UUID>> newerOpponents(java.util.Collection<UUID> ids, String projectKey,
                                                    String cwdLabel) {
            record("newerOpponents");
            return super.newerOpponents(ids, projectKey, cwdLabel);
        }

        @Override
        public void markInjected(java.util.Collection<UUID> ids) {
            record("markInjected");
            super.markInjected(ids);
        }
    }
}
