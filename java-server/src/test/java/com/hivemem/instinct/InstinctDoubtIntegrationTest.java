package com.hivemem.instinct;

import static org.assertj.core.api.Assertions.assertThat;

import com.hivemem.auth.AuthPrincipal;
import com.hivemem.auth.AuthRole;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.UUID;
import org.jooq.Record;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

class InstinctDoubtIntegrationTest extends InstinctTestSupport {

    private static final String TRIGGER = "When naming a schema migration file";
    private static final String ACTION = "Prefix it with the next version number.";
    private static final String OTHER_TRIGGER = "When adding an index to a large table";
    private static final String OTHER_ACTION = "Build it concurrently.";
    private static final String NEW_TRIGGER = "When naming a schema migration file for a hotfix";
    private static final String NEW_ACTION = "Prefix it with a timestamp instead of a version number.";

    @Autowired InstinctService service;
    @Autowired InstinctRepository repository;
    @Autowired InstinctDecaySweep sweep;
    @Autowired InstinctProperties properties;

    private final AuthPrincipal principal = new AuthPrincipal("hook-test", AuthRole.ADMIN);

    /** 10:00 UTC on the day the given number of days back; always in the past. */
    private static OffsetDateTime daysAgo(int days) {
        return OffsetDateTime.now(ZoneOffset.UTC).minusDays(days)
                .withHour(10).withMinute(0).withSecond(0).withNano(0);
    }

    private static ObserveRequest request(String kind, UUID instinctId, String relation, UUID doubtedId,
                                          boolean marker, OffsetDateTime at, String session, String trigger,
                                          String action, String quote) {
        return new ObserveRequest(kind, instinctId, relation, doubtedId, marker, at, session, "box-1", "proj-a",
                "Project A", "project", trigger, action, "", quote, null, null);
    }

    private UUID rule(String trigger, String action, OffsetDateTime at, String session) {
        ObserveResult r = service.observe(principal,
                request("support", null, "new", null, false, at, session, trigger, action, "stated"));
        assertThat(r.accepted()).isTrue();
        assertThat(r.created()).isTrue();
        return r.instinctId();
    }

    private ObserveResult doubt(UUID doubted, OffsetDateTime at, String session) {
        return service.observe(principal,
                request("doubt", null, null, doubted, false, at, session, null, null, "not sure about that"));
    }

    private ObserveResult restate(UUID id, OffsetDateTime at, String session, boolean marker) {
        return service.observe(principal,
                request("support", id, "same", null, marker, at, session, null, null, "as I said"));
    }

    /** A support statement of the replacement rule, with the classifier's doubt and the judge's verdict. */
    private ObserveResult replacement(UUID doubted, String relation, UUID judged, OffsetDateTime at, String session) {
        return service.observe(principal,
                request("support", judged, relation, doubted, false, at, session, NEW_TRIGGER, NEW_ACTION, "rather this"));
    }

    private void doubtOnThreeDays(UUID id, int firstDaysAgo) {
        for (int i = 0; i < 3; i++) {
            assertThat(doubt(id, daysAgo(firstDaysAgo - i), "s1").accepted()).isTrue();
        }
    }

    private Record instinct(UUID id) {
        return instinctTestDsl.fetchOne(
                "SELECT off_since, superseded_by, retired_at, retired_reason FROM instincts WHERE id = ?", id);
    }

    private OffsetDateTime offSince(UUID id) {
        return instinct(id).get("off_since", OffsetDateTime.class);
    }

    private UUID supersededBy(UUID id) {
        return instinct(id).get("superseded_by", UUID.class);
    }

    private int rows(UUID id, String kind) {
        return instinctTestDsl.fetchOne(
                "SELECT count(*) FROM instinct_evidence WHERE instinct_id = ? AND kind = ?", id, kind)
                .get(0, Integer.class);
    }

    private Record doubtRow(UUID id) {
        return instinctTestDsl.fetchOne("""
                SELECT session_id, machine, project_key, quote, observed_at, opposed_by
                FROM instinct_evidence WHERE instinct_id = ? AND kind = 'doubt'
                """, id);
    }

