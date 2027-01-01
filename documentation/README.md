# HiveMem Documentation

Welcome. Pick the topic you need:

---

### [Getting Started](getting-started.md)
Prerequisites, Docker Compose setup, first token, the web interface, connecting to Claude Code and Claude Desktop, instincts, and the CLAUDE.md snippet that teaches your agent to use HiveMem.

### [The Structure](structure.md)
The four-level knowledge hierarchy — Realms, Signals, Topics, Cells — plus Tunnels, Facts, and Blueprints. Start here if you want to understand how HiveMem organizes knowledge.

### [Web Interface](web-interface.md)
What each page does, how to use the 3D graph, keyboard shortcuts, sign-in, themes and language, installing it as an app, and sample data.

### [Tools](tools.md)
All 50 MCP tools with descriptions (52 with `hivemem.instincts.enabled=true`, 53 with `hivemem.contradiction.enabled=true`, 55 with both), the parallel REST attachment API, the 6 search signals and their weights, and the progressive summarization layers (content → summary → key points → insight).

### [Architecture](architecture.md)
System architecture diagram, PostgreSQL data model (ER), security and capability matrix, environment variable reference, and compliance details.

### [Authentication](auth.md)
The five roles (admin / writer / reader / agent / hook), the approval workflow for agent writes, the `hivemem-token` CLI, and security implementation details.

### [Command-Line Client](cli.md)
`hivemem`, a single binary for Linux and Windows: every MCP tool as a subcommand generated from the server's own schemas, credentials in the operating system's secret store, OAuth + PKCE or a static token, and a stdio MCP bridge (`hivemem mcp-serve`) so no other client needs a token of its own. Not to be confused with the `hivemem-token` admin script covered under Authentication.

### [Hook Integration](hook/)
Auto-inject relevant memory cells into every Claude Code session before you even ask. Includes setup, the 6-stage filtering pipeline, configuration reference, output format, and roadmap.

### [Instincts](instincts.md)
Standing working rules you state to Claude Code ("always ask before deleting") are recognised by the hook client in `scripts/claude-hooks/`, stored with their evidence by the `instinct` package, and brought back in later sessions. Life cycle, caps, setup, privacy, the HTTP contract, the imports of auto-memory files and of old chats, and the evaluation script.

### [Operations](operations.md)
Backups, deploying changes, adding Flyway migrations, and debugging.

### [Document & Scan Pipeline](document-pipeline.md)
The big picture: how a file becomes searchable knowledge end to end — the two entry points (watched folder + REST upload), the shared ingest core (hash → parse → dedup → store → cell), and the four async enrichment paths (OCR · Vision · Kroki · Summarizer). Start here, then follow the links into the deep-dive pages below.

### [Consumption Folder](consumption.md)
Automatic scan ingest: drop PDFs into a folder, HiveMem polls and ingests. Multi-page batches are split into individual documents by a Vistierie LLM agent based on content (no separator sheets required). Hardware setup, how it works, config reference, and known limitations.

### [OCR](ocr.md)
Tesseract OCR for scan-only PDFs: scan detection, page rasterization, the async backfill, and the optional Vision transcription fallback.

### [Document-Type Extraction](extraction.md)
Typed documents (invoices, contracts, …) are auto-classified during summarization; typed facts (vendor, amount, parties, dates) land in the knowledge graph.

### [Kroki + Vision](kroki-vision.md)
Async, opt-in, budget-capped enrichment: diagram thumbnails (Mermaid/PlantUML/Graphviz/D2) and image description via an LLM.

### [Auto-Summarizer](summarizer.md)
Long cells become curated, embedded summaries so multi-page documents stay findable by semantic search — cost-capped and opt-in.

### [Inbox Archivist](archivist.md)
A Vistierie agent that auto-files cells out of the `inbox` staging realm once their enrichment settles (or on a daily safety-net schedule), preferring existing realms/topics and skipping when uncertain. Every move is logged with a reason and reversible.

### [The Film in the README](film.md)
How the film of the app is recorded with an invented world, and how to record it again.

### [Vision](vision.md)
The cognitive science behind HiveMem — Working Memory, Cognitive Load Theory, the Extended Mind Thesis — and how Zettelkasten and PARA shaped the design.
