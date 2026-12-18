package com.hivemem.instinct;

import com.github.benmanes.caffeine.cache.Cache;
import com.github.benmanes.caffeine.cache.Caffeine;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.HashMap;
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
     * Whether {@code id} could be admitted in this session now, without recording anything: not
     * injected here within {@code session-repeat-minutes}, and either injected here before or the
     * session still below {@code max-per-session} different rules. A cheap in-memory check made before
     * any query for the candidate; {@link #tryAdmit} decides.
     */
    public boolean admissible(String sessionId, UUID id) {
        Map<UUID, Instant> injected = sessions.getIfPresent(key(sessionId));
        if (injected == null) {
            return properties.getMaxPerSession() > 0;
        }
        synchronized (injected) {
            return allows(injected, id, clock.instant());
        }
    }

    /**
     * Admits {@code id} and records it as injected now, if the session rules allow it. Atomic per
     * session, so two concurrent prompts of one session cannot both admit the same rule.
     *
     * @return whether it was admitted
     */
    public boolean tryAdmit(String sessionId, UUID id) {
        Instant now = clock.instant();
        boolean[] admitted = new boolean[1];
        sessions.asMap().compute(key(sessionId), (k, existing) -> {
            Map<UUID, Instant> injected = existing == null ? new HashMap<>() : existing;
            synchronized (injected) {
                if (allows(injected, id, now)) {
                    injected.put(id, now);
                    admitted[0] = true;
                }
            }
            return injected;
        });
        return admitted[0];
    }

    private boolean allows(Map<UUID, Instant> injected, UUID id, Instant now) {
        Instant last = injected.get(id);
        if (last != null) {
            return Duration.between(last, now).compareTo(Duration.ofMinutes(properties.getSessionRepeatMinutes())) >= 0;
        }
        return injected.size() < properties.getMaxPerSession();
    }

    private static String key(String sessionId) {
        return sessionId == null ? "_" : sessionId;
    }
}
