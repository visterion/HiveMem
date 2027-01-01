# Document-Type Extraction

Cells that pass through the [auto-summarizer](summarizer.md) get a document type, and typed facts that
fit the type are written to the knowledge graph.

## Pipeline

```
Cell tagged needs_summary
  → SummarizerService
      → PreClassifier.guessType(mime, filename, first 200 characters) → type hint
      → ExtractionProfileRegistry.resolve(hint) → profile (YAML)
      → AnthropicSummarizer.summarize(content, profile)      one model call
          → {title, summary, document_type, facts[], ...}
      → the cell is revised with the summary
      → one fact per entry: subject = cell id, source_id = cell id, predicate, object, confidence
      → document_type, title (as topic), valid_from (from document_date) and tags are set
```

The hint only chooses the profile. The stored `document_type` is the one the model returns.

## Profiles

`java-server/src/main/resources/extraction-profiles/`

| Profile | Required facts | Chosen when (upper and lower case are the same) |
|---|---|---|
| `invoice` | `vendor`, `amount_total`, `currency`, `document_date` | the filename contains an invoice word (`Rechnung`, `Invoice`, `Receipt`, `Beleg`, `Quittung`), or the start of the text a phrase such as `Rechnungsnummer`, `Invoice No`, `Amount due` |
| `contract` | `party` (one fact per party), `start_date` | the filename contains `Vertrag`, `Contract` or `AGB`, or the start of the text a phrase such as `Kündigungsfrist`, `Notice period`, `Vertragsbeginn` |
| `other` | `topic` | everything else, images included |

Each profile also lists optional facts, such as `due_date`, `invoice_number` or `notice_period`; see the
YAML file.

The three files `image-*.yaml` in the same directory belong to image description: they set the tags per
image sub-type (see [Kroki and Vision](kroki-vision.md)).

To add a profile, put a YAML file into the directory and rebuild. Extend `PreClassifier` as well,
otherwise nothing selects the new profile.

## Configuration

```yaml
hivemem:
  extraction:
    enabled: true                 # default
    default-fallback-type: other  # stored when the model returns no type
```

Extraction runs only with `hivemem.summarize.enabled=true`. With `extraction.enabled=false` every cell
uses the profile `other`; facts are still extracted, but only its general ones.

## Limits

- `object` is always text, so dates and amounts are compared by the reader.
- Cells that already have a summary are not extracted again.
- A fact that cannot be written is logged and skipped; there is no retry.
