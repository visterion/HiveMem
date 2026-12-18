package com.hivemem.instinct;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.hivemem.auth.AuthPrincipal;
import com.hivemem.auth.AuthRole;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

class InstinctObserveIntegrationTest extends InstinctTestSupport {

    private static final String TRIGGER = "When writing a commit message";
    private static final String ACTION = "Use the Conventional Commits format.";

    @Autowired InstinctService service;
    @Autowired InstinctProperties properties;

    private final AuthPrincipal principal = new AuthPrincipal("hook-test", AuthRole.ADMIN);

    private static ObserveRequest support(String relation, UUID id, OffsetDateTime at, String session,
                                          String trigger, String action, String quote) {
        return new ObserveRequest("support", id, relation, null, false, at, session, "box-1", "proj-a",
                "Project A", "project", trigger, action, "", quote, null, null);
    }

    private ObserveResult observeNew(String session, OffsetDateTime at) {
        return service.observe(principal, support("new", null, at, session, TRIGGER, ACTION, "q"));
    }

    private int count(String sql, Object... args) {
        return instinctTestDsl.fetchOne(sql, args).get(0, Integer.class);
    }

    @Test
    void sameRuleOnTwoSessionDaysIsOneInstinctWithTwoRows() {
        ObserveResult first = observeNew("s1", OffsetDateTime.now().minusDays(1));
        assertThat(first.accepted()).isTrue();
        assertThat(first.created()).isTrue();
        assertThat(first.supportRows()).isEqualTo(1);
        assertThat(first.strength()).isEqualTo(60);

        ObserveResult second = service.observe(principal,
                support("same", first.instinctId(), OffsetDateTime.now(), "s2", null, null, "again"));

        assertThat(second.accepted()).isTrue();
        assertThat(second.created()).isFalse();
        assertThat(second.instinctId()).isEqualTo(first.instinctId());
        assertThat(second.supportRows()).isEqualTo(2);
        assertThat(second.strength()).isEqualTo(80);
        assertThat(second.on()).isTrue();
        assertThat(count("SELECT count(*) FROM instincts")).isEqualTo(1);
    }

    @Test
    void twiceInOneSessionDayIsOneRowWithTheLaterTimeAndQuote() {
        OffsetDateTime day = OffsetDateTime.now(ZoneOffset.UTC).minusDays(1).withHour(10).withMinute(0).withSecond(0).withNano(0);
        ObserveResult first = service.observe(principal,
                support("new", null, day, "s1", TRIGGER, ACTION, "first words"));
        ObserveResult second = service.observe(principal,
                support("same", first.instinctId(), day.plusHours(1), "s1", null, null, "later words"));

        assertThat(second.supportRows()).isEqualTo(1);
        var row = instinctTestDsl.fetchOne(
                "SELECT observed_at, quote FROM instinct_evidence WHERE instinct_id = ?", first.instinctId());
        assertThat(row.get("quote", String.class)).isEqualTo("later words");
        assertThat(row.get("observed_at", OffsetDateTime.class).toInstant())
                .isEqualTo(day.plusHours(1).toInstant());
    }

    @Test
    void identicalNormalisedTextMergesWithoutARelation() {
        ObserveResult first = observeNew("s1", OffsetDateTime.now().minusDays(1));
        ObserveResult second = service.observe(principal, support("new", null, OffsetDateTime.now(), "s2",
                "  WHEN writing   a commit\tmessage ", "use the conventional commits  format.", "x"));

        assertThat(second.created()).isFalse();
        assertThat(second.instinctId()).isEqualTo(first.instinctId());
        assertThat(second.supportRows()).isEqualTo(2);
    }

    @Test
    void similarButNotIdenticalTextDoesNotMerge() {
        // FixedEmbeddingClient gives both triggers the same vector (keyword), yet they stay apart.
        ObserveResult a = service.observe(principal, support("new", null, OffsetDateTime.now(), "s1",
                "When writing a keyword commit message", ACTION, "q"));
        ObserveResult b = service.observe(principal, support("new", null, OffsetDateTime.now(), "s1",
                "When writing a keyword commit title", ACTION, "q"));

        assertThat(a.instinctId()).isNotEqualTo(b.instinctId());
        assertThat(b.created()).isTrue();
        assertThat(count("SELECT count(*) FROM instincts")).isEqualTo(2);
    }

