package com.hivemem.write;

import org.jooq.DSLContext;
import org.jooq.Record;
import org.jooq.impl.DSL;
import org.springframework.stereotype.Repository;

import java.time.OffsetDateTime;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeFormatterBuilder;
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

@Repository
public class WriteToolRepository {

    private static final DateTimeFormatter PYTHON_TIMESTAMP_FORMATTER = new DateTimeFormatterBuilder()
            .appendPattern("yyyy-MM-dd HH:mm:ss")
            .optionalStart()
            .appendFraction(java.time.temporal.ChronoField.NANO_OF_SECOND, 0, 6, true)
            .optionalEnd()
            .appendOffset("+HH:MM", "+00:00")
            .toFormatter();

    private final DSLContext dslContext;

    public WriteToolRepository(DSLContext dslContext) {
        this.dslContext = dslContext;
    }

    public Map<String, Object> addFact(
            String subject,
            String predicate,
            String object,
            double confidence,
            UUID sourceId,
            String status,
            String createdBy,
            OffsetDateTime validFrom,
            List<Float> embedding
    ) {
        return addFact(subject, predicate, object, confidence, sourceId, status, createdBy, validFrom, embedding, null);
    }

    /** {@code parentId} links a pending or rejected fact to the version it changes, else null. */
    public Map<String, Object> addFact(
            String subject,
            String predicate,
            String object,
            double confidence,
            UUID sourceId,
            String status,
            String createdBy,
            OffsetDateTime validFrom,
            List<Float> embedding,
            UUID parentId
    ) {
        Float[] embeddingArray = embedding == null ? null : embedding.toArray(Float[]::new);
        // A linked fact can be written in the same transaction as its base. clock_timestamp() keeps
        // it younger, which the lock order and the sync backfill rely on.
        Record row = dslContext.fetchOne("""
                INSERT INTO facts (subject, predicate, "object", confidence, source_id, status, created_by, valid_from,
                                   embedding, parent_id, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, COALESCE(?::timestamptz, now()), ?::vector, ?::uuid,
                        CASE WHEN ?::uuid IS NULL THEN now() ELSE clock_timestamp() END)
                RETURNING id, subject, predicate, "object", status
                """, subject, predicate, object, confidence, sourceId, status, createdBy, validFrom, embeddingArray,
                parentId, parentId);
        return factRow(row);
    }

    public Map<String, Object> addCell(
            String content,
            List<Float> embedding,
            String realm,
            String signal,
            String topic,
            String source,
            List<String> tags,
            Integer importance,
            String summary,
            List<String> keyPoints,
            String insight,
            String actionability,
            String status,
            String createdBy,
            OffsetDateTime validFrom
    ) {
        String[] tagArray = tags == null ? new String[0] : tags.toArray(String[]::new);
        String[] keyPointArray = keyPoints == null ? new String[0] : keyPoints.toArray(String[]::new);
        Float[] embeddingArray = embedding == null ? null : embedding.toArray(Float[]::new);
        Record row = dslContext.fetchOne("""
                INSERT INTO cells (content, embedding, realm, signal, topic, source, tags, importance,
                                     summary, key_points, insight, actionability, status, created_by, valid_from)
                VALUES (?, ?::vector, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?::timestamptz, now()))
                RETURNING id, realm, signal, topic, status
                """,
                content, embeddingArray, realm, signal, topic, source, tagArray, importance,
                summary, keyPointArray, insight, actionability, status, createdBy, validFrom);
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("id", uuidValue(row, "id"));
        result.put("realm", row.get("realm", String.class));
        result.put("signal", row.get("signal", String.class));
        result.put("topic", row.get("topic", String.class));
        result.put("status", row.get("status", String.class));
        return result;
    }

    /**
     * Run {@code work} inside a single database transaction. Used by bulk KG operations that
     * precompute their embeddings BEFORE the transaction opens (so up to ~1000 embedding HTTP
     * calls never hold a pooled connection or row locks) and then apply all mutations atomically.
     */
    public <T> T inTransaction(java.util.function.Supplier<T> work) {
        return dslContext.transactionResult(configuration -> work.get());
    }

