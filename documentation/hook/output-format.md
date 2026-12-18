# Hook Output Format

The hook returns an `additionalContext` block injected transparently into the Claude Code conversation:

```xml
<hivemem_context turn="3">
Relevant (summaries only — use hivemem_get_cell for details):
- Phase 3 plan: SDK wrapper, 4 weeks (id: 11111111-1111-1111-1111-111111111111)
- bge-m3 setup on prod server (id: 22222222-2222-2222-2222-222222222222)
</hivemem_context>
```

**Summaries only** — full cell content is available via `hivemem_get_cell` using the IDs in the injected block. The agent fetches details on demand.

The `turn` attribute reflects the current session turn count, used by the dedup window.

If no cells pass the pipeline (all filtered out), `additionalContext` is returned as an empty string and nothing is injected.

Internal failures (DB down, search error) also collapse to an empty `additionalContext`. The hook never blocks the user's message.

## With instincts switched on

With `hivemem.instincts.enabled=true`, the answer can also carry working rules the user stated in
earlier sessions. Without the setting the answer is exactly as described above.

Rules whose trigger is similar to the prompt follow the cell block, separated by a newline. By
default at most two per prompt, each at most once an hour per session and at most ten different
ones per session (`hivemem.instincts.max-per-prompt`, `session-repeat-minutes`, `max-per-session`;
see [configuration](configuration.md#instincts)):

```xml
<hivemem_instincts>
Rules the user gave in earlier sessions. Apply one when its situation fits.
- When a migration adds a column: Give the column a default value.
  Why: Old rows would fail the NOT NULL check.
</hivemem_instincts>
```

The rule part does not depend on the cell part: it appears when no cell passes, and a failure in it
leaves the cell block as it is. A prompt skipped by the heuristics gets no rules but still receives
pending notices.

Two top-level fields appear only when they have content:

- `systemMessage`: notices for the user, one per line, at most five per answer, each shown once (a
  rule was learned, scaled down after a doubt, or replaced).
- `sessionRules`: the rules contained in this answer, as `{"id", "trigger", "action"}` objects, for
  the hook client.

At session start, `POST /hooks/instincts/digest` (hook and admin tokens only) answers with
`hookEventName` `SessionStart`, an `additionalContext` holding the strongest rules in scope inside
`<hivemem_instincts_digest>` (by default up to five, `digest-size`; one line each: the action, then
the trigger in parentheses; at most 1,200 characters of rules), and the same two fields. Its `systemMessage` can
also warn that capture is failing on a machine, computed from the `health` counters the client
sends. See [Instincts](../instincts.md) for the whole feature.
