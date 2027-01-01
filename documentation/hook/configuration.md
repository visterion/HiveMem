# Hook Configuration

All properties under `hivemem.hooks.*` in `application.yml`:

| Property | Default | Description |
|---|---|---|
| `enabled` | `true` | Master switch |
| `relevance-threshold` | `0.65` | Environment variable `HIVEMEM_HOOKS_RELEVANCE_THRESHOLD`. Minimum `score_total` to inject (the keyword signal is BM25: when the prompt also contains a rarer word that occurs in the store, a candidate that shares only common words with it loses up to about 0.09 of its total compared with the earlier full-text signal, so the value may need re-tuning; a prompt of common words only still gives its best matches a keyword score up to 1.0) |
| `min-semantic-score` | `0.35` | Minimum `score_semantic` to inject |
| `max-cells` | `3` | Maximum cells injected per turn |
| `dedup-window-turns` | `5` | Turns before a cell can be re-injected |
| `weights.semantic` | `0.70` | Ranking weight: vector cosine similarity |
| `weights.keyword` | `0.10` | Ranking weight: BM25 keyword match, normalised so the best lexical match of the prompt scores 1.0 |
| `weights.recency` | `0.05` | Ranking weight: creation recency |
| `weights.importance` | `0.05` | Ranking weight: assigned importance (1–5) |
| `weights.popularity` | `0.05` | Ranking weight: access frequency |
| `weights.graph-proximity` | `0.05` | Ranking weight: tunnel-graph distance |

The `weights.*` block is the hook's own precision preset — it is independent of the UI/`search`-tool weights under `hivemem.search.weights`.

Example `application.yml`:

```yaml
hivemem:
  hooks:
    enabled: true
    relevance-threshold: 0.65
    min-semantic-score: 0.35
    max-cells: 3
    dedup-window-turns: 5
    weights:
      semantic: 0.70
      keyword: 0.10
      recency: 0.05
      importance: 0.05
      popularity: 0.05
      graph-proximity: 0.05
```

`threshold` and `maxCells` can also be overridden per-request via query params on the `/hooks/context` endpoint:

```
POST /hooks/context?threshold=0.70&maxCells=5
```

## Instincts

All properties under `hivemem.instincts.*` (see [Instincts](../instincts.md); defaults from
`InstinctProperties`). The first two have environment variables in `application.yml`; the others
can be set in `application.yml` or through Spring Boot's usual environment binding (for example
`HIVEMEM_INSTINCTS_MAXPERPROMPT`).

| Property | Default | Environment variable | Description |
|---|---|---|---|
| `enabled` | `false` | `HIVEMEM_INSTINCTS_ENABLED` | Feature switch. Off: the instinct endpoints, the two MCP tools and the daily sweep do not exist, and hook answers are unchanged. The tables exist either way. |
| `relevance-min-similarity` | `0.45` | `HIVEMEM_INSTINCTS_RELEVANCE_MIN_SIMILARITY` | Minimum cosine similarity between a prompt and a rule's trigger for the rule to be injected. Depends on the embedding model; tune it with the `INSTINCT_MATCH` log lines. |
| `max-per-prompt` | `2` | — | Rules injected per prompt |
| `max-per-session` | `10` | — | Different rules injected by relevance per session |
| `session-repeat-minutes` | `60` | — | Minutes before the same rule may be injected again in a session |
| `digest-size` | `5` | — | Lines of the session-start digest |
| `digest-line-max-chars` | `240` | — | Maximum characters of one digest line (the trigger is cut, never the action) |
| `base-strength` | `60` | — | Strength of a rule with one support row |
| `support-step` | `20` | — | Strength added per further support row (capped at 100) |
| `decay-per-week` | `2` | — | Strength lost per whole week without a support row or an injection |
| `decay-floor` | `45` | — | Time alone never takes the strength below this |
| `doubt-penalty` | `15` | — | Strength lost per counted doubt |
| `on-threshold` | `30` | — | A rule is on at or above this strength |
| `doubt-lapse-days` | `60` | — | Days after which a doubt stops counting (while the rule is on) |
| `dormant-retire-days` | `180` | — | Days a rule stays switched off before the sweep retires it as dormant |
| `max-new-per-day` | `10` | — | New rules accepted per day (server time zone); imported rules neither count toward it nor are held by it |
| `nearby-limit` | `8` | — | Rules returned by `/hooks/instincts/nearby` |
| `notice-language` | `en` | — | Language of the notices: `en` or `de` |
| `sweep-initial-delay` | `1m` | — | Delay before the first daily sweep after start-up |
| `sweep-interval` | `24h` | — | Interval of the sweep (switch-off marking and dormant retirement) |

Fixed in code, not configurable: at most five notice lines per answer, 1,200 characters for all
digest lines together, and the capture warning after five failed prompts in a row or three
days without a success although prompts were eligible.