    /**
     * Transaction-scoped advisory lock (released automatically at commit/rollback), keyed by an
     * arbitrary string. Serializes check-then-insert sections (cell dedupe, kg_add supersede)
     * against concurrent identical writes — the same pattern {@link #updateBlueprint} uses.
     * Must be called inside a transaction; outside one it is a harmless no-op (the implicit
     * single-statement transaction releases it immediately).
     */
    public void advisoryXactLock(String key) {
        dslContext.execute("SELECT pg_advisory_xact_lock(hashtext(?))", key);
    }

    /**
     * Update derived metadata on the current revision of a cell. Null arguments leave the
     * corresponding column unchanged; {@code addTagsList} entries are unioned into tags.
     * Returns the number of cells touched (0 or 1); open change proposals for the cell get the same
     * change but are not counted.
     */
    public int updateCellMeta(UUID cellId, String documentType, String topic,
            OffsetDateTime validFrom, List<String> addTagsList) {
        int updated = withOpenProposals(cellId, id -> dslContext.execute("""
                UPDATE cells
                SET document_type = COALESCE(?, document_type),
                    topic = COALESCE(?, topic),
                    valid_from = COALESCE(?::timestamptz, valid_from)
                WHERE id = ?
                  AND valid_until IS NULL
                """, documentType, topic, validFrom, id));
        if (addTagsList != null && !addTagsList.isEmpty()) {
            updated = Math.max(updated, addTags(cellId, addTagsList));
        }
        return updated;
    }

    /** Applies an in-place change to a cell and to its open change proposals; returns the cell's count. */
    private int withOpenProposals(UUID cellId, java.util.function.ToIntFunction<UUID> change) {
        // The cell first: its row lock keeps new proposals from copying the old values.
        int updated = change.applyAsInt(cellId);
        for (UUID proposal : ChangeProposals.openFor(dslContext, cellId)) {
            change.applyAsInt(proposal);
        }
        return updated;
    }

    public int addTags(UUID cellId, List<String> tags) {
        String[] tagArray = tags == null ? new String[0] : tags.toArray(String[]::new);
        return withOpenProposals(cellId, id -> dslContext.execute("""
                UPDATE cells
                SET tags = (SELECT array_agg(DISTINCT t) FROM unnest(array_cat(tags, ?::text[])) t)
                WHERE id = ?
                  AND valid_until IS NULL
                """, tagArray, id));
    }

    public int removeTags(UUID cellId, List<String> tags) {
        String[] tagArray = tags == null ? new String[0] : tags.toArray(String[]::new);
        return withOpenProposals(cellId, id -> dslContext.execute("""
                UPDATE cells
                SET tags = CASE
                    WHEN tags IS NULL THEN NULL
                    ELSE array(SELECT t FROM unnest(tags) t WHERE t <> ALL(?::text[]))
                END
                WHERE id = ?
                  AND valid_until IS NULL
                """, tagArray, id));
    }

    public void tagNeedsSummary(UUID id) {
        dslContext.execute(
                "UPDATE cells SET tags = "
                + "  CASE WHEN 'needs_summary' = ANY(tags) THEN tags ELSE array_append(tags, 'needs_summary') END "
                + "WHERE id = ?", id);
    }

    public void tagOcrPending(UUID id) {
        dslContext.execute(
                "UPDATE cells SET tags = "
                + "  CASE WHEN 'ocr_pending' = ANY(tags) THEN tags ELSE array_append(tags, 'ocr_pending') END "
                + "WHERE id = ?", id);
    }

    public void tagVisionPending(UUID id) {
        dslContext.execute(
                "UPDATE cells SET tags = "
                + "  CASE WHEN 'vision_pending' = ANY(tags) THEN tags ELSE array_append(tags, 'vision_pending') END "
                + "WHERE id = ?", id);
    }

