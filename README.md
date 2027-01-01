# HiveMem

<p align="center">
  <a href="documentation/media/hivemem-film.mp4"><img width="100%" alt="HiveMem's 3D graph: a search lights up cells in several realms, the view flies to one of them and travels along a link to the next" src="documentation/media/hivemem-film.webp" /></a>
  <br />
  <strong><a href="documentation/media/hivemem-film.mp4">▶ Watch the film in full quality</a></strong> (25 seconds, no sound, the real app with invented notes)
</p>

> **Your second brain — and it stays yours. Forever. Local.**
>
> A sovereign personal knowledge system. The conversations, decisions, documents, and
> half-formed thoughts you produce across Claude, ChatGPT, Gemini, Copilot — and
> the files you accumulate in real life — all come home to one place that
> outlives any vendor and obeys only you.

---

## Why HiveMem exists

<img width="1637" height="811" alt="HiveMem: personal knowledge system with semantic search and a temporal knowledge graph" src="https://github.com/user-attachments/assets/b9ceda91-0678-4d9b-bae8-2b5ba69d53d4" />

When you think hard today, you often think with an LLM in the loop. School,
work, authorities, court cases, taxes, family, health, relationships — these
conversations contain your most private thinking. More intimate than any diary.

And then they evaporate:

- Your subscription lapses or you switch providers → **history gone**
- The provider retires a model or rewrites their ToS → **answers no longer reproducible**
- An account ban, a provider going under, a country blocking the service → **everything lost**
- The data sits on a vendor's servers, fed into training, served on subpoena, exposed in the next breach

HiveMem is built around the opposite stance:

1. **Sovereignty** — Your data lives in your instance. Postgres + SeaweedFS,
   on hardware you control. No vendor sees the contents unless you explicitly
   route a single LLM call through them.
2. **Persistence** — Everything is append-only with `valid_from`/`valid_until`.
   No subscription change can revoke access. No retention policy you didn't
   author can delete what's yours.
3. **Portability** — A HiveMem instance packs into one archive
   (Postgres dump + binary store + manifest) and restores anywhere.
   Vendor lock-in: zero.
4. **Aggregation** — What you write in Claude.ai, ChatGPT, Gemini, Claude
   Code, Copilot lands in HiveMem too. Those tools become front-ends;
   HiveMem holds the truth.
5. **Privacy by realm** — Strict separation per life area
   (`legal`, `medical`, `private`, `work`). Per-realm routing rules: anything
   touching authorities or health stays on local models, never reaches a
   cloud provider.

## Knowledge doesn't rot here

The long-term goal is a periodic agent — the **Queen** — that wakes on a
schedule, surveys your knowledge, and dispatches specialized worker agents
(**Bees**) to flag isolated cells, stale facts, duplicate candidates, and
realms drifting from their blueprint. Everything risky stays a *proposal*
that flows through the existing approval workflow; you keep the kill switch.

Today the Queen and the isolated-cell Bee already run on the **Vistierie agent
runtime** — scheduled (cron), dispatched with per-run cost accounting and a
per-tenant kill switch — and their proposals flow through the approval workflow
as `pending` tunnels. The same runtime also hosts the **[inbox archivist](documentation/archivist.md)**,
which fully-automatically files cells out of the `inbox` staging realm (triggered
right after enrichment settles, plus a daily safety-net run) — its moves are
logged with a reason and reversible, not proposals awaiting approval. An
admin-only **Queen** page (`/queen`) shows the proposal queue, scans that need
another look, run history with event timelines, and what the archivist filed. Still to come: a conversation UI that
teaches the Queen your per-realm preferences, and further Bee types (stale-fact,
duplicate-cell, blueprint-drift).

→ **[Roadmap](documentation/roadmap.md)** — what's planned, what's partial,
and the order of work.

→ **[Scientific foundations](documentation/vision.md)** — the cognitive-science
and PKM theory HiveMem's design is built on (Working Memory, Cognitive Load,
Extended Mind, Forgetting Curve, Zettelkasten, PARA).

---

