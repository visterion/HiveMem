package com.hivemem.instinct;

import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.function.Supplier;
import org.jooq.DSLContext;
import org.jooq.Record;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Repository;

/** Plain-SQL access to instincts and their evidence. */
@Repository
@ConditionalOnProperty(name = "hivemem.instincts.enabled", havingValue = "true")
public class InstinctRepository {

    /** Evidence counts of one instinct, as inputs of the strength function. */
    public record Counts(int supportRows, int countedDoubts, OffsetDateTime newestSupportAt) {
    }

    private static final String INSTINCT_COLUMNS = """
            id, scope_kind, project_key, project_label, trigger_text, action_text, why, source,
            source_ref, created_at, last_injected_at, announced_at, off_since, superseded_by,
            retired_at, retired_reason, created_by""";

    private final DSLContext dsl;

    public InstinctRepository(DSLContext dsl) {
        this.dsl = dsl;
    }

    public <T> T inTransaction(Supplier<T> work) {
        return dsl.transactionResult(configuration -> work.get());
    }

    /** Serialises every observe call of the instance until the transaction ends. */
    public void advisoryLock() {
        dsl.execute("SELECT pg_advisory_xact_lock(hashtext('instincts'))");
    }

    /** Trim, collapse whitespace, lower-case: the form two rule texts are compared in. */
    public static String normalise(String text) {
        return text == null ? "" : text.trim().replaceAll("\\s+", " ").toLowerCase(Locale.ROOT);
    }

    public Optional<Instinct> findById(UUID id) {
        Record r = dsl.fetchOne("SELECT " + INSTINCT_COLUMNS + " FROM instincts WHERE id = ?", id);
        return Optional.ofNullable(r).map(InstinctRepository::map);
    }

    /**
     * An instinct of the same scope (both global, or both project-scoped with the same project
     * key) whose normalised trigger and action are identical to the given ones.
     */
    public Optional<Instinct> findByNormalizedText(String scopeKind, String projectKey, String trigger,
                                                   String action) {
        String scopeCondition = "global".equals(scopeKind)
                ? "scope_kind = 'global'"
                : "scope_kind = 'project' AND project_key = ?";
        String sql = "SELECT " + INSTINCT_COLUMNS + " FROM instincts WHERE " + scopeCondition + """

                AND lower(btrim(regexp_replace(trigger_text, '\\s+', ' ', 'g'))) = ?
                AND lower(btrim(regexp_replace(action_text, '\\s+', ' ', 'g'))) = ?
                ORDER BY created_at, id LIMIT 1""";
        Record r = "global".equals(scopeKind)
                ? dsl.fetchOne(sql, normalise(trigger), normalise(action))
                : dsl.fetchOne(sql, projectKey, normalise(trigger), normalise(action));
        return Optional.ofNullable(r).map(InstinctRepository::map);
    }

    public UUID insert(String scopeKind, String projectKey, String projectLabel, String trigger,
                       String action, String why, String source, String sourceRef, Float[] embedding,
                       String createdBy) {
        Record r = dsl.fetchOne("""
                INSERT INTO instincts (scope_kind, project_key, project_label, trigger_text, action_text,
                                       why, source, source_ref, embedding, created_by)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?::vector, ?)
                RETURNING id
                """, scopeKind, projectKey, projectLabel, trigger, action, why, source, sourceRef,
                embedding, createdBy);
        return r.get("id", UUID.class);
    }

    /**
     * One row per instinct, kind, session and day; the newest statement wins, whatever the arrival
     * order. {@code opposedBy} names the instinct a doubt row was opposed by; a merge never drops
     * such a link, so a later plain doubt on the same session and day keeps it.
     */
    public void upsertEvidence(UUID instinctId, String kind, String sessionId, LocalDate observedOn,
                               OffsetDateTime observedAt, String machine, String projectKey, String quote,
                               UUID opposedBy, String createdBy) {
        dsl.execute("""
                INSERT INTO instinct_evidence (instinct_id, kind, session_id, observed_on, observed_at,
                                               machine, project_key, quote, opposed_by, created_by)
                VALUES (?, ?, ?, ?::date, ?::timestamptz, ?, ?, ?, ?, ?)
                ON CONFLICT (instinct_id, kind, session_id, observed_on)
                DO UPDATE SET
                    observed_at = GREATEST(instinct_evidence.observed_at, EXCLUDED.observed_at),
                    quote = CASE WHEN EXCLUDED.observed_at >= instinct_evidence.observed_at
                                 THEN EXCLUDED.quote ELSE instinct_evidence.quote END,
                    opposed_by = CASE WHEN EXCLUDED.observed_at >= instinct_evidence.observed_at
                                      THEN COALESCE(EXCLUDED.opposed_by, instinct_evidence.opposed_by)
                                      ELSE COALESCE(instinct_evidence.opposed_by, EXCLUDED.opposed_by) END
                """, instinctId, kind, sessionId, observedOn, observedAt, machine, projectKey, quote,
                opposedBy, createdBy);
    }