    public void tagKrokiPending(UUID id) {
        dslContext.execute(
                "UPDATE cells SET tags = "
                + "  CASE WHEN 'kroki_pending' = ANY(tags) THEN tags ELSE array_append(tags, 'kroki_pending') END "
                + "WHERE id = ?", id);
    }

    public void tagEmbeddingPending(UUID id) {
        dslContext.execute(
                "UPDATE cells SET tags = "
                + "  CASE WHEN 'embedding_pending' = ANY(tags) THEN tags ELSE array_append(tags, 'embedding_pending') END "
                + "WHERE id = ?", id);
    }

    public void tagArchivistSkipped(UUID cellId) {
        withOpenProposals(cellId, id -> dslContext.execute(
                "UPDATE cells SET tags = "
                + "  CASE WHEN 'archivist_skipped' = ANY(tags) THEN tags ELSE array_append(tags, 'archivist_skipped') END "
                + "WHERE id = ?", id));
    }

    public int upsertIdentity(String key, String content, int tokenCount) {
        return dslContext.execute("""
                INSERT INTO identity (key, content, token_count, updated_at)
                VALUES (?, ?, ?, now())
                ON CONFLICT (key) DO UPDATE
                SET content = EXCLUDED.content,
                    token_count = EXCLUDED.token_count,
                    updated_at = now()
                """, key, content, tokenCount);
    }

    public Map<String, Object> addReference(
            String title,
            String url,
            String author,
            String refType,
            String status,
            String notes,
            List<String> tags,
            Integer importance
    ) {
        String[] tagArray = tags == null ? new String[0] : tags.toArray(String[]::new);
        Record row = dslContext.fetchOne("""
                INSERT INTO references_ (title, url, author, ref_type, status, notes, tags, importance)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                RETURNING id, title, status
                """, title, url, author, refType, status, notes, tagArray, importance);
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("id", uuidValue(row, "id"));
        result.put("title", row.get("title", String.class));
        result.put("status", row.get("status", String.class));
        return result;
    }

    public Map<String, Object> linkReference(UUID cellId, UUID referenceId, String relation) {
        Record row = dslContext.fetchOne("""
                INSERT INTO cell_references (cell_id, reference_id, relation)
                VALUES (?, ?, ?)
                RETURNING id
                """, cellId, referenceId, relation);
        return Map.of(
                "id", uuidValue(row, "id"),
                "cell_id", cellId.toString(),
                "reference_id", referenceId.toString(),
                "relation", relation
        );
    }

    public Map<String, Object> registerAgent(
            String name,
            String focus,
            String autonomyJson,
            String schedule,
            String modelRoutingJson,
            List<String> tools
    ) {
        String[] toolArray = tools == null ? new String[0] : tools.toArray(String[]::new);
        String autonomyValue = autonomyJson == null ? "{\"default\":\"suggest_only\"}" : autonomyJson;
        Record row = dslContext.fetchOne("""
                INSERT INTO agents (name, focus, autonomy, schedule, model_routing, tools)
                VALUES (?, ?, COALESCE(?::jsonb, '{"default":"suggest_only"}'::jsonb), ?, ?::jsonb, ?)
                ON CONFLICT (name) DO UPDATE
                SET focus = EXCLUDED.focus,
                    autonomy = EXCLUDED.autonomy,
                    schedule = EXCLUDED.schedule,
                    model_routing = EXCLUDED.model_routing,
                    tools = EXCLUDED.tools
                RETURNING name, focus
                """, name, focus, autonomyValue, schedule, modelRoutingJson, toolArray);
        return Map.of(
                "name", row.get("name", String.class),
                "focus", row.get("focus", String.class)
        );
    }

    public Map<String, Object> diaryWrite(String agent, String entry) {
        Record row = dslContext.fetchOne("""
                INSERT INTO agent_diary (agent, entry)
                VALUES (?, ?)
                RETURNING id
                """, agent, entry);
        return Map.of(
                "id", uuidValue(row, "id"),
                "agent", agent
        );
    }

