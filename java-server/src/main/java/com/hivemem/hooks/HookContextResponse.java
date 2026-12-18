package com.hivemem.hooks;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonProperty;
import com.hivemem.instinct.InstinctInjector.SessionRule;

import java.util.List;

/**
 * The hook answer. {@code systemMessage} (notices for the user) and {@code sessionRules} (the
 * instincts the answer contains) appear only when they have content, so an answer without
 * instincts is byte for byte the answer of before.
 */
public record HookContextResponse(
        @JsonProperty("hookSpecificOutput") HookSpecificOutput hookSpecificOutput,
        @JsonProperty("citedSources") List<SourceAttribution> citedSources,
        @JsonProperty("systemMessage") @JsonInclude(JsonInclude.Include.NON_EMPTY) String systemMessage,
        @JsonProperty("sessionRules") @JsonInclude(JsonInclude.Include.NON_EMPTY) List<SessionRule> sessionRules
) {
    public record HookSpecificOutput(
            @JsonProperty("hookEventName") String hookEventName,
            @JsonProperty("additionalContext") String additionalContext
    ) {}

    public static HookContextResponse of(String eventName, String additionalContext,
                                          List<SourceAttribution> citedSources) {
        return of(eventName, additionalContext, citedSources, null, List.of());
    }

    public static HookContextResponse of(String eventName, String additionalContext,
                                          List<SourceAttribution> citedSources, String systemMessage,
                                          List<SessionRule> sessionRules) {
        return new HookContextResponse(
                new HookSpecificOutput(eventName, additionalContext),
                citedSources != null ? citedSources : List.of(),
                systemMessage,
                sessionRules != null ? sessionRules : List.of()
        );
    }
}
