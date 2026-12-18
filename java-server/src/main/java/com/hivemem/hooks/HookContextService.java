package com.hivemem.hooks;

import com.github.benmanes.caffeine.cache.Cache;
import com.github.benmanes.caffeine.cache.Caffeine;
import com.hivemem.embedding.EmbeddingClient;
import com.hivemem.instinct.InstinctInjector;
import com.hivemem.instinct.InstinctInjector.InstinctContext;
import com.hivemem.search.CellSearchRepository;
import com.hivemem.search.CellSearchRepository.RankedRow;
import com.hivemem.search.SearchWeights;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.stream.Stream;

@Service
public class HookContextService {

    private static final Logger log = LoggerFactory.getLogger(HookContextService.class);
    private static final int SEARCH_LIMIT = 10;

    private final CellSearchRepository searchRepository;
    private final EmbeddingClient embeddingClient;
    private final SkipHeuristics skipHeuristics;
    private final SessionInjectionCache cache;
    private final ContextFormatter formatter;
    private final HookProperties props;
    /** Empty unless hivemem.instincts.enabled is set; then each answer also carries instincts. */
    private final ObjectProvider<InstinctInjector> instinctInjector;

    /** The provider of the six-argument constructor: no injector, so answers are cells only. */
    private static final ObjectProvider<InstinctInjector> NO_INJECTOR = new ObjectProvider<>() {
        @Override
        public InstinctInjector getIfAvailable() {
            return null;
        }

        @Override
        public Stream<InstinctInjector> stream() {
            return Stream.empty();
        }
    };

    // Bounded like SessionInjectionCache: idle sessions expire instead of leaking.
    // expireAfterAccess so a long-lived active session keeps its counter.
    private final Cache<String, AtomicInteger> turnCounters = Caffeine.newBuilder()
            .expireAfterAccess(Duration.ofHours(1))
            .maximumSize(50_000)
            .build();

    public HookContextService(
            CellSearchRepository searchRepository,
            EmbeddingClient embeddingClient,
            SkipHeuristics skipHeuristics,
            SessionInjectionCache cache,
            ContextFormatter formatter,
            HookProperties props
    ) {
        this(searchRepository, embeddingClient, skipHeuristics, cache, formatter, props, NO_INJECTOR);
    }

    @Autowired
    public HookContextService(
            CellSearchRepository searchRepository,
            EmbeddingClient embeddingClient,
            SkipHeuristics skipHeuristics,
            SessionInjectionCache cache,
            ContextFormatter formatter,
            HookProperties props,
            ObjectProvider<InstinctInjector> instinctInjector
    ) {
        this.searchRepository = searchRepository;
        this.embeddingClient = embeddingClient;
        this.skipHeuristics = skipHeuristics;
        this.cache = cache;
        this.formatter = formatter;
        this.props = props;
        this.instinctInjector = instinctInjector;
    }

    public ContextResult contextFor(HookContextRequest req) {
        return contextFor(req, null, null);
    }

    /**
     * The answer to one prompt, built from two parts that fail independently: the cells, and the
     * instincts when the feature is on. The prompt vector is computed once and shared; a skipped
     * prompt gets none, and without a vector the instinct part delivers notices only. Without an
     * injector the answer is the cell part alone, exactly as before instincts existed.
     */
    public ContextResult contextFor(HookContextRequest req, Double thresholdOverride, Integer maxCellsOverride) {
        if (!props.isEnabled()) return ContextResult.empty();
        if (req == null || req.prompt() == null) return ContextResult.empty();

        boolean skipped = skipHeuristics.evaluate(req.prompt()).skip();
        String query = stripMemPrefix(req.prompt());
        List<Float> queryVector = skipped ? null : encode(query);
        ContextResult cells = queryVector == null
                ? ContextResult.empty()
                : cellContext(req, query, queryVector, thresholdOverride, maxCellsOverride);

        InstinctInjector injector = instinctInjector.getIfAvailable();
        return injector == null ? cells : withInstincts(cells, injector, req, queryVector);
    }

    private List<Float> encode(String query) {
        try {
            return embeddingClient.encodeQuery(query);
        } catch (RuntimeException e) {
            // Same line as before instincts existed, when encoding and search shared one try block.
            log.warn("Hook search failed; returning empty context", e);
            return null;
        }
    }

