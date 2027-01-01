package com.hivemem.write;

import com.hivemem.attachment.AttachmentRepository;
import com.hivemem.auth.AuthPrincipal;
import com.hivemem.auth.AuthRole;
import com.hivemem.cells.CellReadRepository;
import com.hivemem.chunk.CellChunkRepository;
import com.hivemem.consumption.DocumentDedupRepository;
import com.hivemem.embedding.EmbeddingClient;
import com.hivemem.embedding.FixedEmbeddingClient;
import com.hivemem.ocr.OcrRepository;
import com.hivemem.search.CellSearchRepository;
import com.hivemem.search.DataQualityRepository;
import com.hivemem.search.DocumentListRepository;
import com.hivemem.search.FacetRepository;
import com.hivemem.summarize.SummarizerRepository;
import com.hivemem.sync.OpDto;
import com.hivemem.sync.OpLogBackfillRunner;
import com.hivemem.sync.OpReplayer;
import org.jooq.DSLContext;
import org.jooq.Record;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import tools.jackson.databind.ObjectMapper;

import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * A revision by the agent role is a proposal: the committed version stays live until the proposal
 * is approved, and no order of events leaves two live committed versions of one cell or fact.
 */
@Testcontainers
@ActiveProfiles("test")
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.NONE)
@Import(ChangeProposalIntegrationTest.TestConfig.class)
class ChangeProposalIntegrationTest {

    private static final AuthPrincipal AGENT = new AuthPrincipal("agent-1", AuthRole.AGENT);
    private static final AuthPrincipal WRITER = new AuthPrincipal("writer-1", AuthRole.WRITER);
    private static final AuthPrincipal SYSTEM = new AuthPrincipal("system-ocr", AuthRole.ADMIN);
    private static final OffsetDateTime EVENT_TIME = OffsetDateTime.parse("2026-02-03T00:00:00Z");

    @TestConfiguration(proxyBeanMethods = false)
    static class TestConfig {
        @Bean @Primary
        EmbeddingClient testEmbeddingClient() { return new FixedEmbeddingClient(); }
    }

    @Container
    static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>("pgvector/pgvector:pg17")
            .withDatabaseName("hivemem").withUsername("hivemem").withPassword("hivemem")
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

    @Autowired DSLContext dsl;
    @Autowired WriteToolService writes;
    @Autowired CellReadRepository reads;
    @Autowired CellSearchRepository cellSearch;
    @Autowired DocumentListRepository documents;
    @Autowired FacetRepository facets;
    @Autowired DataQualityRepository quality;
    @Autowired CellChunkRepository chunks;
    @Autowired OpReplayer replayer;
    @Autowired OpLogBackfillRunner backfill;

    private final ObjectMapper json = new ObjectMapper();

    @BeforeEach
    void reset() {
        truncateKnowledge();
        dsl.execute("TRUNCATE ops_log, applied_ops CASCADE");
    }

    private void truncateKnowledge() {
        dsl.execute("TRUNCATE cell_attachments, attachments, facts, tunnels, cells CASCADE");
    }

    // ── Proposing ──────────────────────────────────────────────────────────

    @Test
    void agentRevisionOfACommittedCellLeavesItLive() {
        UUID base = cell("the committed text");
        UUID proposal = revise(AGENT, base, "the proposed text");

        assertThat(state("cells", base)).isEqualTo("committed/live");
        assertThat(state("cells", proposal)).isEqualTo("pending/live");
        assertThat(parentOf("cells", proposal)).isEqualTo(base);
        assertThat(liveCommittedCells()).containsExactly(base);
        assertThat(cellSearch.rankedSearch(null, "text", null, null, null, 10,
                0.3, 0.3, 0.1, 0.1, 0.1, 0.1, null, null, null))
                .extracting(r -> r.id()).containsExactly(base);
    }

    @Test
    void agentRevisionOfACommittedFactLeavesItLive() {
        UUID base = fact("blue");
        UUID proposal = reviseFact(AGENT, base, "green");

        assertThat(state("facts", base)).isEqualTo("committed/live");
        assertThat(state("facts", proposal)).isEqualTo("pending/live");
        assertThat(reads.timeMachine("SYNTHETIC HOUSE", null, null, 10))
                .extracting(f -> f.get("object")).containsExactly("blue");
    }