    public Map<String, Object> updateBlueprint(
            String createdBy,
            String realm,
            String title,
            String narrative,
            List<String> signalOrder,
            List<UUID> keyCells
    ) {
        return dslContext.transactionResult(configuration -> {
            DSLContext tx = DSL.using(configuration);
            tx.execute("SELECT pg_advisory_xact_lock(hashtext(?))", "blueprint:" + realm);
            OffsetDateTime timestamp = tx.fetchOne("SELECT now() AS ts").get("ts", OffsetDateTime.class);
            tx.execute("""
                    UPDATE blueprints
                    SET valid_until = ?::timestamptz
                    WHERE realm = ?
                      AND valid_until IS NULL
                    """, timestamp, realm);
            String[] signalOrderArray = signalOrder == null ? new String[0] : signalOrder.toArray(String[]::new);
            UUID[] keyCellArray = keyCells == null ? new UUID[0] : keyCells.toArray(UUID[]::new);
            Record row = tx.fetchOne("""
                    INSERT INTO blueprints (realm, title, narrative, signal_order, key_cells, created_by, valid_from)
                    VALUES (?, ?, ?, ?, ?, ?, ?::timestamptz)
                    RETURNING id, realm, title
                    """, realm, title, narrative, signalOrderArray, keyCellArray, createdBy, timestamp);
            Map<String, Object> result = new LinkedHashMap<>();
            result.put("id", uuidValue(row, "id"));
            result.put("realm", row.get("realm", String.class));
            result.put("title", row.get("title", String.class));
            return result;
        });
    }

    public Map<String, Object> addTunnel(
            UUID fromCell,
            UUID toCell,
            String relation,
            String note,
            String status,
            String createdBy
    ) {
        Record row = dslContext.fetchOne("""
                INSERT INTO tunnels (from_cell, to_cell, relation, note, status, created_by)
                VALUES (?, ?, ?, ?, ?, ?)
                RETURNING id, from_cell, to_cell, relation, note, status
                """, fromCell, toCell, relation, note, status, createdBy);
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("id", uuidValue(row, "id"));
        result.put("from_cell", uuidValue(row, "from_cell"));
        result.put("to_cell", uuidValue(row, "to_cell"));
        result.put("relation", row.get("relation", String.class));
        result.put("note", row.get("note", String.class));
        result.put("status", row.get("status", String.class));
        return result;
    }

    public int removeTunnel(UUID tunnelId) {
        return dslContext.execute("""
                UPDATE tunnels
                SET valid_until = now()
                WHERE id = ?
                  AND valid_until IS NULL
                """, tunnelId);
    }

    /** Locks facts in the common order before a transaction changes several of them. */
    public void lockFacts(Collection<UUID> ids) {
        ChangeProposals.lockWithAncestors(dslContext, ChangeProposals.Versioned.FACTS, ids);
    }

    /** Locks cells and their open proposals in the common order, see {@link ChangeProposals}. */
    public void lockCells(Collection<UUID> ids) {
        ChangeProposals.lockWithProposals(dslContext, ids);
    }

    /** What a pending or rejected fact hangs on. */
    public ChangeProposals.Standing factStanding(UUID id) {
        return ChangeProposals.standing(dslContext, ChangeProposals.Versioned.FACTS, id);
    }

    /** The given facts as they are now: live ones only, committed first, then oldest first. */
    public List<Map<String, Object>> findLiveFacts(Collection<UUID> ids) {
        return dslContext.fetch("""
                SELECT id, subject, predicate, "object", confidence, source_id, status, created_by AS agent_id,
                       valid_from, parent_id
                FROM facts
                WHERE id = ANY(?::uuid[]) AND valid_until IS NULL
                ORDER BY status <> 'committed', created_at, id
                """, (Object) ids.toArray(UUID[]::new)).map(Record::intoMap);
    }

    public int invalidateFact(UUID factId) {
        return dslContext.execute("""
                UPDATE facts
                SET valid_until = now()
                WHERE id = ?
                  AND valid_until IS NULL
                """, factId);
    }

