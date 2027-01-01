# Hook Output Format

The hook returns an `additionalContext` block injected transparently into the Claude Code conversation:

```xml
<hivemem_context turn="3">
Relevant (summaries only — use hivemem_get_cell for details):
- SDK wrapper planned for phase 3, four weeks
  [Quelle: work/sdk · Cell 11111111 · 2026]
- The embedding model needs 2 GB of memory
  [Quelle: work/embeddings · Model card — https://example.com/model-card]
</hivemem_context>
```

Each cell takes two lines: its summary, then a source line (the label `Quelle` is fixed). The source line holds `realm/topic` and then

- the first 8 characters of the cell id and the year of `valid_from`, or
- when a reference is linked to the cell, that reference's title and URL instead.

A cell without a summary shows the first 120 characters of its content.

**Summaries only** — the full content is available through the `get_cell` tool (the block calls it `hivemem_get_cell`). That tool needs the full cell id, which the block does not show: the agent finds the cell again with `search`, or a client takes the id from `citedSources`.

The answer also has a top-level field `citedSources`, one entry per injected cell: `cellId` (full id), `realm`, `topic`, `year`, `referenceTitle`, `referenceUrl`.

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