    /** The instinct that already holds a support row of this session, if any (the oldest such row). */
    public Optional<UUID> findSupportBySession(String sessionId) {
        return dsl.fetchOptional("""
                SELECT instinct_id FROM instinct_evidence
                WHERE kind = 'support' AND session_id = ?
                ORDER BY observed_at LIMIT 1
                """, sessionId).map(r -> r.get("instinct_id", UUID.class));
    }

    /**
     * Refreshes the support rows of a session on an instinct by the newest-wins rule of
     * {@link #upsertEvidence}: observed_at only moves forward, the quote follows the newer time.
     * observed_on is never changed and no row is added.
     */
    public void refreshSupport(UUID instinctId, String sessionId, OffsetDateTime observedAt, String quote) {
        dsl.execute("""
                UPDATE instinct_evidence
                SET quote = CASE WHEN ?::timestamptz >= observed_at THEN ? ELSE quote END,
                    observed_at = GREATEST(observed_at, ?::timestamptz)
                WHERE instinct_id = ? AND kind = 'support' AND session_id = ?
                """, observedAt, quote, observedAt, instinctId, sessionId);
    }

    /**
     * Support rows, newest support time, and the doubts that count: those newer than the newest
     * support row and, while the instinct has not been switched off, not older than the lapse.
     */
    public Counts counts(UUID instinctId, OffsetDateTime now, int lapseDays) {
        Record r = dsl.fetchOne("""
                SELECT
                  (SELECT count(*) FROM instinct_evidence e
                    WHERE e.instinct_id = i.id AND e.kind = 'support') AS support_rows,
                  (SELECT max(e.observed_at) FROM instinct_evidence e
                    WHERE e.instinct_id = i.id AND e.kind = 'support') AS newest_support,
                  (SELECT count(*) FROM instinct_evidence d
                    WHERE d.instinct_id = i.id AND d.kind = 'doubt'
                      AND d.observed_at > COALESCE((SELECT max(s.observed_at) FROM instinct_evidence s
                                                     WHERE s.instinct_id = i.id AND s.kind = 'support'),
                                                   '-infinity'::timestamptz)
                      AND (i.off_since IS NOT NULL
                           OR d.observed_at >= ?::timestamptz - make_interval(days => ?))) AS doubts
                FROM instincts i WHERE i.id = ?
                """, now, lapseDays, instinctId);
        if (r == null) {
            return new Counts(0, 0, null);
        }
        return new Counts(r.get("support_rows", Integer.class), r.get("doubts", Integer.class),
                r.get("newest_support", OffsetDateTime.class));
    }

    /** Instincts created on the given calendar day of the server's time zone. */
    public int countCreatedOn(LocalDate day) {
        ZoneId zone = ZoneId.systemDefault();
        OffsetDateTime from = day.atStartOfDay(zone).toOffsetDateTime();
        OffsetDateTime to = day.plusDays(1).atStartOfDay(zone).toOffsetDateTime();
        Record r = dsl.fetchOne("""
                SELECT count(*) AS n FROM instincts WHERE created_at >= ?::timestamptz AND created_at < ?::timestamptz
                """, from, to);
        return r.get("n", Integer.class);
    }

    public void setOffSince(UUID id, OffsetDateTime at) {
        dsl.execute("UPDATE instincts SET off_since = ?::timestamptz WHERE id = ? AND off_since IS NULL", at, id);
    }

