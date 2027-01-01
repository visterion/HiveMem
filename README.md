<h1 align="center">HiveMem</h1>

<p align="center"><strong>Your second brain — and it stays yours. Forever. Local.</strong></p>

<p align="center">
  One memory for you and every AI you work with.<br />
  Conversations, decisions, documents and photos come home to a server you own.
</p>

<p align="center">
  <a href="documentation/web-interface.md"><img width="100%" alt="HiveMem's 3D graph: a search lights up cells in several realms, the view flies to one of them and travels along a link to the next" src="documentation/media/hivemem-film.webp" /></a>
  <br />
  <strong><a href="https://github.com/visterion/HiveMem/raw/main/documentation/media/hivemem-film.mp4">Download the film in full quality</a></strong> (25 seconds, no sound, the real app with invented notes)
</p>

<p align="center">
  <a href="https://github.com/visterion/HiveMem/releases"><img alt="GitHub release" src="https://img.shields.io/github/v/tag/visterion/HiveMem?label=release" /></a>
  <a href="https://github.com/visterion/HiveMem/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/visterion/HiveMem/actions/workflows/ci.yml/badge.svg" /></a>
  <a href="https://github.com/visterion/HiveMem/blob/main/LICENSE"><img alt="License: Sustainable Use" src="https://img.shields.io/badge/license-Sustainable%20Use-blue" /></a>
  <a href="https://github.com/visterion/HiveMem/pkgs/container/hivemem"><img alt="GHCR" src="https://img.shields.io/badge/ghcr.io-visterion%2Fhivemem-blue" /></a>
  <a href="documentation/tools.md"><img alt="MCP Tools" src="https://img.shields.io/badge/MCP%20tools-50-orange" /></a>
</p>

<p align="center">
  <a href="#quick-start"><strong>Quick start</strong></a> ·
  <a href="#features">Features</a> ·
  <a href="#the-web-interface">Web interface</a> ·
  <a href="#documentation">Docs</a> ·
  <a href="#benchmark-longmemeval">Benchmark</a>
</p>

---

