package com.hivemem.instinct;

import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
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

    /** One row per instinct, kind, session and day; the newest statement wins, whatever the arrival order. */
    public void upsertEvidence(UUID instinctId, String kind, String sessionId, LocalDate observedOn,
                               OffsetDateTime observedAt, String machine, String projectKey, String quote,
                               String createdBy) {
        dsl.execute("""
                INSERT INTO instinct_evidence (instinct_id, kind, session_id, observed_on, observed_at,
                                               machine, project_key, quote, created_by)
                VALUES (?, ?, ?, ?::date, ?::timestamptz, ?, ?, ?, ?)
                ON CONFLICT (instinct_id, kind, session_id, observed_on)
                DO UPDATE SET
                    observed_at = GREATEST(instinct_evidence.observed_at, EXCLUDED.observed_at),
                    quote = CASE WHEN EXCLUDED.observed_at >= instinct_evidence.observed_at
                                 THEN EXCLUDED.quote ELSE instinct_evidence.quote END
                """, instinctId, kind, sessionId, observedOn, observedAt, machine, projectKey, quote,
                createdBy);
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