    /**
     * Brings an instinct back after a new support row: clears off_since and supersession, and lifts
     * a retirement made by the sweep. A retirement made by hand stays.
     */
    public void clearOff(UUID id) {
        dsl.execute("""
                UPDATE instincts
                SET off_since = NULL,
                    superseded_by = NULL,
                    superseded_announced_at = NULL,
                    retired_at = CASE WHEN retired_reason = 'dormant' THEN NULL ELSE retired_at END,
                    retired_reason = CASE WHEN retired_reason = 'dormant' THEN NULL ELSE retired_reason END
                WHERE id = ?
                  AND (off_since IS NOT NULL OR superseded_by IS NOT NULL OR retired_reason = 'dormant')
                """, id);
    }

    /**
     * Brings an instinct back whatever switched it off, a retirement made by hand included: the
     * marker path of a support row.
     */
    public void restore(UUID id) {
        dsl.execute("""
                UPDATE instincts
                SET off_since = NULL,
                    superseded_by = NULL,
                    superseded_announced_at = NULL,
                    retired_at = NULL,
                    retired_reason = NULL
                WHERE id = ?
                  AND (off_since IS NOT NULL OR superseded_by IS NOT NULL OR retired_at IS NOT NULL)
                """, id);
    }

    /** Marks {@code oldId} as replaced by {@code newId}; a new replacement is announced afresh. */
    public void supersede(UUID oldId, UUID newId) {
        dsl.execute("""
                UPDATE instincts SET superseded_by = ?, superseded_announced_at = NULL
                WHERE id = ? AND superseded_by IS DISTINCT FROM ?
                """, newId, oldId, newId);
    }

    /** Retires an instinct now with the given reason ({@code manual} or {@code dormant}). */
    public void retire(UUID id, String reason) {
        dsl.execute("UPDATE instincts SET retired_at = now(), retired_reason = ? WHERE id = ?", reason, id);
    }

    /**
     * Retires an instinct by hand: sets the reason {@code manual}, at the current time. An instinct already retired by hand is left as it is.
     */
    public void retireByHand(UUID id) {
        dsl.execute("""
                UPDATE instincts SET retired_at = now(), retired_reason = 'manual'
                WHERE id = ? AND (retired_at IS NULL OR retired_reason IS DISTINCT FROM 'manual')
                """, id);
    }

    /**
     * Every instinct that is global or, with a {@code projectKey}, carries that key; all of them
     * without one. Unordered: the caller ranks them by computed strength.
     */
    public List<Instinct> findInScope(String projectKey, Boolean retired) {
        List<String> conditions = new ArrayList<>();
        List<Object> params = new ArrayList<>();
        if (retired != null) {
            conditions.add(retired ? "retired_at IS NOT NULL" : "retired_at IS NULL");
        }
        if (projectKey != null && !projectKey.isBlank()) {
            conditions.add("(scope_kind = 'global' OR (scope_kind = 'project' AND project_key = ?))");
            params.add(projectKey);
        }
        String where = conditions.isEmpty() ? "" : " WHERE " + String.join(" AND ", conditions);
        return dsl.fetch("SELECT " + INSTINCT_COLUMNS + " FROM instincts" + where, params.toArray())
                .map(InstinctRepository::map);
    }

    /**
     * Another instinct (not {@code excludeId}) of the same scope whose normalised trigger and action
     * equal the given ones.
     */
    public Optional<Instinct> findOtherByNormalizedText(UUID excludeId, String scopeKind, String projectKey,
                                                        String trigger, String action) {
        boolean global = "global".equals(scopeKind);
        String sql = "SELECT " + INSTINCT_COLUMNS + " FROM instincts WHERE id <> ? AND "
                + (global ? "scope_kind = 'global'" : "scope_kind = 'project' AND project_key = ?") + """

                AND lower(btrim(regexp_replace(trigger_text, '\\s+', ' ', 'g'))) = ?
                AND lower(btrim(regexp_replace(action_text, '\\s+', ' ', 'g'))) = ?
                ORDER BY created_at, id LIMIT 1""";
        Record r = global
                ? dsl.fetchOne(sql, excludeId, normalise(trigger), normalise(action))
                : dsl.fetchOne(sql, excludeId, projectKey, normalise(trigger), normalise(action));
        return Optional.ofNullable(r).map(InstinctRepository::map);
    }