    @Test
    void secondProjectMakesItGlobal() {
        ObserveResult first = observeNew("s1", OffsetDateTime.now().minusDays(1));
        assertThat(first.scopeKind()).isEqualTo("project");

        ObserveResult second = service.observe(principal, new ObserveRequest("support", first.instinctId(),
                "same", null, false, OffsetDateTime.now(), "s2", "box-2", "proj-b", "Project B", "project",
                null, null, "", "q", null, null));

        assertThat(second.scopeKind()).isEqualTo("global");
        assertThat(service.state(first.instinctId()).instinct().scopeKind()).isEqualTo("global");
    }

    @Test
    void projectScopeWithoutAProjectKeyIsStoredAsGlobal() {
        ObserveResult r = service.observe(principal, new ObserveRequest("support", null, "new", null, false,
                OffsetDateTime.now(), "s1", null, null, null, "project", TRIGGER, ACTION, "", "q", null, null));
        assertThat(r.scopeKind()).isEqualTo("global");
    }

    @Test
    void eleventhNewRuleOfADayIsRefusedButSupportIsNot() {
        int cap = properties.getMaxNewPerDay();
        ObserveResult firstRule = null;
        for (int i = 0; i < cap; i++) {
            ObserveResult r = service.observe(principal, support("new", null, OffsetDateTime.now(), "s1",
                    "When case " + i + " happens", ACTION, "q"));
            assertThat(r.accepted()).isTrue();
            if (i == 0) {
                firstRule = r;
            }
        }
        ObserveResult refused = service.observe(principal, support("new", null, OffsetDateTime.now(), "s1",
                "When case " + cap + " happens", ACTION, "q"));
        assertThat(refused.accepted()).isFalse();
        assertThat(refused.reason()).isEqualTo("daily_cap");
        assertThat(count("SELECT count(*) FROM instincts")).isEqualTo(cap);

        ObserveResult supportOnExisting = service.observe(principal,
                support("same", firstRule.instinctId(), OffsetDateTime.now().minusDays(1), "s2", null, null, "q"));
        assertThat(supportOnExisting.accepted()).isTrue();
        ObserveResult mergedByText = service.observe(principal, support("new", null, OffsetDateTime.now(), "s3",
                "When case 1 happens", ACTION, "q"));
        assertThat(mergedByText.accepted()).isTrue();
        assertThat(mergedByText.created()).isFalse();
    }

    private static ObserveRequest withSource(String source, String trigger) {
        String session = "import".equals(source) ? "import:box-1:p/" + trigger : "s-cap-" + trigger;
        return new ObserveRequest("support", null, "new", null, true, OffsetDateTime.now(), session,
                "box-1", "proj-a", "Project A", "global", trigger, ACTION, "", "q", source, "file.md");
    }

    private void fillTodaysCap() {
        for (int i = 0; i < properties.getMaxNewPerDay(); i++) {
            assertThat(service.observe(principal, support("new", null, OffsetDateTime.now(), "s1",
                    "When case " + i + " happens", ACTION, "q")).accepted()).isTrue();
        }
    }

    @Test
    void anAdminImportIsNotHeldByTheDailyCap() {
        fillTodaysCap();
        int cap = properties.getMaxNewPerDay();

        ObserveResult eleventh = service.observe(principal, withSource("import", "When imported case one happens"));
        ObserveResult twelfth = service.observe(principal, withSource("import", "When imported case two happens"));

        assertThat(eleventh.accepted()).isTrue();
        assertThat(eleventh.created()).isTrue();
        assertThat(twelfth.accepted()).isTrue();
        assertThat(twelfth.created()).isTrue();
        assertThat(count("SELECT count(*) FROM instincts")).isEqualTo(cap + 2);
    }

    @Test
    void importsDoNotCountTowardsTheDailyCap() {
        int cap = properties.getMaxNewPerDay();
        for (int i = 0; i <= cap; i++) {
            assertThat(service.observe(principal, withSource("import", "When imported case " + i + " happens"))
                    .created()).isTrue();
        }

        ObserveResult stated = service.observe(new AuthPrincipal("hook-only", AuthRole.HOOK),
                withSource("user_rule", "When a typed case happens"));

        assertThat(stated.accepted()).as("a rule stated after %s imports", cap + 1).isTrue();
        assertThat(stated.created()).isTrue();
        assertThat(count("SELECT count(*) FROM instincts")).isEqualTo(cap + 2);
    }