    /**
     * Revise a fact. A pending revision of a committed fact leaves the committed one live until the
     * proposal is approved; see {@link ChangeProposals}.
     */
    public Map<String, Object> reviseFact(
            UUID oldId,
            String newObject,
            String createdBy,
            String status,
            List<Float> embedding
    ) {
        Float[] embeddingArray = embedding == null ? null : embedding.toArray(Float[]::new);
        return dslContext.transactionResult(configuration -> {
            DSLContext tx = DSL.using(configuration);
            Record timestampRow = tx.fetchOne("SELECT now() AS ts");
            OffsetDateTime revisionTimestamp = timestampRow.get("ts", OffsetDateTime.class);
            if (!ChangeProposals.closeReplaced(tx, ChangeProposals.Versioned.FACTS, oldId, status)) {
                throw new IllegalArgumentException("Fact " + oldId + " not found or already revised");
            }
            Record oldRow = tx.fetchOne("""
                    SELECT subject, predicate, confidence, source_id
                    FROM facts
                    WHERE id = ?
                    """, oldId);

            Record newRow = tx.fetchOne("""
                    INSERT INTO facts (parent_id, subject, predicate, "object", confidence, source_id, status, created_by, valid_from, embedding)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?::timestamptz, ?::vector)
                    RETURNING id
                    """,
                    oldId,
                    oldRow.get("subject", String.class),
                    oldRow.get("predicate", String.class),
                    newObject,
                    confidenceValue(oldRow),
                    oldRow.get("source_id", UUID.class),
                    status,
                    createdBy,
                    revisionTimestamp,
                    embeddingArray);
            return Map.of(
                    "old_id", oldId.toString(),
                    "new_id", uuidValue(newRow, "id")
            );
        });
    }

    public Map<String, Object> reviseCell(
            UUID oldId,
            String newContent,
            String newSummary,
            List<Float> embedding,
            String createdBy,
            String status
    ) {
        // Carry over key_points/insight/tags from the old revision unchanged.
        return reviseCell(oldId, newContent, newSummary, null, null, null, embedding, createdBy, status);
    }

    /**
     * Revise a cell, optionally replacing its derived metadata. A null {@code newSummary},
     * {@code newKeyPoints} or {@code newInsight} carries the old value over; {@code newTags}
     * are merged (union) with the existing tags. Used by the summarizer so the LLM-produced
     * key_points/insight/tags are persisted, not just the summary.
     *
     * <p>A pending revision of a committed cell leaves the committed one live until the proposal is
     * approved; see {@link ChangeProposals}.
     */
    public Map<String, Object> reviseCell(
            UUID oldId,
            String newContent,
            String newSummary,
            List<String> newKeyPoints,
            String newInsight,
            List<String> newTags,
            List<Float> embedding,
            String createdBy,
            String status
    ) {
        Float[] embeddingArray = embedding == null ? null : embedding.toArray(Float[]::new);
        return dslContext.transactionResult(configuration -> {
            DSLContext tx = DSL.using(configuration);
            if (!ChangeProposals.closeReplaced(tx, ChangeProposals.Versioned.CELLS, oldId, status)) {
                throw new IllegalArgumentException("Cell " + oldId + " not found or already revised");
            }
            Record oldRow = tx.fetchOne("""
                    SELECT realm, signal, topic, source, tags, importance, summary, key_points, insight, actionability,
                           valid_from
                    FROM cells
                    WHERE id = ?
                    """, oldId);

            String[] keyPointsArray = newKeyPoints != null
                    ? newKeyPoints.toArray(String[]::new)
                    : oldRow.get("key_points", String[].class);
            String insightValue = newInsight != null
                    ? newInsight
                    : oldRow.get("insight", String.class);
            String[] tagsArray = mergeTags(oldRow.get("tags", String[].class), newTags);

            Record newRow = tx.fetchOne("""
                    INSERT INTO cells (parent_id, content, embedding, realm, signal, topic, source, tags, importance,
                                         summary, key_points, insight, actionability, status, created_by, valid_from)
                    VALUES (?, ?, ?::vector, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?::timestamptz)
                    RETURNING id
                    """,
                    oldId,
                    newContent,
                    embeddingArray,
                    oldRow.get("realm", String.class),
                    oldRow.get("signal", String.class),
                    oldRow.get("topic", String.class),
                    oldRow.get("source", String.class),
                    tagsArray,
                    oldRow.get("importance", Integer.class),
                    newSummary == null ? oldRow.get("summary", String.class) : newSummary,
                    keyPointsArray,
                    insightValue,
                    oldRow.get("actionability", String.class),
                    status,
                    createdBy,
                    // The revision keeps the event time of the version it replaces; the revision
                    // time itself lives in the old row's valid_until and the new row's created_at.
                    oldRow.get("valid_from", OffsetDateTime.class)
            );
            UUID newId = newRow.get("id", UUID.class);
            // Carry cell↔attachment links to the new revision so the current cell stays linked to its
            // source attachment(s) — e.g. a scanned PDF whose cell is later revised by OCR. Without this
            // the OCR'd current revision would lose its link to the original PDF.
            tx.execute("""
                    INSERT INTO cell_attachments (cell_id, attachment_id, extraction_source)
                    SELECT ?, attachment_id, extraction_source
                    FROM cell_attachments
                    WHERE cell_id = ?
                    """, newId, oldId);
            return Map.of(
                    "old_id", oldId.toString(),
                    "new_id", newId.toString()
            );
        });
    }

