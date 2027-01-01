# 3. Context & Scope

> [!NOTE]
> **AI-Generated** — inferred from code analysis; needs human review.

## System Boundary

The **HiveMem backend** (Spring Boot) is the system. It serves the Vue SPA, a REST API, and
an MCP endpoint, and persists to Postgres and an S3-compatible object store.

## External Interfaces

| Interface | Direction | Purpose | Auth |
|---|---|---|---|
| `/` (SPA) + `/api/**` | inbound | [Web UI](../web-interface.md) and its data API | session cookie `s`, or a Cloudflare Access JWT |
| `/admin/**` | inbound | Administrative operations | the same, or bearer token (`admin`) |
| `/mcp` | inbound | Agent memory (MCP tools) | bearer token |
| `/hooks/**` | inbound | Context and [instincts](../instincts.md) for Claude Code | bearer token |
| `/sync/**` | inbound | Operation log for peer instances | bearer token |
| `/vistierie/**` | inbound | Tool and completion webhooks of the agent runtime | webhook tokens |
| `/login`, `/oauth/**` | inbound | Authentication | access token / OAuth |
| Vistierie (optional) | outbound | LLM calls and agent runs (summaries, vision, separation, Queen) | bearer token |
| Kroki, geocoding (optional) | outbound | Diagram pictures, place names for photos | none |
| Embedding service | outbound | Text → vector embeddings (sidecar, ONNX or Ollama) | network-local |
| Object store (SeaweedFS / S3) | outbound | Attachment & media bytes | S3 credentials |
| Postgres | outbound | Cells, facts, tunnels, metadata | DB credentials |

See [../auth.md](../auth.md) for the auth model and [../architecture.md](../architecture.md)
for the full component picture.
