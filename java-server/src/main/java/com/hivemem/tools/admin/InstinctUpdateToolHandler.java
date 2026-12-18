package com.hivemem.tools.admin;

import com.hivemem.auth.AuthPrincipal;
import com.hivemem.instinct.InstinctService;
import com.hivemem.mcp.ToolHandler;
import com.hivemem.mcp.ToolInputSchema;
import com.hivemem.write.WriteArgumentParser;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;

/**
 * Retires, restores or rewords one learned rule on the user's word ({@link InstinctService}).
 * Registered in {@code ADMIN_TOOLS}: the user decides what an agent's rule set says. Nothing written
 * here reaches {@code ops_log} or the instance sync.
 */
@Component
@Order(57)
@ConditionalOnProperty(name = "hivemem.instincts.enabled", havingValue = "true")
public class InstinctUpdateToolHandler implements ToolHandler {

    private static final List<String> DECISIONS = List.of("retire", "restore", "edit");

    private final InstinctService service;

    public InstinctUpdateToolHandler(InstinctService service) {
        this.service = service;
    }

    @Override
    public String name() {
        return "instinct_update";
    }

    @Override
    public String description() {
        return "Retire, restore or edit one learned working rule (instinct). Restore counts as the user "
                + "restating the rule. Edit takes trigger, action, why and/or scope_kind.";
    }

    @Override
    public Map<String, Object> inputSchema() {
        return ToolInputSchema.object()
                .requiredUuid("id", "Instinct id")
                .requiredEnumString("decision", "What to do with the rule", DECISIONS.toArray(String[]::new))
                .optionalString("trigger", "edit: new trigger text (at most 300 characters)")
                .optionalString("action", "edit: new action text (at most 400 characters)")
                .optionalString("why", "edit: new reason (at most 400 characters; empty clears it)")
                .optionalEnumString("scope_kind", "edit: project or global", "project", "global")
                .build();
    }

    @Override
    public Object call(AuthPrincipal principal, JsonNode arguments) {
        UUID id = WriteArgumentParser.requiredUuid(arguments, "id");
        String decision = WriteArgumentParser.requiredText(arguments, "decision");
        return switch (decision) {
            case "retire" -> service.retire(id);
            case "restore" -> service.restore(principal, id);
            case "edit" -> service.edit(id, WriteArgumentParser.optionalText(arguments, "trigger"),
                    WriteArgumentParser.optionalText(arguments, "action"), optionalWhy(arguments),
                    WriteArgumentParser.optionalText(arguments, "scope_kind"));
            default -> throw new IllegalArgumentException(
                    "Invalid decision. Must be one of: " + String.join(", ", DECISIONS));
        };
    }

    /** Unlike the other texts, an empty {@code why} is a valid value: it clears the reason. */
    private static String optionalWhy(JsonNode arguments) {
        JsonNode node = arguments == null ? null : arguments.get("why");
        if (node == null || node.isNull()) {
            return null;
        }
        if (!node.isTextual()) {
            throw new IllegalArgumentException("Invalid why");
        }
        return node.asText();
    }
}