    // ── Deciding ───────────────────────────────────────────────────────────

    @Test
    void approvalSwapsTheCellVersions() {
        UUID base = cell("v1");
        UUID attachment = attach(base);
        UUID proposal = revise(AGENT, base, "v2");

        Map<String, Object> result = writes.approvePending(List.of(proposal), "committed");

        assertThat(result).containsEntry("count", 1).doesNotContainKey("outdated");
        assertThat(state("cells", base)).isEqualTo("committed/closed");
        assertThat(liveCommittedCells()).containsExactly(proposal);
        assertThat(dsl.fetchOne("SELECT valid_from FROM cells WHERE id = ?", proposal)
                .get(0, OffsetDateTime.class).toInstant()).isEqualTo(EVENT_TIME.toInstant());
        assertThat(dsl.fetchValue("SELECT count(*) FROM cell_attachments WHERE cell_id = ? AND attachment_id = ?",
                proposal, attachment)).isEqualTo(1L);
        // The approved version can be revised like any other.
        UUID next = revise(WRITER, proposal, "v3");
        assertThat(liveCommittedCells()).containsExactly(next);
    }

    @Test
    void approvedFactStartsWhenTheOldOneEnds() {
        UUID base = fact("blue");
        UUID proposal = reviseFact(AGENT, base, "green");
        OffsetDateTime proposed = validFrom(proposal);

        assertThat(writes.approvePending(List.of(proposal), "committed")).containsEntry("count", 1);

        OffsetDateTime closed = dsl.fetchOne("SELECT valid_until FROM facts WHERE id = ?", base)
                .get(0, OffsetDateTime.class);
        assertThat(closed).isNotNull();
        assertThat(validFrom(proposal)).isEqualTo(closed).isAfter(proposed);
        for (OffsetDateTime moment : List.of(proposed, closed.minusNanos(1000), closed, closed.plusSeconds(1))) {
            assertThat(reads.timeMachine("SYNTHETIC HOUSE", moment, null, 10)).as("facts at %s", moment).hasSize(1);
        }
    }

    @Test
    void rejectionLeavesTheCommittedVersionUntouched() {
        UUID base = cell("v1");
        UUID byApprovePending = revise(AGENT, base, "v2a");
        UUID byRejectCell = revise(AGENT, base, "v2b");
        UUID baseFact = fact("blue");
        UUID factProposal = reviseFact(AGENT, baseFact, "green");

        assertThat(writes.approvePending(List.of(byApprovePending, factProposal), "rejected")).containsEntry("count", 2);
        writes.rejectCell(WRITER, byRejectCell, "no");

        assertThat(state("cells", byApprovePending)).isEqualTo("rejected/live");
        assertThat(state("cells", byRejectCell)).isEqualTo("rejected/live");
        assertThat(liveCommittedCells()).containsExactly(base);
        assertThat(liveCommittedFacts()).containsExactly(baseFact);
    }

    // ── Outdated proposals ─────────────────────────────────────────────────

    @Test
    void proposalForAReplacedCellStaysPendingAndIsReported() {
        UUID base = cell("v1");
        UUID proposal = revise(AGENT, base, "proposal");
        UUID newer = revise(WRITER, base, "v2");
        UUID fresh = revise(AGENT, newer, "fits");
        long opsBefore = ops("approve_pending");

        assertThat(writes.approvePending(List.of(proposal), "committed"))
                .containsEntry("count", 0).containsEntry("outdated", List.of(proposal.toString()));
        assertThat(ops("approve_pending")).as("nothing decided, nothing to replay").isEqualTo(opsBefore);
        assertThat(state("cells", proposal)).isEqualTo("pending/live");
        assertThat(liveCommittedCells()).containsExactly(newer);

        assertThat(writes.approvePending(List.of(proposal, fresh), "committed"))
                .containsEntry("count", 1).containsEntry("outdated", List.of(proposal.toString()));
        assertThat(dsl.fetchValue("SELECT payload->>'ids' FROM ops_log WHERE op_type = 'approve_pending'").toString())
                .contains(fresh.toString()).doesNotContain(proposal.toString());
        assertThat(liveCommittedCells()).containsExactly(fresh);

        assertThat(writes.approvePending(List.of(proposal), "rejected")).containsEntry("count", 1);
        assertThat(state("cells", proposal)).isEqualTo("rejected/live");
        assertThat(liveCommittedCells()).containsExactly(fresh);
    }

