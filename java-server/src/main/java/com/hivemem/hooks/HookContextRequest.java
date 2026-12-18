package com.hivemem.hooks;

import com.fasterxml.jackson.annotation.JsonProperty;

public record HookContextRequest(
        @JsonProperty("hook_event_name") String hook_event_name,
        @JsonProperty("prompt") String prompt,
        @JsonProperty("session_id") String session_id,
        @JsonProperty("cwd") String cwd,
        @JsonProperty("project_key") String project_key,
        @JsonProperty("project_label") String project_label
) {
    public HookContextRequest(String hook_event_name, String prompt, String session_id, String cwd) {
        this(hook_event_name, prompt, session_id, cwd, null, null);
    }
}
