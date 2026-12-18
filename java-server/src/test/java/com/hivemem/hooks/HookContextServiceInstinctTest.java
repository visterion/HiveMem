package com.hivemem.hooks;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyDouble;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.hivemem.embedding.EmbeddingClient;
import com.hivemem.instinct.InstinctInjector;
import com.hivemem.instinct.InstinctInjector.InstinctContext;
import com.hivemem.instinct.InstinctInjector.SessionRule;
import com.hivemem.search.CellSearchRepository;
import com.hivemem.search.CellSearchRepository.RankedRow;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Stream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mockito;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

/** The two parts of a hook answer, cells and instincts, and how a failure of one leaves the other. */
@ExtendWith(OutputCaptureExtension.class)
class HookContextServiceInstinctTest {

    private static final String PROMPT = "What was the plan for project X phase 3?";
    private static final List<Float> VECTOR = List.of(0.5f, 0.5f);
    private static final SessionRule RULE = new SessionRule(UUID.randomUUID(), "When tagging", "Sign the tag.");
    private static final InstinctContext INSTINCTS = new InstinctContext(
            "<hivemem_instincts>\nrules\n</hivemem_instincts>", "HiveMem learned: \"x\" → y", List.of(RULE));

    private CellSearchRepository repo;
    private EmbeddingClient embed;
    private InstinctInjector injector;
    private HookContextService svc;

    @BeforeEach
    void setUp() {
        repo = Mockito.mock(CellSearchRepository.class);
        embed = Mockito.mock(EmbeddingClient.class);
        injector = Mockito.mock(InstinctInjector.class);
        when(embed.encodeQuery(anyString())).thenReturn(VECTOR);
        when(repo.findReferencesForCells(any())).thenReturn(Map.of());
        when(injector.forPrompt(any(), any(), any(), any())).thenReturn(INSTINCTS);
        svc = new HookContextService(repo, embed, new SkipHeuristics(), new SessionInjectionCache(),
                new ContextFormatter(), new HookProperties(), provider(injector));
    }

    @Test
    void withoutAnInjectorTheAnswerIsTheCellAnswerAlone() {
        when(searchStub()).thenReturn(List.of(strongRow()));
        HookContextService withoutInjector = new HookContextService(repo, embed, new SkipHeuristics(),
                new SessionInjectionCache(), new ContextFormatter(), new HookProperties(), provider(null));

        ContextResult result = withoutInjector.contextFor(request("s1", PROMPT, null, null));

        assertThat(result.formattedContext()).startsWith("<hivemem_context turn=\"1\">").endsWith("</hivemem_context>");
        assertThat(result.systemMessage()).isNull();
        assertThat(result.sessionRules()).isEmpty();
    }

    @Test
    void cellBlockThenANewlineThenTheInstinctBlock() {
        when(searchStub()).thenReturn(List.of(strongRow()));

        ContextResult result = svc.contextFor(request("s1", PROMPT, "key-1", "/work/demo"));

        assertThat(result.formattedContext()).startsWith("<hivemem_context turn=\"1\">")
                .contains("</hivemem_context>\n<hivemem_instincts>")
                .endsWith("</hivemem_instincts>");
        assertThat(result.citedSources()).hasSize(1);
        assertThat(result.systemMessage()).isEqualTo(INSTINCTS.systemMessage());
        assertThat(result.sessionRules()).containsExactly(RULE);
        verify(injector).forPrompt("s1", VECTOR, "key-1", "/work/demo");
    }

    @Test
    void emptyCellResultDoesNotSuppressTheInstinctPart() {
        when(searchStub()).thenReturn(List.of());

        ContextResult result = svc.contextFor(request("s1", PROMPT, null, null));

        assertThat(result.formattedContext()).isEqualTo(INSTINCTS.block());
        assertThat(result.sessionRules()).containsExactly(RULE);
    }

    @Test
    void failingInjectorLeavesTheCellContextIntact() {
        when(searchStub()).thenReturn(List.of(strongRow()));
        when(injector.forPrompt(any(), any(), any(), any())).thenThrow(new IllegalStateException("boom"));

        ContextResult result = svc.contextFor(request("s1", PROMPT, null, null));

        assertThat(result.formattedContext()).startsWith("<hivemem_context").endsWith("</hivemem_context>");
        assertThat(result.citedSources()).hasSize(1);
        assertThat(result.systemMessage()).isNull();
        assertThat(result.sessionRules()).isEmpty();
    }

    @Test
    void failingCellSearchStillDeliversTheInstinctPart() {
        when(searchStub()).thenThrow(new RuntimeException("db down"));

        ContextResult result = svc.contextFor(request("s1", PROMPT, null, null));

        assertThat(result.formattedContext()).isEqualTo(INSTINCTS.block());
        verify(injector).forPrompt("s1", VECTOR, null, null);
    }

    @Test
    void failingEncodingGivesTheInjectorNoVector() {
        when(embed.encodeQuery(anyString())).thenThrow(new RuntimeException("embedding down"));

        ContextResult result = svc.contextFor(request("s1", PROMPT, null, null));

        verify(injector).forPrompt(eq("s1"), isNull(), isNull(), isNull());
        Mockito.verifyNoInteractions(repo);
        assertThat(result.systemMessage()).isEqualTo(INSTINCTS.systemMessage());
    }

    @Test
    void encodingFailureWithoutAnInjectorLogsTheSameLineAsBefore(CapturedOutput output) {
        when(embed.encodeQuery(anyString())).thenThrow(new RuntimeException("embedding down"));
        HookContextService withoutInjector = new HookContextService(repo, embed, new SkipHeuristics(),
                new SessionInjectionCache(), new ContextFormatter(), new HookProperties());

        ContextResult result = withoutInjector.contextFor(request("s1", PROMPT, null, null));

        assertThat(result.formattedContext()).isEmpty();
        assertThat(output.getAll()).contains("Hook search failed; returning empty context")
                .doesNotContain("Hook query encoding failed");
    }

    @Test
    void skippedPromptGivesTheInjectorNoVectorAndSearchesNothing() {
        ContextResult result = svc.contextFor(request("s1", "ok", null, "/work/demo"));

        verify(injector).forPrompt(eq("s1"), isNull(), isNull(), eq("/work/demo"));
        Mockito.verifyNoInteractions(repo, embed);
        assertThat(result.systemMessage()).isEqualTo(INSTINCTS.systemMessage());
    }

    // ---- helpers ----

    private static HookContextRequest request(String session, String prompt, String projectKey, String cwd) {
        return new HookContextRequest("UserPromptSubmit", prompt, session, cwd, projectKey, null);
    }

    private List<RankedRow> searchStub() {
        return repo.rankedSearch(any(), anyString(), any(), any(), any(), anyInt(),
                anyDouble(), anyDouble(), anyDouble(), anyDouble(), anyDouble(), anyDouble(), any(), any(), any());
    }

    private static RankedRow strongRow() {
        return new RankedRow(UUID.randomUUID(), "x", "Phase 3 plan", "r", "s", "t",
                List.of(), 1, List.of(), null, OffsetDateTime.now(), null, null,
                0.9, 0.0, 0.0, 0.0, 0.0, 0.0, 0.90, null, null, null);
    }

    private static ObjectProvider<InstinctInjector> provider(InstinctInjector injector) {
        return new ObjectProvider<>() {
            @Override
            public InstinctInjector getIfAvailable() {
                return injector;
            }

            @Override
            public Stream<InstinctInjector> stream() {
                return injector == null ? Stream.empty() : Stream.of(injector);
            }
        };
    }
}
