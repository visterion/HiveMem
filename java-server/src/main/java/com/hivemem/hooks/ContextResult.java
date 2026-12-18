package com.hivemem.hooks;

import com.hivemem.instinct.InstinctInjector.SessionRule;
import java.util.List;

public record ContextResult(String formattedContext, List<SourceAttribution> citedSources, String systemMessage,
                            List<SessionRule> sessionRules) {

    public ContextResult(String formattedContext, List<SourceAttribution> citedSources) {
        this(formattedContext, citedSources, null, List.of());
    }

    public static ContextResult empty() {
        return new ContextResult("", List.of());
    }
}
