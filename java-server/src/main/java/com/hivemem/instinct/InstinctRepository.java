package com.hivemem.instinct;

import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.util.List;
import java.util.Locale;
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
