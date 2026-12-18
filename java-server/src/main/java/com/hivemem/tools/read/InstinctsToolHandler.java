package com.hivemem.tools.read;

import com.hivemem.auth.AuthPrincipal;
import com.hivemem.instinct.InstinctService;
import com.hivemem.mcp.ToolHandler;
import com.hivemem.mcp.ToolInputSchema;
import com.hivemem.write.WriteArgumentParser;
import java.util.List;
import java.util.Map;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;

/**
 * Lists the working rules learned from the user with their computed strength, counts and newest
 * evidence ({@link InstinctService#list}). Read-only; refused for realm-scoped tokens in
 * {@code ToolPermissionService}, since instincts carry no realm.
 */
@Component
@Order(56)
@ConditionalOnProperty(name = "hivemem.instincts.enabled", havingValue = "true")
public class InstinctsToolHandler implements ToolHandler {

    private static final List<String> STATUSES = List.of("on", "off", "retired", "all");

    private final InstinctService service;

    public InstinctsToolHandler(InstinctService service) {
        this.service = service;
    }

    @Override
    public String name() {
        return "instincts";
    }

    @Override
    public String description() {
        return "List learned working rules (instincts) with strength, support and doubt counts and the "
                + "newest evidence. Defaults to the rules that are on.";
    }

    @Override
    public Map<String, Object> inputSchema() {
        return ToolInputSchema.object()
                .optionalEnumString("status", "Which rules: on (default), off, retired or all",
                        STATUSES.toArray(String[]::new))
                .optionalString("project_key", "Only global rules and those of this project")
                .optionalIntegerInRange("limit", "Maximum number of rules (default 50, at most 200)", 1, 200)
                .build();
    }

    @Override
    public Object call(AuthPrincipal principal, JsonNode arguments) {
        String status = WriteArgumentParser.optionalText(arguments, "status");
        String projectKey = WriteArgumentParser.optionalText(arguments, "project_key");
        Integer limit = WriteArgumentParser.optionalInteger(arguments, "limit");
        return service.list(status, projectKey, limit);
    }
}
