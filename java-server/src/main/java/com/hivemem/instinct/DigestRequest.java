package com.hivemem.instinct;

import com.fasterxml.jackson.annotation.JsonProperty;
import java.time.LocalDateTime;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.format.DateTimeParseException;
import java.util.Optional;
import java.util.Set;
import tools.jackson.databind.JsonNode;

/**
 * The session-start call of a hook client. Every field is optional. {@code health} is kept as raw
 * JSON so that a malformed snapshot does not fail the whole request; see {@link #parsedHealth()}.
 */
public record DigestRequest(
        @JsonProperty("session_id") String sessionId,
        @JsonProperty("cwd") String cwd,
        @JsonProperty("project_key") String projectKey,
        @JsonProperty("project_label") String projectLabel,
        @JsonProperty("source") String source,
        @JsonProperty("machine") String machine,
        @JsonProperty("health") JsonNode health) {

    /** The error classes a client reports; any other value is read as unknown. */
    static final Set<String> ERROR_CLASSES = Set.of(
            "child_missing", "child_exit", "child_error", "child_timeout", "no_output");

    /** The capture counters of one machine, as the client sends them. */
    public record Health(
            @JsonProperty("consecutive_failures") int consecutiveFailures,
            @JsonProperty("failing_since") OffsetDateTime failingSince,
            @JsonProperty("last_ok_at") OffsetDateTime lastOkAt,
            @JsonProperty("last_error") String lastError,
            @JsonProperty("eligible_since_ok") int eligibleSinceOk,
            @JsonProperty("today") Today today) {
    }

    /** Counters of the client's current local day. */
    public record Today(
            @JsonProperty("prompts_seen") int promptsSeen,
            @JsonProperty("classified") int classified,
            @JsonProperty("rules") int rules,
            @JsonProperty("doubts") int doubts,
            @JsonProperty("dropped") int dropped,
            @JsonProperty("failed") int failed) {
    }

    /** The machine name, or empty when it is missing, blank or longer than 200 characters. */
    public Optional<String> validMachine() {
        if (machine == null || machine.isBlank() || InstinctService.len(machine) > InstinctService.MAX_LABEL) {
            return Optional.empty();
        }
        return Optional.of(machine);
    }

    /** Thrown inside parsing only, for a value of the wrong type. */
    private static final class Malformed extends RuntimeException {
        Malformed() {
            super(null, null, false, false);
        }
    }

    /**
     * The health snapshot, or empty when it is missing or malformed: not an object, a known field of
     * the wrong type, or a time that is not ISO-8601 (with an offset, with {@code Z}, or without an
     * offset, then read as UTC). Unknown keys are ignored; a
     * missing counter reads as 0, a missing time as null, an unknown error class as null.
     */
    public Optional<Health> parsedHealth() {
        if (health == null || health.isNull() || !health.isObject()) {
            return Optional.empty();
        }
        try {
            JsonNode today = health.get("today");
            Today counters;
            if (today == null || today.isNull()) {
                counters = new Today(0, 0, 0, 0, 0, 0);
            } else if (today.isObject()) {
                counters = new Today(count(today, "prompts_seen"), count(today, "classified"),
                        count(today, "rules"), count(today, "doubts"), count(today, "dropped"),
                        count(today, "failed"));
            } else {
                return Optional.empty();
            }
            return Optional.of(new Health(count(health, "consecutive_failures"), time(health, "failing_since"),
                    time(health, "last_ok_at"), errorClass(health), count(health, "eligible_since_ok"),
                    counters));
        } catch (Malformed e) {
            return Optional.empty();
        }
    }

    private static int count(JsonNode node, String field) {
        JsonNode value = node.get(field);
        if (value == null || value.isNull()) {
            return 0;
        }
        if (!value.isIntegralNumber() || !value.canConvertToInt()) {
            throw new Malformed();
        }
        return value.intValue();
    }

    private static OffsetDateTime time(JsonNode node, String field) {
        JsonNode value = node.get(field);
        if (value == null || value.isNull()) {
            return null;
        }
        if (!value.isString()) {
            throw new Malformed();
        }
        try {
            return OffsetDateTime.parse(value.stringValue());
        } catch (DateTimeParseException withoutOffset) {
            try {
                return LocalDateTime.parse(value.stringValue()).atOffset(ZoneOffset.UTC);
            } catch (DateTimeParseException e) {
                throw new Malformed();
            }
        }
    }

    private static String errorClass(JsonNode node) {
        JsonNode value = node.get("last_error");
        if (value == null || value.isNull()) {
            return null;
        }
        if (!value.isString()) {
            throw new Malformed();
        }
        return ERROR_CLASSES.contains(value.stringValue()) ? value.stringValue() : null;
    }
}
