package com.hivemem.instinct;

import com.hivemem.auth.AuthPrincipal;
import com.hivemem.embedding.EmbeddingClient;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.NoSuchElementException;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Service;

/** Stores recognised rule statements as instincts with one evidence row per kind, session and day. */
@Service
@ConditionalOnProperty(name = "hivemem.instincts.enabled", havingValue = "true")
public class InstinctService {

    /** Current standing of an instinct, computed from its evidence. */
    public record InstinctState(Instinct instinct, int supportRows, int countedDoubts, int strength,
                                boolean on) {
    }

    private static final Logger log = LoggerFactory.getLogger(InstinctService.class);

    static final int MAX_TRIGGER = 300;
    static final int MAX_ACTION = 400;
    static final int MAX_WHY = 400;
    static final int MAX_QUOTE = 200;
    static final int MAX_LABEL = 200;
    private static final Duration MAX_AGE = Duration.ofDays(14);
    private static final Duration MAX_AHEAD = Duration.ofMinutes(5);
    private static final Set<String> RELATIONS = Set.of("same", "opposite", "new");
    private static final Set<String> SCOPES = Set.of("project", "global");
    private static final Set<String> SOURCES = Set.of("user_rule", "tool_fix", "import");

    private final InstinctRepository repository;
    private final EmbeddingClient embeddingClient;
    private final InstinctProperties properties;

    public InstinctService(InstinctRepository repository, EmbeddingClient embeddingClient,
                           InstinctProperties properties) {
        this.repository = repository;
        this.embeddingClient = embeddingClient;
        this.properties = properties;
    }

    public ObserveResult observe(AuthPrincipal principal, ObserveRequest req) {
        // Doubt and reversal are not handled yet; only support statements are stored.
        if (req == null || !"support".equals(req.kind())) {
            return ObserveResult.refused("invalid");
        }
        String source = req.source() == null || req.source().isBlank() ? "user_rule" : req.source();
        String relation = req.relation() == null ? "new" : req.relation();
        boolean same = "same".equals(relation);
        if (!isValid(req, relation, source, same)) {
            log.info("instinct observe refused: invalid (trigger={} action={} why={} quote={})",
                    len(req.trigger()), len(req.action()), len(req.why()), len(req.quote()));
            return ObserveResult.refused("invalid");
        }
        if (SecretPatterns.containsSecret(req.trigger()) || SecretPatterns.containsSecret(req.action())
                || SecretPatterns.containsSecret(req.why()) || SecretPatterns.containsSecret(req.quote())) {
            log.info("instinct observe refused: secret_detected");
            return ObserveResult.refused("secret_detected");
        }

        OffsetDateTime now = OffsetDateTime.now();
        OffsetDateTime observedAt = clamp(req.observedAt(), now);
        String scopeKind = scopeOf(req);
        String projectKey = "project".equals(scopeKind) ? req.projectKey() : null;
        String quote = req.quote() == null ? "" : req.quote();

        // Embed before taking the instance-wide lock: the call is a network call. A failure
        // propagates and nothing is stored. A request that merges by text does not use the vector.
        Float[] vector = same ? null : embeddingClient.encodeDocument(req.trigger()).toArray(Float[]::new);

        return repository.inTransaction(() -> {
            repository.advisoryLock();

            Optional<Instinct> target;
            boolean created = false;
            if (same) {
                target = repository.findById(req.instinctId());
                if (target.isEmpty()) {
                    return ObserveResult.refused("invalid");
                }
            } else {
                target = repository.findByNormalizedText(scopeKind, projectKey, req.trigger(), req.action());
            }
            UUID id;
            if (target.isPresent()) {
                id = target.get().id();
            } else {
                if (repository.countCreatedOn(now.toLocalDate()) >= properties.getMaxNewPerDay()) {
                    log.info("instinct observe refused: daily_cap");
                    return ObserveResult.refused("daily_cap");
                }
                // The vector is the embedding of the trigger alone, never trigger plus action.
                id = repository.insert(scopeKind, projectKey, blankToNull(req.projectLabel()), req.trigger(),
                        req.action(), req.why() == null ? "" : req.why(), source, blankToNull(req.sourceRef()),
                        vector, principal.name());
                created = true;
            }

            repository.upsertEvidence(id, "support", req.sessionId(), observedAt.toLocalDate(), observedAt,
                    blankToNull(req.machine()), blankToNull(req.projectKey()), quote, principal.name());

            Instinct current = repository.findById(id).orElseThrow();
            if ("project".equals(current.scopeKind()) && req.projectKey() != null
                    && !req.projectKey().isBlank() && !req.projectKey().equals(current.projectKey())) {
                repository.makeGlobal(id);
            }
            repository.clearOff(id);

            InstinctState state = state(id, now);
            log.info("instinct observed id={} created={} supportRows={} strength={}", id, created,
                    state.supportRows(), state.strength());
            return new ObserveResult(true, null, id, created, state.supportRows(), state.strength(), state.on(),
                    state.instinct().scopeKind());
        });
    }