    private int count(String sql, Object... args) {
        return instinctTestDsl.fetchOne(sql, args).get(0, Integer.class);
    }

    @Test
    void oneDoubtLeavesAFreshRuleOn() {
        UUID o = rule(TRIGGER, ACTION, daysAgo(2), "s1");
        int encodings = recordingEmbeddingClient.calls.get();
        OffsetDateTime at = daysAgo(1);

        ObserveResult r = doubt(o, at, "s2");

        assertThat(r.accepted()).isTrue();
        assertThat(r.instinctId()).isEqualTo(o);
        assertThat(r.created()).isFalse();
        assertThat(r.strength()).isEqualTo(45);
        assertThat(r.on()).isTrue();
        InstinctService.InstinctState s = service.state(o);
        assertThat(s.countedDoubts()).isEqualTo(1);
        assertThat(s.strength()).isEqualTo(45);
        assertThat(s.on()).isTrue();
        assertThat(offSince(o)).isNull();
        assertThat(recordingEmbeddingClient.calls.get()).isEqualTo(encodings);

        Record row = doubtRow(o);
        assertThat(row.get("session_id", String.class)).isEqualTo("s2");
        assertThat(row.get("machine", String.class)).isEqualTo("box-1");
        assertThat(row.get("project_key", String.class)).isEqualTo("proj-a");
        assertThat(row.get("quote", String.class)).isEqualTo("not sure about that");
        assertThat(row.get("opposed_by", UUID.class)).isNull();
        assertThat(row.get("observed_at", OffsetDateTime.class).toInstant())
                .isEqualTo(at.plus(1, ChronoUnit.MILLIS).toInstant());
    }

    @Test
    void threeDoubtsOnThreeDaysSwitchAFreshRuleOff() {
        UUID o = rule(TRIGGER, ACTION, daysAgo(4), "s1");

        assertThat(doubt(o, daysAgo(3), "s1").strength()).isEqualTo(45);
        ObserveResult second = doubt(o, daysAgo(2), "s1");
        assertThat(second.strength()).isEqualTo(30);
        assertThat(second.on()).isTrue();
        assertThat(offSince(o)).isNull();

        ObserveResult third = doubt(o, daysAgo(1), "s1");

        assertThat(third.strength()).isEqualTo(15);
        assertThat(third.on()).isFalse();
        assertThat(offSince(o)).isNotNull();
        assertThat(rows(o, "doubt")).isEqualTo(3);
        assertThat(service.state(o).countedDoubts()).isEqualTo(3);
    }

    @Test
    void doubtThenRestatementOnTheSameDayLeavesNoDoubt() {
        OffsetDateTime day = daysAgo(1);
        UUID o = rule(TRIGGER, ACTION, day, "s1");
        doubt(o, day.plusHours(1), "s1");
        assertThat(service.state(o).countedDoubts()).isEqualTo(1);

        ObserveResult r = restate(o, day.plusHours(2), "s1", false);

        InstinctService.InstinctState s = service.state(o);
        assertThat(s.countedDoubts()).isZero();
        assertThat(s.strength()).isEqualTo(60);
        assertThat(r.strength()).isEqualTo(60);
        assertThat(rows(o, "support")).isEqualTo(1);
        assertThat(rows(o, "doubt")).isEqualTo(1);
    }

    @Test
    void strayDoubtOnARuleThatStaysOnLapsesAfter60Days() {
        UUID o = rule(TRIGGER, ACTION, daysAgo(2), "s1");
        instinctTestDsl.execute("""
                UPDATE instinct_evidence SET observed_at = now() - interval '70 days',
                                             observed_on = (now() - interval '70 days')::date
                WHERE instinct_id = ?""", o);
        doubt(o, daysAgo(1), "s2");
        assertThat(service.state(o).countedDoubts()).isEqualTo(1);
        assertThat(service.state(o).on()).isTrue();
        assertThat(offSince(o)).isNull();

        instinctTestDsl.execute("""
                UPDATE instinct_evidence SET observed_at = now() - interval '61 days',
                                             observed_on = (now() - interval '61 days')::date
                WHERE instinct_id = ? AND kind = 'doubt'""", o);

        InstinctService.InstinctState s = service.state(o);
        assertThat(s.countedDoubts()).isZero();
        assertThat(s.strength()).isEqualTo(45);
        assertThat(s.on()).isTrue();
    }