    /** Union of existing tags and new tags, order-preserving and de-duplicated. */
    private static String[] mergeTags(String[] oldTags, List<String> newTags) {
        java.util.LinkedHashSet<String> merged = new java.util.LinkedHashSet<>();
        if (oldTags != null) {
            merged.addAll(java.util.Arrays.asList(oldTags));
        }
        if (newTags != null) {
            merged.addAll(newTags);
        }
        return merged.toArray(String[]::new);
    }

    public Map<String, Object> reclassifyCell(
            UUID cellId,
            String realm,
            String topic,
            String signal
    ) {
        return dslContext.transactionResult(configuration -> {
            DSLContext tx = DSL.using(configuration);
            Record existing = tx.fetchOne("""
                    SELECT valid_until, status, realm, topic, signal
                    FROM cells
                    WHERE id = ?
                    FOR UPDATE
                    """, cellId);
            if (existing == null) {
                throw new IllegalArgumentException("cell not found");
            }
            OffsetDateTime validUntil = existing.get("valid_until", OffsetDateTime.class);
            if (validUntil != null) {
                throw new IllegalArgumentException(
                        "cell version is not current — target the live version");
            }
            String currentStatus = existing.get("status", String.class);
            if ("rejected".equals(currentStatus)) {
                throw new IllegalArgumentException("cannot reclassify rejected cell");
            }
            String oldRealm = existing.get("realm", String.class);
            String oldTopic = existing.get("topic", String.class);
            String oldSignal = existing.get("signal", String.class);

            Record updated = tx.fetchOne("""
                    UPDATE cells
                    SET realm  = COALESCE(?, realm),
                        topic  = COALESCE(?, topic),
                        signal = COALESCE(?, signal)
                    WHERE id = ?
                      AND valid_until IS NULL
                      AND status IN ('committed', 'pending')
                    RETURNING id, realm, topic, signal
                    """, realm, topic, signal, cellId);
            if (updated == null) {
                throw new IllegalArgumentException("cell not found, closed, or rejected");
            }
            for (UUID proposal : ChangeProposals.openFor(tx, cellId)) {
                tx.execute("""
                        UPDATE cells
                        SET realm  = COALESCE(?, realm),
                            topic  = COALESCE(?, topic),
                            signal = COALESCE(?, signal)
                        WHERE id = ?
                        """, realm, topic, signal, proposal);
            }
            Map<String, Object> result = new LinkedHashMap<>();
            result.put("id", uuidValue(updated, "id"));
            result.put("realm", updated.get("realm", String.class));
            result.put("topic", updated.get("topic", String.class));
            result.put("signal", updated.get("signal", String.class));
            result.put("old_realm", oldRealm);
            result.put("old_topic", oldTopic);
            result.put("old_signal", oldSignal);
            return result;
        });
    }

