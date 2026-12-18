package com.hivemem.instinct;

import java.util.List;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Async;
import org.springframework.stereotype.Component;

/**
 * Writes {@code last_injected_at} after a hook answer, off the request thread, so that the write
 * adds nothing to the prompt's latency. A failure only logs: the timestamp moves the decay
 * reference, and one lost write delays decay by nothing more than one injection.
 */
@Component
@ConditionalOnProperty(name = "hivemem.instincts.enabled", havingValue = "true")
public class InstinctInjectionRecorder {

    private static final Logger log = LoggerFactory.getLogger(InstinctInjectionRecorder.class);

    private final InstinctRepository repository;

    public InstinctInjectionRecorder(InstinctRepository repository) {
        this.repository = repository;
    }

    @Async
    public void recordInjected(List<UUID> ids) {
        try {
            repository.markInjected(ids);
        } catch (RuntimeException e) {
            log.warn("Recording instinct injections failed count={}", ids.size(), e);
        }
    }
}