    @Test
    void doubtsOfASwitchedOffRuleNeverLapse() {
        UUID o = rule(TRIGGER, ACTION, daysAgo(4), "s1");
        doubtOnThreeDays(o, 3);
        assertThat(offSince(o)).isNotNull();

        instinctTestDsl.execute("""
                UPDATE instinct_evidence SET observed_at = observed_at - interval '400 days',
                                             observed_on = observed_on - 400
                WHERE instinct_id = ?""", o);

        InstinctService.InstinctState s = service.state(o);
        assertThat(s.countedDoubts()).isEqualTo(3);
        assertThat(s.strength()).isZero();
        assertThat(s.on()).isFalse();
        assertThat(offSince(o)).isNotNull();
    }

    @Test
    void restatementSwitchesARejectedRuleOnAgain() {
        UUID o = rule(TRIGGER, ACTION, daysAgo(5), "s1");
        doubtOnThreeDays(o, 4);
        assertThat(service.state(o).on()).isFalse();
        assertThat(offSince(o)).isNotNull();

        ObserveResult r = restate(o, daysAgo(1), "s2", false);

        assertThat(r.accepted()).isTrue();
        assertThat(r.on()).isTrue();
        assertThat(r.strength()).isEqualTo(80);
        assertThat(offSince(o)).isNull();
        assertThat(service.state(o).countedDoubts()).isZero();
    }

    @Test
    void reversalWithAgreeingClassifierAndJudgeSupersedes() {
        UUID o = rule(TRIGGER, ACTION, daysAgo(2), "s1");

        ObserveResult r = replacement(o, "opposite", o, daysAgo(1), "s2");

        assertThat(r.accepted()).isTrue();
        assertThat(r.created()).isTrue();
        UUID n = r.instinctId();
        assertThat(n).isNotEqualTo(o);
        assertThat(supersededBy(o)).isEqualTo(n);
        assertThat(rows(o, "support")).isEqualTo(1);
        assertThat(rows(o, "doubt")).isZero();
        assertThat(rows(n, "support")).isEqualTo(1);
        assertThat(r.on()).isTrue();
        assertThat(service.state(n).on()).isTrue();
        assertThat(service.state(o).on()).isFalse();
    }

    @Test
    void repeatedReversalKeepsItsAnnouncementButANewReplacementResetsIt() {
        UUID o = rule(TRIGGER, ACTION, daysAgo(2), "s1");
        OffsetDateTime at = daysAgo(1);
        UUID n = replacement(o, "opposite", o, at, "s2").instinctId();
        instinctTestDsl.execute("UPDATE instincts SET superseded_announced_at = now() WHERE id = ?", o);

        ObserveResult again = replacement(o, "opposite", o, at.plusMinutes(5), "s2");

        assertThat(again.instinctId()).isEqualTo(n);
        assertThat(supersededBy(o)).isEqualTo(n);
        assertThat(instinctTestDsl.fetchOne("SELECT superseded_announced_at FROM instincts WHERE id = ?", o)
                .get(0, OffsetDateTime.class)).isNotNull();

        UUID other = service.observe(principal, request("support", o, "opposite", o, false, at.plusMinutes(10),
                "s2", OTHER_TRIGGER, OTHER_ACTION, "or rather this")).instinctId();

        assertThat(supersededBy(o)).isEqualTo(other);
        assertThat(instinctTestDsl.fetchOne("SELECT superseded_announced_at FROM instincts WHERE id = ?", o)
                .get(0, OffsetDateTime.class)).isNull();
    }

