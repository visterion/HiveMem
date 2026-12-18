package com.hivemem.instinct;

import com.hivemem.auth.AuthPrincipal;
import com.hivemem.auth.AuthRole;
import com.hivemem.embedding.EmbeddingClient;
import com.hivemem.oauth.TokenHasher;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.Comparator;
import java.util.List;
import java.util.NoSuchElementException;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Service;

/**
 * Stores recognised rule statements and doubts as instincts with one evidence row per kind, session
 * and day, and keeps each instinct's switched-off, superseded and retired state in line with them.
 */
@Service
@ConditionalOnProperty(name = "hivemem.instincts.enabled", havingValue = "true")
public class InstinctService {

    /** Current standing of an instinct, computed from its evidence. */
    public record InstinctState(Instinct instinct, int supportRows, int countedDoubts, int strength,
                                boolean on) {
    }

    /** One validated request with the values every write of it shares. */
    private record Observation(ObserveRequest req, String relation, String source, OffsetDateTime observedAt,
                               OffsetDateTime now, String createdBy, boolean capExempt) {
    }

    private static final Logger log = LoggerFactory.getLogger(InstinctService.class);

    static final String SOURCE_IMPORT = "import";
    /** Limits on the length of a text, in code points (see {@link #len}). */
    static final int MAX_TRIGGER = 300;
    static final int MAX_ACTION = 400;
    static final int MAX_WHY = 400;
    static final int MAX_QUOTE = 200;
    static final int MAX_LABEL = 200;
    private static final Duration MAX_AGE = Duration.ofDays(14);
    private static final Duration MAX_AHEAD = Duration.ofMinutes(5);
    /** Doubt rows of a request are stamped this much after its support row, so they sort after it. */
    private static final Duration DOUBT_AFTER_SUPPORT = Duration.ofMillis(1);
    private static final Set<String> KINDS = Set.of("support", "doubt");
    private static final Set<String> RELATIONS = Set.of("same", "opposite", "new");
    private static final Set<String> SCOPES = Set.of("project", "global");
    private static final Set<String> SOURCES = Set.of("user_rule", "tool_fix", SOURCE_IMPORT);
    private static final String IMPORT_SESSION_PREFIX = "import:";

    private final InstinctRepository repository;
    private final EmbeddingClient embeddingClient;
    private final InstinctProperties properties;

    public InstinctService(InstinctRepository repository, EmbeddingClient embeddingClient,
                           InstinctProperties properties) {
        this.repository = repository;
        this.embeddingClient = embeddingClient;
        this.properties = properties;
    }

    /**
     * The entry point for callers. A request whose text fields contain the caller's own bearer token
     * is refused first: a client must never store its credential. {@code bearerToken} may be null
     * only for a caller that has none (no check is possible then).
     */
    public ObserveResult observe(AuthPrincipal principal, ObserveRequest req, String bearerToken) {
        if (req != null && bearerToken != null && !bearerToken.isEmpty()
                && (contains(req.trigger(), bearerToken) || contains(req.action(), bearerToken)
                || contains(req.why(), bearerToken) || contains(req.quote(), bearerToken))) {
            log.info("instinct observe refused: secret_detected (own token)");
            return ObserveResult.refused("secret_detected");
        }
        return observe(principal, req);
    }

    /** The stored instincts nearest to a trigger text, whatever their scope or state. */
    public List<NearbyItem> nearby(String text) {
        List<Float> vector = embeddingClient.encodeDocument(text);
        return repository.nearest(vector, embeddingClient.dimension(), properties.getNearbyLimit());
    }

    /**
     * The length of every bearer value the instance issues: 32 random bytes, base64url encoded without
     * padding (API tokens from {@code DbTokenService} and {@code hivemem-token}; OAuth access and refresh
     * tokens and authorization codes).
     */
    private static final int ISSUED_TOKEN_LENGTH = 43;

