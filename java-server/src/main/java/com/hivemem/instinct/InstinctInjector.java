package com.hivemem.instinct;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.hivemem.instinct.InstinctRepository.Candidate;
import com.hivemem.instinct.InstinctRepository.Match;
import com.hivemem.instinct.InstinctRepository.Matches;
import com.hivemem.instinct.InstinctService.InstinctState;
import java.nio.file.Path;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.NoSuchElementException;
import java.util.Optional;
import java.util.UUID;
import java.util.function.Function;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;
import tools.jackson.databind.ObjectMapper;

/**
 * Decides which instincts and notices go into a hook answer: by relevance to a prompt for
 * {@code /hooks/context}, and the strongest rules in scope for the session-start digest. Each part
 * fails on its own: a failing match still lets the notices through, and the other way round.
 */
@Component
@ConditionalOnProperty(name = "hivemem.instincts.enabled", havingValue = "true")
public class InstinctInjector {

    /** One instinct contained in an answer, for the client's classifier. */
    public record SessionRule(
            @JsonProperty("id") UUID id,
            @JsonProperty("trigger") String trigger,
            @JsonProperty("action") String action) {
    }

    /**
     * The instinct part of an answer: the block for {@code additionalContext} ("" when none), the
     * notices joined by newlines (null when none) and the rules the block contains.
     */
    public record InstinctContext(String block, String systemMessage, List<SessionRule> sessionRules) {
    }

    /** Notice lines per answer, the capture warning included; the rest wait. */
    static final int MAX_NOTICE_LINES = 5;
    /** Candidates read per prompt; enough for the per-prompt cap after the session and state filters. */
    static final int MATCH_CANDIDATES = 25;
    /** Candidates read for the digest before they are ranked by computed strength. */
    static final int DIGEST_CANDIDATES = 200;

    private static final Logger log = LoggerFactory.getLogger(InstinctInjector.class);

    private final InstinctRepository repository;
    private final InstinctService service;
    private final InstinctInjectionCache cache;
    private final InstinctFormatter formatter;
    private final InstinctNotices notices;
    private final InstinctProperties properties;
    private final ObjectMapper mapper;

    public InstinctInjector(InstinctRepository repository, InstinctService service, InstinctInjectionCache cache,
                            InstinctFormatter formatter, InstinctNotices notices, InstinctProperties properties,
                            ObjectMapper mapper) {
        this.repository = repository;
        this.service = service;
        this.cache = cache;
        this.formatter = formatter;
        this.notices = notices;
        this.properties = properties;
        this.mapper = mapper;
    }

    /**
     * The instinct part of a {@code /hooks/context} answer. Without a prompt vector (a skipped prompt,
     * a failed encoding) only notices are delivered. {@code last_injected_at} is written after the
     * part is built, for rules injected by relevance only.
     */
    public InstinctContext forPrompt(String sessionId, List<Float> queryVector, String projectKey, String cwd) {
        String session = sessionId == null ? "_" : sessionId;
        List<Instinct> injected = List.of();
        if (queryVector == null || queryVector.isEmpty()) {
            log.info("INSTINCT_MATCH session={} injected=0", session);
        } else {
            try {
                injected = byRelevance(session, queryVector, Scope.of(projectKey, cwd));
            } catch (RuntimeException e) {
                log.warn("Instinct match failed; answering without instincts", e);
            }
        }
        InstinctContext context = new InstinctContext(formatter.relevanceBlock(injected),
                joined(claimNotices(MAX_NOTICE_LINES, session)), sessionRules(injected));
        markInjected(injected);
        return context;
    }

    /**
     * The session-start answer: the strongest rules in scope, the capture warning computed from the
     * request's own health snapshot, and pending notices. Needs no embedding call. The digest counts
     * against no session cap and is not recorded as an injection.
     */
    public InstinctContext forDigest(DigestRequest req) {
        String session = req.sessionId() == null ? "_" : req.sessionId();
        InstinctFormatter.Digest digest = new InstinctFormatter.Digest("", List.of());
        try {
            digest = formatter.digest(strongest(Scope.of(req.projectKey(), req.cwd())));
        } catch (RuntimeException e) {
            log.warn("Instinct digest failed; answering without rules", e);
        }
        Optional<DigestRequest.Health> health = req.parsedHealth();
        recordClient(req.machine(), health);
        List<String> lines = new ArrayList<>();
        notices.captureWarning(req.machine(), health.orElse(null), OffsetDateTime.now()).ifPresent(lines::add);
        lines.addAll(claimNotices(MAX_NOTICE_LINES - lines.size(), session));
        log.info("INSTINCT_DIGEST session={} listed={} notices={} health={}", session, digest.listed().size(),
                lines.size(), health.isPresent());
        return new InstinctContext(digest.block(), joined(lines), sessionRules(digest.listed()));
    }

    /**
     * Candidates at or above the similarity floor that are on, without those outstated by an opposite
     * stated later, admitted by the session cache up to the per-prompt cap, most similar first.
     */
    private List<Instinct> byRelevance(String session, List<Float> vector, Scope scope) {
        Matches matches = repository.matchOn(vector, vector.size(), scope.projectKey(), scope.cwdLabel(),
                properties.getRelevanceMinSimilarity(), MATCH_CANDIDATES);
        Map<UUID, Optional<InstinctState>> states = new HashMap<>();
        List<Match> eligible = matches.passing().stream().filter(m -> isOn(m.instinct().id(), states)).toList();
        eligible = withoutOutstated(eligible, m -> m.instinct().id(), scope, states);
        Map<UUID, Instinct> byId = new HashMap<>();
        eligible.forEach(m -> byId.put(m.instinct().id(), m.instinct()));
        List<Instinct> injected = cache.admit(session, eligible.stream().map(m -> m.instinct().id()).toList(),
                properties.getMaxPerPrompt()).stream().map(byId::get).toList();
        logMatch(session, injected.size(), matches);
        return injected;
    }

