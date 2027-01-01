package com.hivemem.web;

import com.hivemem.cells.GraphReadRepository;
import com.hivemem.tools.read.ReadToolService;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;

@RestController
@RequestMapping("/api/gui")
public class GuiController {

    private static final int DEFAULT_CELL_LIMIT = 500;
    private static final int DEFAULT_TUNNEL_LIMIT = 1000;
    private static final int MAX_IDS_PER_REQUEST = 100;
    /** {@link UUID#fromString} also accepts shortened groups, so the canonical form is checked. */
    private static final Pattern CELL_ID = Pattern.compile(
            "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}");

    private final ReadToolService readToolService;
    private final GraphReadRepository graphReadRepository;

    public GuiController(ReadToolService readToolService, GraphReadRepository graphReadRepository) {
        this.readToolService = readToolService;
        this.graphReadRepository = graphReadRepository;
    }

    @GetMapping("/stream")
    public Map<String, Object> stream() {
        return readToolService.streamSnapshot(DEFAULT_CELL_LIMIT, DEFAULT_TUNNEL_LIMIT);
    }

    /** Balanced selection of cells and the links between them; no realm filter. */
    @GetMapping("/graph")
    public Map<String, Object> graph() {
        return graphReadRepository.graph();
    }

    /** Slim rows for single cells, e.g. neighbours outside the selection; no realm filter. */
    @GetMapping("/graph/cells")
    public Map<String, Object> graphCells(@RequestParam(name = "ids", defaultValue = "") String ids) {
        return Map.of("cells", graphReadRepository.cellsByIds(parseIds(ids)));
    }

    private static List<UUID> parseIds(String ids) {
        Set<UUID> parsed = new LinkedHashSet<>();
        if (ids.isBlank()) {
            return List.of();
        }
        for (String id : ids.split(",", -1)) {
            if (!CELL_ID.matcher(id).matches()) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "invalid cell id");
            }
            parsed.add(UUID.fromString(id));
            if (parsed.size() > MAX_IDS_PER_REQUEST) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                        "at most " + MAX_IDS_PER_REQUEST + " ids per request");
            }
        }
        return List.copyOf(parsed);
    }
}
