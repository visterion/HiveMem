package com.hivemem.instinct;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * Daily housekeeping of instincts. It first marks off every rule that time alone took below the on
 * threshold, so that its doubts stop lapsing (a rejected rule stays off until it is stated again).
 * Then it retires instincts switched off for longer than {@code dormant-retire-days}. A retired
 * instinct comes back when the user states it again (see {@code InstinctService}).
 */
@Component
@ConditionalOnProperty(name = "hivemem.instincts.enabled", havingValue = "true")
public class InstinctDecaySweep {

    private static final Logger log = LoggerFactory.getLogger(InstinctDecaySweep.class);

    private final InstinctRepository repository;
    private final InstinctService service;
    private final InstinctProperties properties;

    public InstinctDecaySweep(InstinctRepository repository, InstinctService service,
                              InstinctProperties properties) {
        this.repository = repository;
        this.service = service;
        this.properties = properties;
    }

    /**
     * Runs under the same advisory lock as observe, so a statement that brings a rule back and the
     * sweep that marks or retires it never interleave. The first tick comes shortly after startup
     * ({@code sweep-initial-delay}), so a server redeployed more often than the interval still sweeps.
     */
    @Scheduled(
            fixedDelayString = "#{@instinctProperties.sweepInterval.toMillis()}",
            initialDelayString = "#{@instinctProperties.sweepInitialDelay.toMillis()}")
    public void tick() {
        try {
            OffsetDateTime now = OffsetDateTime.now();
            Outcome outcome = repository.inTransaction(() -> {
                repository.advisoryLock();
                int markedOff = 0;
                for (UUID id : repository.findSwitchOffCandidates()) {
                    if (service.markOffIfBelowThreshold(id, now)) {
                        markedOff++;
                    }
                }
                return new Outcome(markedOff, repository.retireDormant(now, properties.getDormantRetireDays()));
            });
            if (outcome.markedOff() > 0 || !outcome.retired().isEmpty()) {
                log.info("instinct sweep marked {} off, retired {} dormant instincts: {}", outcome.markedOff(),
                        outcome.retired().size(), outcome.retired());
            }
        } catch (Exception e) {
            log.error("Instinct sweep failed", e);
        }
    }

    private record Outcome(int markedOff, List<UUID> retired) {
    }
}
