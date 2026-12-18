package com.hivemem.instinct;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonProperty;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

/** One instinct as the MCP tools show it. Field names on the wire are snake_case. */
public record InstinctView(
        @JsonProperty("id") UUID id,
        @JsonProperty("scope_kind") String scopeKind,
        @JsonProperty("project_label") String projectLabel,
        @JsonProperty("trigger") String trigger,
        @JsonProperty("action") String action,
        @JsonProperty("why") String why,
        @JsonProperty("strength") int strength,
        @JsonProperty("support_rows") int supportRows,
        @JsonProperty("doubt_rows") int doubtRows,
        @JsonProperty("on") boolean on,
        @JsonProperty("source") String source,
        @JsonProperty("retired_reason") @JsonInclude(JsonInclude.Include.NON_NULL) String retiredReason,
        @JsonProperty("superseded_by") @JsonInclude(JsonInclude.Include.NON_NULL) UUID supersededBy,
        @JsonProperty("evidence") List<Evidence> evidence) {

    /** One of the newest evidence rows. */
    public record Evidence(
            @JsonProperty("kind") String kind,
            @JsonProperty("observed_on") LocalDate observedOn,
            @JsonProperty("quote") String quote) {
    }
}
