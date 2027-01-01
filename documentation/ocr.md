# OCR for Scanned PDFs

HiveMem extracts text from scanned PDFs (no text layer) via Tesseract OCR. The
extracted text is written back to the cell, where the auto-summarizer (feature B)
turns it into a curated summary that is embedded for semantic search.

## Why OCR matters

Most PDFs that arrive in HiveMem from a personal-document workflow (scanned letters,
tax notices, contracts, photographed invoices) have **no text layer** — they're images
inside a PDF wrapper. Without OCR, `PDFTextStripper` returns an empty string, the
cell's content falls back to the filename, and the document becomes invisible to
search. OCR fixes that structurally.

## Pipeline

1. PDF is uploaded; `PdfAttachmentParser` runs `PDFTextStripper`.
2. `ScanDetector` flags the PDF as scan-like when avg chars per page < 50.
3. The cell is created with the little text there is, or the filename, as content and tagged `ocr_pending`.
4. `OcrRequestedEvent` fires after commit. `OcrService` (async) downloads the PDF,
   rasterizes each page at the configured DPI (`render-dpi`, default 300), runs
   `tesseract -l deu+eng --psm 1` per page, and aggregates the text with `[page=N]`
   markers. `--psm 1` enables OSD (orientation & script detection), so rotated or
   upside-down scans are auto-oriented before recognition (`osd` traineddata ships
   in the image). A page is **dropped** only when it is BOTH near-white
   (`BlankPageDetector.isNearWhite`, `blank-white-fraction` default 0.995) AND its
   OCR text is blank — a combo signal so a real (inked) page whose OCR merely failed
   is never silently dropped. Surviving pages are renumbered `[page=1..]`. If every
   page is dropped the cell is effectively blank and is soft-deleted
   (`valid_until = now()`) instead of being revised.
5. `WriteToolService.reviseCell` writes the OCR text into the cell — and carries the
   `cell_attachments` link to the new revision, so the OCR'd current cell stays linked
   to its source PDF. The text is embedded at once when it fits the embedding backend's
   character cap (8000 by default). The summarizer then takes over for text above 500 characters
   and writes a summary, which is what gets embedded when the text is longer than the cap.

## Enabling

Both features should be enabled together for the full pipeline:

    HIVEMEM_OCR_ENABLED=true
    HIVEMEM_SUMMARIZE_ENABLED=true
    HIVEMEM_VISTIERIE_BASE_URL=http://vistierie:8090
    HIVEMEM_VISTIERIE_TOKEN=<tenant token>

OCR alone (without the summarizer) gives you text that keyword search finds, and semantic search
too unless it is longer than the embedding backend's character cap. Both together is the full
experience.

## Configuration reference

| Property | Default | Purpose |
|----------|---------|---------|
| `hivemem.ocr.enabled` (`HIVEMEM_OCR_ENABLED`) | `false` | Master switch |
| `hivemem.ocr.tesseract-path` (`HIVEMEM_TESSERACT_PATH`) | `tesseract` | Path to the binary (env-PATH lookup) |
| `hivemem.ocr.languages` (`HIVEMEM_OCR_LANGUAGES`) | `deu+eng` | Tesseract `-l` argument |
| `hivemem.ocr.scan-detection-threshold` (`HIVEMEM_OCR_SCAN_THRESHOLD`) | `50` | Min avg chars/page to be "not a scan" |
| `hivemem.ocr.render-dpi` (`HIVEMEM_OCR_DPI`) | `300` | DPI for page rasterization |
| `hivemem.ocr.call-timeout-seconds` (`HIVEMEM_OCR_TIMEOUT`) | `60` | Per-page tesseract timeout |
| `hivemem.ocr.backfill-interval` (`HIVEMEM_OCR_BACKFILL_INTERVAL`) | `PT1H` | Backfill scheduler interval (ISO-8601) |
| `hivemem.ocr.backfill-batch-size` (`HIVEMEM_OCR_BATCH`) | `5` | Cells per backfill run |
| `hivemem.ocr.max-pages` (`HIVEMEM_OCR_MAX_PAGES`) | `50` | Hard cap on pages OCR'd per PDF |
| `hivemem.ocr.vision-fallback-enabled` | `false` | Use the Vistierie Vision route to re-OCR pages where Tesseract output is sparse |
| `hivemem.ocr.vision-fallback-min-chars-per-page` | `30` | Threshold below which a page is sent to Vision |
| `hivemem.ocr.vision-fallback-max-pages-per-doc` | `20` | Hard cap on Vision-OCR'd pages per document |
| `hivemem.ocr.drop-blank-pages` | `true` | Drop a page when it is BOTH near-white AND produced no text (combo signal) |
| `hivemem.ocr.blank-white-fraction` | `0.995` | Page is "near-white" when this fraction of sampled pixels is white |