    public Map<String, Object> rejectCell(UUID cellId) {
        return dslContext.transactionResult(configuration -> {
            DSLContext tx = DSL.using(configuration);
            Record existing = tx.fetchOne("""
                    SELECT valid_until, status
                    FROM cells
                    WHERE id = ?
                    FOR UPDATE
                    """, cellId);
            if (existing == null) {
                throw new IllegalArgumentException("cell not found");
            }
            OffsetDateTime validUntil = existing.get("valid_until", OffsetDateTime.class);
            if (validUntil != null) {
                throw new IllegalArgumentException(
                        "cell version is not current — target the live version");
            }
            String currentStatus = existing.get("status", String.class);
            Map<String, Object> result = new LinkedHashMap<>();
            if ("rejected".equals(currentStatus)) {
                result.put("id", cellId.toString());
                result.put("status", "rejected");
                return result; // idempotent no-op
            }
            Record updated = tx.fetchOne("""
                    UPDATE cells
                    SET status = 'rejected'
                    WHERE id = ?
                      AND valid_until IS NULL
                      AND status IN ('committed', 'pending')
                    RETURNING id, status
                    """, cellId);
            if (updated == null) {
                throw new IllegalArgumentException("cell not found, closed, or already rejected");
            }
            result.put("id", uuidValue(updated, "id"));
            result.put("status", updated.get("status", String.class));
            return result;
        });
    }

    public List<Map<String, Object>> checkDuplicateCell(String vectorLiteral, double threshold) {
        List<Map<String, Object>> results = new ArrayList<>();
        for (Record row : dslContext.fetch(
                "SELECT * FROM check_duplicate_cell(?::vector, ?::real)",
                vectorLiteral, threshold)) {
            Map<String, Object> result = new LinkedHashMap<>();
            result.put("id", uuidValue(row, "id"));
            result.put("similarity", Math.round(row.get("similarity", Double.class) * 10_000.0d) / 10_000.0d);
            result.put("summary", row.get("summary", String.class));
            results.add(result);
        }
        return results;
    }

    public List<Map<String, Object>> checkContradiction(String subject, String predicate, String newObject) {
        List<Map<String, Object>> results = new ArrayList<>();
        for (Record row : dslContext.fetch("""
                SELECT id AS fact_id, "object" AS existing_object, valid_from
                FROM active_facts
                WHERE subject = ?
                  AND predicate = ?
                  AND "object" <> ?
                """, subject, predicate, newObject)) {
            Map<String, Object> result = new LinkedHashMap<>();
            result.put("fact_id", uuidValue(row, "fact_id"));
            result.put("existing_object", row.get("existing_object", String.class));
            result.put("valid_from", defaultTimestampValue(row, "valid_from"));
            results.add(result);
        }
        return results;
    }

    /**
     * Active (valid_until IS NULL) facts matching the given predicate, optionally narrowed to a
     * single subject. Rows are returned with raw typed values (UUID/OffsetDateTime/Number), not
     * stringified, so callers (e.g. kg_rename_predicate) can feed them straight back into
     * {@link #addFact} without re-parsing.
     */
    public List<Map<String, Object>> findActiveFactsByPredicate(String predicate, String subject, int limit) {
        List<Map<String, Object>> results = new ArrayList<>();
        for (Record row : dslContext.fetch("""
                SELECT id, subject, predicate, "object", confidence, source_id, status, created_by AS agent_id, valid_from
                FROM facts
                WHERE predicate = ?
                  AND valid_until IS NULL
                  AND (?::text IS NULL OR subject = ?)
                ORDER BY valid_from, id
                LIMIT ?
                """, predicate, subject, subject, limit)) {
            Map<String, Object> result = new LinkedHashMap<>();
            result.put("id", row.get("id", UUID.class));
            result.put("subject", row.get("subject", String.class));
            result.put("predicate", row.get("predicate", String.class));
            result.put("object", row.get("object", String.class));
            result.put("confidence", row.get("confidence", Float.class));
            result.put("source_id", row.get("source_id", UUID.class));
            result.put("status", row.get("status", String.class));
            result.put("agent_id", row.get("agent_id", String.class));
            result.put("valid_from", row.get("valid_from", OffsetDateTime.class));
            results.add(result);
        }
        return results;
    }