    @Test
    void judgeOnlyOppositeAddsOneDoubtRowAndKeepsBothOn() {
        UUID o = rule(TRIGGER, ACTION, daysAgo(2), "s1");
        OffsetDateTime at = daysAgo(1);

        ObserveResult r = replacement(null, "opposite", o, at, "s2");

        assertThat(r.accepted()).isTrue();
        assertThat(r.created()).isTrue();
        UUID n = r.instinctId();
        assertThat(rows(o, "doubt")).isEqualTo(1);
        Record d = doubtRow(o);
        assertThat(d.get("opposed_by", UUID.class)).isEqualTo(n);
        assertThat(d.get("observed_at", OffsetDateTime.class).toInstant())
                .isEqualTo(at.plus(1, ChronoUnit.MILLIS).toInstant());
        assertThat(instinctTestDsl.fetchOne(
                "SELECT observed_at FROM instinct_evidence WHERE instinct_id = ? AND kind = 'support'", n)
                .get(0, OffsetDateTime.class).toInstant()).isEqualTo(at.toInstant());
        assertThat(supersededBy(o)).isNull();
        assertThat(service.state(o).on()).isTrue();
        assertThat(service.state(n).on()).isTrue();
    }

    @Test
    void aLaterPlainDoubtOnTheSameSessionDayKeepsTheOpposedLink() {
        UUID o = rule(TRIGGER, ACTION, daysAgo(2), "s1");
        OffsetDateTime at = daysAgo(1);
        UUID n = replacement(null, "opposite", o, at, "s2").instinctId();

        doubt(o, at.plusHours(1), "s2");

        assertThat(rows(o, "doubt")).isEqualTo(1);
        Record d = doubtRow(o);
        assertThat(d.get("opposed_by", UUID.class)).isEqualTo(n);
        assertThat(d.get("quote", String.class)).isEqualTo("not sure about that");
    }

    @Test
    void doubtWithReplacementButJudgeSaysNewStoresBoth() {
        UUID o = rule(TRIGGER, ACTION, daysAgo(2), "s1");

        ObserveResult r = replacement(o, "new", null, daysAgo(1), "s2");

        assertThat(r.accepted()).isTrue();
        assertThat(r.created()).isTrue();
        UUID n = r.instinctId();
        assertThat(rows(o, "doubt")).isEqualTo(1);
        assertThat(doubtRow(o).get("opposed_by", UUID.class)).isNull();
        assertThat(rows(n, "support")).isEqualTo(1);
        assertThat(supersededBy(o)).isNull();
        assertThat(count("SELECT count(*) FROM instincts")).isEqualTo(2);
        assertThat(service.state(o).on()).isTrue();
        assertThat(service.state(n).on()).isTrue();
    }

    @Test
    void reversalWhereTheJudgeNamesAnotherRuleSupersedesNothing() {
        UUID o = rule(TRIGGER, ACTION, daysAgo(3), "s1");
        UUID p = rule(OTHER_TRIGGER, OTHER_ACTION, daysAgo(2), "s1");

        ObserveResult r = replacement(o, "opposite", p, daysAgo(1), "s2");

        assertThat(r.accepted()).isTrue();
        assertThat(r.created()).isTrue();
        UUID n = r.instinctId();
        assertThat(rows(o, "doubt")).isEqualTo(1);
        assertThat(doubtRow(o).get("opposed_by", UUID.class)).isNull();
        assertThat(rows(p, "doubt")).isEqualTo(1);
        assertThat(doubtRow(p).get("opposed_by", UUID.class)).isEqualTo(n);
        assertThat(supersededBy(o)).isNull();
        assertThat(supersededBy(p)).isNull();
        assertThat(count("SELECT count(*) FROM instincts WHERE superseded_by IS NOT NULL")).isZero();
        assertThat(count("SELECT count(*) FROM instincts")).isEqualTo(3);
    }

