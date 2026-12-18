package com.hivemem.instinct;

import java.time.OffsetDateTime;
import java.util.UUID;

/** One stored rule with its lifecycle timestamps. The embedding is not carried. */
public record Instinct(
        UUID id,
        String scopeKind,
        String projectKey,
        String projectLabel,
        String triggerText,
        String actionText,
        String why,
        String source,
        String sourceRef,
        OffsetDateTime createdAt,
        OffsetDateTime lastInjectedAt,
        OffsetDateTime announcedAt,
        OffsetDateTime offSince,
        UUID supersededBy,
        OffsetDateTime retiredAt,
        String retiredReason,
        String createdBy) {
}