    /** Whether any of the given hex SHA-256 hashes is the hash of a token in {@code api_tokens}. */
    public boolean anyApiTokenHash(Collection<String> hashes) {
        return dsl.fetchOne("SELECT EXISTS (SELECT 1 FROM api_tokens WHERE token_hash = ANY(?::text[])) AS found",
                (Object) hashes.toArray(String[]::new)).get("found", Boolean.class);
    }

    /** Whether any hash (base64url SHA-256) is that of a stored OAuth token or authorization code. */
    public boolean anyOauthTokenHash(Collection<String> hashes) {
        return dsl.fetchOne("""
                SELECT EXISTS (SELECT 1 FROM oauth_tokens WHERE token_hash = ANY(?::text[]))
                    OR EXISTS (SELECT 1 FROM oauth_authorization_codes WHERE code_hash = ANY(?::text[])) AS found
                """, (Object) hashes.toArray(String[]::new), (Object) hashes.toArray(String[]::new))
                .get("found", Boolean.class);
    }

    /** One row of the evidence of an instinct, as shown to a reader. */
    public record EvidenceRow(String kind, LocalDate observedOn, String quote) {
    }

    /** The {@code limit} newest evidence rows of an instinct, newest first. */
    public List<EvidenceRow> newestEvidence(UUID instinctId, int limit) {
        return dsl.fetch("""
                SELECT kind, observed_on, quote FROM instinct_evidence WHERE instinct_id = ?
                ORDER BY observed_at DESC, created_at DESC, id LIMIT ?
                """, instinctId, limit).map(r -> new EvidenceRow(r.get("kind", String.class),
                r.get("observed_on", LocalDate.class), r.get("quote", String.class)));
    }

    /** The number of doubt rows of an instinct, counted or not. */
    public int countDoubtRows(UUID instinctId) {
        return dsl.fetchOne("SELECT count(*) AS n FROM instinct_evidence WHERE instinct_id = ? AND kind = 'doubt'",
                instinctId).get("n", Integer.class);
    }

    /**
     * Rewrites the given texts of an instinct; a null text is left as it is. A non-null
     * {@code embedding} replaces the stored vector; {@code scopeKind} moves the instinct between
     * project and global scope.
     */
    public void updateText(UUID id, String trigger, String action, String why, String scopeKind,
                           Float[] embedding) {
        List<String> sets = new ArrayList<>();
        List<Object> params = new ArrayList<>();
        if (trigger != null) {
            sets.add("trigger_text = ?");
            params.add(trigger);
        }
        if (action != null) {
            sets.add("action_text = ?");
            params.add(action);
        }
        if (why != null) {
            sets.add("why = ?");
            params.add(why);
        }
        if (scopeKind != null) {
            sets.add("scope_kind = ?");
            params.add(scopeKind);
        }
        if (embedding != null) {
            sets.add("embedding = ?::vector");
            params.add(embedding);
        }
        if (sets.isEmpty()) {
            return;
        }
        params.add(id);
        dsl.execute("UPDATE instincts SET " + String.join(", ", sets) + " WHERE id = ?", params.toArray());
    }

    /** Instincts not retired, not superseded and without {@code off_since}: those the sweep may mark off. */
    public List<UUID> findSwitchOffCandidates() {
        return dsl.fetch("""
                SELECT id FROM instincts
                WHERE retired_at IS NULL AND superseded_by IS NULL AND off_since IS NULL
                ORDER BY created_at, id
                """).getValues("id", UUID.class);
    }

    /**
     * Retires as dormant every instinct switched off more than {@code days} days before {@code now}
     * and not retired yet.
     *
     * @return the ids of the instincts retired by this call
     */
    public List<UUID> retireDormant(OffsetDateTime now, int days) {
        return dsl.fetch("""
                UPDATE instincts SET retired_at = ?::timestamptz, retired_reason = 'dormant'
                WHERE off_since < ?::timestamptz - make_interval(days => ?) AND retired_at IS NULL
                RETURNING id
                """, now, now, days).getValues("id", UUID.class);
    }

