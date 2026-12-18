package com.hivemem.instinct;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.hivemem.auth.AuthPrincipal;
import com.hivemem.auth.AuthRole;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.UUID;
import org.jooq.Record;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.scheduling.annotation.Scheduled;

class InstinctDecaySweepIntegrationTest extends InstinctTestSupport {

    @Autowired InstinctDecaySweep sweep;
    @Autowired InstinctRepository repository;
    @Autowired InstinctService service;
    @Autowired InstinctProperties properties;

    private final AuthPrincipal principal = new AuthPrincipal("hook-test", AuthRole.ADMIN);

    private UUID insertRule(String trigger, Integer offDaysAgo) {
        UUID id = repository.insert("global", null, null, trigger, "Run the synthetic check first.", "",
                "user_rule", null, null, "sweep-test");
        if (offDaysAgo != null) {
            instinctTestDsl.execute(
                    "UPDATE instincts SET off_since = now() - make_interval(days => ?) WHERE id = ?",
                    offDaysAgo, id);
        }
        return id;
    }

    private void evidence(UUID id, String kind, int daysAgo) {
        instinctTestDsl.execute("""
                INSERT INTO instinct_evidence (instinct_id, kind, session_id, observed_on, observed_at, quote,
                                               created_by)
                VALUES (?, ?, 's1', (now() - make_interval(days => ?))::date, now() - make_interval(days => ?),
                        '', 'sweep-test')
                """, id, kind, daysAgo, daysAgo);
    }

    /** One support row and two doubts after it: strength 30 within its first week, 28 in the second. */
    private UUID onceStatedTwiceDoubted(String trigger, int supportDaysAgo) {
        UUID id = insertRule(trigger, null);
        evidence(id, "support", supportDaysAgo);
        evidence(id, "doubt", supportDaysAgo - 1);
        evidence(id, "doubt", supportDaysAgo - 2);
        return id;
    }

    private void moveEvidenceBack(UUID id, int days) {
        instinctTestDsl.execute("""
                UPDATE instinct_evidence SET observed_at = observed_at - make_interval(days => ?),
                                             observed_on = observed_on - ?
                WHERE instinct_id = ?""", days, days, id);
    }

    private Record row(UUID id) {
        return instinctTestDsl.fetchOne(
                "SELECT off_since, retired_at, retired_reason FROM instincts WHERE id = ?", id);
    }

    private OffsetDateTime offSince(UUID id) {
        return row(id).get("off_since", OffsetDateTime.class);
    }

    @Test
    void ruleOffFor181DaysIsRetiredAsDormant() {
        UUID id = insertRule("When the synthetic case A applies", 181);
        OffsetDateTime before = OffsetDateTime.now().minusSeconds(1);

        sweep.tick();

        Record r = row(id);
        assertThat(r.get("retired_at", OffsetDateTime.class)).isNotNull().isAfterOrEqualTo(before);
        assertThat(r.get("retired_reason", String.class)).isEqualTo("dormant");
        assertThat(r.get("off_since", OffsetDateTime.class)).isNotNull();
    }

    @Test
    void ruleOffFor179DaysIsUntouched() {
        UUID id = insertRule("When the synthetic case B applies", 179);

        sweep.tick();

        Record r = row(id);
        assertThat(r.get("retired_at", OffsetDateTime.class)).isNull();
        assertThat(r.get("retired_reason", String.class)).isNull();
    }

    @Test
    void ruleThatIsOnIsUntouched() {
        UUID id = insertRule("When the synthetic case C applies", null);
        evidence(id, "support", 1);
        assertThat(service.state(id).on()).isTrue();

        sweep.tick();

        Record r = row(id);
        assertThat(r.get("retired_at", OffsetDateTime.class)).isNull();
        assertThat(r.get("retired_reason", String.class)).isNull();
        assertThat(r.get("off_since", OffsetDateTime.class)).isNull();
    }

    @Test
    void handRetiredRuleKeepsItsReasonAndTime() {
        UUID id = insertRule("When the synthetic case D applies", 200);
        repository.retire(id, "manual");
        OffsetDateTime retiredAt = row(id).get("retired_at", OffsetDateTime.class);

        sweep.tick();

        Record r = row(id);
        assertThat(r.get("retired_reason", String.class)).isEqualTo("manual");
        assertThat(r.get("retired_at", OffsetDateTime.class)).isEqualTo(retiredAt);
    }

    @Test
    void ruleAgedBelowTheThresholdIsMarkedOffByATick() {
        UUID id = onceStatedTwiceDoubted("When the synthetic case E applies", 3);
        assertThat(service.state(id).strength()).isEqualTo(30);
        sweep.tick();
        assertThat(offSince(id)).isNull();

        moveEvidenceBack(id, 8);
        assertThat(service.state(id).strength()).isEqualTo(28);
        assertThat(offSince(id)).isNull();
        OffsetDateTime before = OffsetDateTime.now().minusSeconds(1);

        sweep.tick();

        assertThat(offSince(id)).isNotNull().isAfterOrEqualTo(before);
        assertThat(row(id).get("retired_at", OffsetDateTime.class)).isNull();
        assertThat(service.state(id).on()).isFalse();
    }

    @Test
    void markedOffRuleStaysOffPastTheLapseUntilStatedAgain() {
        UUID id = onceStatedTwiceDoubted("When the synthetic case F applies", 11);
        sweep.tick();
        assertThat(offSince(id)).isNotNull();

        // Support 66 days ago, doubts 65 and 64 days ago: beyond the 60-day lapse.
        moveEvidenceBack(id, 55);
        sweep.tick();

        InstinctService.InstinctState s = service.state(id);
        assertThat(s.countedDoubts()).isEqualTo(2);
        assertThat(s.strength()).isEqualTo(15);
        assertThat(s.on()).isFalse();

        ObserveResult r = service.observe(principal, new ObserveRequest("support", id, "same", null, false,
                OffsetDateTime.now().minusDays(1), "s9", null, null, null, "global", null, null, "", "again",
                null, null));

        assertThat(r.on()).isTrue();
        assertThat(offSince(id)).isNull();
    }

    @Test
    void supersededOrRetiredRuleIsNotMarkedOff() {
        UUID superseded = onceStatedTwiceDoubted("When the synthetic case G applies", 11);
        repository.supersede(superseded, insertRule("When the synthetic case H applies", null));
        UUID retired = onceStatedTwiceDoubted("When the synthetic case I applies", 11);
        repository.retire(retired, "manual");

        sweep.tick();

        assertThat(offSince(superseded)).isNull();
        assertThat(offSince(retired)).isNull();
    }

    @Test
    void tickWaitsItsOwnInitialDelayThenRunsEverySweepInterval() throws Exception {
        Scheduled scheduled = InstinctDecaySweep.class.getMethod("tick").getAnnotation(Scheduled.class);

        assertThat(scheduled.initialDelayString()).isEqualTo("#{@instinctProperties.sweepInitialDelay.toMillis()}");
        assertThat(scheduled.fixedDelayString()).isEqualTo("#{@instinctProperties.sweepInterval.toMillis()}");
        assertThat(properties.getSweepInitialDelay()).isEqualTo(Duration.ofHours(24));
    }

    @Test
    void aFailingTickIsLoggedAndSwallowed() {
        InstinctRepository failing = mock(InstinctRepository.class);
        when(failing.inTransaction(any())).thenThrow(new IllegalStateException("database unavailable"));
        InstinctDecaySweep failingSweep = new InstinctDecaySweep(failing, mock(InstinctService.class), properties);

        assertThatCode(failingSweep::tick).doesNotThrowAnyException();
    }
}
