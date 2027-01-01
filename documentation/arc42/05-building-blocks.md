# 5. Building Blocks

> [!NOTE]
> **AI-Generated** — inferred from the package/module layout; needs human review.

## Level 1 — Modules

| Module | Path | Responsibility |
|---|---|---|
| Backend | `java-server/` | Spring Boot: REST, MCP, persistence, ingestion. |
| Frontend | `knowledge-ui/` | Vue 3 + Vite SPA (built and bundled into the backend jar). |
| Embedding sidecar | `embedding-service/` | Python service turning text into vectors (ONNX on the CPU, or Ollama). |
| Command-line client | `cli/` | Go binary: MCP tools as subcommands and a stdio bridge. |
| Hook client | `scripts/claude-hooks/` | Python scripts that Claude Code starts: context and [instincts](../instincts.md). |
| Benchmark | `benchmarks/longmemeval/` | Retrieval and answer benchmark with its own stack. |

## Level 2 — Backend packages (`java-server/src/main/java/com/hivemem/`)

| Package | Responsibility |
|---|---|
| `mcp`, `tools` | MCP endpoint and the agent-facing tool surface. |
| `cells`, `kg` | Cells (notes) and the knowledge graph (facts, tunnels). |
| `search`, `savedsearch`, `popularity` | Retrieval, saved searches, ranking signals. |
| `write` | Write/revise pipeline for cells and facts. |
| `web`, `admin` | REST controllers and admin operations. |
| `auth`, `oauth`, `hooks` | Authentication, OAuth, and hook pipeline. |
| `extraction`, `ocr`, `summarize`, `consumption` | Document/photo ingestion & enrichment. |
| `embedding`, `chunk` | Client to the embedding sidecar, re-encoding, passages of long cells. |
| `instinct` | Learned working rules: evidence, strength, injection. |
| `contradiction` | Sweep for contradicting facts (off by default). |
| `llm` | Cost accounting for model calls. |
| `attachment` | Object-store (S3) attachment handling. |
| `queen`, `sync`, `backup` | Orchestration, sync, and backup concerns. |

The knowledge hierarchy itself: [../structure.md](../structure.md). Details per area:
[../architecture.md](../architecture.md). The pages of the frontend: [../web-interface.md](../web-interface.md). Ingestion flow:
[../document-pipeline.md](../document-pipeline.md).