    /**
     * The instincts whose stored vector is closest to {@code vector} by cosine similarity, highest
     * first, from the whole instance and in every state. Rows without a vector, or with a vector of
     * another dimension than {@code dimension}, are left out.
     */
    public List<NearbyItem> nearest(List<Float> vector, int dimension, int limit) {
        if (dimension <= 0) {
            throw new IllegalArgumentException("dimension must be positive, got " + dimension);
        }
        Float[] query = vector.toArray(Float[]::new);
        // The filter keeps rows of another dimension out of the cast and the distance operator.
        String vectorExpr = "(embedding::vector(" + dimension + "))";
        String sql = "SELECT id, trigger_text, action_text, scope_kind, project_label, "
                + "(1 - (" + vectorExpr + " <=> ?::vector))::float8 AS similarity "
                + "FROM instincts WHERE embedding IS NOT NULL AND vector_dims(embedding) = " + dimension
                + " ORDER BY " + vectorExpr + " <=> ?::vector, created_at, id LIMIT ?";
        return dsl.fetch(sql, query, query, limit).map(r -> new NearbyItem(
                r.get("id", UUID.class),
                r.get("trigger_text", String.class),
                r.get("action_text", String.class),
                r.get("scope_kind", String.class),
                r.get("project_label", String.class),
                r.get("similarity", Double.class)));
    }

    /** One instinct with its cosine similarity to a prompt vector. */
    public record Match(Instinct instinct, double similarity) {
    }

    /** Candidates at or above the similarity floor, highest first, and the best one below it. */
    public record Matches(List<Match> passing, Match nearMiss) {
    }

    /** One kind of notice to show the user once. */
    public enum NoticeKind { LEARNED, SCALED_DOWN, REPLACED }

    /** The data of one claimed notice; {@code replacementAction} is set for {@code REPLACED} only. */
    public record Notice(NoticeKind kind, String quote, String trigger, String action, String replacementAction,
                         String source, String sourceRef) {
    }

    /** One instinct with the time of its newest support row (null without one). */
    public record Candidate(Instinct instinct, OffsetDateTime newestSupportAt) {
    }

    private static final String ACTIVE = "off_since IS NULL AND superseded_by IS NULL AND retired_at IS NULL";

    /**
     * The instincts in scope that are not marked off, superseded or retired, whose stored vector has
     * the given dimension, by cosine similarity to {@code vector}: at most {@code limit} at or above
     * {@code minSimilarity}, highest first, and the best one below it as the near miss.
     *
     * @param projectKey the request's project key; null for none
     * @param cwdLabel   the last path component of the request's directory, used only without a key
     */
    public Matches matchOn(List<Float> vector, int dimension, String projectKey, String cwdLabel,
                           double minSimilarity, int limit) {
        if (dimension <= 0) {
            throw new IllegalArgumentException("dimension must be positive, got " + dimension);
        }
        List<Object> params = new ArrayList<>();
        params.add(vector.toArray(Float[]::new));
        String scope = scopeCondition("", projectKey, cwdLabel, params);
        params.add(minSimilarity);
        params.add(limit);
        params.add(minSimilarity);
        // The dimension filter keeps rows of another dimension out of the cast and the distance
        // operator; MATERIALIZED keeps the outer similarity filters from being pushed below it.
        String vectorExpr = "(embedding::vector(" + dimension + "))";
        String sql = "WITH scored AS MATERIALIZED (SELECT " + INSTINCT_COLUMNS + ", "
                + "(1 - (" + vectorExpr + " <=> ?::vector))::float8 AS similarity FROM instincts "
                + "WHERE embedding IS NOT NULL AND vector_dims(embedding) = " + dimension
                + " AND " + ACTIVE + " AND " + scope + ") "
                + "(SELECT * FROM scored WHERE similarity >= ? ORDER BY similarity DESC, created_at, id LIMIT ?) "
                + "UNION ALL "
                + "(SELECT * FROM scored WHERE similarity < ? ORDER BY similarity DESC, created_at, id LIMIT 1)";
        List<Match> rows = dsl.fetch(sql, params.toArray()).map(r ->
                new Match(map(r), r.get("similarity", Double.class)));
        List<Match> passing = rows.stream()
                .filter(m -> m.similarity() >= minSimilarity)
                .sorted(Comparator.comparingDouble(Match::similarity).reversed())
                .toList();
        Match nearMiss = rows.stream().filter(m -> m.similarity() < minSimilarity).findFirst().orElse(null);
        return new Matches(passing, nearMiss);
    }