    @Test
    void anAdminRuleThatIsNoImportIsHeldByTheDailyCap() {
        fillTodaysCap();

        for (String source : new String[] {"user_rule", "tool_fix", null}) {
            ObserveResult r = service.observe(principal, withSource(source, "When admin case " + source + " happens"));
            assertThat(r.accepted()).as("source %s", source).isFalse();
            assertThat(r.reason()).isEqualTo("daily_cap");
        }
        assertThat(count("SELECT count(*) FROM instincts")).isEqualTo(properties.getMaxNewPerDay());
    }

    private static final String IMPORT_KEY = "import:box-1:-work-demo/rule.md";

    private ObserveResult importOf(String relation, UUID id, OffsetDateTime at, String trigger, String quote) {
        return service.observe(principal, new ObserveRequest("support", id, relation, null, false, at, IMPORT_KEY,
                "box-1", "proj-a", "Project A", "project", trigger, ACTION, "", quote, "import", "rule.md"));
    }

    private int supportRows(UUID id) {
        return count("SELECT count(*) FROM instinct_evidence WHERE instinct_id = ? AND kind = 'support'", id);
    }

    private org.jooq.Record importRow(UUID id) {
        return instinctTestDsl.fetchOne("""
                SELECT observed_on, observed_at, quote, machine, project_key, created_by
                FROM instinct_evidence WHERE instinct_id = ? AND kind = 'support'
                """, id);
    }

    @Test
    void theSameImportTwoWeeksLaterChangesNothing() {
        ObserveResult first = importOf("new", null, OffsetDateTime.now().minusDays(13), TRIGGER, "first wording");
        assertThat(first.created()).isTrue();
        // Two more weeks pass: the row is three weeks old now, its strength has decayed.
        instinctTestDsl.execute("UPDATE instinct_evidence SET observed_on = observed_on - 7, "
                + "observed_at = observed_at - interval '7 days' WHERE instinct_id = ?", first.instinctId());
        int before = service.state(first.instinctId()).strength();
        var rowBefore = importRow(first.instinctId());

        ObserveResult again = importOf("new", null, OffsetDateTime.now(), TRIGGER, "second wording");

        assertThat(again.accepted()).isTrue();
        assertThat(again.created()).isFalse();
        assertThat(again.instinctId()).isEqualTo(first.instinctId());
        assertThat(again.supportRows()).isEqualTo(1);
        assertThat(again.strength()).isEqualTo(before).isLessThan(first.strength());
        assertThat(importRow(first.instinctId())).isEqualTo(rowBefore);
    }

    @Test
    void aResentImportNeedsNoEmbedding() {
        ObserveResult first = importOf("new", null, OffsetDateTime.now().minusDays(2), TRIGGER, "q");
        recordingEmbeddingClient.failAll = true;

        ObserveResult again = importOf("new", null, OffsetDateTime.now(), "When writing any commit message", "q");

        assertThat(again.accepted()).isTrue();
        assertThat(again.created()).isFalse();
        assertThat(again.instinctId()).isEqualTo(first.instinctId());
    }

    @Test
    void aDoubtFromAnImportIsRefused() {
        ObserveResult rule = observeNew("s1", OffsetDateTime.now());

        ObserveResult r = service.observe(principal, new ObserveRequest("doubt", null, null, rule.instinctId(), false,
                OffsetDateTime.now(), IMPORT_KEY, "box-1", "proj-a", "Project A", null, null, null, null, "q",
                "import", "rule.md"));

        assertThat(r.accepted()).isFalse();
        assertThat(r.reason()).isEqualTo("invalid");
        assertThat(count("SELECT count(*) FROM instinct_evidence WHERE kind = 'doubt'")).isZero();
    }