    @Test
    void supportBringsBackASupersededRule() {
        UUID o = rule(TRIGGER, ACTION, daysAgo(3), "s1");
        UUID n = replacement(o, "opposite", o, daysAgo(2), "s2").instinctId();
        assertThat(supersededBy(o)).isEqualTo(n);
        OffsetDateTime at = daysAgo(1);

        ObserveResult r = restate(o, at, "s3", false);

        assertThat(supersededBy(o)).isNull();
        assertThat(r.on()).isTrue();
        assertThat(service.state(o).on()).isTrue();
        // The replacement is doubted once and stays linked to the rule stated again.
        assertThat(rows(n, "doubt")).isEqualTo(1);
        Record d = doubtRow(n);
        assertThat(d.get("opposed_by", UUID.class)).isEqualTo(o);
        assertThat(d.get("session_id", String.class)).isEqualTo("s3");
        assertThat(d.get("quote", String.class)).isEqualTo("as I said");
        assertThat(d.get("observed_at", OffsetDateTime.class).toInstant())
                .isEqualTo(at.plus(1, ChronoUnit.MILLIS).toInstant());
        InstinctService.InstinctState replacementState = service.state(n);
        assertThat(replacementState.countedDoubts()).isEqualTo(1);
        assertThat(replacementState.strength()).isEqualTo(45);
        assertThat(replacementState.on()).isTrue();
        assertThat(rows(o, "doubt")).isZero();
    }

    @Test
    void restatingTheReplacementAfterTheOriginalLeavesNoCountedDoubt() {
        UUID o = rule(TRIGGER, ACTION, daysAgo(4), "s1");
        UUID n = replacement(o, "opposite", o, daysAgo(3), "s2").instinctId();
        restate(o, daysAgo(2), "s3", false);
        assertThat(service.state(n).countedDoubts()).isEqualTo(1);

        ObserveResult r = restate(n, daysAgo(1), "s4", false);

        assertThat(r.on()).isTrue();
        InstinctService.InstinctState replacementState = service.state(n);
        assertThat(replacementState.countedDoubts()).isZero();
        assertThat(replacementState.strength()).isEqualTo(80);
        assertThat(rows(o, "support")).isEqualTo(2);
        assertThat(rows(o, "doubt")).isZero();
        assertThat(supersededBy(o)).isNull();
        assertThat(service.state(o).on()).isTrue();
    }

    @Test
    void markerRestatementOfASupersededRuleAlsoDoubtsTheReplacement() {
        UUID o = rule(TRIGGER, ACTION, daysAgo(3), "s1");
        UUID n = replacement(o, "opposite", o, daysAgo(2), "s2").instinctId();

        restate(o, daysAgo(1), "s3", true);

        assertThat(supersededBy(o)).isNull();
        assertThat(rows(n, "doubt")).isEqualTo(1);
        assertThat(doubtRow(n).get("opposed_by", UUID.class)).isEqualTo(o);
    }

    @Test
    void reversingBackSupersedesTheReplacementWithoutADoubtRow() {
        UUID o = rule(TRIGGER, ACTION, daysAgo(3), "s1");
        UUID n = replacement(o, "opposite", o, daysAgo(2), "s2").instinctId();

        // The user takes the replacement back: the classifier doubts N, the judge calls O's text its opposite.
        ObserveResult r = service.observe(principal,
                request("support", n, "opposite", n, false, daysAgo(1), "s3", TRIGGER, ACTION, "back to that"));

        assertThat(r.instinctId()).isEqualTo(o);
        assertThat(supersededBy(o)).isNull();
        assertThat(supersededBy(n)).isEqualTo(o);
        assertThat(rows(n, "doubt")).isZero();
        assertThat(service.state(o).on()).isTrue();
        assertThat(service.state(n).on()).isFalse();
    }

    @Test
    void supportBringsBackARuleRetiredByTheSweep() {
        UUID o = rule(TRIGGER, ACTION, daysAgo(5), "s1");
        doubtOnThreeDays(o, 4);
        instinctTestDsl.execute("UPDATE instincts SET off_since = now() - interval '181 days' WHERE id = ?", o);
        sweep.tick();
        assertThat(instinct(o).get("retired_reason", String.class)).isEqualTo("dormant");

        ObserveResult r = restate(o, daysAgo(1), "s2", false);

        Record row = instinct(o);
        assertThat(row.get("retired_at", OffsetDateTime.class)).isNull();
        assertThat(row.get("retired_reason", String.class)).isNull();
        assertThat(row.get("off_since", OffsetDateTime.class)).isNull();
        assertThat(r.on()).isTrue();
    }

