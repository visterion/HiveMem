package com.hivemem.embedding;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.Collections;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import javax.sql.DataSource;
import com.hivemem.instinct.InstinctRepository;
import org.jooq.DSLContext;
import org.jooq.SQLDialect;
import org.jooq.impl.DSL;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * A model change must re-encode the instinct vectors too: queries filter on
 * {@code vector_dims(embedding)}, so a rule left at the old dimension would silently stop matching.
 * Drives a real dimension change through {@link EmbeddingMigrationService#run} against Postgres.
 */
@Testcontainers
class EmbeddingReencodeInstinctsIntegrationTest {

    @Container
    static final PostgreSQLContainer<?> DB = new PostgreSQLContainer<>("pgvector/pgvector:pg17")
            .withDatabaseName("hivemem").withUsername("hivemem").withPassword("hivemem")
            .withCreateContainerCmdModifier(cmd -> cmd.withHostConfig(
                    (cmd.getHostConfig() == null ? new com.github.dockerjava.api.model.HostConfig()
                            : cmd.getHostConfig()).withSecurityOpts(List.of("apparmor=unconfined"))));

    private DSLContext dsl;
    private EmbeddingStateRepository stateRepository;
    private RecordingClient client;
    private EmbeddingMigrationService service;

    /** Records every text it is asked to encode so a test can tell trigger from trigger plus action. */
    private static final class RecordingClient implements EmbeddingClient {
        private final FixedEmbeddingClient delegate = new FixedEmbeddingClient(1024, "new-model");
        final List<String> documents = new CopyOnWriteArrayList<>();

        @Override
        public List<Float> encodeDocument(String text) {
            documents.add(text);
            return delegate.encodeDocument(text);
        }

        @Override
        public EmbeddingInfo getInfo() {
            return delegate.getInfo();
        }
    }

    @BeforeEach
    void setUp() {
        org.flywaydb.core.Flyway.configure()
                .dataSource(DB.getJdbcUrl(), DB.getUsername(), DB.getPassword())
                .locations("classpath:db/migration").load().migrate();
        DataSource ds = new DriverManagerDataSource(DB.getJdbcUrl(), DB.getUsername(), DB.getPassword());
        dsl = DSL.using(ds, SQLDialect.POSTGRES);
        dsl.execute("DELETE FROM instinct_evidence");
        dsl.execute("DELETE FROM instincts");
        dsl.execute("DELETE FROM facts");
        dsl.execute("DELETE FROM cells");
        dsl.execute("DELETE FROM identity");
        dsl.execute("DROP INDEX IF EXISTS idx_cells_embedding");
        dsl.execute("DROP INDEX IF EXISTS idx_facts_embedding");
        stateRepository = new EmbeddingStateRepository(dsl, ds);
        client = new RecordingClient();
        service = EmbeddingMigrationServiceTestFactory.withStubBackup(client, stateRepository, () -> { });
    }

    @Test
    void reencodesInstinctVectorsToTheNewDimension() {
        stateRepository.saveInfo(new EmbeddingInfo("old-model", 3));
        UUID a = insertInstinct("trigger a", "action a", null, vec(3));
        UUID b = insertInstinct("trigger b", "action b", null, vec(3));

        InstinctRepository instincts = new InstinctRepository(dsl);
        List<Float> query = Collections.nCopies(1024, 0.1f);

        // Before the run the real queries (cast to vector(1024) and <=>) see nothing and raise nothing.
        assertTrue(instincts.nearest(query, 1024, 10).isEmpty(), "old-dimension rows are invisible to nearest");
        assertTrue(instincts.matchOn(query, 1024, null, null, 0.0, 10).passing().isEmpty(),
                "old-dimension rows are invisible to matchOn");

        service.run(null);

        assertEquals(1024, dims(a));
        assertEquals(1024, dims(b));
        assertEquals(2, instincts.nearest(query, 1024, 10).size(), "both rows match after the run");
        assertEquals(2, instincts.matchOn(query, 1024, null, null, 0.0, 10).passing().size());
    }

    @Test
    void reencodesRetiredAndNullEmbeddingRows() {
        stateRepository.saveInfo(new EmbeddingInfo("old-model", 3));
        UUID retired = insertInstinct("trigger r", "action r", "now()", vec(3));
        UUID empty = insertInstinct("trigger n", "action n", null, null);
        UUID off = insertInstinct("trigger o", "action o", null, vec(3));
        dsl.execute("UPDATE instincts SET off_since = now() WHERE id = ?", off);
        UUID superseded = insertInstinct("trigger s", "action s", null, vec(3));
        dsl.execute("UPDATE instincts SET superseded_by = ? WHERE id = ?", empty, superseded);

        service.run(null);

        assertEquals(1024, dims(retired));
        assertEquals(1024, dims(empty));
        assertEquals(1024, dims(off));
        assertEquals(1024, dims(superseded));
    }

    @Test
    void reencodesMoreRowsThanOneBatch() {
        stateRepository.saveInfo(new EmbeddingInfo("old-model", 3));
        for (int i = 0; i < 205; i++) {
            insertInstinct("trigger " + i, "action " + i, null, vec(3));
        }

        service.run(null);

        assertEquals(205, matching1024());
        assertEquals(0, dsl.fetchOne("SELECT count(*)::int FROM instincts WHERE vector_dims(embedding) <> 1024")
                .into(Integer.class));
    }

    @Test
    void encodesTheTriggerAloneNotTriggerPlusAction() {
        stateRepository.saveInfo(new EmbeddingInfo("old-model", 3));
        insertInstinct("only the trigger", "UNIQUE-ACTION-TEXT", null, vec(3));

        service.run(null);

        assertTrue(client.documents.contains("only the trigger"), "trigger is encoded: " + client.documents.size());
        assertTrue(client.documents.stream().noneMatch(t -> t.contains("UNIQUE-ACTION-TEXT")),
                "the action text is never encoded");
    }

    @Test
    void leavesInstinctRowsAloneWhenTheModelIsUnchanged() {
        stateRepository.saveInfo(new EmbeddingInfo("new-model", 1024));
        UUID a = insertInstinct("trigger a", "action a", null, vec(3));

        service.run(null);

        assertEquals(3, dims(a), "row untouched");
        assertTrue(client.documents.isEmpty(), "no encode call at all");
    }

    private int matching1024() {
        return dsl.fetchOne("SELECT count(*)::int FROM instincts WHERE vector_dims(embedding) = 1024")
                .into(Integer.class);
    }

    private Integer dims(UUID id) {
        return dsl.fetchOne("SELECT vector_dims(embedding) AS d FROM instincts WHERE id = ?", id)
                .get("d", Integer.class);
    }

    private UUID insertInstinct(String trigger, String action, String retiredAtSql, Float[] embedding) {
        UUID id = UUID.randomUUID();
        dsl.execute("INSERT INTO instincts (id, scope_kind, trigger_text, action_text, source, embedding, "
                + "retired_at, retired_reason, created_by) VALUES (?, 'global', ?, ?, 'user_rule', ?::vector, "
                + (retiredAtSql == null ? "NULL, NULL" : retiredAtSql + ", 'manual'") + ", 'test')",
                id, trigger, action, embedding);
        return id;
    }

    private static Float[] vec(int n) {
        Float[] v = new Float[n];
        java.util.Arrays.fill(v, 0.1f);
        return v;
    }
}