    @Test
    void anImportResentAfterTheClampMovedKeepsOneRow() {
        ObserveResult first = importOf("new", null, OffsetDateTime.now().minusDays(40), TRIGGER, "q");
        // Later days: the clamp of an old file's time gives another observed_on each day.
        instinctTestDsl.execute("UPDATE instinct_evidence SET observed_on = observed_on - 5, "
                + "observed_at = observed_at - interval '5 days' WHERE instinct_id = ?", first.instinctId());

        ObserveResult again = importOf("new", null, OffsetDateTime.now().minusDays(40), TRIGGER, "q");

        assertThat(again.instinctId()).isEqualTo(first.instinctId());
        assertThat(supportRows(first.instinctId())).isEqualTo(1);
    }

    @Test
    void anImportResentAndJudgedNewWithOtherWordingCreatesNoSecondInstinct() {
        ObserveResult first = importOf("new", null, OffsetDateTime.now().minusDays(2), TRIGGER, "q");

        ObserveResult again = importOf("new", null, OffsetDateTime.now().minusDays(1),
                "When writing any commit message at all", "q");

        assertThat(again.accepted()).isTrue();
        assertThat(again.created()).isFalse();
        assertThat(again.instinctId()).isEqualTo(first.instinctId());
        assertThat(count("SELECT count(*) FROM instincts")).isEqualTo(1);
    }

    @Test
    void anImportResentAsSameOfAnotherInstinctStillLandsOnTheFirst() {
        ObserveResult other = service.observe(principal, support("new", null, OffsetDateTime.now().minusDays(2), "s1",
                "When choosing a branch name", ACTION, "q"));
        ObserveResult first = importOf("new", null, OffsetDateTime.now().minusDays(2), TRIGGER, "q");

        ObserveResult again = importOf("same", other.instinctId(), OffsetDateTime.now().minusDays(1), null, "q");

        assertThat(again.instinctId()).isEqualTo(first.instinctId());
        assertThat(again.created()).isFalse();
        assertThat(supportRows(other.instinctId())).isEqualTo(1);
        assertThat(supportRows(first.instinctId())).isEqualTo(1);
    }

    @Test
    void aStatementThatIsNoImportWithAReusedSessionOnAnotherDayAddsARow() {
        ObserveResult first = observeNew("s1", OffsetDateTime.now().minusDays(2));

        ObserveResult again = observeNew("s1", OffsetDateTime.now().minusDays(1));

        assertThat(again.instinctId()).isEqualTo(first.instinctId());
        assertThat(supportRows(first.instinctId())).isEqualTo(2);
    }

    private ObserveResult importFrom(String projectKey, String relation, UUID id, String session) {
        return service.observe(principal, new ObserveRequest("support", id, relation, null, false,
                OffsetDateTime.now().minusDays(1), session, "box-1", projectKey, "Project", "project", null, null, "",
                "q", "import", "rule.md"));
    }

    private String scopeKind(UUID id) {
        return instinctTestDsl.fetchOne("SELECT scope_kind FROM instincts WHERE id = ?", id).get(0, String.class);
    }

    @Test
    void anImportFromASecondProjectMakesAProjectRuleGlobal() {
        ObserveResult rule = observeNew("s1", OffsetDateTime.now().minusDays(2));
        assertThat(scopeKind(rule.instinctId())).isEqualTo("project");

        ObserveResult r = importFrom("proj-b", "same", rule.instinctId(), "import:box-1:-work-b/rule.md");

        assertThat(r.accepted()).isTrue();
        assertThat(scopeKind(rule.instinctId())).isEqualTo("global");
    }

    @Test
    void anImportFromTheSameProjectKeepsTheProjectScope() {
        ObserveResult rule = observeNew("s1", OffsetDateTime.now().minusDays(2));

        ObserveResult r = importFrom("proj-a", "same", rule.instinctId(), "import:box-1:-work-a/rule.md");

        assertThat(r.accepted()).isTrue();
        assertThat(scopeKind(rule.instinctId())).isEqualTo("project");
    }

    @Test
    void anImportNeedsTheImportSessionPrefix() {
        ObserveResult r = service.observe(principal, new ObserveRequest("support", null, "new", null, false,
                OffsetDateTime.now(), "s1", "box-1", "proj-a", "Project A", "project", TRIGGER, ACTION, "", "q",
                "import", "rule.md"));

        assertThat(r.accepted()).isFalse();
        assertThat(r.reason()).isEqualTo("invalid");
        assertThat(count("SELECT count(*) FROM instincts")).isZero();
    }