    @Test
    void handRetiredRuleIsNotRestoredByPlainSupportButByMarker() {
        UUID o = rule(TRIGGER, ACTION, daysAgo(3), "s1");
        repository.retire(o, "manual");

        ObserveResult plain = restate(o, daysAgo(2), "s2", false);

        assertThat(plain.accepted()).isTrue();
        assertThat(plain.on()).isFalse();
        assertThat(rows(o, "support")).isEqualTo(2);
        assertThat(instinct(o).get("retired_at", OffsetDateTime.class)).isNotNull();
        assertThat(instinct(o).get("retired_reason", String.class)).isEqualTo("manual");

        ObserveResult marked = restate(o, daysAgo(1), "s3", true);

        assertThat(marked.on()).isTrue();
        assertThat(instinct(o).get("retired_at", OffsetDateTime.class)).isNull();
        assertThat(instinct(o).get("retired_reason", String.class)).isNull();
    }

    @Test
    void anImportWithMarkerNeverLiftsAManualRetirement() {
        UUID o = rule(TRIGGER, ACTION, daysAgo(3), "s1");
        repository.retire(o, "manual");

        ObserveResult imported = service.observe(principal, new ObserveRequest("support", o, "same", null, true,
                daysAgo(2), "import:box-1:proj/rule.md", "box-1", "proj-a", "Project A", "project", null, null, "",
                "as written down", "import", "rule.md"));

        assertThat(imported.accepted()).isTrue();
        assertThat(imported.on()).isFalse();
        assertThat(rows(o, "support")).isEqualTo(2);
        assertThat(instinct(o).get("retired_at", OffsetDateTime.class)).isNotNull();
        assertThat(instinct(o).get("retired_reason", String.class)).isEqualTo("manual");

        ObserveResult marked = restate(o, daysAgo(1), "s3", true);

        assertThat(marked.on()).isTrue();
        assertThat(instinct(o).get("retired_reason", String.class)).isNull();
    }

    private ObserveResult importOf(UUID id, String relation, OffsetDateTime at, String trigger, String action) {
        return service.observe(principal, new ObserveRequest("support", id, relation, null, true, at,
                "import:box-1:-work-demo/rule.md", "box-1", "proj-a", "Project A", "project", trigger, action, "",
                "as written down", "import", "rule.md"));
    }

    @Test
    void anImportOnARuleSwitchedOffByDoubtsLeavesItOff() {
        UUID o = rule(TRIGGER, ACTION, daysAgo(5), "s1");
        doubtOnThreeDays(o, 4);
        OffsetDateTime off = offSince(o);
        assertThat(off).isNotNull();

        ObserveResult r = importOf(o, "same", daysAgo(1), null, null);

        assertThat(r.accepted()).isTrue();
        assertThat(r.on()).isFalse();
        assertThat(rows(o, "support")).isEqualTo(2);
        assertThat(offSince(o)).isEqualTo(off);
    }

    @Test
    void anImportOnASupersededRuleLeavesItSupersededAndDoubtsNoReplacement() {
        UUID o = rule(TRIGGER, ACTION, daysAgo(3), "s1");
        UUID n = replacement(o, "opposite", o, daysAgo(2), "s2").instinctId();

        ObserveResult r = importOf(o, "same", daysAgo(1), null, null);

        assertThat(r.accepted()).isTrue();
        assertThat(supersededBy(o)).isEqualTo(n);
        assertThat(rows(n, "doubt")).isZero();
        assertThat(service.state(o).on()).isFalse();
    }

