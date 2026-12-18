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
 * Retires instincts that have been switched off for longer than {@code dormant-retire-days}. A
 * retired instinct comes back when the user states it again (see {@code InstinctService}).
 */
@Component
@ConditionalOnProperty(name = "hivemem.instincts.enabled", havingValue = "true")
public class InstinctDecaySweep {

    private static final Logger log = LoggerFactory.getLogger(InstinctDecaySweep.class);

    private final InstinctRepository repository;
    private final InstinctProperties properties;

    public InstinctDecaySweep(InstinctRepository repository, InstinctProperties properties) {
        this.repository = repository;
        this.properties = properties;
    }

    /**
     * Runs under the same advisory lock as observe, so a statement that brings a rule back and the
     * sweep that retires it never interleave. The first tick waits one full interval after startup.
     */
    @Scheduled(
            fixedDelayString = "#{@instinctProperties.sweepInterval.toMillis()}",
            initialDelayString = "#{@instinctProperties.sweepInterval.toMillis()}")
    public void tick() {
        try {
            List<UUID> retired = repository.inTransaction(() -> {
                repository.advisoryLock();
                return repository.retireDormant(OffsetDateTime.now(), properties.getDormantRetireDays());
            });
            if (!retired.isEmpty()) {
                log.info("instinct sweep retired {} dormant instincts: {}", retired.size(), retired);
            }
        } catch (Exception e) {
            log.error("Instinct sweep failed", e);
        }
    }
}