    /**
     * The instincts in scope that are not marked off, superseded or retired, with their newest support
     * time: project-scoped first, then newest support first, at most {@code limit}. The caller ranks
     * them by computed strength. Same scope rule as {@link #matchOn}.
     */
    public List<Candidate> strongestOn(String projectKey, String cwdLabel, int limit) {
        List<Object> params = new ArrayList<>();
        String scope = scopeCondition("", projectKey, cwdLabel, params);
        params.add(limit);
        String sql = "SELECT " + INSTINCT_COLUMNS + ", (SELECT max(e.observed_at) FROM instinct_evidence e "
                + "WHERE e.instinct_id = instincts.id AND e.kind = 'support') AS newest_support "
                + "FROM instincts WHERE " + ACTIVE + " AND " + scope
                + " ORDER BY (scope_kind = 'project') DESC, newest_support DESC NULLS LAST, created_at DESC, id"
                + " LIMIT ?";
        return dsl.fetch(sql, params.toArray()).map(r ->
                new Candidate(map(r), r.get("newest_support", OffsetDateTime.class)));
    }

    /**
     * For each of {@code ids}, the instincts linked to it as opposites (an evidence row of one names
     * the other in {@code opposed_by}, either way round) that were stated later: whose newest support
     * row is newer (ties broken by id). Only linked instincts that are in scope and not marked off,
     * superseded or retired are returned; whether they are on by strength is the caller's check.
     */
    public Map<UUID, List<UUID>> newerOpponents(Collection<UUID> ids, String projectKey, String cwdLabel) {
        if (ids.isEmpty()) {
            return Map.of();
        }
        UUID[] idArray = ids.toArray(UUID[]::new);
        List<Object> params = new ArrayList<>(List.of(idArray, idArray));
        String scope = scopeCondition("o.", projectKey, cwdLabel, params);
        String sql = """
                WITH links AS (
                    SELECT e.instinct_id AS candidate, e.opposed_by AS opponent FROM instinct_evidence e
                     WHERE e.instinct_id = ANY(?::uuid[]) AND e.opposed_by IS NOT NULL
                    UNION
                    SELECT e.opposed_by, e.instinct_id FROM instinct_evidence e
                     WHERE e.opposed_by = ANY(?::uuid[])
                ),
                newest AS (
                    SELECT i.id, COALESCE(max(s.observed_at), '-infinity'::timestamptz) AS at
                    FROM instincts i
                    LEFT JOIN instinct_evidence s ON s.instinct_id = i.id AND s.kind = 'support'
                    WHERE i.id IN (SELECT candidate FROM links UNION SELECT opponent FROM links)
                    GROUP BY i.id
                )
                SELECT l.candidate, l.opponent
                FROM links l
                JOIN instincts o ON o.id = l.opponent
                JOIN newest n_cand ON n_cand.id = l.candidate
                JOIN newest n_opp ON n_opp.id = l.opponent
                WHERE l.candidate <> l.opponent
                  AND o.off_since IS NULL AND o.superseded_by IS NULL AND o.retired_at IS NULL
                  AND (n_opp.at > n_cand.at OR (n_opp.at = n_cand.at AND o.id > l.candidate))
                  AND\s""" + scope;
        Map<UUID, List<UUID>> result = new HashMap<>();
        dsl.fetch(sql, params.toArray()).forEach(r -> result
                .computeIfAbsent(r.get("candidate", UUID.class), k -> new ArrayList<>())
                .add(r.get("opponent", UUID.class)));
        return result;
    }

    /** Marks the given instincts as injected now. */
    public void markInjected(Collection<UUID> ids) {
        if (ids.isEmpty()) {
            return;
        }
        dsl.execute("UPDATE instincts SET last_injected_at = now() WHERE id = ANY(?::uuid[])",
                (Object) ids.toArray(UUID[]::new));
    }