    @Test
    void anImportOnADormantRuleLeavesItRetired() {
        UUID o = rule(TRIGGER, ACTION, daysAgo(5), "s1");
        doubtOnThreeDays(o, 4);
        instinctTestDsl.execute("UPDATE instincts SET off_since = now() - interval '181 days' WHERE id = ?", o);
        sweep.tick();
        assertThat(instinct(o).get("retired_reason", String.class)).isEqualTo("dormant");

        ObserveResult r = importOf(o, "same", daysAgo(1), null, null);

        assertThat(r.on()).isFalse();
        assertThat(instinct(o).get("retired_reason", String.class)).isEqualTo("dormant");
        assertThat(instinct(o).get("retired_at", OffsetDateTime.class)).isNotNull();
    }

    @Test
    void anImportJudgedOppositeWritesNoDoubtOnTheOtherRule() {
        UUID o = rule(TRIGGER, ACTION, daysAgo(3), "s1");

        ObserveResult r = importOf(o, "opposite", daysAgo(1), NEW_TRIGGER, NEW_ACTION);

        assertThat(r.created()).isTrue();
        assertThat(rows(o, "doubt")).isZero();
        assertThat(service.state(o).on()).isTrue();
    }

    private ObserveResult importFromProjectB(UUID id) {
        return service.observe(principal, new ObserveRequest("support", id, "same", null, false, daysAgo(1),
                "import:box-1:-work-b/rule.md", "box-1", "proj-b", "Project B", "project", null, null, "",
                "as written down", "import", "rule.md"));
    }

    private String scopeKind(UUID id) {
        return instinctTestDsl.fetchOne("SELECT scope_kind FROM instincts WHERE id = ?", id).get(0, String.class);
    }

    @Test
    void anImportFromASecondProjectWidensAnOffRuleAndLeavesItOff() {
        UUID o = rule(TRIGGER, ACTION, daysAgo(5), "s1");
        doubtOnThreeDays(o, 4);
        OffsetDateTime off = offSince(o);

        importFromProjectB(o);

        assertThat(scopeKind(o)).isEqualTo("global");
        assertThat(offSince(o)).isEqualTo(off);
        assertThat(service.state(o).on()).isFalse();
    }

    @Test
    void anImportFromASecondProjectWidensASupersededRuleAndLeavesItSuperseded() {
        UUID o = rule(TRIGGER, ACTION, daysAgo(3), "s1");
        UUID n = replacement(o, "opposite", o, daysAgo(2), "s2").instinctId();

        importFromProjectB(o);

        assertThat(scopeKind(o)).isEqualTo("global");
        assertThat(supersededBy(o)).isEqualTo(n);
        assertThat(rows(n, "doubt")).isZero();
    }

    @Test
    void anImportFromASecondProjectWidensARetiredRuleAndLeavesItRetired() {
        UUID o = rule(TRIGGER, ACTION, daysAgo(3), "s1");
        repository.retire(o, "manual");

        importFromProjectB(o);

        assertThat(scopeKind(o)).isEqualTo("global");
        assertThat(instinct(o).get("retired_reason", String.class)).isEqualTo("manual");
        assertThat(instinct(o).get("retired_at", OffsetDateTime.class)).isNotNull();
    }

    private Record supportRow(UUID id, String session) {
        return instinctTestDsl.fetchOne("""
                SELECT observed_on, observed_at, quote, machine, project_key
                FROM instinct_evidence WHERE instinct_id = ? AND kind = 'support' AND session_id = ?
                """, id, session);
    }

    private static final String IMPORT_SESSION = "import:box-1:-work-demo/rule.md";

    @Test
    void aResentImportKeepsItsRowAndALaterDoubtStillCounts() {
        UUID o = importOf(null, "new", daysAgo(30), TRIGGER, ACTION).instinctId();  // clamped to 14 days ago
        assertThat(doubt(o, OffsetDateTime.now().minusDays(12), "s-doubt").accepted()).isTrue();
        // A week passes: both rows are a week older.
        instinctTestDsl.execute("UPDATE instinct_evidence SET observed_on = observed_on - 7, "
                + "observed_at = observed_at - interval '7 days' WHERE instinct_id = ?", o);
        var rowBefore = supportRow(o, IMPORT_SESSION);
        InstinctService.InstinctState before = service.state(o);
        assertThat(before.countedDoubts()).isEqualTo(1);

        ObserveResult again = importOf(null, "new", daysAgo(30), TRIGGER, ACTION);

        assertThat(again.instinctId()).isEqualTo(o);
        assertThat(supportRow(o, IMPORT_SESSION)).isEqualTo(rowBefore);
        assertThat(service.state(o).countedDoubts()).isEqualTo(1);
        assertThat(service.state(o).strength()).isEqualTo(before.strength());
    }

