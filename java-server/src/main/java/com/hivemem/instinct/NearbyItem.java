package com.hivemem.instinct;

import com.fasterxml.jackson.annotation.JsonProperty;
import java.util.UUID;

/** One stored rule near a trigger text; {@code similarity} is the cosine similarity, -1 to 1. */
public record NearbyItem(
        @JsonProperty("id") UUID id,
        @JsonProperty("trigger") String trigger,
        @JsonProperty("action") String action,
        @JsonProperty("scope_kind") String scopeKind,
        @JsonProperty("project_label") String projectLabel,
        @JsonProperty("similarity") double similarity) {
}