    @Test
    void proposalForARetiredBaseIsOutdated() {
        UUID base = cell("v1");
        UUID proposal = revise(AGENT, base, "proposal");
        writes.rejectCell(WRITER, base, "wrong");
        UUID baseFact = fact("blue");
        UUID factProposal = reviseFact(AGENT, baseFact, "green");
        writes.kgInvalidate(baseFact);

        assertThat(writes.approvePending(List.of(proposal, factProposal), "committed")).containsEntry("count", 0)
                .containsEntry("outdated", List.of(proposal.toString(), factProposal.toString()));
        assertThat(liveCommittedCells()).isEmpty();
        assertThat(liveCommittedFacts()).isEmpty();
    }

    @Test
    void firstOfSeveralProposalsInOneCallWins() {
        UUID base = cell("v1");
        UUID first = revise(AGENT, base, "a");
        UUID second = revise(AGENT, base, "b");
        UUID baseFact = fact("blue");
        UUID firstFact = reviseFact(AGENT, baseFact, "green");
        UUID secondFact = reviseFact(AGENT, baseFact, "red");

        // Request order decides, not age; a repeated id counts once.
        assertThat(writes.approvePending(List.of(second, first, second, secondFact, firstFact), "committed"))
                .containsEntry("count", 2)
                .containsEntry("outdated", List.of(first.toString(), firstFact.toString()));
        assertThat(liveCommittedCells()).containsExactly(second);
        assertThat(liveCommittedFacts()).containsExactly(secondFact);
    }

    // ── Proposals written by older servers ─────────────────────────────────

    @Test
    void legacyProposalWithABaseItClosedItselfCanBeApproved() {
        UUID base = cell("v1");
        UUID proposal = revise(AGENT, base, "v2");
        makeLegacy("cells", base, proposal);
        UUID baseFact = fact("blue");
        UUID factProposal = reviseFact(AGENT, baseFact, "green");
        makeLegacy("facts", baseFact, factProposal);

        assertThat(writes.approvePending(List.of(proposal, factProposal), "committed"))
                .containsEntry("count", 2).doesNotContainKey("outdated");
        assertThat(liveCommittedCells()).containsExactly(proposal);
        assertThat(liveCommittedFacts()).containsExactly(factProposal);
    }

    @Test
    void closedBaseWithALiveSuccessorIsNotALegacyCase() {
        UUID base = cell("v1");
        UUID proposal = revise(AGENT, base, "v2");
        UUID successor = revise(WRITER, base, "v3");
        makeLegacy("cells", base, proposal);

        assertThat(writes.approvePending(List.of(proposal), "committed"))
                .containsEntry("outdated", List.of(proposal.toString()));
        assertThat(liveCommittedCells()).containsExactly(successor);
    }

    // ── Revising a proposal ────────────────────────────────────────────────

    @Test
    void revisedProposalKeepsItsLinkToTheCommittedBase() {
        UUID base = cell("v1");
        UUID first = revise(AGENT, base, "draft 1");
        UUID second = revise(AGENT, first, "draft 2");
        assertThat(state("cells", base)).isEqualTo("committed/live");
        assertThat(state("cells", first)).isEqualTo("pending/closed");

        assertThat(writes.approvePending(List.of(first), "committed"))
                .containsEntry("count", 0).containsEntry("outdated", List.of(first.toString()));
        // Settling the replaced draft does not cut the chain.
        writes.approvePending(List.of(first), "rejected");

        assertThat(writes.approvePending(List.of(second), "committed")).containsEntry("count", 1);
        assertThat(state("cells", base)).isEqualTo("committed/closed");
        assertThat(liveCommittedCells()).containsExactly(second);
        assertThat(reads.cellHistory(second)).hasSize(3);
    }