    /**
     * Whether any text holds a credential of this instance, revoked or expired ones included: every
     * window of the issued length inside a run of base64url characters is hashed like the
     * authentication does (hex SHA-256 for {@code api_tokens}, base64url SHA-256 for the OAuth tables)
     * and looked up with one query per table, so neighbouring characters do not hide a token. The
     * texts are length-capped before this runs, which bounds the number of windows. Without a run of
     * the issued length nothing is looked up. Nothing of the texts is logged.
     */
    private boolean containsInstanceToken(String... texts) {
        Set<String> apiHashes = new java.util.LinkedHashSet<>();
        Set<String> oauthHashes = new java.util.LinkedHashSet<>();
        for (String text : texts) {
            if (text == null) {
                continue;
            }
            Matcher m = TOKEN_RUN.matcher(text);
            while (m.find()) {
                String run = m.group();
                for (int i = 0; i + ISSUED_TOKEN_LENGTH <= run.length(); i++) {
                    String window = run.substring(i, i + ISSUED_TOKEN_LENGTH);
                    apiHashes.add(sha256Hex(window));
                    oauthHashes.add(TokenHasher.sha256(window));
                }
            }
        }
        return !apiHashes.isEmpty()
                && (repository.anyApiTokenHash(apiHashes) || repository.anyOauthTokenHash(oauthHashes));
    }

    private static final Pattern TOKEN_RUN = Pattern.compile("[A-Za-z0-9_-]{" + ISSUED_TOKEN_LENGTH + ",}");

