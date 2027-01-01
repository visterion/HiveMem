package com.hivemem.cells;

import org.jooq.DSLContext;
import org.jooq.Record;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;

/**
 * Slim reads for the UI's 3D graph. A realm can hold thousands of cells, so the graph gets a
 * balanced selection of at most {@link #MAX_CELLS_PER_REALM} per realm plus the true totals.
 * Only links between two different cells that are both active count or are delivered:
 * {@code active_tunnels} filters the link itself, not the cells it points to.
 *
 * <p>No realm filtering happens here; {@code HumanAuthFilter} keeps realm-scoped principals out.
 */
@Repository
public class GraphReadRepository {

    /** A hexagon of seven rings. */
    static final int MAX_CELLS_PER_REALM = 169;

    /** Places reserved for the newest cells, which rarely have links yet. */
    static final int NEWEST_SHARE = 42;

    /** {@code deriveTitle} keeps 80 characters of the first line; no need to load whole documents. */
    private static final String TITLE_COLUMNS = """
            left(ltrim(c.summary, E' \\t\\r\\n\\f'), 400) AS summary_head,
            left(ltrim(c.content, E' \\t\\r\\n\\f'), 400) AS content_head""";

    /**
     * Per realm: first the best connected cells (a live link into another realm, degree,
     * importance, age, id), then the newest of the rest. Rows come out in the order delivered.
     */
    private static final String SELECTION_SQL = """
            WITH link_ends AS (
                SELECT e.cell_id, a.realm IS DISTINCT FROM b.realm AS crosses
                FROM active_tunnels t
                JOIN active_cells a ON a.id = t.from_cell
                JOIN active_cells b ON b.id = t.to_cell
                CROSS JOIN LATERAL (VALUES (t.from_cell), (t.to_cell)) AS e(cell_id)
                WHERE t.from_cell <> t.to_cell
            ), link_stats AS (
                SELECT cell_id, count(*) AS degree, bool_or(crosses) AS crosses
                FROM link_ends
                GROUP BY cell_id
            ), ranked AS (
                SELECT c.id, c.realm, c.created_at, coalesce(s.degree, 0) AS degree,
                       count(*) OVER (PARTITION BY c.realm) AS cell_count,
                       row_number() OVER (
                           PARTITION BY c.realm
                           ORDER BY coalesce(s.crosses, false) DESC, coalesce(s.degree, 0) DESC,
                                    c.importance DESC NULLS LAST, c.created_at DESC, c.id
                       ) AS link_rank
                FROM active_cells c
                LEFT JOIN link_stats s ON s.cell_id = c.id
            ), blocked AS (
                SELECT r.*, r.link_rank > ? AS newest_block,
                       row_number() OVER (
                           PARTITION BY r.realm, r.link_rank > ?
                           ORDER BY r.created_at DESC, r.id
                       ) AS age_rank
                FROM ranked r
            )
            SELECT c.id, c.realm, c.signal, c.topic, c.importance, p.degree, p.cell_count,
                   %s
            FROM blocked p
            JOIN active_cells c ON c.id = p.id
            WHERE NOT p.newest_block OR p.age_rank <= ?
            ORDER BY p.cell_count DESC, p.realm NULLS LAST, p.newest_block,
                     CASE WHEN p.newest_block THEN p.age_rank ELSE p.link_rank END
            """.formatted(TITLE_COLUMNS);

    private static final String TUNNELS_SQL = """
            SELECT from_cell, to_cell, relation
            FROM active_tunnels
            WHERE from_cell = ANY(?) AND to_cell = ANY(?) AND from_cell <> to_cell
            ORDER BY created_at, id
            """;

