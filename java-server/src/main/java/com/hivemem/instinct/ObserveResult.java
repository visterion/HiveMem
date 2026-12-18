package com.hivemem.instinct;

import com.fasterxml.jackson.annotation.JsonProperty;
import java.util.UUID;

/** Outcome of an observe call. A refusal carries only {@code accepted=false} and a reason. */
public record ObserveResult(
        @JsonProperty("accepted") boolean accepted,
        @JsonProperty("reason") String reason,
        @JsonProperty("instinct_id") UUID instinctId,
        @JsonProperty("created") boolean created,
        @JsonProperty("support_rows") int supportRows,
        @JsonProperty("strength") int strength,
        @JsonProperty("on") boolean on,
        @JsonProperty("scope_kind") String scopeKind) {

    public static ObserveResult refused(String reason) {
        return new ObserveResult(false, reason, null, false, 0, 0, false, null);
    }
}
