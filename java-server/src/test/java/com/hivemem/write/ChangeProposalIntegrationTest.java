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
import com.hivemem.search.CellSelector;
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
import java.util.concurrent.atomic.AtomicReference;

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
        EmbeddingClient testEmbeddingClient() {
            FixedEmbeddingClient fixed = new FixedEmbeddingClient();
            return new EmbeddingClient() {
                @Override
                public List<Float> encodeDocument(String text) {
                    Runnable once = DURING_EMBEDDING.getAndSet(null);
                    if (once != null) once.run();
                    return fixed.encodeDocument(text);
                }

                @Override
                public com.hivemem.embedding.EmbeddingInfo getInfo() { return fixed.getInfo(); }
            };
        }
    }

    /** Runs once inside the next embedding call: what another client does while a tool is waiting. */
    private static final AtomicReference<Runnable> DURING_EMBEDDING = new AtomicReference<>();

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
    @Autowired com.hivemem.tools.read.GetAttachmentInfoToolHandler attachmentInfo;
    @Autowired OpLogBackfillRunner backfill;

    private final ObjectMapper json = new ObjectMapper();

    @BeforeEach
    void reset() {
        truncateKnowledge();
        dsl.execute("TRUNCATE ops_log, applied_ops, kg_entity CASCADE");
        DURING_EMBEDDING.set(null);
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

    // ── Aliases, renames and bulk edits ────────────────────────────────────

    @Test
    void aliasKeepsAProposalLinkedToItsMovedBase() {
        UUID base = fact("blue");
        UUID draft = reviseFact(AGENT, base, "teal");
        reviseFact(AGENT, draft, "green");

        assertThat(alias()).containsEntry("migrated", 2);

        approveAfterMove("green");
    }

    @Test
    void renameKeepsAProposalLinkedToItsMovedBase() {
        UUID base = fact("blue");
        reviseFact(AGENT, base, "green");

        assertThat(rename()).containsEntry("renamed", 2).containsEntry("matched", 2);

        approveAfterMove("green");
    }

    @Test
    void secondMoveStillKeepsTheLink() {
        reviseFact(AGENT, fact("blue"), "green");
        rename();
        alias();
        approveAfterMove("green");
    }

    @Test
    void movedFactsReachAPeerWithTheirLink() {
        UUID base = fact("blue");
        reviseFact(AGENT, base, "green");
        reviseFact(AGENT, base, "red");
        alias();
        rename();
        List<String> before = snapshot();

        replayOn(emptyPeer());

        assertThat(snapshot()).isEqualTo(before);
        List<UUID> proposals = openFacts("pending");
        assertThat(writes.approvePending(proposals, "committed")).containsEntry("count", 1);
        assertThat(liveCommittedFacts()).containsExactly(proposals.getFirst());
    }

    @Test
    void outdatedAndRejectedFactsStayWhatTheyAreWhenMoved() {
        UUID replaced = fact("blue");
        reviseFact(AGENT, replaced, "outdated by revision");
        reviseFact(WRITER, replaced, "yellow");
        alias();
        UUID outdated = openFacts("pending").getFirst();
        assertThat(writes.approvePending(List.of(outdated), "committed")).containsEntry("count", 0);
        assertThat(liveObjects()).containsExactly("yellow");

        // A rejected base moves along with its proposal and still blocks it.
        truncateKnowledge();
        UUID rejected = fact("blue");
        reviseFact(AGENT, rejected, "outdated by rejection");
        dsl.execute("UPDATE facts SET status = 'rejected' WHERE id = ?", rejected);
        rename();
        assertThat(writes.approvePending(openFacts("pending"), "committed")).containsEntry("count", 0);
        assertThat(liveObjects()).isEmpty();
    }

    @Test
    void legacyProposalCanStillBeApprovedAfterAMove() {
        UUID base = fact("blue");
        UUID proposal = reviseFact(AGENT, base, "green");
        makeLegacy("facts", base, proposal);
        rename();
        assertThat(writes.approvePending(openFacts("pending"), "committed")).containsEntry("count", 1);
        assertThat(liveObjects()).containsExactly("green");
    }

    @Test
    void moveDoesNotUndoADecisionMadeWhileItWasEmbedding() {
        for (java.util.function.Supplier<Map<String, Object>> move
                : List.<java.util.function.Supplier<Map<String, Object>>>of(this::alias, this::rename)) {
            truncateKnowledge();
            UUID base = fact("blue");
            UUID proposal = reviseFact(AGENT, base, "green");
            DURING_EMBEDDING.set(() -> writes.approvePending(List.of(proposal), "committed"));

            Map<String, Object> result = move.get();

            assertThat(liveObjects()).containsExactly("green");
            assertThat(liveCommittedFacts()).containsExactly(proposal);
            assertThat(result.getOrDefault("migrated", result.get("renamed"))).isEqualTo(0);
        }
    }

    @Test
    void proposalMadeWhileAMoveWasEmbeddingBecomesOutdated() {
        UUID base = fact("blue");
        AtomicReference<UUID> late = new AtomicReference<>();
        // By SQL: a revise_fact here would ask for an embedding itself.
        DURING_EMBEDDING.set(() -> late.set(dsl.fetchOne("""
                INSERT INTO facts (parent_id, subject, predicate, object, status)
                SELECT id, subject, predicate, 'late', 'pending' FROM facts WHERE id = ? RETURNING id
                """, base).get(0, UUID.class)));
        rename();

        assertThat(writes.approvePending(List.of(late.get()), "committed"))
                .containsEntry("count", 0).containsEntry("outdated", List.of(late.get().toString()));
        assertThat(liveObjects()).containsExactly("blue");
    }

    @Test
    void bulkEditsDoNotDeadlockWithApprovals() throws Exception {
        CellSelector all = new CellSelector("documents", null, null, null, null, null, null);
        for (int round = 0; round < 40; round++) {
            truncateKnowledge();
            List<UUID> bases = new ArrayList<>();
            List<UUID> proposals = new ArrayList<>();
            for (int i = 0; i < 12; i++) {
                bases.add(cell("v1 " + i));
                proposals.add(revise(AGENT, bases.get(i), "v2 " + i));
            }
            for (int i = 0; i < 12; i++) {
                proposals.add(reviseFact(AGENT, fact("blue " + i), "green " + i));
            }
            List<Callable<Object>> work = List.of(
                    () -> writes.approvePending(proposals, "committed"),
                    () -> writes.bulkTagBySelector(WRITER, all, List.of("bulk"), null, true),
                    () -> writes.bulkTag(WRITER, bases.reversed(), List.of("listed"), null),
                    () -> writes.kgAdd(WRITER, "SYNTHETIC HOUSE", "has_colour", "white", 1.0, null,
                            "committed", null, "supersede"),
                    this::alias);
            runTogether(work);
            assertThat(liveCommittedCells()).as("cells, round %d", round).hasSize(12);
        }
    }

    // ── Long chains and broken links ───────────────────────────────────────

    @Test
    void aVeryLongChainOfDraftsStillFindsItsBase() {
        UUID base = cell("v1");
        UUID draft = revise(AGENT, base, "draft");
        for (int i = 0; i < 130; i++) {
            draft = revise(AGENT, draft, "draft " + i);
        }
        assertThat(reads.pendingApprovals()).extracting(p -> p.get("revises")).containsExactly(base.toString());
        assertThat(listed("all")).containsExactly(base.toString());

        assertThat(writes.approvePending(List.of(draft), "committed")).containsEntry("count", 1);
        assertThat(liveCommittedCells()).containsExactly(draft);
    }

    @Test
    void aCycleCountsAsOutdated() {
        UUID a = pendingCell("a");
        UUID b = pendingCell("b");
        dsl.execute("UPDATE cells SET parent_id = CASE id WHEN ? THEN ?::uuid ELSE ?::uuid END, created_at = now(), "
                + "valid_until = CASE WHEN id = ? THEN NULL ELSE now() END", a, b, a, a);

        assertThat(reads.pendingApprovals()).hasSize(1);
        assertThat(writes.approvePending(List.of(a), "committed")).containsEntry("outdated", List.of(a.toString()));
    }

    @Test
    void queueShowsTheLinkToARejectedBase() {
        UUID base = cell("v1");
        revise(AGENT, base, "v2");
        writes.rejectCell(WRITER, base, null);
        assertThat(reads.pendingApprovals()).extracting(p -> p.get("revises")).containsExactly(base.toString());
    }

    @Test
    void backfillDoesNotTurnAnOutdatedProposalIntoANewItem() {
        UUID base = cell("v1");
        UUID outdated = revise(AGENT, base, "outdated");
        UUID newer = revise(WRITER, base, "v2");
        UUID baseFact = fact("blue");
        UUID outdatedFact = reviseFact(AGENT, baseFact, "green");
        reviseFact(WRITER, baseFact, "yellow");
        UUID legacyBase = cell("legacy v1");
        UUID legacy = revise(AGENT, legacyBase, "legacy v2");
        makeLegacy("cells", legacyBase, legacy);
        // Something that refers to the row must still find it on the peer.
        writes.addTunnel(WRITER, outdated, newer, "related_to", null, "committed");
        dsl.execute("TRUNCATE ops_log CASCADE");
        backfill.runBackfill();

        replayOn(emptyPeer());

        writes.approvePending(List.of(outdated, outdatedFact, legacy), "committed");
        assertThat(liveCommittedCells()).containsExactlyInAnyOrder(newer, legacy);
        assertThat(liveObjects()).containsExactly("yellow");
        assertThat(state("cells", outdated)).isEqualTo("rejected/live");
    }

    // ── Smaller reads ──────────────────────────────────────────────────────

    @Test
    void timeMachineByIngestionShowsAnApprovedFactOnlyFromItsApproval() {
        UUID base = fact("blue");
        UUID proposal = reviseFact(AGENT, base, "green");
        OffsetDateTime proposed = dsl.fetchOne("SELECT clock_timestamp()").get(0, OffsetDateTime.class);
        writes.approvePending(List.of(proposal), "committed");

        assertThat(reads.timeMachine("SYNTHETIC HOUSE", null, proposed, 10))
                .extracting(f -> f.get("object")).containsExactly("blue");
    }

    @Test
    void attachmentInfoNamesTheCommittedCell() {
        UUID base = cell("v1");
        UUID attachment = attach(base);
        UUID v2 = revise(WRITER, base, "v2");
        revise(AGENT, v2, "proposal");

        Map<?, ?> info = (Map<?, ?>) attachmentInfo.call(WRITER,
                json.valueToTree(Map.of("attachment_id", attachment.toString())));
        assertThat(info.get("cell_id")).isEqualTo(v2.toString());
    }

    // ── Helpers ────────────────────────────────────────────────────────────

    private Map<String, Object> alias() {
        return writes.kgAlias(WRITER, "SYNTHETIC VILLA", List.of("SYNTHETIC HOUSE"), true);
    }

    private Map<String, Object> rename() {
        return writes.kgRenamePredicate(WRITER, "has_colour", "colour", null, true);
    }

    private void approveAfterMove(String expected) {
        assertThat(liveObjects()).containsExactly("blue");
        assertThat(writes.approvePending(openFacts("pending"), "committed"))
                .containsEntry("count", 1).doesNotContainKey("outdated");
        assertThat(liveObjects()).containsExactly(expected);
    }

    private List<UUID> openFacts(String status) {
        return dsl.fetch("SELECT id FROM facts WHERE status = ? AND valid_until IS NULL ORDER BY created_at, id", status)
                .map(r -> r.get(0, UUID.class));
    }

    private List<String> liveObjects() {
        return dsl.fetch("SELECT object FROM active_facts ORDER BY object").map(r -> r.get(0, String.class));
    }

    /** Starts all tasks at once; any failure, a deadlock included, fails the test. */
    private static void runTogether(List<Callable<Object>> work) throws Exception {
        ExecutorService pool = Executors.newFixedThreadPool(work.size());
        try {
            CyclicBarrier start = new CyclicBarrier(work.size());
            List<Future<Object>> futures = new ArrayList<>();
            for (Callable<Object> task : work) {
                futures.add(pool.submit(() -> {
                    start.await();
                    return task.call();
                }));
            }
            for (Future<Object> f : futures) {
                f.get();
            }
        } finally {
            pool.shutdownNow();
        }
    }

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