[![CI](https://github.com/visterion/HiveMem/actions/workflows/ci.yml/badge.svg)](https://github.com/visterion/HiveMem/actions/workflows/ci.yml)
[![codecov](https://codecov.io/gh/visterion/HiveMem/graph/badge.svg)](https://codecov.io/gh/visterion/HiveMem)
[![GitHub release](https://img.shields.io/github/v/tag/visterion/HiveMem?label=release)](https://github.com/visterion/HiveMem/releases)
[![GHCR](https://img.shields.io/badge/ghcr.io-visterion%2Fhivemem-blue)](https://github.com/visterion/HiveMem/pkgs/container/hivemem)
[![Java](https://img.shields.io/badge/java-26-blue)](https://openjdk.org)
[![Spring Boot](https://img.shields.io/badge/spring%20boot-4.1.2-6DB33F)](https://spring.io/projects/spring-boot)
[![PostgreSQL](https://img.shields.io/badge/postgresql-17-336791)](https://postgresql.org)
[![Tests](https://img.shields.io/badge/tests-JUnit%20%2B%20Testcontainers-brightgreen)](https://github.com/visterion/HiveMem/actions/workflows/ci.yml)
[![MCP Tools](https://img.shields.io/badge/MCP%20tools-50-orange)](documentation/tools.md)
[![License: Sustainable Use](https://img.shields.io/badge/license-Sustainable%20Use-blue)](https://github.com/visterion/HiveMem/blob/main/LICENSE)
[![SafeSkill](https://safeskill.dev/api/badge/visterion-hivemem)](https://safeskill.dev/scan/visterion-hivemem)

**Docker images:** [`ghcr.io/visterion/hivemem:main`](https://github.com/visterion/HiveMem/pkgs/container/hivemem) for the rolling `main` branch, plus semver tags such as `ghcr.io/visterion/hivemem:9.51.0` for cut releases.

## Benchmark: LongMemEval

**HiveMem on LongMemEval-S: 85.2 % answer accuracy with each question searched only within its own haystack, 46.8 % against one shared memory of all 18,464 sessions** (as of 2026-11-15; config: search of [v9.43.0](https://github.com/visterion/HiveMem/tree/v9.43.0) with default weights, `snowflake-arctic-embed-l-v2.0` int8 on CPU, reader `claude-haiku-5-5`, judge `claude-sonnet-5-5`, top 5 sessions; the per-question store is emulated with a tag filter; a one-off measurement, not rank-comparable with published figures, see [below](#how-this-relates-to-published-numbers)). Search latency p95: 123 ms within a question's haystack, 821 ms over the shared memory.

HiveMem's search is measured with its own harness in [`benchmarks/longmemeval/`](benchmarks/longmemeval/README.md) on [LongMemEval](https://github.com/xiaowu0162/LongMemEval) ([paper](https://arxiv.org/abs/2410.10813)), in two settings. **Per question** uses the published haystacks: each of the 500 questions is asked against its own haystack of about 48 sessions; the store per question is emulated by restricting the search to that haystack with a tag filter. **Shared memory** is deliberately harder: all 18,464 distinct sessions of the dataset live in one memory and every question is asked against all of it.

| Search of v9.43.0 | Per question | Shared memory |
|---|---|---|
| Answer accuracy from the top 5 sessions | **0.852** | **0.468** |
| All evidence sessions in the top 5 (`recall_all@5`) | 0.868 | 0.360 |
| At least one evidence session in the top 5 (`recall_any@5`) | 0.981 | 0.545 |
| `recall_all@5` of BM25 only, no model | 0.832 | 0.274 |
| Search latency p50 / p95 | 88 ms / 123 ms | 582 ms / 821 ms |

- Per question, the search is ahead of plain BM25 on `recall_all@5` (17 questions won, none lost, p < 0.001). Answers are weakest for questions that span several sessions (multi-session 0.662); every other question type is between 0.867 and 1.000; the 30 abstention questions score 0.800.
- With the evidence sessions handed to the reader, answer accuracy is 0.936. That is the reference for this reader and judge in both settings.
- In the shared memory the first baseline (2026-11-12) was below plain BM25 (`recall_all@5` 0.204, answers 0.318). The current search (a BM25 keyword signal with a proximity window, and new default weights) is above it in retrieval (46 questions won, 6 lost, p < 0.001) and in answers (0.468 against 0.418; 48 won, 23 lost, p = 0.004; BM25 answers from the baseline run).
- The shared memory pools the histories written for all 500 questions, which is what makes it harder: `recall_all@5` there is 0.157 for multi-session and for temporal-reasoning questions and 0.000 for the 71 questions with three or more evidence sessions.
- Latency includes embedding the query and was measured on a CPU-only development machine; machine load was not controlled.
- The default weights were chosen on these same 500 questions, asked against the shared memory; a split-half check (weights chosen on one half, scored on the other) gives the same 0.360 there. The per-question figures use the same questions and weights.

Method, arms, safety guards and how to reproduce: [benchmark README](benchmarks/longmemeval/README.md). All tables of all runs: [Results](benchmarks/longmemeval/README.md#results).

### How this relates to published numbers

Published LongMemEval figures are listed for orientation, each with its source. They cannot be ranked against each other or against HiveMem's figure: every publisher chooses its own answer model, judge and retrieval depth. HiveMem's per-question figure uses the same questions and haystacks (each question searched only within its own haystack of about 48 sessions, emulated with a tag filter on one store), but not the same models, judge or store.

| System | Figure | What the figure is | Source |
|---|---|---|---|
| GPT-4o reading the whole history, no memory system | 60.6 % | answer accuracy | [LongMemEval paper, Fig. 3(b)](https://arxiv.org/html/2410.10813v2) |
| Zep | 71.2 % | answer accuracy, GPT-4o | [Zep paper, Table 2](https://arxiv.org/html/2501.13956v1) |
| Hindsight | 83.6 % / 91.4 % | answer accuracy, open-source 20B model / scaled-up backbone | [Hindsight paper](https://arxiv.org/abs/2512.12818) |
| Mastra Observational Memory | 84.23 % / 94.87 % | answer accuracy, GPT-4o / gpt-5-mini | [Mastra research](https://mastra.ai/research/observational-memory) |
| Mem0 | 94.4 | score stated on Mem0's own page; metric, model and setting not given there | [Mem0 research](https://mem0.ai/research) |
| Supermemory | 97 % | "Recall@20 with aggregation", as the publisher labels it | [Supermemory research](https://supermemory.ai/research) |
| MemPalace | 96.6 % | retrieval recall R@5, no LLM | [MemPalace benchmarks](https://github.com/MemPalace/mempalace/blob/main/benchmarks/BENCHMARKS.md) |
| *Measured for this project: emulated per-question store, Claude reader and judge, not rank-comparable* | | | |
| HiveMem | 85.2 % | answer accuracy, Claude Haiku 5.5, judged by Claude Sonnet 5.5 | [benchmark README](benchmarks/longmemeval/README.md#per-question-setting-v9430-2026-11-15) |
| BM25 only, no model | 96.8 % | `recall_any@5` | [benchmark README](benchmarks/longmemeval/README.md#per-question-setting-v9430-2026-11-15) |
| HiveMem search | 98.1 % | `recall_any@5` | [benchmark README](benchmarks/longmemeval/README.md#per-question-setting-v9430-2026-11-15) |

What can and cannot be read from this:

- **Same questions and haystacks, different models.** HiveMem's 85.2 % is the share of all 500 questions answered correctly, with Claude Haiku 5.5 as reader and Claude Sonnet 5.5 as judge; the published answer-accuracy figures in this table whose judge is stated use GPT-4o as judge. The unweighted mean over the six question types, which Mastra reports as overall accuracy, is 88.1 % for HiveMem (abstention questions counted in their own type).
- **The per-question store is emulated.** All sessions stay in one store and the search is restricted to the question's haystack with a tag filter; the [benchmark README](benchmarks/longmemeval/README.md#per-question-setting-v9430-2026-11-15) lists what that changes.
- **Retrieval in this setting is close to saturated for `recall_any@5`.** HiveMem's search reaches 98.1 % (86.8 % `recall_all@5`); plain BM25 without any model reaches 96.8 % (83.2 %). With the evidence sessions handed to the reader, 47 more questions are answered correctly and 5 fewer, so retrieval still costs about 8 points of answer accuracy.
- **The reader model moves answer accuracy by itself.** Mastra reports 84.23 % and 94.87 % for the same memory with two answer models.

Published figures as read from the linked pages on 2026-11-15.

## Highlights

- **[6-Signal Ranked Search](documentation/tools.md#search-signals)** — Semantic similarity, keyword, recency, importance, popularity, and graph proximity — combined into one ranked result.
- **[Temporal Knowledge Graph](documentation/architecture.md#data-model)** — Facts with `valid_from`/`valid_until` and multi-hop graph traversal; query the graph as it stood at any point in time. **Subject canonicalization** (`kg_alias`) collapses fragmented subject strings ("Acme Inc." vs "Acme") into one canonical entity, retro-migrates existing facts, and is used by `kg_add`/`entity_overview` to resolve subjects on both the write and read path.
- **[Progressive Summarization](documentation/tools.md#progressive-summarization)** — Four layers per cell: content, summary, key points, and insight. Never lose nuance.
- **[Document & Scan Pipeline](documentation/document-pipeline.md)** — the end-to-end picture of how any file becomes searchable knowledge: two entry points (watched folder + REST upload), one shared ingest core (hash → parse → dedup → store → cell), and four async enrichment paths (OCR · Vision · Kroki · Summarizer). The map that ties the doc features below together.
- **[Long cells stay searchable](documentation/summarizer.md)** — auto-summarizer turns multi-page documents into curated summaries that are embedded for semantic search; cost-capped, opt-in.
- **[Scanned PDFs become searchable](documentation/ocr.md)** — Tesseract OCR extracts text from scan-only PDFs; combined with the auto-summarizer, even paper-mailed documents are findable by semantic search.
- **[Consumption folder — auto document separation](documentation/consumption.md)** — Drop a stack of mixed scans into a network folder (SMB); HiveMem OCRs each page and uses a Vistierie LLM agent to split multi-page batches into individual documents **by content** — no separator or barcode sheets. The USP over Paperless-ngx; live in production.
- **[Document-Type Extraction](documentation/extraction.md)** — invoices, contracts, and other typed documents are auto-classified during summarization; typed facts (vendor, amount, parties, dates) land in the knowledge graph. The summarizer also detects content language and **tax relevance** (auto-applying a `steuerrelevant`/`tax-relevant` tag) and parses each document's own date into the cell's `valid_from`, so timeline and sort-by-date views reflect the document date, not the ingest time.
- **[Photos & EXIF gallery](documentation/architecture.md#image-exif--geolocation)** — image uploads get pixel size, capture date, camera, and GPS extracted at ingest; GPS coordinates are reverse-geocoded to a place name. A justified-grid **Photos** route groups shots by date with an EXIF lightbox and "show in graph".
- **[3D hive graph](documentation/web-interface.md#the-3d-graph)** — the **Graph** page of the [web interface](documentation/web-interface.md) shows every realm as a comb of glowing cells with links as threads of light; fly from cell to cell, search inside the hive, or switch to a calm flat view.
- **Re-scan deduplication** — the same paper scanned twice (different bytes, same content) is caught after embedding via a two-stage pgvector-recall + character-4-gram Jaccard gate; the re-scan is soft-deleted, its orphaned binary removed, and a `duplicate_of` tunnel links it to the original. Byte-identical re-uploads are already deduped earlier by SHA-256.
- **[Kroki + Vision](documentation/kroki-vision.md)** — Diagram thumbnails (Mermaid/PlantUML/Graphviz/D2) and image description via Claude Haiku — async, opt-in, budget-capped.
- **[Inbox Archivist](documentation/archivist.md)** — a Vistierie agent auto-files cells out of the `inbox` staging realm into the right realm/signal/topic once enrichment settles (plus a daily safety-net cron), preferring existing taxonomy and skipping rather than guessing when unsure. Every move (or skip) is logged with a reason and fully reversible via history/time-machine.
- **[Append-Only Versioning + Time Machine](documentation/structure.md)** — No data is ever deleted. Query your knowledge at any point in time.
- **[Agent Fleet + Approval Workflow](documentation/auth.md)** — Agents write pending suggestions; only admins approve. Applies to tokens with the `agent` role.
- **[Auto-Inject Hook for Claude Code](documentation/hook/)** — Relevant memories injected into every session automatically, before you even ask.
- **[Instincts](documentation/instincts.md)** — Rules you state while working ("always ask before deleting") are recognised, kept with their evidence, scaled down when you doubt them, and brought back in later sessions. Rules from old chats can be imported once with `/instincts-import`. Opt-in.
- **[Full instance portability](documentation/backup.md)** — Export the entire HiveMem instance (Postgres + attachments + identity) into one tar.gz, restore it on another host with one command. Mission promise made provable.
- **In-browser cell editor + Obsidian import** — edit any cell inline (CodeMirror, append-only `revise_cell` with a pre-save diff), create cells, manage tags/tunnels, export a cell as `.md`, and **bulk-import an Obsidian vault** from a `.zip` (on the settings page): each note becomes a cell, `[[wiki-links]]` become tunnels (missing targets stubbed), `#tags` become tags, and frontmatter `created` becomes `valid_from`. Fully client-side — no backend changes.
- **Bilingual UI** (German/English, German-first) with a backend-configured default language.

→ **[Get started](documentation/getting-started.md)**

## Feature Status

Honest snapshot of what is shipping today versus what the surrounding prose
describes as the long-term shape. See the [roadmap](documentation/roadmap.md)
for details on every 🟡 / 🔴 row.

| Feature | Status | Notes |
|---|---|---|
| [6-Signal Ranked Search](documentation/tools.md#search-signals) | ✅ Stable | semantic + keyword + recency + importance + popularity + graph proximity, all wired into one SQL ranker |
| [Passage-Level Matching](documentation/tools.md#passage-level-matching-match) | ✅ Stable | long cells are chunked in the background and ranked per-passage; a hit whose score came from a chunk carries a `match` object (page range when known, excerpt always) |
| [Progressive Summarization](documentation/tools.md#progressive-summarization) | ✅ Stable | content / summary / key points / insight, written by your agent or, for long cells, by the auto-summarizer |
| [Auto-Summarizer for long cells](documentation/summarizer.md) | ✅ Stable | summary is embedded for semantic search, cost-capped per realm |
| [OCR for scanned PDFs](documentation/ocr.md) | ✅ Stable | Tesseract, async backfill, Vision fallback |
| [Document-Type Extraction](documentation/extraction.md) | ✅ Stable | invoices/contracts/etc → typed facts in the knowledge graph; language + tax-relevance detection, document-date → `valid_from` |
| [Photos & EXIF gallery](documentation/architecture.md#image-exif--geolocation) | ✅ Stable | EXIF pixel size/capture date/camera/GPS at ingest, reverse-geocoded place name, justified-grid Photos route + lightbox |
| Re-scan content dedup | ✅ Stable | post-embedding pgvector recall + Jaccard gate; soft-deletes `consumption:` re-scans, `duplicate_of` tunnel to the original; `POST /admin/dedup-backfill` retro-dedupes existing scans |
| [Kroki + Vision](documentation/kroki-vision.md) | ✅ Stable | diagram thumbnails + Claude Haiku image description, opt-in, budget-capped |
| [Append-Only Versioning + Time Machine](documentation/structure.md) | ✅ Stable | `time_machine` queries by event time and ingestion time |
| [Agent Approval Workflow](documentation/auth.md) | ✅ Stable | every write with an `agent` token lands as `pending` until an admin approves |
| [Auto-Inject Hook (Claude Code)](documentation/hook/) | ✅ Stable | 6-stage filter pipeline, Bearer-token auth |
| [Instincts](documentation/instincts.md) | 🆕 New | working rules you state to Claude Code, learned with their evidence and brought back in later sessions; live since 9.46.0 and still young. Opt-in (`hivemem.instincts.enabled=false` by default); needs the command hooks, not the plain `http` hook |
| [Full Instance Portability](documentation/backup.md) | ✅ Stable | one-command tar.gz of Postgres + attachments + identity |
| [OAuth Custom Connector](documentation/oauth.md) | ✅ Stable | RFC 8414 / 9728 discovery, PKCE; Claude.ai, ChatGPT, and Grok supported (Gemini not — no custom MCP connectors from Google) |
| Temporal Knowledge Graph | 🟡 Partial | bi-temporal facts and multi-hop traversal ship; automatic contradiction detection (throttled two-stage Vistierie sweep, `resolve_contradiction`, deterministic freshness) is implemented end-to-end but **not yet verified against a live Vistierie run**; gated off by default (`hivemem.contradiction.enabled=false`) |
| Privacy by Realm — model routing | 🟡 Partial | data segregation by realm works; **per-realm enforcement of "stays on local models" is not yet wired into the LLM call path** |
| Queen + Bees periodic agent | 🟡 Partial | Queen + isolated-cell-Bee run on Vistierie's agent runtime (cron, subagent dispatch, run/cost audit, kill switch); proposals land as `pending` tunnels via the approval workflow. An admin-only Queen page (`/queen`) shows the proposal approval queue, the scan review, runs + event timelines and the archivist's log. **Still missing: preference UI, further Bee types.** |
| [Consumption folder — auto document separation](documentation/consumption.md) | ✅ Stable | Drop a stack of mixed scans into a network folder; HiveMem ingests off a bounded worker pool, OCRs each page (auto-oriented), and uses a Vistierie LLM agent to split by content — no separator/barcode sheets. High-confidence splits → `committed`, low-confidence → `pending`. The HiveMem→Vistierie run contract is reconciled; live in production. Reassembly of non-contiguous/shuffled pages is built too, off by default. |
| [Inbox Archivist](documentation/archivist.md) | ✅ Stable | Vistierie agent auto-classifies `inbox` cells (realm/signal/topic) once enrichment settles, plus a daily safety-net cron; guarded webhooks require a reason on every move/skip; moves are logged (`archivist_log` MCP tool) and reversible. |

## Documentation

| | |
|---|---|
| [Vision](documentation/vision.md) | Cognitive-science and PKM foundations behind HiveMem's design |
| [Getting Started](documentation/getting-started.md) | Prerequisites, embedding service, token creation, connect to Claude |
| [The Structure](documentation/structure.md) | Realms, signals, topics, cells, tunnels — the knowledge hierarchy |
| [Web Interface](documentation/web-interface.md) | What each page does, the 3D graph, shortcuts, sign-in, installing it as an app |
| [Architecture](documentation/architecture.md) | System diagram, data model, security matrix |
| [Tools](documentation/tools.md) | All 50 MCP tools (52 with `hivemem.instincts.enabled=true`, 53 with `hivemem.contradiction.enabled=true`, 55 with both), the parallel REST attachment API, search signals, progressive summarization |
| [Authentication](documentation/auth.md) | Roles, token management, security details |
| [OAuth + Custom Connector](documentation/oauth.md) | Add HiveMem as a Claude.ai / ChatGPT / Grok Custom Connector |
| [Backup + Portability](documentation/backup.md) | Export and restore entire instances, disaster recovery, cloning |
| [Hook Integration](documentation/hook/) | Auto-inject context into Claude Code sessions |
| [Instincts](documentation/instincts.md) | Working rules you state to Claude Code, learned with evidence and brought back in later sessions (opt-in) |
| [Operations](documentation/operations.md) | Deployment, migrations, debugging |
| [Roadmap](documentation/roadmap.md) | What's planned, what's partial, order of work |
| [Benchmark](benchmarks/longmemeval/README.md) | LongMemEval-based retrieval and answer benchmark: method, results, and how they relate to published numbers |
| [Document & Scan Pipeline](documentation/document-pipeline.md) | End-to-end overview: entry points, shared ingest core, the four enrichment paths |
| [Consumption Folder](documentation/consumption.md) | Scan-to-folder ingest, automatic content-based document separation, config reference |
| [Inbox Archivist](documentation/archivist.md) | Auto-classification of `inbox` cells into the right realm/signal/topic, trigger model, guarded tools, move log |
| [CLI](documentation/cli.md) | The `hivemem` command-line client and stdio MCP bridge |

## License

HiveMem is fair-code licensed under the [Sustainable Use License](LICENSE). Free for personal and internal business use. See [LICENSING.md](LICENSING.md) for details.