    /** The hash {@code api_tokens.token_hash} stores: SHA-256 as lower-case hex. */
    private static String sha256Hex(String value) {
        try {
            return java.util.HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256")
                    .digest(value.getBytes(java.nio.charset.StandardCharsets.UTF_8)));
        } catch (java.security.NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 not available", e);
        }
    }

    private static boolean contains(String text, String token) {
        return text != null && text.contains(token);
    }

    /** Without the token check; for {@link #restore} and for tests of the storage logic in this package. */
    ObserveResult observe(AuthPrincipal principal, ObserveRequest req) {
        // Set.of(...).contains(null) throws, and a body without "kind" deserialises to null.
        if (req == null || req.kind() == null || !KINDS.contains(req.kind())) {
            return ObserveResult.refused("invalid");
        }
        boolean doubt = "doubt".equals(req.kind());
        String source = req.source() == null || req.source().isBlank() ? "user_rule" : req.source();
        String relation = req.relation() == null ? "new" : req.relation();
        if (!isValid(req, doubt, relation, source)) {
            log.info("instinct observe refused: invalid (trigger={} action={} why={} quote={})",
                    len(req.trigger()), len(req.action()), len(req.why()), len(req.quote()));
            return ObserveResult.refused("invalid");
        }
        if (SecretPatterns.containsSecret(req.trigger()) || SecretPatterns.containsSecret(req.action())
                || SecretPatterns.containsSecret(req.why()) || SecretPatterns.containsSecret(req.quote())) {
            log.info("instinct observe refused: secret_detected");
            return ObserveResult.refused("secret_detected");
        }
        if (containsInstanceToken(req.trigger(), req.action(), req.why(), req.quote())) {
            log.info("instinct observe refused: secret_detected (instance token)");
            return ObserveResult.refused("secret_detected");
        }

        OffsetDateTime now = OffsetDateTime.now();
        // The one-time import of rules already written down is run by hand with an admin token (the
        // controller refuses it to every other role); it may create more than the day's cap and does
        // not count toward it. Every other source stays capped.
        boolean capExempt = principal.role() == AuthRole.ADMIN && SOURCE_IMPORT.equals(source);
        Observation obs = new Observation(req, relation, source, clamp(req.observedAt(), now), now,
                principal.name(), capExempt);

        // Embed before taking the instance-wide lock: the call is a network call. A failure
        // propagates and nothing is stored. Only a statement that may create an instinct needs it.
        boolean mayCreate = !doubt && !"same".equals(relation);
        // A re-sent import changes nothing and needs no vector: an embedding outage must not fail it.
        // The check inside the transaction stays authoritative.
        if (mayCreate && SOURCE_IMPORT.equals(source) && repository.findSupportBySession(req.sessionId()).isPresent()) {
            mayCreate = false;
        }
        Float[] vector = mayCreate ? embeddingClient.encodeDocument(req.trigger()).toArray(Float[]::new) : null;

        return repository.inTransaction(() -> {
            repository.advisoryLock();
            return doubt ? observeDoubt(obs) : observeSupport(obs, vector);
        });
    }

    public InstinctState state(UUID id) {
        return state(id, OffsetDateTime.now());
    }

    // ---- the MCP tools: look at the rules and adjust one ----

    private static final int EVIDENCE_SHOWN = 5;
    private static final int MAX_LIST = 200;
    private static final int DEFAULT_LIST = 50;
    private static final Set<String> STATUSES = Set.of("on", "off", "retired", "all");

    /** An instinct's standing together with the time of its newest support row. */
    private record Standing(InstinctState state, OffsetDateTime newestSupportAt) {
    }

    /**
     * The instincts in scope of {@code projectKey} (all without one) whose standing matches
     * {@code status}, strongest first and then newest support first, at most {@code limit} (default 50,
     * clamped to 200).
     *
     * @throws IllegalArgumentException for an unknown status
     */
    public List<InstinctView> list(String status, String projectKey, Integer limit) {
        String wanted = status == null ? "on" : status;
        if (!STATUSES.contains(wanted)) {
            throw new IllegalArgumentException("Invalid status. Must be one of: on, off, retired, all");
        }
        int max = limit == null ? DEFAULT_LIST : Math.min(Math.max(limit, 1), MAX_LIST);
        OffsetDateTime now = OffsetDateTime.now();
        Comparator<Standing> order = Comparator.comparingInt((Standing s) -> s.state().strength()).reversed()
                .thenComparing(Comparator.comparing(Standing::newestSupportAt,
                        Comparator.nullsLast(Comparator.<OffsetDateTime>naturalOrder().reversed())))
                .thenComparing(s -> s.state().instinct().id());
        Boolean retired = "retired".equals(wanted) ? Boolean.TRUE : "all".equals(wanted) ? null : Boolean.FALSE;
        return repository.findInScope(projectKey, retired).stream()
                .map(i -> standing(i, now))
                .filter(s -> matches(s.state(), wanted))
                .sorted(order)
                .limit(max)
                .map(s -> view(s.state()))
                .toList();
    }

    private static boolean matches(InstinctState s, String status) {
        return switch (status) {
            case "on" -> s.on();
            case "off" -> s.instinct().retiredAt() == null && !s.on();
            case "retired" -> s.instinct().retiredAt() != null;
            default -> true;
        };
    }

    /**
     * Retires an instinct by hand; one that is already retired by hand stays as it is.
     *
     * @throws NoSuchElementException for an unknown id
     */
    public InstinctView retire(UUID id) {
        state(id);
        repository.inTransaction(() -> {
            repository.advisoryLock();
            repository.retireByHand(id);
            return null;
        });
        log.info("instinct retired by hand id={}", id);
        return view(state(id));
    }

    /**
     * The user restating a rule: a support row of the caller's tool session through the path of a
     * restatement with the marker, which lifts a manual or dormant retirement and a switch-off and
     * lets earlier doubts stop counting.
     *
     * @throws NoSuchElementException for an unknown id
     */
    public InstinctView restore(AuthPrincipal principal, UUID id) {
        state(id);
        ObserveResult result = observe(principal, new ObserveRequest("support", id, "same", null, true,
                OffsetDateTime.now(), "tool:" + principal.name(), null, null, null, null, null, null, null,
                "", null, null));
        if (!result.accepted()) {
            throw new IllegalStateException("restore refused: " + result.reason());
        }
        return view(state(id));
    }

    /**
     * Rewrites the trigger, action, why or scope of an instinct. The stored vector is recomputed when
     * the trigger changes, before the transaction. Text is checked like an observation: length caps
     * and secret patterns.
     *
     * @throws IllegalArgumentException when nothing is given, a text is blank or too long, holds a
     *                                  secret, or the scope cannot be applied
     * @throws NoSuchElementException   for an unknown id
     */
    public InstinctView edit(UUID id, String trigger, String action, String why, String scopeKind) {
        if (trigger == null && action == null && why == null && scopeKind == null) {
            throw new IllegalArgumentException("Nothing to change: give trigger, action, why or scope_kind");
        }
        if (scopeKind != null && !SCOPES.contains(scopeKind)) {
            throw new IllegalArgumentException("Invalid scope_kind. Must be one of: project, global");
        }
        if ((trigger != null && trigger.isBlank()) || (action != null && action.isBlank())) {
            throw new IllegalArgumentException("trigger and action must not be blank");
        }
        if (len(trigger) > MAX_TRIGGER || len(action) > MAX_ACTION || len(why) > MAX_WHY) {
            throw new IllegalArgumentException("Text too long: trigger at most " + MAX_TRIGGER
                    + ", action at most " + MAX_ACTION + ", why at most " + MAX_WHY + " characters");
        }
        if (SecretPatterns.containsSecret(trigger) || SecretPatterns.containsSecret(action)
                || SecretPatterns.containsSecret(why)) {
            log.info("instinct edit refused: secret_detected id={}", id);
            throw new IllegalArgumentException("secret_detected");
        }
        if (containsInstanceToken(trigger, action, why)) {
            log.info("instinct edit refused: secret_detected (instance token) id={}", id);
            throw new IllegalArgumentException("secret_detected");
        }
        Instinct stored = repository.findById(id)
                .orElseThrow(() -> new NoSuchElementException("instinct " + id));
        // Embed before taking the instance-wide lock: the call is a network call.
        boolean retrigger = trigger != null && !trigger.equals(stored.triggerText());
        Float[] vector = retrigger ? embeddingClient.encodeDocument(trigger).toArray(Float[]::new) : null;

        repository.inTransaction(() -> {
            repository.advisoryLock();
            Instinct current = repository.findById(id)
                    .orElseThrow(() -> new NoSuchElementException("instinct " + id));
            if ("project".equals(scopeKind) && blank(current.projectKey())) {
                throw new IllegalArgumentException("scope_kind project needs an instinct with a project key");
            }
            String effectiveScope = scopeKind != null ? scopeKind : current.scopeKind();
            String effectiveKey = "project".equals(effectiveScope) ? current.projectKey() : null;
            Optional<Instinct> twin = repository.findOtherByNormalizedText(id, effectiveScope, effectiveKey,
                    trigger != null ? trigger : current.triggerText(),
                    action != null ? action : current.actionText());
            if (twin.isPresent()) {
                throw new IllegalArgumentException("Another instinct of this scope already has this text: "
                        + twin.get().id());
            }
            repository.updateText(id, trigger, action, why, scopeKind, vector);
            return null;
        });
        log.info("instinct edited id={} trigger={} action={} why={} scope={} reembedded={}", id, len(trigger),
                len(action), len(why), scopeKind, retrigger);
        return view(state(id));
    }

    private InstinctView view(InstinctState s) {
        Instinct i = s.instinct();
        List<InstinctView.Evidence> evidence = repository.newestEvidence(i.id(), EVIDENCE_SHOWN).stream()
                .map(e -> new InstinctView.Evidence(e.kind(), e.observedOn(), e.quote())).toList();
        return new InstinctView(i.id(), i.scopeKind(), i.projectLabel(), i.triggerText(), i.actionText(), i.why(),
                s.strength(), s.supportRows(), repository.countDoubtRows(i.id()), s.on(), i.source(),
                i.retiredReason(), i.supersededBy(), evidence);
    }

    /** A doubt without a replacement rule: one doubt row on the doubted instinct. */
    private ObserveResult observeDoubt(Observation obs) {
        UUID doubted = obs.req().doubtedId();
        if (repository.findById(doubted).isEmpty()) {
            return ObserveResult.refused("invalid");
        }
        writeDoubt(obs, doubted, null);
        InstinctState state = state(doubted, obs.now());
        log.info("instinct doubted id={} countedDoubts={} strength={} on={}", doubted, state.countedDoubts(),
                state.strength(), state.on());
        return accepted(state, false);
    }

    /**
     * A statement of a rule. It may carry the classifier's doubt on another rule ({@code doubted_id})
     * and the judge's verdict on how the statement relates to a stored rule ({@code relation},
     * {@code instinct_id}); both are applied after the support row (see {@link #applyReversal}).
     */
    private ObserveResult observeSupport(Observation obs, Float[] vector) {
        ObserveRequest req = obs.req();
        boolean imported = SOURCE_IMPORT.equals(obs.source());
        // An import source maps to at most one instinct and one support row, for ever: a re-run, or a
        // re-send whose old file time was clamped to another day, changes nothing at all, not even the
        // row's time (a time moved forward would reset the decay and overtake later doubts).
        if (imported) {
            Optional<UUID> before = repository.findSupportBySession(req.sessionId());
            if (before.isPresent()) {
                InstinctState state = state(before.get(), obs.now());
                log.info("instinct import repeated id={} supportRows={}", before.get(), state.supportRows());
                return accepted(state, false);
            }
        }
        // Every instinct the request names must exist before anything is written.
        if (req.doubtedId() != null && repository.findById(req.doubtedId()).isEmpty()) {
            return ObserveResult.refused("invalid");
        }
        boolean namesARule = !"new".equals(obs.relation());
        Optional<Instinct> judged = namesARule ? repository.findById(req.instinctId()) : Optional.empty();
        if (namesARule && judged.isEmpty()) {
            return ObserveResult.refused("invalid");
        }

        String scopeKind = scopeOf(req);
        String projectKey = "project".equals(scopeKind) ? req.projectKey() : null;
        Optional<Instinct> target = "same".equals(obs.relation())
                ? judged
                : repository.findByNormalizedText(scopeKind, projectKey, req.trigger(), req.action());
        UUID id;
        boolean created = false;
        if (target.isPresent()) {
            id = target.get().id();
        } else {
            if (!obs.capExempt()
                    && repository.countCreatedOn(obs.now().toLocalDate()) >= properties.getMaxNewPerDay()) {
                log.info("instinct observe refused: daily_cap");
                return ObserveResult.refused("daily_cap");
            }
            // The vector is the embedding of the trigger alone, never trigger plus action. It is null only
            // when a re-sent import's row vanished after the read outside the lock.
            if (vector == null) {
                vector = embeddingClient.encodeDocument(req.trigger()).toArray(Float[]::new);
            }
            id = repository.insert(scopeKind, projectKey, blankToNull(req.projectLabel()), req.trigger(),
                    req.action(), req.why() == null ? "" : req.why(), obs.source(), blankToNull(req.sourceRef()),
                    vector, obs.createdBy());
            created = true;
        }

        repository.upsertEvidence(id, "support", req.sessionId(), obs.observedAt().toLocalDate(),
                obs.observedAt(), blankToNull(req.machine()), blankToNull(req.projectKey()), quoteOf(req), null,
                obs.createdBy());

        Instinct current = repository.findById(id).orElseThrow();
        // Support from a second project makes a project rule global, an import's as well: the same
        // rule noted in another project's memory is the evidence that it holds beyond one project.
        if ("project".equals(current.scopeKind()) && req.projectKey() != null
                && !req.projectKey().isBlank() && !req.projectKey().equals(current.projectKey())) {
            repository.makeGlobal(id);
        }
        if (imported) {
            // An import is a historical note, not a restatement: apart from the scope above it adds its
            // row (or creates the instinct) and changes nothing, neither off, supersession nor retirement.
            markOffIfBelowThreshold(id, obs.now());
            InstinctState state = state(id, obs.now());
            log.info("instinct imported id={} created={} supportRows={} strength={}", id, created,
                    state.supportRows(), state.strength());
            return accepted(state, created);
        }

        // A statement switches its rule on again; only the marker path lifts a retirement by hand.
        UUID liftedReplacement = current.supersededBy();
        if (req.marker()) {
            repository.restore(id);
        } else {
            repository.clearOff(id);
        }
        markOffIfBelowThreshold(id, obs.now());

        UUID supersededNow = applyReversal(obs, id);
        // Restating a superseded rule keeps it linked to its replacement: the replacement gets one
        // doubt row naming the rule, unless this same request supersedes the replacement instead.
        if (liftedReplacement != null && !liftedReplacement.equals(supersededNow)) {
            writeDoubt(obs, liftedReplacement, id);
        }

        InstinctState state = state(id, obs.now());
        log.info("instinct observed id={} created={} relation={} supportRows={} strength={}", id, created,
                obs.relation(), state.supportRows(), state.strength());
        return accepted(state, created);
    }

    /**
     * The doubt and opposition a statement carries, applied after its support row on
     * {@code supported}:
     * <ul>
     *   <li>classifier doubt on O and judge {@code opposite} of O: O is superseded by the statement;
     *   <li>otherwise a classifier doubt adds a doubt row on O, and a judge {@code opposite} of P adds
     *       a doubt row on P that names the statement's instinct.
     * </ul>
     * No doubt lands on {@code supported} itself: a replacement whose text merged into the rule it
     * opposes is a restatement of that rule.
     *
     * @return the instinct this request superseded, or {@code null}
     */
    private UUID applyReversal(Observation obs, UUID supported) {
        UUID doubted = obs.req().doubtedId();
        UUID judged = obs.req().instinctId();
        boolean opposite = "opposite".equals(obs.relation());
        if (doubted != null && opposite && doubted.equals(judged)) {
            if (doubted.equals(supported)) {
                return null;
            }
            repository.supersede(doubted, supported);
            log.info("instinct superseded id={} by={}", doubted, supported);
            return doubted;
        }
        if (doubted != null && !doubted.equals(supported)) {
            writeDoubt(obs, doubted, null);
        }
        if (opposite && !judged.equals(supported)) {
            writeDoubt(obs, judged, supported);
        }
        return null;
    }

    /**
     * One doubt row on {@code target}, recorded whatever the target's state. It is stamped just after
     * the request's time but keeps the request's calendar day, the day the user spoke.
     */
    private void writeDoubt(Observation obs, UUID target, UUID opposedBy) {
        ObserveRequest req = obs.req();
        repository.upsertEvidence(target, "doubt", req.sessionId(), obs.observedAt().toLocalDate(),
                obs.observedAt().plus(DOUBT_AFTER_SUPPORT), blankToNull(req.machine()),
                blankToNull(req.projectKey()), quoteOf(req), opposedBy, obs.createdBy());
        markOffIfBelowThreshold(target, obs.now());
    }

    /**
     * Records the moment an instinct first falls below the on threshold, after an evidence write or,
     * through {@link InstinctDecaySweep}, by time alone. Call it under the instinct lock.
     *
     * @return whether {@code off_since} was set by this call
     */
    boolean markOffIfBelowThreshold(UUID id, OffsetDateTime now) {
        InstinctState state = state(id, now);
        if (!InstinctStrength.isOn(state.strength(), properties) && state.instinct().offSince() == null) {
            repository.setOffSince(id, now);
            log.info("instinct switched off id={} strength={}", id, state.strength());
            return true;
        }
        return false;
    }

    private InstinctState state(UUID id, OffsetDateTime now) {
        Instinct instinct = repository.findById(id)
                .orElseThrow(() -> new NoSuchElementException("instinct " + id));
        return standing(instinct, now).state();
    }

    private Standing standing(Instinct instinct, OffsetDateTime now) {
        InstinctRepository.Counts c = repository.counts(instinct.id(), now, properties.getDoubtLapseDays());
        OffsetDateTime reference = c.newestSupportAt();
        if (instinct.lastInjectedAt() != null
                && (reference == null || instinct.lastInjectedAt().isAfter(reference))) {
            reference = instinct.lastInjectedAt();
        }
        long weeks = reference == null ? 0 : Math.max(0, ChronoUnit.WEEKS.between(reference, now));
        int strength = InstinctStrength.compute(c.supportRows(), c.countedDoubts(), weeks, properties);
        boolean on = InstinctStrength.isOn(strength, properties) && instinct.offSince() == null
                && instinct.supersededBy() == null && instinct.retiredAt() == null;
        return new Standing(new InstinctState(instinct, c.supportRows(), c.countedDoubts(), strength, on),
                c.newestSupportAt());
    }

    private static ObserveResult accepted(InstinctState state, boolean created) {
        return new ObserveResult(true, null, state.instinct().id(), created, state.supportRows(), state.strength(),
                state.on(), state.instinct().scopeKind());
    }

    private boolean isValid(ObserveRequest req, boolean doubt, String relation, String source) {
        if (!RELATIONS.contains(relation) || !SOURCES.contains(source)) {
            return false;
        }
        if (req.scope() != null && !SCOPES.contains(req.scope())) {
            return false;
        }
        if (req.sessionId() == null || req.sessionId().isBlank()) {
            return false;
        }
        // The import namespace is reserved for imports, so the import's lookup of an earlier row by
        // session id can only ever meet rows that an import wrote.
        if (SOURCE_IMPORT.equals(source) != req.sessionId().startsWith(IMPORT_SESSION_PREFIX)) {
            return false;
        }
        // The import namespace carries support rows only.
        if (doubt && SOURCE_IMPORT.equals(source)) {
            return false;
        }
        if (doubt) {
            if (req.doubtedId() == null) {
                return false;
            }
        } else {
            // same and opposite name the stored rule the judge compared the statement with.
            if (!"new".equals(relation) && req.instinctId() == null) {
                return false;
            }
            if (!"same".equals(relation) && (blank(req.trigger()) || blank(req.action()))) {
                return false;
            }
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

    private static String quoteOf(ObserveRequest req) {
        return req.quote() == null ? "" : req.quote();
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

    /** The length in code points, as the client and the database count it; 0 for null. */
    static int len(String s) {
        return s == null ? 0 : s.codePointCount(0, s.length());
    }

    private static String blankToNull(String s) {
        return blank(s) ? null : s;
    }
}