    /**
     * Claims at most {@code limit} pending notices, oldest first within each kind, in the order
     * learned, scaled down, replaced: each is marked announced in the same statement that returns it,
     * so two concurrent callers never both receive one ({@code FOR UPDATE SKIP LOCKED} lets the second
     * take others instead of waiting, and the marker is checked again on update). The pick is a
     * materialized CTE so that it runs once; an {@code IN (subquery)} would be re-run per row and skip
     * the rows this statement already took. Imported instincts are marked announced without a notice,
     * in the same pattern, so that a locked row is skipped instead of waited for. Only the kinds
     * {@code pending} names are claimed.
     */
    /** Which kinds of notice are waiting. */
    public record PendingNotices(boolean imports, boolean learned, boolean doubts, boolean replaced) {
        public boolean any() {
            return imports || learned || doubts || replaced;
        }
    }

    /**
     * One read that tells which kinds of notice are waiting, so that a hook answer with nothing to
     * announce runs no claim statement.
     */
    public PendingNotices pendingNotices() {
        Record r = dsl.fetchOne("""
                SELECT EXISTS (SELECT 1 FROM instincts WHERE announced_at IS NULL AND source = 'import') AS imports,
                       EXISTS (SELECT 1 FROM instincts WHERE announced_at IS NULL AND source <> 'import') AS learned,
                       EXISTS (SELECT 1 FROM instinct_evidence
                                WHERE kind = 'doubt' AND announced_at IS NULL) AS doubts,
                       EXISTS (SELECT 1 FROM instincts
                                WHERE superseded_by IS NOT NULL AND superseded_announced_at IS NULL) AS replaced
                """);
        return new PendingNotices(r.get("imports", Boolean.class), r.get("learned", Boolean.class),
                r.get("doubts", Boolean.class), r.get("replaced", Boolean.class));
    }

    public List<Notice> claimNotices(int limit, PendingNotices pending) {
        if (pending.imports()) {
            dsl.execute("""
                    WITH picked AS MATERIALIZED (
                        SELECT id FROM instincts
                        WHERE announced_at IS NULL AND source = 'import'
                        FOR UPDATE SKIP LOCKED)
                    UPDATE instincts i SET announced_at = now()
                    FROM picked
                    WHERE i.id = picked.id AND i.announced_at IS NULL
                    """);
        }
        List<Notice> notices = new ArrayList<>();
        if (limit > 0 && pending.learned()) {
            notices.addAll(claimLearned(limit));
        }
        if (notices.size() < limit && pending.doubts()) {
            notices.addAll(claimScaledDown(limit - notices.size()));
        }
        if (notices.size() < limit && pending.replaced()) {
            notices.addAll(claimReplaced(limit - notices.size()));
        }
        return notices;
    }

    private List<Notice> claimLearned(int limit) {
        return dsl.fetch("""
                WITH picked AS MATERIALIZED (
                    SELECT id FROM instincts
                    WHERE announced_at IS NULL AND source <> 'import'
                    ORDER BY created_at, id LIMIT ? FOR UPDATE SKIP LOCKED)
                UPDATE instincts i SET announced_at = now()
                FROM picked
                WHERE i.id = picked.id AND i.announced_at IS NULL
                RETURNING i.id, i.created_at AS at, i.trigger_text, i.action_text, i.source, i.source_ref,
                          (SELECT e.quote FROM instinct_evidence e
                            WHERE e.instinct_id = i.id AND e.kind = 'support'
                            ORDER BY e.observed_at, e.created_at, e.id LIMIT 1) AS quote
                """, limit).stream().sorted(OLDEST_FIRST).map(r -> notice(NoticeKind.LEARNED, r, null)).toList();
    }

    private List<Notice> claimScaledDown(int limit) {
        return dsl.fetch("""
                WITH picked AS MATERIALIZED (
                    SELECT id FROM instinct_evidence
                    WHERE kind = 'doubt' AND announced_at IS NULL
                    ORDER BY observed_at, id LIMIT ? FOR UPDATE SKIP LOCKED)
                UPDATE instinct_evidence e SET announced_at = now()
                FROM picked, instincts i
                WHERE e.id = picked.id AND i.id = e.instinct_id AND e.announced_at IS NULL
                RETURNING e.id, e.observed_at AS at, i.trigger_text, i.action_text, i.source, i.source_ref,
                          NULL::text AS quote
                """, limit).stream().sorted(OLDEST_FIRST).map(r -> notice(NoticeKind.SCALED_DOWN, r, null)).toList();
    }