    @Test
    void writerRevisingAProposalReplacesTheCommittedBaseToo() {
        UUID base = cell("v1");
        UUID proposal = revise(AGENT, base, "draft");
        UUID committed = revise(WRITER, proposal, "v2");
        UUID baseFact = fact("blue");
        UUID factProposal = reviseFact(AGENT, baseFact, "green");
        UUID committedFact = reviseFact(WRITER, factProposal, "red");

        assertThat(liveCommittedCells()).containsExactly(committed);
        assertThat(state("cells", proposal)).isEqualTo("pending/closed");
        assertThat(liveCommittedFacts()).containsExactly(committedFact);
        assertThat(reads.timeMachine("SYNTHETIC HOUSE", OffsetDateTime.now().plusMinutes(1), null, 10)).hasSize(1);
    }

    @Test
    void writerCannotCommitAnOutdatedOrRejectedProposalBesideANewerVersion() {
        UUID base = cell("v1");
        UUID outdated = revise(AGENT, base, "draft a");
        UUID rejected = revise(AGENT, base, "draft b");
        writes.rejectCell(WRITER, rejected, null);
        UUID newer = revise(WRITER, base, "v2");

        for (UUID id : List.of(outdated, rejected)) {
            assertThatThrownBy(() -> revise(WRITER, id, "v3"))
                    .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("outdated");
        }
        assertThat(liveCommittedCells()).containsExactly(newer);
    }

    @Test
    void writerRevivingARejectedProposalReplacesTheBase() {
        UUID base = cell("v1");
        UUID proposal = revise(AGENT, base, "draft");
        writes.rejectCell(WRITER, proposal, null);

        UUID revived = revise(WRITER, proposal, "v2");

        assertThat(liveCommittedCells()).containsExactly(revived);
    }

    @Test
    void newPendingCellWithoutABaseBehavesAsBefore() {
        // Uploads are stored pending; OCR revises them as a system service and the result is committed.
        UUID upload = pendingCell("scan.pdf");
        UUID recognised = revise(SYSTEM, upload, "recognised text");
        assertThat(liveCommittedCells()).containsExactly(recognised);

        UUID note = pendingCell("new note");
        assertThat(writes.approvePending(List.of(note), "committed")).containsEntry("count", 1);
        assertThat(liveCommittedCells()).containsExactlyInAnyOrder(recognised, note);
    }

    // ── Concurrency ────────────────────────────────────────────────────────

    @Test
    void concurrentDecisionsNeverLeaveTwoLiveVersions() throws Exception {
        ExecutorService pool = Executors.newFixedThreadPool(3);
        try {
            for (int round = 0; round < 40; round++) {
                truncateKnowledge();
                UUID base = cell("v1");
                UUID a = revise(AGENT, base, "a");
                UUID b = revise(AGENT, base, "b");
                UUID baseFact = fact("blue");
                UUID fa = reviseFact(AGENT, baseFact, "green");
                UUID fb = reviseFact(AGENT, baseFact, "red");
                CyclicBarrier start = new CyclicBarrier(3);
                List<Callable<Object>> work = List.of(
                        () -> writes.approvePending(List.of(a, b, fa, fb), "committed"),
                        () -> writes.approvePending(List.of(fb, b, fa, a), "committed"),
                        () -> {
                            try {
                                return revise(WRITER, base, "c");
                            } catch (IllegalArgumentException alreadyRevised) {
                                return alreadyRevised;
                            }
                        });
                List<Future<Object>> futures = new ArrayList<>();
                for (Callable<Object> task : work) {
                    futures.add(pool.submit(() -> {
                        start.await();
                        return task.call();
                    }));
                }
                for (Future<Object> f : futures) {
                    f.get(); // no deadlock, no unexpected failure
                }
                assertThat(liveCommittedCells()).as("cells, round %d", round).hasSize(1);
                assertThat(liveCommittedFacts()).as("facts, round %d", round).hasSize(1);
            }
        } finally {
            pool.shutdownNow();
        }
    }

    // ── Everything else that reads cells ───────────────────────────────────