    public InstinctState state(UUID id) {
        return state(id, OffsetDateTime.now());
    }

    private InstinctState state(UUID id, OffsetDateTime now) {
        Instinct instinct = repository.findById(id)
                .orElseThrow(() -> new NoSuchElementException("instinct " + id));
        InstinctRepository.Counts c = repository.counts(id, now, properties.getDoubtLapseDays());
        OffsetDateTime reference = c.newestSupportAt();
        if (instinct.lastInjectedAt() != null
                && (reference == null || instinct.lastInjectedAt().isAfter(reference))) {
            reference = instinct.lastInjectedAt();
        }
        long weeks = reference == null ? 0 : Math.max(0, ChronoUnit.WEEKS.between(reference, now));
        int strength = InstinctStrength.compute(c.supportRows(), c.countedDoubts(), weeks, properties);
        boolean on = InstinctStrength.isOn(strength, properties) && instinct.offSince() == null
                && instinct.supersededBy() == null && instinct.retiredAt() == null;
        return new InstinctState(instinct, c.supportRows(), c.countedDoubts(), strength, on);
    }

    private boolean isValid(ObserveRequest req, String relation, String source, boolean same) {
        if (!RELATIONS.contains(relation) || !SOURCES.contains(source)) {
            return false;
        }
        if (req.scope() != null && !SCOPES.contains(req.scope())) {
            return false;
        }
        if (req.sessionId() == null || req.sessionId().isBlank()) {
            return false;
        }
        if (same && req.instinctId() == null) {
            return false;
        }
        if (!same && (blank(req.trigger()) || blank(req.action()))) {
            return false;
        }
        return len(req.trigger()) <= MAX_TRIGGER && len(req.action()) <= MAX_ACTION
                && len(req.why()) <= MAX_WHY && len(req.quote()) <= MAX_QUOTE
                && len(req.projectKey()) <= MAX_LABEL && len(req.projectLabel()) <= MAX_LABEL
                && len(req.machine()) <= MAX_LABEL && len(req.sourceRef()) <= MAX_LABEL;
    }

    /** A project scope without a project key is stored as global. */
    private static String scopeOf(ObserveRequest req) {
        boolean project = "project".equals(req.scope()) && !blank(req.projectKey());
        return project ? "project" : "global";
    }

    /** Keeps the client's offset (it decides the calendar day) but bounds the instant. */
    private static OffsetDateTime clamp(OffsetDateTime observed, OffsetDateTime now) {
        if (observed == null) {
            return now;
        }
        Instant lo = now.toInstant().minus(MAX_AGE);
        Instant hi = now.toInstant().plus(MAX_AHEAD);
        Instant at = observed.toInstant();
        if (at.isBefore(lo)) {
            at = lo;
        } else if (at.isAfter(hi)) {
            at = hi;
        }
        ZoneOffset offset = observed.getOffset();
        return at.atOffset(offset);
    }

    private static boolean blank(String s) {
        return s == null || s.isBlank();
    }

    private static int len(String s) {
        return s == null ? 0 : s.length();
    }

    private static String blankToNull(String s) {
        return blank(s) ? null : s;
    }
}