    @Test
    void aFreshImportDoesNotCancelEarlierDoubts() {
        UUID o = rule(TRIGGER, ACTION, daysAgo(5), "s1");
        assertThat(doubt(o, daysAgo(4), "s2").accepted()).isTrue();
        assertThat(doubt(o, daysAgo(3), "s3").accepted()).isTrue();

        ObserveResult r = importOf(o, "same", daysAgo(1), null, null);

        assertThat(r.accepted()).isTrue();
        assertThat(service.state(o).countedDoubts()).isEqualTo(2);
        assertThat(r.strength()).isEqualTo(properties.getBaseStrength() + properties.getSupportStep()
                - 2 * properties.getDoubtPenalty());
    }

    @Test
    void aRuleKnownOnlyFromAnImportIsSwitchedOffByThreeDoubtsAndBackOnByAStatement() {
        UUID o = importOf(null, "new", daysAgo(1), TRIGGER, ACTION).instinctId();
        // Doubts the user cast before the file's time: an import never cancels a doubt.
        doubtOnThreeDays(o, 4);

        assertThat(service.state(o).countedDoubts()).isEqualTo(3);
        assertThat(service.state(o).on()).isFalse();

        ObserveResult restated = restate(o, OffsetDateTime.now(), "s9", false);

        assertThat(restated.on()).isTrue();
        assertThat(service.state(o).countedDoubts()).isZero();
    }

    @Test
    void doubtOnAnUnknownIdIsRefused() {
        ObserveResult r = doubt(UUID.randomUUID(), daysAgo(1), "s1");

        assertThat(r.accepted()).isFalse();
        assertThat(r.reason()).isEqualTo("invalid");
        assertThat(count("SELECT count(*) FROM instinct_evidence")).isZero();
    }

    @Test
    void replacementNamingAnUnknownOrNoRuleIsRefusedAndStoresNothing() {
        UUID o = rule(TRIGGER, ACTION, daysAgo(2), "s1");

        ObserveResult unknownDoubted = replacement(UUID.randomUUID(), "new", null, daysAgo(1), "s2");
        ObserveResult unknownJudged = replacement(o, "opposite", UUID.randomUUID(), daysAgo(1), "s2");
        ObserveResult oppositeOfNothing = replacement(null, "opposite", null, daysAgo(1), "s2");

        for (ObserveResult r : new ObserveResult[] {unknownDoubted, unknownJudged, oppositeOfNothing}) {
            assertThat(r.accepted()).isFalse();
            assertThat(r.reason()).isEqualTo("invalid");
        }
        assertThat(count("SELECT count(*) FROM instincts")).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM instinct_evidence")).isEqualTo(1);
    }

    @Test
    void aDoubtNeverLandsOnTheRuleTheSameRequestSupports() {
        UUID o = rule(TRIGGER, ACTION, daysAgo(3), "s1");

        // The replacement text merges into O itself, so O is the rule this request supports.
        ObserveResult judgeOnly = service.observe(principal,
                request("support", o, "opposite", null, false, daysAgo(2), "s2", TRIGGER, ACTION, "q"));
        ObserveResult agreeing = service.observe(principal,
                request("support", o, "opposite", o, false, daysAgo(1), "s3", TRIGGER, ACTION, "q"));

        assertThat(judgeOnly.instinctId()).isEqualTo(o);
        assertThat(agreeing.instinctId()).isEqualTo(o);
        assertThat(rows(o, "support")).isEqualTo(3);
        assertThat(rows(o, "doubt")).isZero();
        assertThat(supersededBy(o)).isNull();
        assertThat(service.state(o).on()).isTrue();
    }
}