    /**
     * Active facts whose subject normalizes (trim+lower+ws-collapse) to any of the given normalized
     * subjects. Rows carry raw typed values (UUID/OffsetDateTime/Number) for direct re-add.
     */
    public List<Map<String, Object>> findActiveFactsByNormalizedSubjects(List<String> normalizedSubjects, int limit) {
        List<Map<String, Object>> results = new ArrayList<>();
        String[] arr = normalizedSubjects.toArray(String[]::new);
        for (Record row : dslContext.fetch("""
                SELECT id, subject, predicate, "object", confidence, source_id, status, created_by AS agent_id, valid_from
                FROM facts
                WHERE valid_until IS NULL
                  AND lower(btrim(regexp_replace(subject, '\\s+', ' ', 'g'))) = ANY(?)
                LIMIT ?
                """, arr, limit)) {
            Map<String, Object> fact = new LinkedHashMap<>();
            fact.put("id", row.get("id", UUID.class));
            fact.put("subject", row.get("subject", String.class));
            fact.put("predicate", row.get("predicate", String.class));
            fact.put("object", row.get("object", String.class));
            fact.put("confidence", row.get("confidence", Float.class));
            fact.put("source_id", row.get("source_id", UUID.class));
            fact.put("status", row.get("status", String.class));
            fact.put("agent_id", row.get("agent_id", String.class));
            fact.put("valid_from", row.get("valid_from", OffsetDateTime.class));
            results.add(fact);
        }
        return results;
    }

    /** Count (subject,predicate) groups for the canonical subject that have >1 active fact. */
    public int countCanonicalConflicts(String canonical) {
        Record row = dslContext.fetchOne("""
                SELECT count(*) AS n FROM (
                    SELECT predicate FROM active_facts
                    WHERE subject = ?
                    GROUP BY predicate
                    HAVING count(*) > 1
                ) g
                """, canonical);
        return row == null ? 0 : row.get("n", Long.class).intValue();
    }

    public ChangeProposals.Decision approvePending(List<UUID> ids, String decision) {
        return dslContext.transactionResult(configuration ->
                ChangeProposals.decide(DSL.using(configuration), ids, decision));
    }

    public Optional<String[]> findFactSubjectPredicate(UUID id) {
        Record row = dslContext.fetchOne("""
                SELECT subject, predicate
                FROM facts
                WHERE id = ? AND valid_until IS NULL
                """, id);
        if (row == null) {
            return Optional.empty();
        }
        return Optional.of(new String[] {row.get("subject", String.class), row.get("predicate", String.class)});
    }

    private static Map<String, Object> factRow(Record row) {
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("id", uuidValue(row, "id"));
        result.put("subject", row.get("subject", String.class));
        result.put("predicate", row.get("predicate", String.class));
        result.put("object", row.get("object", String.class));
        result.put("status", row.get("status", String.class));
        return result;
    }

    private static String uuidValue(Record row, String field) {
        UUID value = row.get(field, UUID.class);
        return value == null ? null : value.toString();
    }

    private static Double confidenceValue(Record row) {
        Number value = row.get("confidence", Number.class);
        return value == null ? null : value.doubleValue();
    }

    private static String timestampValue(Record row, String field) {
        OffsetDateTime value = row.get(field, OffsetDateTime.class);
        return value == null ? null : DateTimeFormatter.ISO_INSTANT.format(value.toInstant());
    }

    private static String defaultTimestampValue(Record row, String field) {
        OffsetDateTime value = row.get(field, OffsetDateTime.class);
        return value == null ? null : PYTHON_TIMESTAMP_FORMATTER.format(value);
    }
}
