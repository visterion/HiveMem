package com.hivemem.cells;

import com.hivemem.auth.AuthRole;
import com.hivemem.auth.LoginController;
import com.hivemem.auth.TokenService;
import com.hivemem.embedding.EmbeddingClient;
import com.hivemem.embedding.FixedEmbeddingClient;
import org.jooq.DSLContext;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** The balanced graph selection behind {@code /api/gui/graph}, over HTTP and a real database. */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.MOCK)
@AutoConfigureMockMvc
@ActiveProfiles("test")
@Testcontainers
@Import(GraphReadRepositoryTest.TestConfig.class)
class GraphReadRepositoryTest {

    private static final OffsetDateTime BASE = OffsetDateTime.parse("2026-01-01T00:00:00Z");

    @Container
    static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>("pgvector/pgvector:pg17")
            .withDatabaseName("hivemem")
            .withUsername("hivemem")
            .withPassword("hivemem")
            .withCreateContainerCmdModifier(cmd -> cmd.withHostConfig(
                    (cmd.getHostConfig() == null
                            ? new com.github.dockerjava.api.model.HostConfig()
                            : cmd.getHostConfig())
                            .withSecurityOpts(List.of("apparmor=unconfined"))));

    @DynamicPropertySource
    static void registerProperties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.datasource.driver-class-name", POSTGRES::getDriverClassName);
    }

    @TestConfiguration(proxyBeanMethods = false)
    static class TestConfig {
        @Bean
        @Primary
        EmbeddingClient embeddingClient() {
            return new FixedEmbeddingClient();
        }
    }

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private DSLContext dslContext;

    @Autowired
    private ObjectMapper objectMapper;

    @Autowired
    @Qualifier("dbTokenService")
    private TokenService tokenService;

    private MockHttpSession session;

    @BeforeEach
    void reset() {
        dslContext.execute("TRUNCATE TABLE tunnels, cells, api_tokens CASCADE");
        session = new MockHttpSession();
        session.setAttribute(LoginController.SESSION_TOKEN_KEY,
                tokenService.createToken("graph-test-admin", AuthRole.ADMIN, null, null, null));
    }

    @Test
    void emptyStoreGivesEmptyLists() throws Exception {
        JsonNode graph = graph();

        assertThat(graph.path("realms").size()).isZero();
        assertThat(graph.path("cells").size()).isZero();
        assertThat(graph.path("tunnels").size()).isZero();
    }

    @Test
    void realmWithExactly169CellsIsShownWhole() throws Exception {
        seed("alpha", 169);

        JsonNode graph = graph();

        assertThat(graph.path("cells").size()).isEqualTo(169);
        assertThat(graph.path("realms").get(0).path("cell_count").asInt()).isEqualTo(169);
        assertThat(graph.path("realms").get(0).path("shown").asInt()).isEqualTo(169);
    }

    @Test
    void realmWith170CellsIsCappedAndReportsTheTrueTotal() throws Exception {
        List<UUID> cells = seed("alpha", 170);

        JsonNode graph = graph();

        assertThat(graph.path("cells").size()).isEqualTo(169);
        assertThat(graph.path("realms").get(0).path("cell_count").asInt()).isEqualTo(170);
        assertThat(graph.path("realms").get(0).path("shown").asInt()).isEqualTo(169);
        // All unlinked and unrated: the single cell left out is the oldest one.
        assertThat(ids(graph)).doesNotContain(cells.get(0).toString());
    }

    @Test
    void cellWithCrossRealmLinkComesBeforeABetterConnectedOne() throws Exception {
        List<UUID> alpha = seed("alpha", 200);
        UUID beta = cell("beta", null, BASE);
        UUID bridge = alpha.get(0);
        UUID hub = alpha.get(1);
        link(bridge, beta);
        for (int i = 2; i < 12; i++) {
            link(hub, alpha.get(i));
        }

        JsonNode graph = graph();

        assertThat(ids(graph).subList(0, 2)).containsExactly(bridge.toString(), hub.toString());
        assertThat(graph.path("cells").get(0).path("degree").asInt()).isEqualTo(1);
        assertThat(graph.path("cells").get(1).path("degree").asInt()).isEqualTo(10);
    }

    @Test
    void theNewestOfTheRestArePresentThoughUnlinked() throws Exception {
        List<UUID> linked = seed("alpha", 128);
        for (int i = 0; i < 128; i += 2) {
            link(linked.get(i), linked.get(i + 1));
        }
        List<UUID> unlinked = new ArrayList<>();
        for (int i = 0; i < 60; i++) {
            unlinked.add(cell("alpha", null, BASE.plusDays(1).plusMinutes(i)));
        }

        JsonNode graph = graph();

        // 127 linked cells fill the first block; the 128th linked one is older than the newest 42.
        List<String> delivered = ids(graph);
        assertThat(delivered).hasSize(169);
        assertThat(delivered.subList(127, 169))
                .containsExactlyElementsOf(unlinked.subList(18, 60).reversed().stream()
                        .map(UUID::toString).toList());
    }

    @Test
    void ranksByDegreeThenImportanceWithNullLastThenAge() throws Exception {
        UUID olderUnrated = cell("alpha", null, BASE);
        UUID newerUnrated = cell("alpha", null, BASE.plusDays(1));
        UUID rated = cell("alpha", 1, BASE);
        UUID important = cell("alpha", 5, BASE);
        UUID first = cell("alpha", null, BASE);
        UUID second = cell("alpha", null, BASE.minusDays(1));
        link(first, second);

        assertThat(ids(graph())).containsExactly(
                first.toString(), second.toString(), important.toString(), rated.toString(),
                newerUnrated.toString(), olderUnrated.toString());
    }

    @Test
    void equalRanksGiveTheSameOrderEveryTime() throws Exception {
        List<String> all = new ArrayList<>();
        for (int i = 0; i < 180; i++) {
            all.add(cell("alpha", null, BASE).toString());
        }
        all.sort(null);

        List<String> once = ids(graph());
        List<String> twice = ids(graph());

        assertThat(once).containsExactlyElementsOf(all.subList(0, 169));
        assertThat(twice).isEqualTo(once);
    }

    @Test
    void realmsAreOrderedBySizeThenNameWithNullLast() throws Exception {
        seed("gamma", 2);
        seed(null, 2);
        seed("beta", 2);
        seed("zeta", 3);

        JsonNode graph = graph();

        List<String> names = new ArrayList<>();
        graph.path("realms").forEach(r -> names.add(r.path("name").isNull() ? null : r.path("name").asString()));
        assertThat(names).containsExactly("zeta", "beta", "gamma", null);
        List<String> cellRealms = new ArrayList<>();
        graph.path("cells").forEach(
                c -> cellRealms.add(c.path("realm").isNull() ? null : c.path("realm").asString()));
        assertThat(cellRealms)
                .containsExactly("zeta", "zeta", "zeta", "beta", "beta", "gamma", "gamma", null, null);
    }

    @Test
    void linkBetweenNullAndNamedRealmCountsAsCrossRealm() throws Exception {
        UUID loose = cell(null, null, BASE);
        UUID named = cell("alpha", null, BASE);
        UUID hub = cell("alpha", null, BASE);
        UUID other = cell("alpha", null, BASE);
        UUID third = cell("alpha", null, BASE);
        link(named, loose);
        link(hub, other);
        link(hub, third);

        assertThat(ids(graph()).get(0)).isEqualTo(named.toString());
    }

    @Test
    void cellRowIsSlimAndTitled() throws Exception {
        UUID id = UUID.randomUUID();
        dslContext.execute("""
                INSERT INTO cells (id, content, summary, realm, signal, topic, importance, status)
                VALUES (?, ?, ?, 'alpha', 'facts', 'synthetic', 3, 'committed')
                """, id, "body text", "x".repeat(600) + "\nsecond line");

        JsonNode row = graph().path("cells").get(0);

        assertThat(row.propertyNames()).containsExactlyInAnyOrder(
                "id", "realm", "signal", "topic", "title", "importance", "degree");
        assertThat(row.path("title").asString()).isEqualTo("x".repeat(80));
        assertThat(row.path("importance").asInt()).isEqualTo(3);
        assertThat(row.path("signal").asString()).isEqualTo("facts");
        assertThat(row.path("topic").asString()).isEqualTo("synthetic");
    }

    @Test
    void tunnelsPointAtDeliveredCellsByPosition() throws Exception {
        List<UUID> alpha = seed("alpha", 3);
        UUID beta = cell("beta", null, BASE);
        link(alpha.get(0), beta, "duplicate_of");
        link(alpha.get(1), alpha.get(2), "contradicts");

        JsonNode graph = graph();

        List<String> cells = ids(graph);
        List<String> links = new ArrayList<>();
        graph.path("tunnels").forEach(t -> links.add(cells.get(t.get(0).asInt()) + ">"
                + cells.get(t.get(1).asInt()) + ":" + t.get(2).asString()));
        assertThat(links).containsExactlyInAnyOrder(
                alpha.get(0) + ">" + beta + ":duplicate_of",
                alpha.get(1) + ">" + alpha.get(2) + ":contradicts");
    }

    @Test
    void aLinkToAnUndeliveredCellIsNotInTheOutput() throws Exception {
        // 85 linked pairs of equal rank: one cell does not fit, so its link is dropped with it.
        List<UUID> alpha = seed("alpha", 170);
        for (int i = 0; i < 170; i += 2) {
            link(alpha.get(i), alpha.get(i + 1));
        }

        JsonNode graph = graph();

        assertThat(graph.path("cells").size()).isEqualTo(169);
        assertThat(graph.path("tunnels").size()).isEqualTo(84);
        graph.path("tunnels").forEach(t -> {
            assertThat(t.get(0).asInt()).isBetween(0, 168);
            assertThat(t.get(1).asInt()).isBetween(0, 168);
        });
    }

    @Test
    void inactiveCellsAndLinksCountNeitherInDegreeNorInTheOutput() throws Exception {
        UUID a = cell("alpha", null, BASE);
        UUID b = cell("alpha", null, BASE);
        UUID expired = cell("beta", null, BASE);
        UUID pending = cell("beta", null, BASE);
        dslContext.execute("UPDATE cells SET valid_until = now() - interval '1 day' WHERE id = ?", expired);
        dslContext.execute("UPDATE cells SET status = 'pending' WHERE id = ?", pending);
        link(a, expired);
        link(pending, a);
        link(a, b);
        link(b, a, "refines");
        dslContext.execute("UPDATE tunnels SET valid_until = now() - interval '1 day' WHERE relation = 'refines'");

        JsonNode graph = graph();

        assertThat(ids(graph)).containsExactlyInAnyOrder(a.toString(), b.toString());
        assertThat(graph.path("realms").size()).isEqualTo(1);
        assertThat(graph.path("tunnels").size()).isEqualTo(1);
        graph.path("cells").forEach(c -> assertThat(c.path("degree").asInt()).isEqualTo(1));
    }

    @Test
    void cellsByIdsAnswersInRequestOrderWithoutDuplicates() throws Exception {
        UUID a = cell("alpha", null, BASE);
        UUID b = cell("beta", 2, BASE);
        link(a, b);
        UUID expired = cell("alpha", null, BASE);
        dslContext.execute("UPDATE cells SET valid_until = now() - interval '1 day' WHERE id = ?", expired);

        JsonNode rows = cellsByIds(String.join(",", b.toString(), UUID.randomUUID().toString(),
                a.toString(), expired.toString(), b.toString())).path("cells");

        assertThat(rows.size()).isEqualTo(2);
        assertThat(rows.get(0).path("id").asString()).isEqualTo(b.toString());
        assertThat(rows.get(0).path("degree").asInt()).isEqualTo(1);
        assertThat(rows.get(0).path("importance").asInt()).isEqualTo(2);
        assertThat(rows.get(1).path("id").asString()).isEqualTo(a.toString());
        assertThat(rows.get(1).path("importance").isNull()).isTrue();
        assertThat(rows.get(1).propertyNames()).containsExactlyInAnyOrder(
                "id", "realm", "signal", "topic", "title", "importance", "degree");
    }

    @Test
    void cellsByIdsWithoutIdsIsEmpty() throws Exception {
        seed("alpha", 1);

        assertThat(cellsByIds("").path("cells").size()).isZero();
        String body = mockMvc.perform(get("/api/gui/graph/cells").session(session))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        assertThat(objectMapper.readTree(body).path("cells").size()).isZero();
    }

    @Test
    void cellsByIdsTakesAHundredButNotAHundredAndOne() throws Exception {
        List<String> all = seed("alpha", 101).stream().map(UUID::toString).toList();
        String hundred = String.join(",", all.subList(0, 100));

        assertThat(cellsByIds(hundred).path("cells").size()).isEqualTo(100);
        // Only distinct ids count against the limit.
        assertThat(cellsByIds(hundred + "," + all.get(0)).path("cells").size()).isEqualTo(100);
        mockMvc.perform(get("/api/gui/graph/cells").param("ids", String.join(",", all)).session(session))
                .andExpect(status().isBadRequest());
    }

    @Test
    void cellsByIdsRejectsMalformedIds() throws Exception {
        UUID known = cell("alpha", null, BASE);

        for (String ids : new String[] {
                "nope", known + ",nope", "1-1-1-1-1",
                known + ",," + known, known + ",", " " + known, known + " "}) {
            mockMvc.perform(get("/api/gui/graph/cells").param("ids", ids).session(session))
                    .andExpect(status().isBadRequest());
        }
    }

    @Test
    void selfLinksCountNeitherInDegreeNorInTheOutput() throws Exception {
        UUID a = cell("alpha", null, BASE);
        UUID b = cell("alpha", null, BASE.minusDays(1));
        link(a, a);
        link(a, b);

        JsonNode graph = graph();
        JsonNode byId = cellsByIds(a.toString()).path("cells");

        assertThat(graph.path("tunnels").size()).isEqualTo(1);
        assertThat(graph.path("tunnels").get(0).get(0).asInt()).isNotEqualTo(graph.path("tunnels").get(0).get(1).asInt());
        graph.path("cells").forEach(c -> assertThat(c.path("degree").asInt()).isEqualTo(1));
        assertThat(byId.get(0).path("degree").asInt()).isEqualTo(1);
    }

    @Test
    void theCapAppliesToEveryRealmOnItsOwnIncludingNull() throws Exception {
        List<UUID> newestAlpha = seedLinkedPlusNewer("alpha", BASE);
        List<UUID> newestLoose = seedLinkedPlusNewer(null, BASE.plusDays(10));

        JsonNode graph = graph();

        assertThat(graph.path("realms").size()).isEqualTo(2);
        graph.path("realms").forEach(r -> {
            assertThat(r.path("cell_count").asInt()).isEqualTo(188);
            assertThat(r.path("shown").asInt()).isEqualTo(169);
        });
        List<String> delivered = ids(graph);
        assertThat(delivered).hasSize(338);
        // Equal sizes, so "alpha" comes first and the null realm last.
        assertThat(delivered.subList(127, 169)).containsExactlyElementsOf(newest42(newestAlpha));
        assertThat(delivered.subList(296, 338)).containsExactlyElementsOf(newest42(newestLoose));
    }

    @Test
    void titleSkipsLongLeadingWhitespace() throws Exception {
        String padding = " \t\r\n\f".repeat(100);
        UUID bySummary = UUID.randomUUID();
        UUID byContent = UUID.randomUUID();
        dslContext.execute("""
                INSERT INTO cells (id, content, summary, realm, status)
                VALUES (?, 'body', ?, 'alpha', 'committed')
                """, bySummary, padding + "Synthetic summary title");
        dslContext.execute("""
                INSERT INTO cells (id, content, realm, status)
                VALUES (?, ?, 'alpha', 'committed')
                """, byContent, padding + "Synthetic content title");

        JsonNode rows = cellsByIds(bySummary + "," + byContent).path("cells");

        assertThat(rows.get(0).path("title").asString()).isEqualTo("Synthetic summary title");
        assertThat(rows.get(1).path("title").asString()).isEqualTo("Synthetic content title");
        List<String> titles = new ArrayList<>();
        graph().path("cells").forEach(c -> titles.add(c.path("title").asString()));
        assertThat(titles).containsExactlyInAnyOrder("Synthetic summary title", "Synthetic content title");
    }

    private JsonNode graph() {
        return fetch("/api/gui/graph", null);
    }

    private JsonNode cellsByIds(String ids) {
        return fetch("/api/gui/graph/cells", ids);
    }

    private JsonNode fetch(String path, String ids) {
        try {
            var request = get(path).session(session);
            if (ids != null) {
                request.param("ids", ids);
            }
            return objectMapper.readTree(mockMvc.perform(request)
                    .andExpect(status().isOk())
                    .andReturn().getResponse().getContentAsString());
        } catch (Exception e) {
            throw new AssertionError(e);
        }
    }

    private static List<String> ids(JsonNode graph) {
        List<String> ids = new ArrayList<>();
        graph.path("cells").forEach(c -> ids.add(c.path("id").asString()));
        return ids;
    }

    /** Seeds {@code count} unrated cells, each one minute newer than the one before. */
    private List<UUID> seed(String realm, int count) {
        List<UUID> ids = new ArrayList<>();
        for (int i = 0; i < count; i++) {
            ids.add(cell(realm, null, BASE.plusMinutes(i)));
        }
        return ids;
    }

    /** 128 linked cells (64 pairs) and 60 newer unlinked ones; returns the unlinked, oldest first. */
    private List<UUID> seedLinkedPlusNewer(String realm, OffsetDateTime start) {
        List<UUID> linked = new ArrayList<>();
        for (int i = 0; i < 128; i++) {
            linked.add(cell(realm, null, start.plusMinutes(i)));
        }
        for (int i = 0; i < 128; i += 2) {
            link(linked.get(i), linked.get(i + 1));
        }
        List<UUID> unlinked = new ArrayList<>();
        for (int i = 0; i < 60; i++) {
            unlinked.add(cell(realm, null, start.plusDays(1).plusMinutes(i)));
        }
        return unlinked;
    }

    private static List<String> newest42(List<UUID> oldestFirst) {
        return oldestFirst.subList(oldestFirst.size() - 42, oldestFirst.size()).reversed().stream()
                .map(UUID::toString)
                .toList();
    }

    private UUID cell(String realm, Integer importance, OffsetDateTime createdAt) {
        UUID id = UUID.randomUUID();
        dslContext.execute("""
                INSERT INTO cells (id, content, realm, importance, status, created_at, valid_from)
                VALUES (?, 'synthetic cell', ?, ?::smallint, 'committed', ?::timestamptz, ?::timestamptz)
                """, id, realm, importance, createdAt.toString(), createdAt.toString());
        return id;
    }

    private void link(UUID from, UUID to) {
        link(from, to, "related_to");
    }

    private void link(UUID from, UUID to, String relation) {
        dslContext.execute("""
                INSERT INTO tunnels (from_cell, to_cell, relation, status)
                VALUES (?, ?, ?, 'committed')
                """, from, to, relation);
    }
}
