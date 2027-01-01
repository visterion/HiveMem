# SAFE.md - HiveMem

What HiveMem does on its own, what it may touch and where data can leave your machines. Every
statement describes the code in this repository; defaults are those of
`java-server/src/main/resources/application.yml` and the shipped `docker-compose.yml`. For reporting a
vulnerability and the security architecture see [SECURITY.md](SECURITY.md).

## 1. Explicit Intent
HiveMem provides 50 MCP tools for personal knowledge management, and up to 55 with two optional
features ([list](documentation/tools.md#tool-list)):
- **Search:** Semantic (pgvector) and keyword search over your own data.
- **Knowledge Graph:** Managing atomic facts with temporal validity.
- **Agent Fleet:** AI agents suggest knowledge that an admin approves (limits in section 2).
- **Admin:** Health checks, approvals and review queues. Tokens are managed with the `hivemem-token`
  command and the `/admin` API, not with an MCP tool.

Besides tool calls, the server works in the background.

**Always on:** it updates the search statistics, splits long cells into search chunks, asks registered
peers for changes (there are none by default) and looks up the place of uploaded photos (section 3).
None of this changes the text of a cell.

**Off by default, and acting without asking once you switch it on:**

| Feature | What it changes on its own | Switch |
|---|---|---|
| Summarizer | Revises a cell with summary, title and tags; stores extracted facts | `HIVEMEM_SUMMARIZE_ENABLED` |
| Image description | Replaces the text of an image's cell with a description | `HIVEMEM_VISTIERIE_TOKEN` (with attachments on) |
| OCR | Replaces the text of a scan's cell; removes a scan that is entirely blank | `HIVEMEM_OCR_ENABLED` |
| Consumption folder | Creates cells from files; drops blank pages (reassembly mode) and repeated scans | `HIVEMEM_CONSUMPTION_ENABLED` |
| Queen and Bees | Propose links, always as `pending` | `HIVEMEM_QUEEN_ENABLED` |
| Inbox archivist | Moves cells out of the `inbox` realm at once, with a logged reason | `HIVEMEM_QUEEN_ENABLED` |
| Contradiction detection | Lists conflicting facts; an admin decides | `HIVEMEM_CONTRADICTION_ENABLED` |
| Instincts | Stores working rules sent by the hook client, and switches off or retires old ones | `HIVEMEM_INSTINCTS_ENABLED` |

## 2. Visible Planning
With a token of the role `agent`, new cells, facts and links are stored as `pending` and count only
after an admin has approved them with `approve_pending`.

A revision of a committed cell or fact (`revise_cell`, `revise_fact`) is a proposal as well: the
committed version stays live until the proposal is approved, and a rejection leaves it untouched. If
the committed version has changed in the meantime, the proposal is not approved but reported as
outdated. Proposals from servers up to version 9.51 had already closed the committed version;
rejecting one of those does not bring it back.

The role is not a full write protection. These calls of an `agent` token take effect at once, without
review:
- `kg_add` with `on_conflict=supersede` invalidates the conflicting facts immediately.
- `kg_invalidate`, `kg_rename_predicate`, `kg_alias`, `reject_cell`, `remove_tunnel`, `reclassify`,
  `manage_tags`, `update_identity`, `update_blueprint`, `add_reference`, `link_reference`,
  `register_agent`, `diary_write` and `saved_searches` have no pending state.

An agent that must not change anything needs a `reader` token. Tokens of the roles `writer` and `admin`
write directly.

## 3. Bounded Scope
- **File System:** No MCP tool takes a path on the server; an upload carries the file's content. The
  server writes temporary files, and with the consumption folder it reads and moves files there
  (`HIVEMEM_CONSUMPTION_DIR`). The backup commands write where you tell them or to `/data/backups`.
- **Database:** Access is scoped to the PostgreSQL database configured via `HIVEMEM_JDBC_URL`.
- **Network, your own services:** PostgreSQL, the embedding service (`HIVEMEM_EMBEDDING_URL`) and
  SeaweedFS (`SEAWEEDFS_S3_ENDPOINT`). They receive your data and stay on your machines as long as
  these addresses do.

**Leaves your machines by default:**

| What | To whom | When | How to stop it |
|---|---|---|---|
| The exact GPS coordinates from a photo's EXIF data, and the server's IP address | `nominatim.openstreetmap.org` | A photo with coordinates is uploaded; attachments are on in the shipped `docker-compose.yml` | `HIVEMEM_GEOCODING_ENABLED=false` (in `.env` with the shipped `docker-compose.yml`; compose files up to 9.51.0 need it under `environment`) |
| The browser's IP address and browser identification | Google Fonts (`fonts.googleapis.com` and the font host it names) | The web interface is opened | No setting; block the host in the browser or network, the interface then uses system fonts |
| The embedding service's IP address and the name of the model | Hugging Face | First start of the embedding service, to download the model. No cell text is sent. | Put the model in place yourself and set `MODEL_PATH` |
| The browser's IP address, to the hosts named in a mail | Senders of that mail | An HTML mail attachment with remote images is opened in the web interface | No setting |

**Leaves your machines only when you switch it on:**

| What | To whom | Switch |
|---|---|---|
| Text of cells (summarizer) | Vistierie, your model gateway, and from there the provider it routes to | `HIVEMEM_SUMMARIZE_ENABLED` |
| Uploaded images | the same | `HIVEMEM_VISTIERIE_TOKEN`; empty = off |
| Scan pages with little recognised text | the same | `HIVEMEM_OCR_VISION_FALLBACK_ENABLED` |
| Text or images of multi-page scans | the same | `HIVEMEM_CONSUMPTION_ENABLED` together with `HIVEMEM_QUEEN_ENABLED` |
| Cells read by the Queen's Bees and the archivist | the same | `HIVEMEM_QUEEN_ENABLED` |
| Conflicting facts | the same | `HIVEMEM_CONTRADICTION_ENABLED` |
| Source text of diagrams | The Kroki server you name | `HIVEMEM_KROKI_URL`; empty = off |
| Your writes | Other HiveMem instances | Only peers that an admin has registered |
| A request for public keys, no data of yours | Your Cloudflare Access domain | `HIVEMEM_ACCESS_ENABLED` |
| Your typed prompts, scrubbed of recognised secrets | The model provider of your own `claude` CLI, sent by the [hook client](documentation/instincts.md#privacy-and-security) on your workstation | On once the client's hooks are installed; `HIVEMEM_INSTINCT_CAPTURE=off` |

Every client you connect, such as Claude Code or a custom connector, also passes what it reads from
HiveMem to its own model.

## 4. Traceable Logic
- Cells and facts carry `created_by`, taken from the token's name; an MCP client cannot set
  it (a registered peer instance passes on the name it recorded).
- A revision creates a new version and keeps the earlier one.
- Most writes are recorded in the table `ops_log`, which also feeds the sync between instances. Not
  recorded there are, among others, instincts, saved searches and the removal of repeated scans.
- The application log shows failures and refused browser logins. There is no audit log of reads, tool
  calls or logins.

## 5. Verifiable Outcomes
HiveMem has automated unit, integration (Testcontainers) and browser tests. GitHub Actions runs them for
pull requests and on `main`; a release image is built only after the fast server test suite has passed
in the same workflow. The `status` and `health` tools report the state of a running instance.

## 6. Human-in-the-Loop (HITL)
Only an `admin` can turn `pending` entries into `committed` ones, with `approve_pending`. Invalidating a
fact or rejecting a cell is open to `admin`, `writer` and `agent` tokens and needs no approval (section 2).

## 7. Cryptographic Integrity
This file carries no checksum of the source code, because nothing would check it. To know what you run,
pin the image to a release tag or digest, or build it from the tagged source.
