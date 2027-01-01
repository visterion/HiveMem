package com.hivemem.write;

import org.jooq.DSLContext;
import org.jooq.Record;
import org.jooq.Result;

import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * The rules for a pending revision (a "change proposal") of a committed cell or fact, shared by
 * the local write path ({@link WriteToolRepository}) and the sync replay so both reach the same
 * state.
 *
 * <p>A proposal is a {@code pending} row whose {@code parent_id} leads to the committed version it
 * changes. That version stays live until the proposal is approved, so "a row with a child" no
 * longer means "a closed row". Invariant: at most one live committed version per lineage.
 *
 * <p>Whether a proposal still fits is decided from its chain. A revision closes the row it replaces
 * in its own transaction, so {@code parent.valid_until} equals {@code child.created_at} exactly
 * when this child closed this parent. Proposals written by servers up to 9.51 closed the committed
 * version that way and can still be approved; a version closed at any other time was replaced or
 * invalidated by somebody else, and the proposal is outdated.
 *
 * <p>Every method that writes expects to run inside a transaction. Rows are locked in the order
 * cells, facts, tunnels, and by {@code (created_at, id)} within a table: a base before its
 * proposals.
 */
public final class ChangeProposals {

    /** The versioned tables that know revisions. */
    public enum Versioned {
        CELLS("cells"), FACTS("facts");

        private final String table;

        Versioned(String table) {
            this.table = table;
        }
    }

    /** What an approve/reject call did: rows whose status changed, and ids left pending. */
    public record Decision(int changed, List<UUID> outdated) {}

    /** Thrown when a commit would bring back or duplicate a version that is no longer current. */
    public static final class OutdatedProposalException extends IllegalArgumentException {
        OutdatedProposalException(UUID id) {
            super("Proposal " + id + " is outdated: the version it changes is no longer current. "
                    + "Revise the current version instead.");
        }
    }

    private static final String COMMITTED = "committed";
    private static final String PENDING = "pending";

    /** {@code base} is the live committed version the row changes, or null if there is none to close. */
    private record Standing(boolean outdated, UUID base) {
        static final Standing OUTDATED = new Standing(true, null);
        static final Standing NOTHING_TO_CLOSE = new Standing(false, null);
    }

    private ChangeProposals() {}

    // ── Writing ────────────────────────────────────────────────────────────

    /**
     * Locks {@code oldId} and closes what a revision with {@code newStatus} replaces: nothing when
     * an agent proposes a change to a committed row; the row itself otherwise; and also the live
     * committed version when a proposal is revised straight to committed.
     *
     * @return false if {@code oldId} does not exist or is already closed
     * @throws OutdatedProposalException if committing would bypass a newer or retired version
     */
    public static boolean closeReplaced(DSLContext tx, Versioned kind, UUID oldId, String newStatus) {
        lockWithAncestors(tx, kind, List.of(oldId));
        Record old = tx.fetchOne(
                "SELECT status FROM " + kind.table + " WHERE id = ? AND valid_until IS NULL", oldId);
        if (old == null) {
            return false;
        }
        boolean oldCommitted = COMMITTED.equals(old.get("status", String.class));
        if (oldCommitted && PENDING.equals(newStatus)) {
            return true;
        }
        if (!oldCommitted && COMMITTED.equals(newStatus)) {
            Standing standing = standing(tx, kind, oldId);
            if (standing.outdated()) {
                throw new OutdatedProposalException(oldId);
            }
            if (standing.base() != null) {
                close(tx, kind, standing.base());
            }
        }
        close(tx, kind, oldId);
        return true;
    }

