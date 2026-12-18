package com.hivemem.instinct;

import com.fasterxml.jackson.annotation.JsonProperty;

/** Asks for the stored rules nearest to a new rule's trigger text. */
public record NearbyRequest(
        @JsonProperty("project_key") String projectKey,
        @JsonProperty("text") String text) {
}