    @Test
    void onlyAnImportMayUseTheImportSessionPrefix() {
        for (String source : new String[] {"user_rule", "tool_fix", null}) {
            ObserveResult r = service.observe(principal, new ObserveRequest("support", null, "new", null, false,
                    OffsetDateTime.now(), "import:box-1:-work-a/rule.md", "box-1", "proj-a", "Project A", "project",
                    TRIGGER, ACTION, "", "q", source, null));
            assertThat(r.accepted()).as("source %s", source).isFalse();
            assertThat(r.reason()).isEqualTo("invalid");
        }
        ObserveResult doubt = service.observe(principal, new ObserveRequest("doubt", null, null,
                observeNew("s1", OffsetDateTime.now()).instinctId(), false, OffsetDateTime.now(),
                "import:box-1:-work-a/rule.md", "box-1", "proj-a", "Project A", null, null, null, null, "q", null, null));
        assertThat(doubt.reason()).isEqualTo("invalid");
    }

    @Test
    void theClientsImportKeyIsAccepted() {
        ObserveResult r = importOf("new", null, OffsetDateTime.now(), TRIGGER, "q");

        assertThat(r.accepted()).isTrue();
        assertThat(r.created()).isTrue();
    }

    @Test
    void secretInQuoteIsRefusedAndNothingStored() {
        ObserveResult r = service.observe(principal, support("new", null, OffsetDateTime.now(), "s1", TRIGGER,
                ACTION, "my key is api_key=0a1b2c3d4e5f6a7b ok"));

        assertThat(r.accepted()).isFalse();
        assertThat(r.reason()).isEqualTo("secret_detected");
        assertThat(count("SELECT count(*) FROM instincts")).isZero();
        assertThat(count("SELECT count(*) FROM instinct_evidence")).isZero();
    }

    @Test
    void ruleAboutBearerHeadersIsStoredIntact() {
        String action = "Do not add bearer headers to same-origin calls.";
        ObserveResult r = service.observe(principal, support("new", null, OffsetDateTime.now(), "s1",
                "When calling the API from the browser", action, "no bearer headers please"));

        assertThat(r.accepted()).isTrue();
        assertThat(service.state(r.instinctId()).instinct().actionText()).isEqualTo(action);
    }

    @Test
    void overlongFieldsAreRefused() {
        OffsetDateTime now = OffsetDateTime.now();
        List<ObserveRequest> requests = List.of(
                support("new", null, now, "s1", "t".repeat(301), ACTION, "q"),
                support("new", null, now, "s1", TRIGGER, "a".repeat(401), "q"),
                new ObserveRequest("support", null, "new", null, false, now, "s1", null, null, null, "global",
                        TRIGGER, ACTION, "w".repeat(401), "q", null, null),
                support("new", null, now, "s1", TRIGGER, ACTION, "q".repeat(201)));
        for (ObserveRequest req : requests) {
            ObserveResult r = service.observe(principal, req);
            assertThat(r.accepted()).isFalse();
            assertThat(r.reason()).isEqualTo("invalid");
        }
        assertThat(count("SELECT count(*) FROM instincts")).isZero();
    }

    @Test
    void lengthLimitsCountCodePoints() {
        String emoji = "\uD83D\uDE80"; // one code point, two UTF-16 units
        OffsetDateTime now = OffsetDateTime.now();

        ObserveResult atTheLimits = service.observe(principal, new ObserveRequest("support", null, "new", null, false,
                now, "s1", null, null, null, "global", emoji.repeat(300), emoji.repeat(400), emoji.repeat(400),
                emoji.repeat(200), null, null));
        ObserveResult over = service.observe(principal,
                support("new", null, now, "s1", TRIGGER, ACTION, emoji.repeat(201)));

        assertThat(atTheLimits.accepted()).isTrue();
        assertThat(over.reason()).isEqualTo("invalid");
    }