**HiveMem is a self-hosted knowledge system with its own web interface and an [MCP](https://modelcontextprotocol.io) server.** Claude, ChatGPT, Grok or any other MCP client can read from it and write to it.

- **One memory for all your assistants.** What you save from one tool is there in the next.
- **It stays yours.** Postgres and a file store on your own hardware. Language models are opt-in.
- **It keeps the past.** A revised text or fact keeps its old version, so you can ask what was known on a given day.
- **Paper counts too.** Scans, PDF files, emails and photos become searchable next to your notes.
- **It learns how you work.** Rules you state once come back in later sessions: [Instincts](#instincts-it-remembers-how-you-want-things-done).

## Quick start

You need Docker with Compose and `git`. The limits in the compose file add up to 8 GB of memory.

```bash
git clone https://github.com/visterion/HiveMem.git && cd HiveMem

# Passwords for the database and the file store (git ignores both files)
cat > .env <<EOF
HIVEMEM_DB_PASSWORD=$(openssl rand -hex 24)
SEAWEEDFS_S3_ACCESS_KEY=hivemem
SEAWEEDFS_S3_SECRET_KEY=$(openssl rand -hex 24)
EOF
. ./.env
sed "s/REPLACE_WITH_SEAWEEDFS_S3_ACCESS_KEY/$SEAWEEDFS_S3_ACCESS_KEY/; s/REPLACE_WITH_SEAWEEDFS_S3_SECRET_KEY/$SEAWEEDFS_S3_SECRET_KEY/" \
  seaweedfs/s3.json.template > seaweedfs/s3.json

docker compose up -d          # the first start downloads the embedding model

# Once "docker logs hivemem" reports that the application has started:
docker exec hivemem hivemem-token create my-admin --role admin
```

**Open <http://localhost:8421>** and sign in with the token. It is shown only once. The interface starts in German; English is under Einstellungen (Settings).

**Connect Claude Code:**

```bash
claude mcp add --scope user hivemem --transport http http://localhost:8421/mcp \
  --header "Authorization: Bearer YOUR_TOKEN"
```

Without HTTPS, Safari and other devices in your network need `SESSION_COOKIE_SECURE: "false"`, which waits as a comment in [`docker-compose.yml`](docker-compose.yml).

More: **[Getting Started](documentation/getting-started.md)** has a smaller setup without the repository, Claude Desktop, and the text that teaches your agent to use HiveMem. Claude.ai, ChatGPT and Grok connect through a **[Custom Connector](documentation/oauth.md)**.

## The web interface

Pictures of the real app with invented notes. It works on phone, tablet and desktop, in English and German, dark and light. **[What each page does](documentation/web-interface.md)**

| | |
|:---:|:---:|
| <img alt="3D graph: a cell in the middle, its neighbours around it, a panel with summary and key points" src="documentation/media/ui-graph.webp" /><br />**Graph:** fly through your knowledge from cell to cell | <img alt="Search: hits on the left, the opened cell in the middle, details on the right" src="documentation/media/ui-search.webp" /><br />**Search:** by meaning and by wording, the cell beside the hits |
| <img alt="Realms page with eight realms as golden combs" src="documentation/media/ui-realms.webp" /><br />**Realms:** the areas of your life, each on its own | <img alt="Scans page with documents, filters and review status" src="documentation/media/ui-scans.webp" /><br />**Scans:** paper, sorted by sender, tag and year |
| <img alt="Hive page: realms as large combs with types and cells inside" src="documentation/media/ui-hive.webp" /><br />**Hive:** your newest cells as a map of combs | <img alt="Time machine: a slider over the days and the cells valid then" src="documentation/media/ui-time-machine.webp" /><br />**Time Machine:** what was known on a given day |

## Instincts: it remembers how you want things done

Tell Claude Code *"always ask before you delete anything"*, and HiveMem stores the rule together with your words as evidence. In later sessions it brings the rule back where it fits.

- **Stated again, a rule grows stronger.** Doubt it and it weakens; state the opposite and it is replaced.
- **Only what you type counts**, never text from a tool, a pasted block or another agent.
- **You stay in charge.** `/instincts` lists, rewords and retires rules. `/instincts-import` finds rules in your old chats.

The feature is young and off by default, and small calls through your own `claude` CLI recognise the rules. **[How it works](documentation/instincts.md)** · [Switch it on](documentation/instincts.md#setup) · [Switch it off](documentation/instincts.md#switching-it-off)

## Features

**Find**

- [Ranked search from six signals](documentation/tools.md#search-signals): meaning, wording, recency, importance, popularity and links
- [Passages of long texts](documentation/tools.md#passage-level-matching-match), with the page number when it is known
- [Knowledge graph](documentation/architecture.md#data-model) of facts with a period of validity, and aliases that join spellings of the same name
- [Time machine](documentation/structure.md#how-it-works): see what was known at an earlier point

**Take in**

- [Scan folder](documentation/consumption.md): drop a stack of paper, and a model splits it into documents by content, without separator sheets
- [Documents](documentation/document-pipeline.md): [OCR](documentation/ocr.md), [summaries](documentation/summarizer.md), and [facts from invoices and contracts](documentation/extraction.md), including language and tax relevance
- [Photos](documentation/architecture.md#image-exif--geolocation) with camera, date and place, and [pictures and diagrams](documentation/kroki-vision.md) described or drawn
- [Obsidian vaults](documentation/web-interface.md#importing-an-obsidian-vault) from a `.zip`
- [Repeated scans](documentation/architecture.md#content-dedup-re-scans) of the same paper are recognised and kept once

**Work with agents**

- [50 MCP tools](documentation/tools.md), a [command-line client](documentation/cli.md) and [OAuth for hosted assistants](documentation/oauth.md)
- [Context for Claude Code](documentation/hook/README.md): fitting notes arrive with your prompt, before you ask
- [Instincts](documentation/instincts.md): your working rules, learned and brought back
- [Approval](documentation/auth.md#roles): new cells, facts and links from an `agent` token wait until an admin accepts them
- [Inbox archivist](documentation/archivist.md): an agent that files new cells and gives a reason for each move

**Keep**

- [Four layers per cell](documentation/tools.md#progressive-summarization): text, summary, key points, insight
- [Backup and move](documentation/backup.md): the whole instance in one `tar.gz`, restored elsewhere with one command

OCR, summaries, scan splitting, picture descriptions, the archivist and the Queen are off until you enable them. All of these except OCR need [Vistierie](documentation/architecture.md#vistierie-integration-queen--bees), a separate service that runs the agents and passes calls to a language model.

<a name="feature-status"></a>

<details>
<summary><strong>Feature status:</strong> what is stable and what is partial</summary>

<br />

An honest snapshot. The [roadmap](documentation/roadmap.md) has the details on every partial row.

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
| [Agent Approval Workflow](documentation/auth.md) | ✅ Stable | new cells, facts, links and revisions written with an `agent` token land as `pending` until an admin approves, and the committed version stays live meanwhile; [other calls](documentation/auth.md#roles) take effect at once |
| [Auto-Inject Hook (Claude Code)](documentation/hook/) | ✅ Stable | 6-stage filter pipeline, Bearer-token auth |
| [Instincts](documentation/instincts.md) | 🆕 New | working rules you state to Claude Code, learned with their evidence and brought back in later sessions; live since 9.46.0 and still young. Opt-in (`hivemem.instincts.enabled=false` by default); needs the command hooks, not the plain `http` hook |
| [Full Instance Portability](documentation/backup.md) | ✅ Stable | one-command tar.gz of Postgres + attachments + identity |
| [OAuth Custom Connector](documentation/oauth.md) | ✅ Stable | RFC 8414 / 9728 discovery, PKCE; Claude.ai, ChatGPT, and Grok supported (Gemini not — no custom MCP connectors from Google) |
| Temporal Knowledge Graph | 🟡 Partial | bi-temporal facts and multi-hop traversal ship; automatic contradiction detection (throttled two-stage Vistierie sweep, `resolve_contradiction`, deterministic freshness) is implemented end-to-end but **not yet verified against a live Vistierie run**; gated off by default (`hivemem.contradiction.enabled=false`) |
| Privacy by Realm — model routing | 🟡 Partial | data segregation by realm works; **per-realm enforcement of "stays on local models" is not yet wired into the LLM call path** |
| Queen + Bees periodic agent | 🟡 Partial | Queen + isolated-cell-Bee run on Vistierie's agent runtime (cron, subagent dispatch, run/cost audit, kill switch); proposals land as `pending` tunnels via the approval workflow. An admin-only Queen page (`/queen`) shows the proposal approval queue, the scan review, runs + event timelines and the archivist's log. **Still missing: preference UI, further Bee types.** |
| [Consumption folder — auto document separation](documentation/consumption.md) | ✅ Stable | Drop a stack of mixed scans into a network folder; HiveMem ingests off a bounded worker pool, OCRs each page (auto-oriented), and uses a Vistierie LLM agent to split by content — no separator/barcode sheets. High-confidence splits → `committed`, low-confidence → `pending`. The HiveMem→Vistierie run contract is reconciled; live in production. Reassembly of non-contiguous/shuffled pages is built too, off by default. |
| [Inbox Archivist](documentation/archivist.md) | ✅ Stable | Vistierie agent auto-classifies `inbox` cells (realm/signal/topic) once enrichment settles, plus a daily safety-net cron; guarded webhooks require a reason on every move/skip; moves are logged (`archivist_log` MCP tool) and reversible. |

</details>

## How it fits together

```mermaid
flowchart LR
    A["AI assistants<br/>Claude, ChatGPT, Grok"] -->|MCP| H
    B["You, in the browser"] -->|web interface| H
    C["Scans, PDF, photos"] -->|folder or upload| H
    H(["HiveMem<br/>search, graph, documents"])
    H --> P[("PostgreSQL<br/>cells, facts, links")]
    H --> S[("SeaweedFS<br/>files")]
    H --> E["Embedding service<br/>local model"]
    H -.->|optional| V["Vistierie<br/>agents and model calls"]
```

HiveMem, the database, the file store and the embedding service run on your machines. Language models are only called by features you switch on, and every assistant you connect sees what it reads. Three things go out by default: GPS coordinates of photos to OpenStreetMap for the place name, the fonts of the web interface from Google, and one download of the embedding model. **[The full list, and how to stop each of them](SAFE.md#3-bounded-scope)**

## Why HiveMem exists

<img width="100%" alt="HiveMem: personal knowledge system with semantic search and a temporal knowledge graph" src="https://github.com/user-attachments/assets/b9ceda91-0678-4d9b-bae8-2b5ba69d53d4" />

When you think hard today, you often think with an LLM in the loop: school, work, authorities, court cases, taxes, family, health. These conversations hold your most private thinking. More intimate than any diary.

**And then they evaporate.** The subscription lapses, the model is retired, the account is banned, the provider goes under. Until then the data sits on someone else's servers, where it can be trained on, subpoenaed or leaked.

HiveMem takes the opposite stance: **the tools are front-ends, and the truth lives with you.**

- **Sovereignty:** your instance, on hardware you control.
- **Persistence:** texts and facts carry `valid_from` and `valid_until` instead of being overwritten. No subscription can revoke your access.
- **Portability:** one archive that restores on another host. No lock-in.
- **Separation:** realms keep the areas of life apart. Binding a realm to local models is planned and [not enforced yet](documentation/roadmap.md#privacy-by-realm-per-realm-model-routing).

**Knowledge should not rot here either.** The long-term goal is the **Queen**, an agent that wakes on a schedule and sends out workers, the **Bees**, to find isolated cells, stale facts and duplicates. The Queen and the first Bee run today; the links they propose wait for your approval. What comes next is in the [roadmap](documentation/roadmap.md#queen--bees-periodic-agent), and the science behind the design in [Vision](documentation/vision.md).

## Benchmark: LongMemEval

**HiveMem on LongMemEval-S: 85.2 % answer accuracy with each question searched only within its own haystack, 46.8 % against one shared memory of all 18,464 sessions** (as of 2026-11-15; config: search of [v9.43.0](https://github.com/visterion/HiveMem/tree/v9.43.0) with default weights, `snowflake-arctic-embed-l-v2.0` int8 on CPU, reader `claude-haiku-5-5`, judge `claude-sonnet-5-5`, top 5 sessions; the per-question store is emulated with a tag filter; a one-off measurement, not rank-comparable with published figures, see [the comparison](benchmarks/longmemeval/README.md#how-this-relates-to-published-numbers)). Search latency p95: 123 ms within a question's haystack, 821 ms over the shared memory.

| Search of v9.43.0 | Per question | Shared memory |
|---|---|---|
| Answer accuracy from the top 5 sessions | **0.852** | **0.468** |
| All evidence sessions in the top 5 (`recall_all@5`) | 0.868 | 0.360 |
| At least one evidence session in the top 5 (`recall_any@5`) | 0.981 | 0.545 |
| `recall_all@5` of BM25 only, no model | 0.832 | 0.274 |
| Search latency p50 / p95 | 88 ms / 123 ms | 582 ms / 821 ms |

**How to read it.** In the first column each of the 500 questions is asked against its own haystack of about 48 sessions, the published setting. The second is deliberately harder: all sessions live in one memory. Plain BM25 is the control, and the search is ahead of it in both. With the right sessions handed to the reader, accuracy is 0.936, the reference for this reader and judge. The default weights were chosen on these same questions.

Method, limits, all tables and how to reproduce: **[benchmark README](benchmarks/longmemeval/README.md)**. Zep, Mem0, Mastra and others side by side, and why the figures cannot be ranked: [published numbers](benchmarks/longmemeval/README.md#how-this-relates-to-published-numbers).

## Documentation

| Start | |
|---|---|
| [Getting Started](documentation/getting-started.md) | Setup, first token, connecting Claude |
| [Web Interface](documentation/web-interface.md) | Every page, the 3D graph, shortcuts, installing it as an app |
| [The Structure](documentation/structure.md) | Realms, signals, topics, cells, links |
| [Roadmap](documentation/roadmap.md) | What is planned and what is partial |
| **Agents** | |
| [Tools](documentation/tools.md) | All 50 MCP tools (52 with instincts, 53 with contradiction detection, 55 with both), search signals, attachment API |
| [Hook Integration](documentation/hook/README.md) | Notes that arrive in Claude Code on their own |
| [Instincts](documentation/instincts.md) | Working rules, learned with evidence |
| [OAuth + Custom Connector](documentation/oauth.md) | Claude.ai, ChatGPT, Grok |
| [CLI](documentation/cli.md) | The `hivemem` command and the stdio bridge |
| [Inbox Archivist](documentation/archivist.md) | Automatic filing |
| **Documents** | |
| [Document & Scan Pipeline](documentation/document-pipeline.md) | From file to knowledge, the overview |
| [Consumption Folder](documentation/consumption.md) | Scan to folder, automatic separation |
| [OCR](documentation/ocr.md) · [Extraction](documentation/extraction.md) · [Summarizer](documentation/summarizer.md) · [Kroki + Vision](documentation/kroki-vision.md) | The single steps |
| **Operation** | |
| [Architecture](documentation/architecture.md) | Data model, security, configuration |
| [Authentication](documentation/auth.md) | Roles and tokens |
| [What leaves your machines](SAFE.md) | Network, permissions, approval |
| [Operations](documentation/operations.md) | Deployment, migrations, debugging |
| [Backup + Portability](documentation/backup.md) | Export, restore, clone |
| [Vision](documentation/vision.md) | The cognitive science behind the design |

## Built with

[![Java](https://img.shields.io/badge/java-26-blue)](https://openjdk.org)
[![Spring Boot](https://img.shields.io/badge/spring%20boot-4.1.2-6DB33F)](https://spring.io/projects/spring-boot)
[![PostgreSQL](https://img.shields.io/badge/postgresql-17-336791)](https://postgresql.org)
[![Tests](https://img.shields.io/badge/tests-JUnit%20%2B%20Testcontainers-brightgreen)](https://github.com/visterion/HiveMem/actions/workflows/ci.yml)
[![codecov](https://codecov.io/gh/visterion/HiveMem/graph/badge.svg)](https://codecov.io/gh/visterion/HiveMem)

Images: [`ghcr.io/visterion/hivemem`](https://github.com/visterion/HiveMem/pkgs/container/hivemem) with `:main` for the rolling branch and a tag such as `:9.51.0` for each release.

## License

HiveMem is fair-code licensed under the [Sustainable Use License](LICENSE). Free for personal and internal business use. See [LICENSING.md](LICENSING.md) for details.