    @Test
    void listsShowADocumentWithAProposalOnce() {
        UUID base = cell("v1");
        attach(base);
        UUID proposal = revise(AGENT, base, "v2");
        UUID other = pendingCell("another upload");

        assertThat(listed(null)).containsExactly(base.toString());
        assertThat(listed("all")).containsExactlyInAnyOrder(base.toString(), other.toString());
        assertThat(listed("pending")).containsExactlyInAnyOrder(proposal.toString(), other.toString());
        assertThat(cellSearch.browseByFilter("documents", null, null, 10, null, "all", null))
                .extracting(r -> r.id()).containsExactlyInAnyOrder(base, other);
        assertThat(cellSearch.rankedSearch(null, "v2 v1 upload", null, null, null, 10,
                0.3, 0.3, 0.1, 0.1, 0.1, 0.1, null, "all", null))
                .extracting(r -> r.id()).doesNotContain(proposal);

        var counts = facets.facetCounts("documents", null, null, null, null, null, null, List.of("realm", "status"), 10);
        assertThat(counts.get("realm")).extracting(e -> e.get("count")).containsExactly(2);
        assertThat(counts.get("status")).contains(Map.of("value", "pending", "count", 2));
    }

    @Test
    void approvalQueueNamesTheBaseAndSkipsReplacedDrafts() {
        UUID base = cell("v1");
        UUID draft = revise(AGENT, base, "draft 1");
        UUID proposal = revise(AGENT, draft, "draft 2");
        UUID note = pendingCell("new note");
        UUID baseFact = fact("blue");
        UUID factProposal = reviseFact(AGENT, baseFact, "green");

        List<Map<String, Object>> queue = reads.pendingApprovals();

        assertThat(queue).extracting(i -> i.get("id"))
                .containsExactlyInAnyOrder(proposal.toString(), note.toString(), factProposal.toString());
        assertThat(queue).extracting(i -> String.valueOf(i.get("revises")))
                .containsExactlyInAnyOrder(base.toString(), "null", baseFact.toString());
        assertThat(((Number) reads.statusSnapshot().get("pending")).intValue()).isEqualTo(3);
    }

    @Test
    void dedupAndQualityReportsIgnoreProposals() {
        UUID base = cell("v1");
        dsl.execute("UPDATE cells SET source = 'consumption:scan.pdf'");
        UUID proposal = revise(AGENT, base, "v1 with a small correction");
        DocumentDedupRepository dedup = new DocumentDedupRepository(dsl);

        assertThat(dedup.findTarget(base)).isPresent();
        assertThat(dedup.findTarget(proposal)).isEmpty();
        assertThat(dedup.countLiveConsumptionCellsAfter(null, null)).isEqualTo(1);
        assertThat(quality.disconnected()).containsEntry("count", 1L);
        assertThat(quality.duplicatePairs(new FixedEmbeddingClient().getInfo().dimension(), 0.0, 10)).isEmpty();
    }

    @Test
    void backgroundServicesDoNotTouchAProposal() {
        UUID base = cell("v1");
        dsl.execute("UPDATE cells SET tags = ARRAY['ocr_pending','vision_pending','needs_summary','kroki_pending']::text[]");
        UUID proposal = revise(AGENT, base, "long text ".repeat(200));

        SummarizerRepository summarizer = new SummarizerRepository(dsl);
        assertThat(summarizer.findCellsNeedingSummary(10)).containsExactly(base);
        assertThat(summarizer.findCellSnapshot(proposal)).isEmpty();
        assertThat(new OcrRepository(dsl).findCellsPendingOcr(10)).containsExactly(base);
        assertThat(new AttachmentRepository(dsl).findCellsWithVisionPending(10)).containsExactly(base);
        assertThat(chunks.selectCandidates(100, 10)).isEmpty();

        // A stage that ended on the base must not run again over the approved text.
        dsl.execute("UPDATE cells SET tags = array_remove(tags, 'vision_pending') WHERE id = ?", base);
        writes.approvePending(List.of(proposal), "committed");
        assertThat(tags(proposal)).containsExactlyInAnyOrder("ocr_pending", "needs_summary", "kroki_pending");
    }

    @Test
    void diagramThumbnailComesFromTheCommittedVersion() {
        UUID base = cell("graph TD; A-->B");
        UUID attachment = attach(base);
        dsl.execute("UPDATE attachments SET mime_type = 'text/x-mermaid', s3_key_thumbnail = NULL WHERE id = ?", attachment);
        revise(AGENT, base, "graph TD; A-->C");

        assertThat(new AttachmentRepository(dsl).findDiagramsWithoutThumbnail(java.util.Set.of("text/x-mermaid"), 10))
                .extracting(AttachmentRepository.DiagramRow::cellId).containsExactly(base);
    }