    private List<Notice> claimReplaced(int limit) {
        return dsl.fetch("""
                WITH picked AS MATERIALIZED (
                    SELECT id FROM instincts
                    WHERE superseded_by IS NOT NULL AND superseded_announced_at IS NULL
                    ORDER BY created_at, id LIMIT ? FOR UPDATE SKIP LOCKED)
                UPDATE instincts o SET superseded_announced_at = now()
                FROM picked, instincts n
                WHERE o.id = picked.id AND n.id = o.superseded_by AND o.superseded_announced_at IS NULL
                RETURNING o.id, o.created_at AS at, o.trigger_text, o.action_text, o.source, o.source_ref,
                          NULL::text AS quote, n.action_text AS replacement_action
                """, limit).stream().sorted(OLDEST_FIRST)
                .map(r -> notice(NoticeKind.REPLACED, r, r.get("replacement_action", String.class))).toList();
    }

    /** Claimed rows come back in no defined order; notices are shown oldest first. */
    private static final Comparator<Record> OLDEST_FIRST = Comparator
            .comparing((Record r) -> r.get("at", OffsetDateTime.class).toInstant())
            .thenComparing(r -> r.get("id", UUID.class));

    private static Notice notice(NoticeKind kind, Record r, String replacementAction) {
        return new Notice(kind, r.get("quote", String.class), r.get("trigger_text", String.class),
                r.get("action_text", String.class), replacementAction, r.get("source", String.class),
                r.get("source_ref", String.class));
    }

    /**
     * Records that a client machine was seen now, with its latest counters; without counters the
     * stored ones are kept.
     */
    public void upsertClient(String machine, String countersJson) {
        if (countersJson == null) {
            dsl.execute("""
                    INSERT INTO instinct_clients (machine, last_seen_at) VALUES (?, now())
                    ON CONFLICT (machine) DO UPDATE SET last_seen_at = EXCLUDED.last_seen_at
                    """, machine);
            return;
        }
        dsl.execute("""
                INSERT INTO instinct_clients (machine, last_seen_at, counters) VALUES (?, now(), ?::jsonb)
                ON CONFLICT (machine) DO UPDATE SET last_seen_at = EXCLUDED.last_seen_at,
                                                    counters = EXCLUDED.counters
                """, machine, countersJson);
    }

    /**
     * Global instincts, plus the project-scoped ones of {@code projectKey}; without a key, those whose
     * label equals {@code cwdLabel} ignoring case; with neither, global ones only.
     */
    private static String scopeCondition(String alias, String projectKey, String cwdLabel, List<Object> params) {
        String global = alias + "scope_kind = 'global'";
        if (projectKey != null && !projectKey.isBlank()) {
            params.add(projectKey);
            return "(" + global + " OR (" + alias + "scope_kind = 'project' AND " + alias + "project_key = ?))";
        }
        if (cwdLabel != null && !cwdLabel.isBlank()) {
            params.add(cwdLabel);
            return "(" + global + " OR (" + alias + "scope_kind = 'project' AND lower(" + alias
                    + "project_label) = lower(?)))";
        }
        return global;
    }

    public void makeGlobal(UUID id) {
        dsl.execute("UPDATE instincts SET scope_kind = 'global' WHERE id = ? AND scope_kind <> 'global'", id);
    }

    private static Instinct map(Record r) {
        return new Instinct(
                r.get("id", UUID.class),
                r.get("scope_kind", String.class),
                r.get("project_key", String.class),
                r.get("project_label", String.class),
                r.get("trigger_text", String.class),
                r.get("action_text", String.class),
                r.get("why", String.class),
                r.get("source", String.class),
                r.get("source_ref", String.class),
                r.get("created_at", OffsetDateTime.class),
                r.get("last_injected_at", OffsetDateTime.class),
                r.get("announced_at", OffsetDateTime.class),
                r.get("off_since", OffsetDateTime.class),
                r.get("superseded_by", UUID.class),
                r.get("retired_at", OffsetDateTime.class),
                r.get("retired_reason", String.class),
                r.get("created_by", String.class));
    }
}
