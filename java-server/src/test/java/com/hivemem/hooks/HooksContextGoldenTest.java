package com.hivemem.hooks;

import com.hivemem.auth.AuthFilter;
import com.hivemem.auth.AuthPrincipal;
import com.hivemem.auth.AuthRole;
import com.hivemem.auth.RateLimiter;
import com.hivemem.auth.SecurityProperties;
import com.hivemem.auth.support.FixedTokenService;
import com.hivemem.embedding.EmbeddingClient;
import com.hivemem.search.CellSearchRepository;
import com.hivemem.search.CellSearchRepository.RankedRow;
import com.hivemem.search.CellSearchRepository.RefRow;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.Mockito;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.io.IOException;
import java.io.InputStream;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import static java.nio.charset.StandardCharsets.UTF_8;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyDouble;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Pins the exact HTTP response body of {@code POST /hooks/context} for five situations. The golden
 * files under {@code hooks/golden} must stay byte for byte identical while the instincts feature
 * is switched off.
 */
class HooksContextGoldenTest {

    private static final UUID CELL_ID = UUID.fromString("00000000-0000-4000-8000-0000000000a1");
    private static final String PROMPT = "What was the plan for the demo rollout phase 3?";

    private CellSearchRepository repo;
    private MockMvc mvc;

    @BeforeEach
    void setUp() {
        repo = Mockito.mock(CellSearchRepository.class);
        EmbeddingClient embed = Mockito.mock(EmbeddingClient.class);
        when(embed.encodeQuery(anyString())).thenReturn(List.of(0f));
        when(repo.findReferencesForCells(any())).thenReturn(Map.of());

        HookContextService service = new HookContextService(repo, embed, new SkipHeuristics(),
                new SessionInjectionCache(), new ContextFormatter(), new HookProperties());
        AuthFilter authFilter = new AuthFilter(
                Optional.of(new FixedTokenService(token -> "good-token".equals(token)
                        ? Optional.of(new AuthPrincipal("token-1", AuthRole.WRITER))
                        : Optional.empty())),
                new RateLimiter(), Optional.empty(), Optional.empty(), new SecurityProperties());
        mvc = MockMvcBuilders.standaloneSetup(new HooksController(service))
                .addFilters(authFilter)
                .build();
    }

    @ParameterizedTest
    @ValueSource(strings = {"cells-hit", "no-hit", "skipped", "search-failure", "with-project-key"})
    void responseBodyEqualsGolden(String name) throws Exception {
        arrangeSearch(name);
        String body = mvc.perform(post("/hooks/context")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer good-token")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(request(name)))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString(UTF_8);
        assertThat(body).isEqualTo(golden(name));
    }

    private void arrangeSearch(String name) {
        switch (name) {
            case "cells-hit", "with-project-key" -> {
                RankedRow row = row("Phase 3 rollout plan for the demo", 0.90);
                when(searchStub()).thenReturn(List.of(row));
                when(repo.findReferencesForCells(any())).thenReturn(Map.of(CELL_ID,
                        List.of(new RefRow(CELL_ID, "Demo Handbook", "https://docs.example.com/handbook"))));
            }
            case "no-hit" -> when(searchStub()).thenReturn(List.of(row("Unrelated note", 0.10)));
            case "search-failure" -> when(searchStub()).thenThrow(new RuntimeException("search unavailable"));
            default -> { }
        }
    }

    private List<RankedRow> searchStub() {
        return repo.rankedSearch(any(), anyString(), any(), any(), any(), anyInt(),
                anyDouble(), anyDouble(), anyDouble(), anyDouble(), anyDouble(), anyDouble(),
                any(), any(), any());
    }

    private static RankedRow row(String summary, double total) {
        OffsetDateTime fixed = OffsetDateTime.of(2024, 3, 5, 12, 0, 0, 0, ZoneOffset.UTC);
        return new RankedRow(CELL_ID, "content", summary, "demo-realm", "facts", "demo-topic",
                List.of(), 3, List.of(), null, fixed, fixed, null,
                total, 0.0, 0.0, 0.0, 0.0, 0.0, total, null, null, null);
    }

    private static String request(String name) {
        String prompt = "skipped".equals(name) ? "ok" : PROMPT;
        String extra = "with-project-key".equals(name)
                ? ",\"project_key\":\"0123456789abcdef\",\"project_label\":\"demo\"" : "";
        return "{\"hook_event_name\":\"UserPromptSubmit\",\"prompt\":\"" + prompt
                + "\",\"session_id\":\"golden-session-1\",\"cwd\":\"/work/demo\"" + extra + "}";
    }

    private static String golden(String name) throws IOException {
        try (InputStream in = HooksContextGoldenTest.class
                .getResourceAsStream("/hooks/golden/" + name + ".json")) {
            assertThat(in).as("golden file %s.json", name).isNotNull();
            return new String(in.readAllBytes(), UTF_8);
        }
    }
}