    @Test
    void approvalKeepsInPlaceChangesMadeToTheBaseMeanwhile() {
        UUID base = cell("v1");
        UUID proposal = revise(AGENT, base, "v2");
        writes.reclassifyCell(WRITER, base, "archive", "moved", null, null);
        writes.addTags(WRITER, base, List.of("kept"));
        writes.updateCellMeta(WRITER, base, "invoice", null, null, null);

        writes.approvePending(List.of(proposal), "committed");

        Record r = dsl.fetchOne("SELECT realm, topic, document_type FROM cells WHERE id = ?", proposal);
        assertThat(r.intoList()).containsExactly("archive", "moved", "invoice");
        assertThat(tags(proposal)).contains("kept");
    }

    // ── Sync ───────────────────────────────────────────────────────────────

    @Test
    void peerReachesTheSameState() {
        UUID base = cell("v1");
        UUID draft = revise(AGENT, base, "draft");
        UUID proposal = revise(AGENT, draft, "draft 2");
        UUID loser = revise(AGENT, base, "other idea");
        writes.reclassifyCell(WRITER, base, "archive", null, null, null);
        writes.approvePending(List.of(proposal, loser), "committed");
        UUID second = cell("second");
        UUID direct = revise(WRITER, revise(AGENT, second, "second draft"), "second v2");
        UUID third = cell("third");
        writes.rejectCell(WRITER, revise(AGENT, third, "no"), null);
        UUID baseFact = fact("blue");
        UUID factDraft = reviseFact(AGENT, baseFact, "green");
        UUID factProposal = reviseFact(AGENT, factDraft, "lime");
        UUID factLoser = reviseFact(AGENT, baseFact, "red");
        writes.approvePending(List.of(factProposal, factLoser), "committed");
        List<String> before = snapshot();
        assertThat(liveCommittedCells()).containsExactlyInAnyOrder(proposal, direct, third);

        replayOn(emptyPeer());

        assertThat(snapshot()).isEqualTo(before);
        // The peer can go on deciding by itself.
        assertThat(writes.approvePending(List.of(loser, factLoser), "committed")).containsEntry("count", 0);
    }

    @Test
    void approvalFromAnOlderServerDoesNotDuplicateOnThisPeer() {
        UUID base = cell("v1");
        UUID a = revise(AGENT, base, "a");
        UUID b = revise(AGENT, base, "b");

        // An older server lists every id it was asked about.
        replay("approve_pending", Map.of("ids", List.of(a.toString(), b.toString()), "decision", "committed", "count", 2));

        assertThat(liveCommittedCells()).containsExactly(a);
        assertThat(state("cells", b)).isEqualTo("pending/live");
    }

    @Test
    void backfilledProposalKeepsItsBaseOnANewPeer() {
        UUID base = cell("v1");
        UUID proposal = revise(AGENT, revise(AGENT, base, "draft 1"), "draft 2");
        UUID baseFact = fact("blue");
        UUID factProposal = reviseFact(AGENT, baseFact, "green");
        dsl.execute("TRUNCATE ops_log CASCADE");
        backfill.runBackfill();

        replayOn(emptyPeer());

        assertThat(writes.approvePending(List.of(proposal, factProposal), "committed")).containsEntry("count", 2);
        assertThat(liveCommittedCells()).containsExactly(proposal);
        assertThat(liveCommittedFacts()).containsExactly(factProposal);
    }

    // ── Helpers ────────────────────────────────────────────────────────────

    private UUID cell(String content) {
        return add(content, "committed");
    }

    private UUID pendingCell(String content) {
        return add(content, "pending");
    }

    private UUID add(String content, String status) {
        return UUID.fromString(writes.addCell(WRITER, content, "documents", "facts", "synthetic", "system",
                List.of("t"), 3, "summary of " + content, null, null, null, status, EVENT_TIME, null)
                .get("id").toString());
    }

    private UUID revise(AuthPrincipal who, UUID id, String content) {
        return UUID.fromString(writes.reviseCell(who, id, content, "summary of it").get("new_id").toString());
    }

    private UUID fact(String object) {
        return UUID.fromString(writes.kgAdd(WRITER, "SYNTHETIC HOUSE", "has_colour", object, 1.0, null,
                "committed", OffsetDateTime.now().minusDays(1), "insert").get("id").toString());
    }