    /**
     * Rules in scope that are on, without those outstated by an opposite stated later, by computed
     * strength (highest first), then project-scoped before global, then newest support first.
     */
    private List<Instinct> strongest(Scope scope) {
        List<Candidate> candidates = repository.strongestOn(scope.projectKey(), scope.cwdLabel(), DIGEST_CANDIDATES);
        Map<UUID, Optional<InstinctState>> states = new HashMap<>();
        List<Candidate> eligible = candidates.stream().filter(c -> isOn(c.instinct().id(), states)).toList();
        eligible = withoutOutstated(eligible, c -> c.instinct().id(), scope, states);
        Comparator<Candidate> order = Comparator
                .comparingInt((Candidate c) -> states.get(c.instinct().id()).map(InstinctState::strength).orElse(0))
                .reversed()
                .thenComparingInt(c -> "project".equals(c.instinct().scopeKind()) ? 0 : 1)
                .thenComparing(Candidate::newestSupportAt, Comparator.nullsLast(Comparator.reverseOrder()))
                .thenComparing(c -> c.instinct().createdAt(), Comparator.nullsLast(Comparator.reverseOrder()))
                .thenComparing(c -> c.instinct().id());
        return eligible.stream().sorted(order).map(Candidate::instinct).toList();
    }

    /**
     * Of two instincts linked as opposites only the one stated last is taken: a candidate is dropped
     * when a linked instinct in scope with a newer support row is on.
     */
    private <T> List<T> withoutOutstated(List<T> candidates, Function<T, UUID> idOf, Scope scope,
                                         Map<UUID, Optional<InstinctState>> states) {
        if (candidates.isEmpty()) {
            return candidates;
        }
        Map<UUID, List<UUID>> opponents = repository.newerOpponents(candidates.stream().map(idOf).toList(),
                scope.projectKey(), scope.cwdLabel());
        if (opponents.isEmpty()) {
            return candidates;
        }
        return candidates.stream()
                .filter(c -> opponents.getOrDefault(idOf.apply(c), List.of()).stream()
                        .noneMatch(o -> isOn(o, states)))
                .toList();
    }

    private boolean isOn(UUID id, Map<UUID, Optional<InstinctState>> states) {
        return states.computeIfAbsent(id, this::stateOf).map(InstinctState::on).orElse(false);
    }

    private Optional<InstinctState> stateOf(UUID id) {
        try {
            return Optional.of(service.state(id));
        } catch (NoSuchElementException e) {
            return Optional.empty(); // deleted since it was read
        }
    }

    /** Ids and scores only: {@code best} is the most similar candidate at or above the floor. */
    private static void logMatch(String session, int injected, Matches matches) {
        StringBuilder line = new StringBuilder("INSTINCT_MATCH session=").append(session)
                .append(" injected=").append(injected);
        if (!matches.passing().isEmpty()) {
            Match best = matches.passing().get(0);
            line.append(" best=").append(best.instinct().id()).append(" bestScore=").append(score(best));
        }
        if (matches.nearMiss() != null) {
            line.append(" nearMiss=").append(matches.nearMiss().instinct().id())
                    .append(" nearMissScore=").append(score(matches.nearMiss()));
        }
        log.info("{}", line);
    }

    private static String score(Match m) {
        return String.format(Locale.ROOT, "%.3f", m.similarity());
    }

    private List<String> claimNotices(int max, String session) {
        if (max <= 0) {
            return List.of();
        }
        try {
            List<String> lines = notices.claim(max);
            if (!lines.isEmpty()) {
                log.info("INSTINCT_NOTICES session={} count={}", session, lines.size());
            }
            return lines;
        } catch (RuntimeException e) {
            log.warn("Claiming instinct notices failed; they wait for a later answer", e);
            return List.of();
        }
    }

    private void markInjected(List<Instinct> injected) {
        if (injected.isEmpty()) {
            return;
        }
        try {
            repository.markInjected(injected.stream().map(Instinct::id).toList());
        } catch (RuntimeException e) {
            log.warn("Recording instinct injections failed", e);
        }
    }

    /** Keeps the latest snapshot per machine for diagnostics; an absent snapshot keeps the stored one. */
    private void recordClient(String machine, Optional<DigestRequest.Health> health) {
        if (machine == null || machine.isBlank() || machine.length() > InstinctService.MAX_LABEL) {
            return;
        }
        try {
            repository.upsertClient(machine, health.map(mapper::writeValueAsString).orElse(null));
        } catch (RuntimeException e) {
            log.warn("Recording the instinct client failed", e);
        }
    }

    private static List<SessionRule> sessionRules(List<Instinct> instincts) {
        return instincts.stream().map(i -> new SessionRule(i.id(), i.triggerText(), i.actionText())).toList();
    }

    private static String joined(List<String> lines) {
        return lines.isEmpty() ? null : String.join("\n", lines);
    }

    /**
     * The request's scope: its project key, or without one the last component of its directory, which
     * is compared with the stored project label.
     */
    private record Scope(String projectKey, String cwdLabel) {

        static Scope of(String projectKey, String cwd) {
            if (projectKey != null && !projectKey.isBlank()) {
                return new Scope(projectKey, null);
            }
            return new Scope(null, lastComponent(cwd));
        }

        private static String lastComponent(String cwd) {
            if (cwd == null || cwd.isBlank()) {
                return null;
            }
            try {
                Path last = Path.of(cwd.trim()).getFileName();
                return last == null ? null : last.toString();
            } catch (RuntimeException e) {
                return null;
            }
        }
    }
}
