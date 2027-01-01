# Hook Integration

The hook automatically injects relevant memory cells into Claude Code sessions before each prompt is processed. Claude sees past decisions, discoveries, and context without having to be explicitly asked.

The hook is an **enhancement, not a replacement** for explicit `search` / `get_cell` tool calls. CLAUDE.md guidance still applies; the hook removes the burden of remembering to search.

## How It Works

```
User types prompt
       ↓
Claude Code → POST /hooks/context (prompt + session_id + cwd)
       ↓
HiveMem runs filtering pipeline
       ↓
Returns <hivemem_context> block (or empty string)
       ↓
Claude sees prompt + injected context
```

See [pipeline.md](pipeline.md) for details on the 6 filtering stages.

## Setup

There are two ways to connect Claude Code. Both call the same `POST /hooks/context` endpoint.

- **Recommended: the command hook** `scripts/claude-hooks/hivemem_instincts.py`. One Python script
  (standard library only) that Claude Code starts for each hook event. It sends the context request
  with hard deadlines (0.3 s to connect, 2 s in total) and a breaker: after a failed connect, a
  timeout or a 5xx answer it leaves the network alone for 5 minutes, so a server that is down costs
  at most 0.3 s once per 5 minutes. When the server refuses the token or the address (401, 403, 429)
  all sessions of the machine [pause together](../instincts.md#a-refused-token). It also carries
  [instincts](../instincts.md): working rules you state are recognised, stored and brought back in
  later sessions. The full setup, with the `settings.json` snippet, is in [Instincts →
  Setup](../instincts.md#setup).
- **Minimal: the `http` hook** below. Memory cells only, no instincts. Use one of the two, not
  both: with both, every prompt reaches the server twice.

1. Create a dedicated token with the `hook` role:

   ```bash
   docker exec hivemem hivemem-token create claude-code-hook --role hook
   # Copy the printed token value once — it is not shown again.
   ```

   A `hook` token reaches the `/hooks` endpoints only (see [Authentication](../auth.md#roles)). A
   `reader` token suits only this `http` hook: it works for `/hooks/context`, but the instinct
   endpoints refuse it, so on a server with instincts enabled the command hooks greet every session
   with `HiveMem: hook token rejected (403)`; the memory cells still arrive.

2. Export it where Claude Code can read it:

   ```bash
   export HIVEMEM_HOOK_TOKEN=<token>
   ```

3. Merge into your `~/.claude/settings.json` (or your project's `.claude/settings.json`):

   ```json
   {
     "hooks": {
       "UserPromptSubmit": [
         {
           "hooks": [
             {
               "type": "http",
               "url": "http://localhost:8421/hooks/context",
               "timeout": 5,
               "headers": {
                 "Authorization": "Bearer $HIVEMEM_HOOK_TOKEN"
               },
               "allowedEnvVars": ["HIVEMEM_HOOK_TOKEN"]
             }
           ]
         }
       ]
     }
   }
   ```

4. Restart Claude Code. The hook is now active.

## Behaviour

- Trivial prompts (fewer than 5 words, meta-phrases like `"ok"`/`"weiter"`/`"thanks"`, pure code blocks, prompts prefixed with `!nomem`) skip the search entirely.
- Use `!mem <prompt>` to force injection on a prompt that would otherwise be skipped.
- Within a single session, the same cell is suppressed for 5 turns after injection to prevent context bloat.
- Injected blocks contain only L1 summaries and a source line per cell (see [Output format](output-format.md)). A cell without a summary shows the first 120 characters of its content. The agent fetches details on demand.
- Internal failures collapse to an empty `additionalContext`. The hook never blocks the user's message.

## Disabling

Remove the hook block from your `~/.claude/settings.json`, or set `hivemem.hooks.enabled: false` on the server (every `/hooks/context` answer is then empty). To keep the cell context but stop recognising rules on one machine, set `HIVEMEM_INSTINCT_CAPTURE=off` for the command hook. All switches for instincts: [Switching it off](../instincts.md#switching-it-off).

## Trade-offs

Each hook call adds ~50-200ms before the LLM call and ~50-200 tokens to the context window, in exchange for context continuity without explicit retrieval. If your workflow rarely benefits from prior knowledge, leave it off.

## Further Reading

- [Pipeline stages](pipeline.md) — how the 6-stage filter works
- [Configuration reference](configuration.md) — all `hivemem.hooks.*` and `hivemem.instincts.*` properties
- [Instincts](../instincts.md) — working rules learned from your prompts, the command-hook setup, the evaluation script
- [Output format](output-format.md) — the `<hivemem_context>` block structure
- [Roadmap](roadmap.md) — known limitations and planned improvements
