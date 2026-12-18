package com.hivemem.instinct;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.time.OffsetDateTime;
import java.util.UUID;
import org.jooq.Record;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

class InstinctDecaySweepIntegrationTest extends InstinctTestSupport {

    @Autowired InstinctDecaySweep sweep;
    @Autowired InstinctRepository repository;
    @Autowired InstinctProperties properties;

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

    private Record row(UUID id) {
        return instinctTestDsl.fetchOne(
                "SELECT off_since, retired_at, retired_reason FROM instincts WHERE id = ?", id);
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
    void aFailingTickIsLoggedAndSwallowed() {
        InstinctRepository failing = mock(InstinctRepository.class);
        when(failing.inTransaction(any())).thenThrow(new IllegalStateException("database unavailable"));
        InstinctDecaySweep failingSweep = new InstinctDecaySweep(failing, properties);

        assertThatCode(failingSweep::tick).doesNotThrowAnyException();
    }
}