    /**
     * Applies an approve_pending decision. An approval closes the committed version and commits the
     * proposal; ids that no longer fit stay pending and are returned as outdated, in request order.
     * Of several proposals for one version the first id wins. A rejection only touches the proposals.
     */
    public static Decision decide(DSLContext tx, List<UUID> ids, String decision) {
        List<UUID> distinct = new ArrayList<>(new LinkedHashSet<>(ids));
        UUID[] idArray = distinct.toArray(UUID[]::new);
        for (Versioned kind : Versioned.values()) {
            lockWithAncestors(tx, kind, distinct);
        }
        tx.fetch("SELECT id FROM tunnels WHERE id = ANY(?::uuid[]) ORDER BY created_at, id FOR UPDATE",
                (Object) idArray);

        int changed = 0;
        LinkedHashSet<UUID> outdated = new LinkedHashSet<>();
        for (Versioned kind : Versioned.values()) {
            if (!COMMITTED.equals(decision)) {
                changed += setStatus(tx, kind.table, idArray, decision);
                continue;
            }
            Map<UUID, Boolean> pending = new LinkedHashMap<>();
            for (Record r : tx.fetch("SELECT id, valid_until IS NULL AS open FROM " + kind.table
                    + " WHERE id = ANY(?::uuid[]) AND status = 'pending'", (Object) idArray)) {
                pending.put(r.get("id", UUID.class), r.get("open", Boolean.class));
            }
            for (UUID id : distinct) {
                Boolean open = pending.get(id);
                if (open == null) {
                    continue;
                }
                Standing standing = open ? standing(tx, kind, id) : Standing.OUTDATED;
                if (standing.outdated()) {
                    outdated.add(id);
                } else {
                    commit(tx, kind, id, standing.base());
                    changed++;
                }
            }
        }
        changed += setStatus(tx, "tunnels", idArray, decision);
        List<UUID> outdatedInOrder = distinct.stream().filter(outdated::contains).toList();
        return new Decision(changed, outdatedInOrder);
    }

    /**
     * Open proposals for a live committed cell. In-place changes of the cell (tags, classification,
     * derived metadata) are applied to these too: a proposal copied those columns when it was made,
     * and approving it must not undo what changed since.
     */
    public static List<UUID> openFor(DSLContext dsl, UUID cellId) {
        return dsl.fetch("""
                WITH RECURSIVE down AS (
                    SELECT c.id, c.status, c.valid_until, c.created_at
                    FROM cells b JOIN cells c ON c.parent_id = b.id
                    WHERE b.id = ? AND b.status = 'committed' AND b.valid_until IS NULL
                      AND c.status <> 'committed'
                    UNION
                    SELECT c.id, c.status, c.valid_until, c.created_at
                    FROM down d JOIN cells c ON c.parent_id = d.id
                    WHERE c.status <> 'committed'
                )
                SELECT id FROM down WHERE status = 'pending' AND valid_until IS NULL
                ORDER BY created_at, id
                """, cellId).map(r -> r.get("id", UUID.class));
    }

    private static void lockWithAncestors(DSLContext tx, Versioned kind, List<UUID> ids) {
        tx.fetch(("""
                WITH RECURSIVE up AS (
                    SELECT id, parent_id FROM %1$s WHERE id = ANY(?::uuid[])
                    UNION
                    SELECT p.id, p.parent_id FROM up JOIN %1$s p ON p.id = up.parent_id
                )
                SELECT id FROM %1$s WHERE id IN (SELECT id FROM up)
                ORDER BY created_at, id
                FOR UPDATE
                """).formatted(kind.table), (Object) ids.toArray(UUID[]::new));
    }

    /** Walks from a not committed row up to the committed version it changes. Call with locks held. */
    private static Standing standing(DSLContext tx, Versioned kind, UUID id) {
        Result<Record> chain = tx.fetch(("""
                WITH RECURSIVE up AS (
                    SELECT id, parent_id, status, valid_until, created_at, 0 AS depth
                    FROM %1$s WHERE id = ?
                    UNION ALL
                    SELECT p.id, p.parent_id, p.status, p.valid_until, p.created_at, up.depth + 1
                    FROM up JOIN %1$s p ON p.id = up.parent_id
                    WHERE (up.depth = 0 OR up.status <> 'committed') AND up.depth < 100
                )
                SELECT id, status, valid_until, created_at FROM up ORDER BY depth
                """).formatted(kind.table), id);
        for (int i = 1; i < chain.size(); i++) {
            Record parent = chain.get(i);
            OffsetDateTime closedAt = parent.get("valid_until", OffsetDateTime.class);
            boolean committed = COMMITTED.equals(parent.get("status", String.class));
            UUID parentId = parent.get("id", UUID.class);
            if (closedAt == null) {
                return committed && !hasLiveCommittedDescendant(tx, kind, parentId)
                        ? new Standing(false, parentId) : Standing.OUTDATED;
            }
            if (!closedAt.isEqual(chain.get(i - 1).get("created_at", OffsetDateTime.class))) {
                return Standing.OUTDATED;
            }
            if (committed) {
                // Closed by the proposal itself: an older server wrote it.
                return hasLiveCommittedDescendant(tx, kind, parentId)
                        ? Standing.OUTDATED : Standing.NOTHING_TO_CLOSE;
            }
            // A pending or rejected step that the next one replaced: keep looking for the base.
        }
        return Standing.NOTHING_TO_CLOSE;
    }

