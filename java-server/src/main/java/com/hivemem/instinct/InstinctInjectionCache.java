package com.hivemem.instinct;

import com.github.benmanes.caffeine.cache.Cache;
import com.github.benmanes.caffeine.cache.Caffeine;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;

/**
 * The instincts injected by relevance in each session, so that one rule is not repeated within
 * {@code session-repeat-minutes} and a session gets at most {@code max-per-session} different rules.
 * Separate from the cell dedup cache, which counts turns. The digest is not recorded here.
 */
@Component
@ConditionalOnProperty(name = "hivemem.instincts.enabled", havingValue = "true")
public class InstinctInjectionCache {

    private final InstinctProperties properties;
    private final Clock clock;

    // Bounded like SessionInjectionCache; an idle session's entry expires after a day.
    private final Cache<String, Map<UUID, Instant>> sessions = Caffeine.newBuilder()
            .expireAfterAccess(Duration.ofDays(1))
            .maximumSize(50_000)
            .build();

    @Autowired
    public InstinctInjectionCache(InstinctProperties properties) {
        this(properties, Clock.systemUTC());
    }

    InstinctInjectionCache(InstinctProperties properties, Clock clock) {
        this.properties = properties;
        this.clock = clock;
    }

    /**
     * Takes candidates in the given order until {@code max} are admitted, and records the admitted
     * ones as injected now. A candidate injected in this session less than
     * {@code session-repeat-minutes} ago is passed over, and one not injected in this session before
     * is passed over once the session has {@code max-per-session} different ones. Atomic per session.
     *
     * @param sessionId the session; null counts as the session {@code "_"}
     * @return the admitted ids, in the given order
     */
    public List<UUID> admit(String sessionId, List<UUID> ranked, int max) {
        String key = sessionId == null ? "_" : sessionId;
        Instant now = clock.instant();
        Duration repeat = Duration.ofMinutes(properties.getSessionRepeatMinutes());
        int maxPerSession = properties.getMaxPerSession();
        List<UUID> admitted = new ArrayList<>();
        sessions.asMap().compute(key, (k, existing) -> {
            Map<UUID, Instant> injected = existing == null ? new HashMap<>() : existing;
            for (UUID id : ranked) {
                if (admitted.size() >= max) {
                    break;
                }
                Instant last = injected.get(id);
                if (last != null ? Duration.between(last, now).compareTo(repeat) < 0
                        : injected.size() >= maxPerSession) {
                    continue;
                }
                injected.put(id, now);
                admitted.add(id);
            }
            return injected;
        });
        return admitted;
    }
}
