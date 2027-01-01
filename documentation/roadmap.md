# Roadmap

This page describes work that is **planned or partial** — features the README
references aspirationally or where the current implementation does not yet
match the full vision. Anything not listed here is considered stable; see the
Feature Status table in the [README](../README.md#feature-status).

## 🟡 Partial — already useful, not yet complete

### Temporal Knowledge Graph: contradiction detection

**Today.** Implemented end-to-end: a throttled two-stage sweep
(`ContradictionSweep`) dispatches a predicate-cardinality judge and a
candidate-pair judge to Vistierie, `ContradictionWinnerSelector` picks the
likely-current fact deterministically (never asking the judge), and
confirmed pairs land as `pending` for human review via
`resolve_contradiction`. Gated off by default
(`hivemem.contradiction.enabled=false`).

**Missing.** A first verified live run against Vistierie — the feature has
not yet processed a real judge callback end to end.

### Privacy by Realm: per-realm model routing

**Today.** Realms (`legal`, `medical`, `private`, `work`, …) cleanly
separate cells, facts, tunnels, and search results. The `agents` table has
a `model_routing` JSONB column that can express "use Ollama for legal".

**Missing.** Nothing in the LLM call path actually consults `model_routing`.
A worker invoked in the `legal` realm can still reach a cloud model.

**Planned.** A routing interceptor in front of every LLM client
(`AnthropicSummarizer`, `VisionClient`, `EmbeddingClient`, …) that resolves
the realm of the current task and refuses or rewrites the call when the
configured policy forbids cloud models.

### Queen + Bees periodic agent

**Today.** The Queen and the isolated-cell Bee are registered in and
dispatched by the **Vistierie agent runtime**. Vistierie owns
scheduling (cron), subagent dispatch with context-shielding, per-run cost
accounting, and the per-tenant kill switch. HiveMem exposes three read-only
tool webhooks (`find_isolated_cells`, `read_cell`, `search_similar_cells`) and
a completion webhook (`/vistierie/runs/done`) under `/vistierie/**` so Vistierie
can drive Bee tasks and deliver results. Tunnel proposals from the Bee land as
`pending` entries and flow through the existing approval workflow; HiveMem
remains the sole writer. An admin-only [Queen page](web-interface.md#the-pages) (`/queen`) shows the
approval queue, scans that need another look, run history with cost, and the
archivist's log. The feature is gated behind
`hivemem.queen.enabled=true` (default `false`).

**Missing.**

- No conversation UI in `knowledge-ui/` for teaching realm-level preferences
  in natural language.
- Additional Bee types (stale-fact Bee, duplicate-cell Bee,
  blueprint-drift Bee) are not yet implemented.

**Planned (rough order).**

1. Conversation UI for preferences (small textarea per realm, stitched into
   Bee prompts).
2. Stale-fact, duplicate-cell, and blueprint-drift Bees.

The execution model is tracked in
[#28 Asynchronous Curator](https://github.com/visterion/HiveMem/issues/28).

### Consumption folder — extensions

**The core consumption folder shipped and runs in production** (see the README
Feature Status, ✅): content-based, **contiguous** document separation. It ingests
off a bounded worker pool, OCRs each page (auto-oriented), and splits multi-page
batches via the Vistierie `document-separator` agent; the HiveMem→Vistierie
run-creation contract (`POST /agents/{name}/run`, `payload` + `completion_webhook`
+ `completion_webhook_token`, callback by `run_id`) is reconciled against
Vistierie's real `RunController`. Low-confidence splits land as `pending`.

**Built, off by default.** Reassembly of non-contiguous or shuffled pages: a document
whose pages are scattered across the batch is put together again by content
(`hivemem.consumption.reassembly-enabled`, see
[Reassembly mode](consumption.md#reassembly-mode-non-contiguous-pages)).

**Planned extensions (not yet built).**

1. **Split/merge correction UI** in `knowledge-ui/` — low-confidence splits can be
   approved or rejected on the Scans page today; a surface to split or merge them
   again is missing.
2. Optional barcode / separator-sheet support.

Operational note: a Vistierie routing rule mapping `purpose=separator` → a Bedrock
model must exist (Vistierie-side config), or separator runs fail with
"no routing rule".

The feature is tracked in
[#33 SP5 — Paperless-style consumption folder watcher](https://github.com/visterion/HiveMem/issues/33).

### Instincts

**Today.** Rules that you type are recognised, stored with their evidence and
brought back in later sessions (since 9.46.0, off by default, see
[Instincts](instincts.md)). Old chats can be imported.

**Missing.** The second source of the design: rules learned from the fix that
follows a tool error. The server accepts the source value `tool_fix`, but nothing
produces it. There is also no page for instincts in the web interface; they are
managed through the `/instincts` command and two MCP tools.

## Tracked GitHub issues

The README's Feature Status focuses on whether existing prose matches running
code. These open issues describe larger work that is *not yet promised in the
README* but is on the agenda:

| Issue | Topic | Relation |
|---|---|---|
| [#1](https://github.com/visterion/HiveMem/issues/1) | Multi-Master Sync Protocol (op-log replication) | Mirror one hive across laptop / desktop / home server. Design finalized 2026-04-25; sub-projects pending. |
| [#23](https://github.com/visterion/HiveMem/issues/23) | LongMemEval benchmark suite | Harness in [`benchmarks/longmemeval/`](../benchmarks/longmemeval/README.md): shared-corpus retrieval arms against BM25 and model-only controls, plus an answer stage. Baseline recorded 2026-11-12; the search of v9.43.0 measured 2026-11-13: `recall_all@5` 0.204 → 0.360, answer accuracy 0.318 → 0.468; per-question setting measured 2026-11-15: answer accuracy 0.852 ([results](../benchmarks/longmemeval/README.md#results)). Open: CI regression gate. |
| [#26](https://github.com/visterion/HiveMem/issues/26) | Progressive wake-up: multi-layer session bootstrap | Replaces today's monolithic `wake_up` with layered loading. |
| [#28](https://github.com/visterion/HiveMem/issues/28) | Asynchronous Curator — move agent work off the hot path | The execution model behind the Queen+Bees entry above. |
| [#29](https://github.com/visterion/HiveMem/issues/29) | Research-driven roadmap (meta) | Tracks priority and sequencing across #23, #26, #28 and related research-driven tickets. |
| [#31](https://github.com/visterion/HiveMem/issues/31) | SP4 — Markdown editor + Obsidian vault import | Editor, new cells, links and the vault import are in the [web interface](web-interface.md#cells-and-the-reader); the issue is still open. |

## How this page stays honest

Every change that flips a row from 🔴 → 🟡 → ✅ in the README's Feature
Status table must update the corresponding entry here in the same commit.
When an entry reaches ✅ it is removed from this page entirely.