    private ContextResult cellContext(HookContextRequest req, String query, List<Float> queryVector,
                                      Double thresholdOverride, Integer maxCellsOverride) {
        String sessionKey = req.session_id() == null ? "_" : req.session_id();

        List<RankedRow> rows;
        try {
            SearchWeights w = props.getWeights().toSearchWeights();
            rows = searchRepository.rankedSearch(
                    queryVector, query, null, null, null, SEARCH_LIMIT,
                    w.semantic(), w.keyword(), w.recency(),
                    w.importance(), w.popularity(), w.graphProximity(),
                    null, null, null);
        } catch (RuntimeException e) {
            log.warn("Hook search failed; returning empty context", e);
            return ContextResult.empty();
        }

        // Only successful searches count as a turn; failed searches must not
        // shrink the dedup window.
        int turn = turnCounters
                .get(sessionKey, k -> new AtomicInteger())
                .incrementAndGet();

        double threshold = thresholdOverride != null ? thresholdOverride : props.getRelevanceThreshold();
        int maxCells = maxCellsOverride != null ? maxCellsOverride : props.getMaxCells();
        double minSemantic = props.getMinSemanticScore();
        String projectHint = extractProjectHint(req.cwd());

        Comparator<RankedRow> order = projectHint != null
                ? cwdFirstComparator(projectHint)
                : Comparator.comparingDouble(r -> -r.scoreTotal());

        List<RankedRow> candidates = rows.stream()
                .filter(r -> r.scoreTotal() >= threshold)
                .filter(r -> r.scoreSemantic() >= minSemantic)
                .sorted(order)
                .toList();

        // Atomic check-and-record per cell (dedup window), only for cells actually injected.
        List<RankedRow> filtered = new ArrayList<>();
        for (RankedRow r : candidates) {
            if (filtered.size() >= maxCells) break;
            if (cache.tryRecordInjection(sessionKey, r.id(), turn)) {
                filtered.add(r);
            }
        }

        if (filtered.isEmpty()) return ContextResult.empty();

        List<UUID> cellIds = filtered.stream().map(RankedRow::id).toList();
        Map<UUID, List<CellSearchRepository.RefRow>> refMapRaw;
        try {
            refMapRaw = searchRepository.findReferencesForCells(cellIds);
        } catch (RuntimeException e) {
            log.warn("Reference lookup failed; proceeding without citations", e);
            refMapRaw = Map.of();
        }
        final Map<UUID, List<CellSearchRepository.RefRow>> refMap = refMapRaw;

        List<CellWithCitation> enriched = filtered.stream()
                .map(r -> new CellWithCitation(r,
                        refMap.getOrDefault(r.id(), List.of()).stream()
                                .map(ref -> new ReferenceInfo(ref.cellId(), ref.title(), ref.url()))
                                .toList()))
                .toList();

        List<SourceAttribution> attributions = enriched.stream()
                .map(c -> {
                    RankedRow r = c.row();
                    Integer year = r.validFrom() != null ? r.validFrom().getYear() : null;
                    if (!c.refs().isEmpty()) {
                        ReferenceInfo ref = c.refs().get(0);
                        return new SourceAttribution(r.id(), r.realm(), r.topic(),
                                year, ref.title(), ref.url());
                    }
                    return new SourceAttribution(r.id(), r.realm(), r.topic(), year, null, null);
                })
                .toList();

        String formatted = formatter.format(enriched, turn);
        return new ContextResult(formatted, attributions);
    }

    /**
     * Appends the instinct part: its block after the cell block, separated by a newline, and its
     * notices and session rules. A failure here leaves the cell part as it is.
     */
    private ContextResult withInstincts(ContextResult cells, InstinctInjector injector, HookContextRequest req,
                                        List<Float> queryVector) {
        InstinctContext instincts;
        try {
            instincts = injector.forPrompt(req.session_id(), queryVector, req.project_key(), req.cwd());
        } catch (RuntimeException e) {
            log.warn("Instinct injection failed; returning the cell context alone", e);
            return cells;
        }
        String context = cells.formattedContext().isEmpty() ? instincts.block()
                : instincts.block().isEmpty() ? cells.formattedContext()
                : cells.formattedContext() + "\n" + instincts.block();
        return new ContextResult(context, cells.citedSources(), instincts.systemMessage(),
                instincts.sessionRules());
    }

    /** The force-include marker is a control token, not search signal — strip it before embedding. */
    private static String stripMemPrefix(String prompt) {
        String trimmed = prompt.trim();
        if (trimmed.regionMatches(true, 0, "!mem ", 0, 5)) {
            String stripped = trimmed.substring(5).trim();
            if (!stripped.isEmpty()) return stripped;
        }
        return prompt;
    }

    private String extractProjectHint(String cwd) {
        if (cwd == null || cwd.isBlank()) return null;
        try {
            Path path = Path.of(cwd.trim());
            Path last = path.getFileName();
            return last != null ? last.toString().toLowerCase(Locale.ROOT) : null;
        } catch (Exception e) {
            return null;
        }
    }

    private Comparator<RankedRow> cwdFirstComparator(String project) {
        return Comparator.comparingInt((RankedRow r) -> matchesProject(r, project) ? 0 : 1)
                .thenComparingDouble(r -> -r.scoreTotal());
    }

    private boolean matchesProject(RankedRow r, String project) {
        if (r.topic() != null && r.topic().toLowerCase(Locale.ROOT).contains(project)) return true;
        if (r.realm() != null && r.realm().toLowerCase(Locale.ROOT).contains(project)) return true;
        if (r.tags() != null) {
            for (String tag : r.tags()) {
                if (tag != null && tag.toLowerCase(Locale.ROOT).contains(project)) return true;
            }
        }
        return false;
    }
}