    private static boolean hasLiveCommittedDescendant(DSLContext tx, Versioned kind, UUID id) {
        return tx.fetchOne(("""
                WITH RECURSIVE down AS (
                    SELECT id, status, valid_until FROM %1$s WHERE parent_id = ?
                    UNION
                    SELECT c.id, c.status, c.valid_until FROM down d JOIN %1$s c ON c.parent_id = d.id
                )
                SELECT 1 AS hit FROM down WHERE status = 'committed' AND valid_until IS NULL LIMIT 1
                """).formatted(kind.table), id) != null;
    }

    private static void commit(DSLContext tx, Versioned kind, UUID id, UUID base) {
        if (base == null) {
            tx.execute("UPDATE " + kind.table + " SET status = 'committed' WHERE id = ?", id);
            return;
        }
        close(tx, kind, base);
        if (kind == Versioned.FACTS) {
            // The new value starts where the old one ends, so no point in time has both.
            tx.execute("UPDATE facts SET status = 'committed', valid_from = now() WHERE id = ?", id);
            return;
        }
        // An enrichment stage that finished on the base without a new revision (rendered, failed)
        // must not start again on the approved text because the proposal copied its marker.
        tx.execute("""
                UPDATE cells p
                SET status = 'committed',
                    tags = CASE WHEN p.tags IS NULL THEN NULL ELSE ARRAY(
                        SELECT u.tag FROM unnest(p.tags) WITH ORDINALITY AS u(tag, pos)
                        WHERE u.tag <> ALL(ARRAY['ocr_pending','vision_pending','kroki_pending']::text[])
                           OR u.tag = ANY(COALESCE(b.tags, '{}'::text[]))
                        ORDER BY u.pos) END
                FROM cells b
                WHERE p.id = ? AND b.id = ?
                """, id, base);
        tx.execute("""
                INSERT INTO cell_attachments (cell_id, attachment_id, extraction_source)
                SELECT ?::uuid, attachment_id, extraction_source FROM cell_attachments WHERE cell_id = ?
                ON CONFLICT (cell_id, attachment_id) DO NOTHING
                """, id, base);
    }

    private static void close(DSLContext tx, Versioned kind, UUID id) {
        tx.execute("UPDATE " + kind.table + " SET valid_until = now() WHERE id = ? AND valid_until IS NULL", id);
    }

    private static int setStatus(DSLContext tx, String table, UUID[] ids, String status) {
        return tx.execute("UPDATE " + table + " SET status = ? WHERE id = ANY(?::uuid[]) AND status = 'pending'",
                status, ids);
    }

    // ── Reading ────────────────────────────────────────────────────────────

    /**
     * SQL scalar: the committed version the row of {@code alias} proposes to change, or NULL for a
     * new item. {@code alias} must be a table alias or name visible to the expression.
     */
    public static String baseIdSql(Versioned kind, String alias) {
        return baseSql(kind, alias, "");
    }

    /**
     * SQL boolean: the cell of {@code alias} is an open change proposal beside its committed
     * version. Such a row is the same item a second time, so lists over all statuses, duplicate
     * detection and quality counts leave it out. False for new pending cells, and for proposals of
     * older servers, whose committed version is closed: those rows are all there is of the item.
     */
    public static String isProposalSql(String alias) {
        return "(CASE WHEN " + alias + ".status = 'pending' AND " + alias + ".parent_id IS NOT NULL THEN "
                + baseSql(Versioned.CELLS, alias, " AND cp_up.valid_until IS DISTINCT FROM cp_up.child_created")
                + " IS NOT NULL ELSE false END)";
    }

    /** Inner aliases are prefixed so that they never hide the caller's {@code alias}. */
    private static String baseSql(Versioned kind, String alias, String condition) {
        return ("(WITH RECURSIVE cp_up AS ("
                + "SELECT cp.id, cp.parent_id, cp.status, cp.valid_until, cp.created_at, "
                + "%2$s.created_at AS child_created, 1 AS depth "
                + "FROM %1$s cp WHERE cp.id = %2$s.parent_id "
                + "UNION ALL "
                + "SELECT cp.id, cp.parent_id, cp.status, cp.valid_until, cp.created_at, "
                + "cp_up.created_at, cp_up.depth + 1 "
                + "FROM cp_up JOIN %1$s cp ON cp.id = cp_up.parent_id "
                + "WHERE cp_up.status <> 'committed' AND cp_up.depth < 100) "
                + "SELECT cp_up.id FROM cp_up WHERE cp_up.status = 'committed'%3$s LIMIT 1)")
                .formatted(kind.table, alias, condition);
    }
}
