# Kroki Rendering and Image Description

Two enrichment steps that run after an upload, in the background:

- **Kroki:** the source of a diagram (Mermaid, PlantUML, Graphviz, D2) is rendered to a PNG thumbnail
  and stored in SeaweedFS under `s3_key_thumbnail`.
- **Vision:** an image (`image/jpeg`, `image/png`, `image/gif`, `image/webp`) gets a sub-type and a
  description or transcription through Vistierie's `/llm/vision`. HiveMem names no model; Vistierie
  chooses one and reports it back. The cell's content changes from the filename to the description. The
  sub-types and their tags are listed in [Image sub-types](vision.md#image-sub-types-since-2026-05-02).

## Pipeline

```
Cell tagged kroki_pending or vision_pending
  → AttachmentEnrichmentService
      Kroki:   KrokiClient.render → SeaweedFS upload → attachments.s3_key_thumbnail
      Vision:  daily budget left? → VisionClient.describeImage → cell revised, tags set
                                  → cost booked in vision_usage
      → pending tag removed

An hourly backfill takes up what is still pending.
```

## Configuration

Properties under `hivemem.attachment.*`:

| Property | Environment variable | Default | Purpose |
|---|---|---|---|
| `kroki-url` | `HIVEMEM_KROKI_URL` | empty | Address of the Kroki service. Empty = no rendering. |
| `kroki-timeout-seconds` | `HIVEMEM_KROKI_TIMEOUT_SECONDS` | `10` | HTTP timeout of one rendering |
| `kroki-backfill-interval` | `HIVEMEM_KROKI_BACKFILL_INTERVAL` | `PT1H` | ISO-8601 duration |
| `vistierie-base-url` | `HIVEMEM_VISTIERIE_BASE_URL` | `http://vistierie:8090` | Model gateway |
| `vistierie-token` | `HIVEMEM_VISTIERIE_TOKEN` | empty | Tenant token. Empty = no image description. |
| `vision-agent-name` | — | `document-separator` | Vistierie agent the calls are booked on |
| `vision-timeout-seconds` | `HIVEMEM_VISION_TIMEOUT_SECONDS` | `30` | HTTP timeout of one call |
| `vision-daily-budget-usd` | — | `1.0` | Cap per UTC day, in **EUR** (the `usd` is historical), see [Cost logging](vision.md#cost-logging) |
| `vision-backfill-interval` | `HIVEMEM_VISION_BACKFILL_INTERVAL` | `PT1H` | ISO-8601 duration |
| `vision-max-input-bytes` | — | `5242880` | Largest image that is sent (5 MB) |

`HIVEMEM_VISTIERIE_TOKEN` is shared with the summarizer and the Queen: on an instance with attachments,
setting it switches image description on, and uploaded images then go to the model provider.

## Tags

| Tag | Meaning |
|---|---|
| `kroki_pending` | Waiting for the rendering or the backfill |
| `kroki_failed` | Kroki refused the source; not retried |
| `vision_pending` | Waiting for the call or the backfill. After a rate limit (429), a timeout or a provider error the tag stays and the next backfill tries again. |
| `vision_failed` | The image is too large, its type is not supported, or the answer was empty; not retried |

## File types

Uploads often declare `.mmd`, `.mermaid`, `.puml`, `.plantuml`, `.dot`, `.gv` and `.d2` files as
`text/plain`. `MimeTypeResolver` maps them by their extension before a parser is chosen.

## Limits

- Four diagram formats. Another one needs an entry in `KrokiClient.MIME_TO_FORMAT` and, for its
  file extension, one in `MimeTypeResolver`.
- An image above `vision-max-input-bytes` is not scaled down; it gets `vision_failed`.
- Kroki is an external service, for example the `yuzutech/kroki` image. The shipped
  `docker-compose.yml` does not contain it.
- `kroki_failed` and `vision_failed` are never removed automatically.