Failed documents are retried at most 3 times (`ocr_failed` → `ocr_failed_2` →
`ocr_failed_permanent`); fresh `ocr_pending` cells are always processed before
retries so failures cannot starve the queue.

## Adding more languages

The container image installs `deu` and `eng` by default. To add more:

    docker exec <container> apt-get install -y tesseract-ocr-fra

Or extend the Dockerfile in your fork. Then set `HIVEMEM_OCR_LANGUAGES=deu+eng+fra`.

## Performance expectations

- Per page: 1-3 s on modest hardware (CPU-bound).
- New uploads are processed right away. The backfill for what was missed takes
  `backfill-batch-size` documents per run, so 5 documents an hour by default: raise it for a large
  archive.

## Monitoring

Cells waiting for OCR:

    SELECT count(*) FROM cells WHERE 'ocr_pending' = ANY(tags);

Cells where OCR failed:

    SELECT count(*) FROM cells WHERE 'ocr_failed' = ANY(tags);

The backfill retries `ocr_failed` cells older than 1 hour automatically, at most
3 attempts total; after that the cell is tagged `ocr_failed_permanent` and skipped.

## Troubleshooting

**OCR produces gibberish:** language pack missing or wrong. Check
`tesseract --list-langs` inside the container; install missing packs.

**OCR returns empty text:** image quality too low (faded scan, dark photo) or
DPI too low. Try `HIVEMEM_OCR_DPI=400`. If still empty, enable the Vision-OCR
fallback (see below).

**`ocr_pending` stuck on many cells:** check application logs for tesseract
errors, or whether the attachment can be downloaded from SeaweedFS.

**PDF is password-protected:** it cannot be read at upload, so it is not recognised as a scan either.
The cell keeps the filename as content, without an error tag. Remove the password and upload the file
again.

## Vision-OCR fallback

For pages where Tesseract returns sparse text (tables, whiteboard photos,
handwritten notes, skewed scans), `OcrService` can re-run the rasterized PNG
through `VisionClient.transcribe()`, which posts it to Vistierie's `/llm/vision`
with no model field — Vistierie decides which model handles it. The Vision result
replaces the Tesseract output for that page only — strong Tesseract pages stay
on the local engine.

**Enabling:**

    HIVEMEM_OCR_ENABLED=true
    HIVEMEM_OCR_VISION_FALLBACK_ENABLED=true
    HIVEMEM_VISTIERIE_BASE_URL=http://vistierie:8090
    HIVEMEM_VISTIERIE_TOKEN=<tenant token>

`HIVEMEM_VISTIERIE_TOKEN` (`hivemem.attachment.vistierie-token`) is the switch: empty
means Vision is disabled — see [kroki-vision.md](kroki-vision.md) for the full attachment
config block.

**Decision logic, per page:**

1. Tesseract runs first (always).
2. If the page text length is below `vision-fallback-min-chars-per-page`
   (default 30) AND the per-document Vision cap (`vision-fallback-max-pages-per-doc`,
   default 20) is not yet reached AND the daily Vision budget
   (`hivemem.attachment.vision-daily-budget-usd`, default 1.00 EUR — the `usd` in the
   key is historical, see [vision.md](vision.md#cost-logging)) still has room,
   the page is re-transcribed with Vision.
3. On Vision error (oversize image, 4xx, network), the original Tesseract
   output is kept.

**Cost:** the cost of record is whatever Vistierie reports for the call it routed,
booked in EUR; a haiku-class page is roughly €0.002–0.005 depending on image size.
The shared `vision_usage` table (also used by image-description) enforces the
daily cap — once exhausted, fallback is silently skipped until the next day. A call
Vistierie routes over the Claude subscription (`provider=claude-subscription`) reports
zero cost and is booked as `0.00`, so it does not consume the cap at all (see
[vision.md](vision.md#cost-logging)).

**When to enable:** keep it off for archives where Tesseract works well
(typed-text scans). Enable for receipts, tax notices, table-heavy invoices,
and whiteboard photos where Tesseract regularly returns near-empty pages.

## Limits

The Vision fallback is one switch for the whole instance; there is no routing per
realm. Enabling it sends all eligible pages to the
configured Vistierie gateway — do not enable it on instances that hold
data which must stay local.
