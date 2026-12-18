package com.hivemem.instinct;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.annotation.JsonSetter;
import com.fasterxml.jackson.annotation.Nulls;
import java.time.OffsetDateTime;
import java.util.UUID;

/** One recognised statement sent by a client. Field names on the wire are snake_case. */
public record ObserveRequest(
        @JsonProperty("kind") String kind,
        @JsonProperty("instinct_id") UUID instinctId,
        @JsonProperty("relation") String relation,
        @JsonProperty("doubted_id") UUID doubtedId,
        @JsonProperty("marker") @JsonSetter(nulls = Nulls.AS_EMPTY) boolean marker,
        @JsonProperty("observed_at") OffsetDateTime observedAt,
        @JsonProperty("session_id") String sessionId,
        @JsonProperty("machine") String machine,
        @JsonProperty("project_key") String projectKey,
        @JsonProperty("project_label") String projectLabel,
        @JsonProperty("scope") String scope,
        @JsonProperty("trigger") String trigger,
        @JsonProperty("action") String action,
        @JsonProperty("why") String why,
        @JsonProperty("quote") String quote,
        @JsonProperty("source") String source,
        @JsonProperty("source_ref") String sourceRef) {
}