    private UUID reviseFact(AuthPrincipal who, UUID id, String object) {
        return UUID.fromString(writes.reviseFact(who, id, object).get("new_id").toString());
    }

    private UUID attach(UUID cellId) {
        UUID id = UUID.randomUUID();
        dsl.execute("INSERT INTO attachments (id, file_hash, mime_type, original_filename, size_bytes, "
                + "s3_key_original, uploaded_by) VALUES (?, ?, 'application/pdf', 'scan.pdf', 1, 'k', 'tester')",
                id, id.toString());
        dsl.execute("INSERT INTO cell_attachments (cell_id, attachment_id, extraction_source) VALUES (?, ?, true)",
                cellId, id);
        return id;
    }

    /** The shape servers up to 9.51 wrote: the proposal closed the committed version. */
    private void makeLegacy(String table, UUID base, UUID proposal) {
        dsl.execute("UPDATE " + table + " SET valid_until = (SELECT created_at FROM " + table + " WHERE id = ?) WHERE id = ?",
                proposal, base);
    }

    private String state(String table, UUID id) {
        return dsl.fetchOne("SELECT status || CASE WHEN valid_until IS NULL THEN '/live' ELSE '/closed' END FROM "
                + table + " WHERE id = ?", id).get(0, String.class);
    }

    private UUID parentOf(String table, UUID id) {
        return dsl.fetchOne("SELECT parent_id FROM " + table + " WHERE id = ?", id).get(0, UUID.class);
    }

    private OffsetDateTime validFrom(UUID factId) {
        return dsl.fetchOne("SELECT valid_from FROM facts WHERE id = ?", factId).get(0, OffsetDateTime.class);
    }

    private List<String> tags(UUID id) {
        return List.of(dsl.fetchOne("SELECT tags FROM cells WHERE id = ?", id).get(0, String[].class));
    }

    private List<UUID> liveCommittedCells() {
        return dsl.fetch("SELECT id FROM active_cells").map(r -> r.get(0, UUID.class));
    }

    private List<UUID> liveCommittedFacts() {
        return dsl.fetch("SELECT id FROM active_facts").map(r -> r.get(0, UUID.class));
    }

    private List<Object> listed(String status) {
        return documents.listDocuments("documents", null, null, null, status, "newest", 10, 0)
                .stream().map(d -> d.get("id")).toList();
    }

    private long ops(String type) {
        return dsl.fetchOne("SELECT count(*) FROM ops_log WHERE op_type = ?", type).get(0, Long.class);
    }

    private List<String> snapshot() {
        return dsl.fetch("""
                SELECT 'cell ' || id || ' ' || coalesce(parent_id::text, '-') || ' ' || status || ' '
                       || (valid_until IS NULL) || ' ' || realm || ' ' || content AS line FROM cells
                UNION ALL
                SELECT 'fact ' || id || ' ' || coalesce(parent_id::text, '-') || ' ' || status || ' '
                       || (valid_until IS NULL) || ' ' || object FROM facts
                ORDER BY line
                """).map(r -> r.get(0, String.class));
    }

    /** Takes the ops written so far and clears the knowledge, as a peer that has seen nothing. */
    private List<OpDto> emptyPeer() {
        List<OpDto> ops = new ArrayList<>();
        for (Record r : dsl.fetch("SELECT seq, op_id, op_type, payload::text AS payload, created_at FROM ops_log ORDER BY seq")) {
            ops.add(new OpDto(r.get("seq", Long.class), r.get("op_id", UUID.class), r.get("op_type", String.class),
                    json.readTree(r.get("payload", String.class)), r.get("created_at", OffsetDateTime.class)));
        }
        truncateKnowledge();
        return ops;
    }

    private void replayOn(List<OpDto> ops) {
        for (OpDto op : ops) {
            assertThat(replayer.replay(UUID.randomUUID(), op)).as(op.opType())
                    .isEqualTo(OpReplayer.ReplayResult.REPLAYED);
        }
    }

    private void replay(String type, Map<String, Object> payload) {
        assertThat(replayer.replay(UUID.randomUUID(), new OpDto(1L, UUID.randomUUID(), type,
                json.valueToTree(payload), OffsetDateTime.now()))).isEqualTo(OpReplayer.ReplayResult.REPLAYED);
    }
}