    @Test
    void embeddingFailureStoresNothingAndPropagates() {
        assertThatThrownBy(() -> service.observe(principal, support("new", null, OffsetDateTime.now(), "s1",
                "When things explode", ACTION, "q")))
                .isInstanceOf(IllegalStateException.class);
        assertThat(count("SELECT count(*) FROM instincts")).isZero();
        assertThat(count("SELECT count(*) FROM instinct_evidence")).isZero();
    }

    @Test
    void sameRelationNeverCallsTheEmbeddingClient() {
        ObserveResult first = observeNew("s1", OffsetDateTime.now().minusDays(1));
        int before = recordingEmbeddingClient.calls.get();
        service.observe(principal, support("same", first.instinctId(), OffsetDateTime.now(), "s2", null, null, "q"));
        assertThat(recordingEmbeddingClient.calls.get()).isEqualTo(before);
    }

    @Test
    void embeddingRunsBeforeTheInstinctLockIsTaken() throws Exception {
        CountDownLatch encoded = new CountDownLatch(1);
        recordingEmbeddingClient.onEncode = encoded;
        ExecutorService pool = Executors.newSingleThreadExecutor();
        try {
            Future<ObserveResult> pending = instinctTestDsl.transactionResult(cfg -> {
                cfg.dsl().execute("SELECT pg_advisory_xact_lock(hashtext('instincts'))");
                Future<ObserveResult> f = pool.submit(() -> observeNew("s1", OffsetDateTime.now()));
                assertThat(encoded.await(5, TimeUnit.SECONDS))
                        .as("embedding must run while the lock is held elsewhere").isTrue();
                assertThat(f.isDone()).isFalse();
                return f;
            });
            ObserveResult result = pending.get(30, TimeUnit.SECONDS);
            assertThat(result.accepted()).isTrue();
            assertThat(count("SELECT count(*) FROM instincts")).isEqualTo(1);
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    void olderDeliveryOnTheSameSessionDayDoesNotMoveTheRowBack() {
        OffsetDateTime later = OffsetDateTime.now(ZoneOffset.UTC).minusDays(1).withHour(11).withMinute(0)
                .withSecond(0).withNano(0);
        ObserveResult first = service.observe(principal,
                support("new", null, later, "s1", TRIGGER, ACTION, "later words"));
        service.observe(principal,
                support("same", first.instinctId(), later.minusHours(1), "s1", null, null, "earlier words"));

        var row = instinctTestDsl.fetchOne(
                "SELECT observed_at, quote FROM instinct_evidence WHERE instinct_id = ?", first.instinctId());
        assertThat(row.get("quote", String.class)).isEqualTo("later words");
        assertThat(row.get("observed_at", OffsetDateTime.class).toInstant()).isEqualTo(later.toInstant());
    }

    @Test
    void doubtWithoutADoubtedIdIsInvalid() {
        ObserveResult r = service.observe(principal, new ObserveRequest("doubt", null, null, null, false,
                OffsetDateTime.now(), "s1", null, null, null, "global", TRIGGER, ACTION, "", "q", null, null));
        assertThat(r.accepted()).isFalse();
        assertThat(r.reason()).isEqualTo("invalid");
    }

    @Test
    void requestWithoutAKindIsInvalidAndStoresNothing() {
        ObserveResult r = service.observe(principal, new ObserveRequest(null, null, "new", null, false,
                OffsetDateTime.now(), "s1", "box-1", "proj-a", "Project A", "project", TRIGGER, ACTION, "", "q",
                null, null));

        assertThat(r.accepted()).isFalse();
        assertThat(r.reason()).isEqualTo("invalid");
        assertThat(count("SELECT count(*) FROM instincts")).isZero();
        assertThat(count("SELECT count(*) FROM instinct_evidence")).isZero();
    }

    @Test
    void missingRelationScopeAndSourceFallBackToNewGlobalAndUserRule() {
        ObserveResult r = service.observe(principal, new ObserveRequest("support", null, null, null, false,
                OffsetDateTime.now(), "s1", "box-1", "proj-a", "Project A", null, TRIGGER, ACTION, "", "q",
                null, null));

        assertThat(r.accepted()).isTrue();
        assertThat(r.created()).isTrue();
        assertThat(r.scopeKind()).isEqualTo("global");
        assertThat(instinctTestDsl.fetchOne("SELECT source FROM instincts WHERE id = ?", r.instinctId())
                .get(0, String.class)).isEqualTo("user_rule");
    }

    @Test
    void doubtWithoutRelationScopeAndSourceIsAccepted() {
        ObserveResult rule = observeNew("s1", OffsetDateTime.now().minusDays(1));
        ObserveResult r = service.observe(principal, new ObserveRequest("doubt", null, null, rule.instinctId(),
                false, OffsetDateTime.now(), "s2", null, null, null, null, null, null, null, "hm", null, null));

        assertThat(r.accepted()).isTrue();
        assertThat(count("SELECT count(*) FROM instinct_evidence WHERE kind = 'doubt'")).isEqualTo(1);
    }

    @Test
    void sameWithAnUnknownIdIsInvalid() {
        ObserveResult r = service.observe(principal,
                support("same", UUID.randomUUID(), OffsetDateTime.now(), "s1", null, null, "q"));
        assertThat(r.accepted()).isFalse();
        assertThat(r.reason()).isEqualTo("invalid");
    }

    @Test
    void twoConcurrentObservesOfANewRuleCreateOneInstinct() throws Exception {
        CountDownLatch ready = new CountDownLatch(2);
        CountDownLatch go = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            List<Future<ObserveResult>> futures = new ArrayList<>();
            for (String session : List.of("s1", "s2")) {
                futures.add(pool.submit(() -> {
                    ready.countDown();
                    go.await();
                    return observeNew(session, OffsetDateTime.now());
                }));
            }
            assertThat(ready.await(10, TimeUnit.SECONDS)).isTrue();
            go.countDown();
            ObserveResult a = futures.get(0).get(30, TimeUnit.SECONDS);
            ObserveResult b = futures.get(1).get(30, TimeUnit.SECONDS);

            assertThat(a.accepted()).isTrue();
            assertThat(b.accepted()).isTrue();
            assertThat(a.instinctId()).isEqualTo(b.instinctId());
            assertThat(a.created() ^ b.created()).isTrue();
            assertThat(count("SELECT count(*) FROM instincts")).isEqualTo(1);
            assertThat(count("SELECT count(*) FROM instinct_evidence")).isEqualTo(2);
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    void statementsAt2359And0001OfTheClientOffsetAreTwoDays() {
        OffsetDateTime late = OffsetDateTime.now(ZoneOffset.ofHours(1)).minusDays(4)
                .withHour(23).withMinute(59).withSecond(0).withNano(0);
        OffsetDateTime early = late.plusMinutes(2);
        ObserveResult first = service.observe(principal, support("new", null, late, "s1", TRIGGER, ACTION, "a"));
        ObserveResult second = service.observe(principal,
                support("same", first.instinctId(), early, "s1", null, null, "b"));

        assertThat(second.supportRows()).isEqualTo(2);
        assertThat(count("SELECT count(DISTINCT observed_on) FROM instinct_evidence WHERE instinct_id = ?",
                first.instinctId())).isEqualTo(2);
    }

    @Test
    void clientClockAYearOffIsClamped() {
        OffsetDateTime before = OffsetDateTime.now();
        ObserveResult future = service.observe(principal, support("new", null, before.plusYears(1), "s1",
                TRIGGER, ACTION, "a"));
        ObserveResult past = service.observe(principal, support("new", null, before.minusYears(1), "s1",
                "When another rule applies", ACTION, "a"));
        OffsetDateTime after = OffsetDateTime.now();

        OffsetDateTime storedFuture = instinctTestDsl.fetchOne(
                "SELECT observed_at FROM instinct_evidence WHERE instinct_id = ?", future.instinctId())
                .get(0, OffsetDateTime.class);
        OffsetDateTime storedPast = instinctTestDsl.fetchOne(
                "SELECT observed_at FROM instinct_evidence WHERE instinct_id = ?", past.instinctId())
                .get(0, OffsetDateTime.class);
        assertThat(storedFuture).isBeforeOrEqualTo(after.plusMinutes(5));
        assertThat(storedFuture).isAfter(before.plusMinutes(4));
        assertThat(storedPast).isAfterOrEqualTo(before.minusDays(14).minusSeconds(1));
        assertThat(storedPast).isBeforeOrEqualTo(after.minusDays(14));
    }
}