    /** Degrees are aggregated once over the links that touch any requested id. */
    private static final String BY_IDS_SQL = """
            WITH degrees AS (
                SELECT e.cell_id, count(*) AS degree
                FROM active_tunnels t
                JOIN active_cells a ON a.id = t.from_cell
                JOIN active_cells b ON b.id = t.to_cell
                CROSS JOIN LATERAL (VALUES (t.from_cell), (t.to_cell)) AS e(cell_id)
                WHERE t.from_cell <> t.to_cell AND (t.from_cell = ANY(?) OR t.to_cell = ANY(?))
                GROUP BY e.cell_id
            )
            SELECT c.id, c.realm, c.signal, c.topic, c.importance, coalesce(d.degree, 0) AS degree,
                   %s
            FROM active_cells c
            LEFT JOIN degrees d ON d.cell_id = c.id
            WHERE c.id = ANY(?)
            """.formatted(TITLE_COLUMNS);

    private final DSLContext dslContext;

    public GraphReadRepository(DSLContext dslContext) {
        this.dslContext = dslContext;
    }

    /**
     * The selection as {@code realms}, {@code cells} and {@code tunnels}, where a tunnel is
     * {@code [fromIndex, toIndex, relation]} with positions in {@code cells}. Both statements
     * read the same snapshot.
     */
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Map<String, Object> graph() {
        List<Map<String, Object>> realms = new ArrayList<>();
        List<Map<String, Object>> cells = new ArrayList<>();
        Map<UUID, Integer> positions = new HashMap<>();
        Map<String, Object> realm = null;
        for (Record row : dslContext.fetch(SELECTION_SQL,
                MAX_CELLS_PER_REALM - NEWEST_SHARE, MAX_CELLS_PER_REALM - NEWEST_SHARE, NEWEST_SHARE)) {
            String name = row.get("realm", String.class);
            // Rows of one realm are adjacent.
            if (realm == null || !Objects.equals(realm.get("name"), name)) {
                realm = new LinkedHashMap<>();
                realm.put("name", name);
                realm.put("cell_count", row.get("cell_count", Integer.class));
                realm.put("shown", 0);
                realms.add(realm);
            }
            realm.merge("shown", 1, (shown, one) -> (Integer) shown + (Integer) one);
            positions.put(row.get("id", UUID.class), cells.size());
            cells.add(slimCell(row));
        }

        List<List<Object>> tunnels = new ArrayList<>();
        UUID[] delivered = positions.keySet().toArray(UUID[]::new);
        for (Record row : dslContext.fetch(TUNNELS_SQL, delivered, delivered)) {
            tunnels.add(List.of(
                    positions.get(row.get("from_cell", UUID.class)),
                    positions.get(row.get("to_cell", UUID.class)),
                    row.get("relation", String.class)));
        }

        Map<String, Object> result = new LinkedHashMap<>();
        result.put("realms", realms);
        result.put("cells", cells);
        result.put("tunnels", tunnels);
        return result;
    }

    /** Slim rows in the order of {@code ids}; unknown and inactive ids are left out. */
    public List<Map<String, Object>> cellsByIds(List<UUID> ids) {
        if (ids.isEmpty()) {
            return List.of();
        }
        Map<UUID, Map<String, Object>> found = new HashMap<>();
        UUID[] requested = ids.toArray(UUID[]::new);
        for (Record row : dslContext.fetch(BY_IDS_SQL, requested, requested, requested)) {
            found.put(row.get("id", UUID.class), slimCell(row));
        }
        return ids.stream().distinct().filter(found::containsKey).map(found::get).toList();
    }

    private static Map<String, Object> slimCell(Record row) {
        Map<String, Object> cell = new LinkedHashMap<>();
        cell.put("id", row.get("id", UUID.class).toString());
        cell.put("realm", row.get("realm", String.class));
        cell.put("signal", row.get("signal", String.class));
        cell.put("topic", row.get("topic", String.class));
        cell.put("title", CellReadRepository.deriveTitle(
                row.get("summary_head", String.class), row.get("content_head", String.class)));
        cell.put("importance", row.get("importance", Integer.class));
        cell.put("degree", row.get("degree", Integer.class));
        return cell;
    }
}
