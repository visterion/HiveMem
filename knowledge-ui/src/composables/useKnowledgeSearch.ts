import { reactive, ref, computed } from 'vue'
import { useApi } from '../api/useApi'
import type { Cell, FacetValue, ListEntry, SearchResult } from '../api/types'
import { cellTitle } from './cellText'
import { NO_REALM } from './realmMeta'

export type KnowledgeFacetKey = 'realm' | 'signal' | 'tag'
export type KnowledgeSort = 'relevance' | 'newest' | 'oldest' | 'title'

export interface FacetState { realm: Set<string>; signal: Set<string>; tag: Set<string> }

/** Client-side multi-select filter over realm + signal (tags are filtered server-side). */
export function filterResults(rows: SearchResult[], f: FacetState): SearchResult[] {
  return rows.filter(c => {
    // realm=null (unclassified inbox cells) normalises to NO_REALM, the same sentinel
    // normalizeFacetCounts() maps the facet API's null-valued realm bucket to — both
    // sides must agree, or toggling that bucket filters every unclassified cell out
    // (the regression this comment used to hide: `!c.realm` was true for every one
    // of them, so `f.realm.size === 1` made the whole list vanish).
    if (f.realm.size && !f.realm.has(c.realm ?? NO_REALM)) return false
    if (f.signal.size && !(c.signal && f.signal.has(c.signal))) return false
    return true
  })
}

/**
 * Normalise the raw facet_count wire response: the backend's realm facet has no
 * `IS NOT NULL` filter (unlike signal), so it legitimately emits a null-valued
 * bucket for unclassified inbox cells (verified against prod: `facet_count`
 * returns `{"value":null,"count":1}` as its last, lowest-count entry). Map that
 * to the shared NO_REALM sentinel so facet toggling and filterResults agree.
 */
export function normalizeFacetCounts(
  counts: Record<string, Array<{ value: string | null; count: number }>>,
): Record<string, FacetValue[]> {
  const out: Record<string, FacetValue[]> = {}
  for (const [field, values] of Object.entries(counts)) {
    out[field] = values.map(v => ({ value: v.value ?? NO_REALM, count: v.count }))
  }
  return out
}

/** Pure, non-mutating sort. */
export function sortResults(rows: SearchResult[], sort: KnowledgeSort): SearchResult[] {
  const out = rows.slice()
  switch (sort) {
    case 'newest': out.sort((a, b) => b.created_at.localeCompare(a.created_at)); break
    case 'oldest': out.sort((a, b) => a.created_at.localeCompare(b.created_at)); break
    case 'title': out.sort((a, b) => cellTitle(a).localeCompare(cellTitle(b))); break
    case 'relevance':
    default: out.sort((a, b) => (b.score_total ?? 0) - (a.score_total ?? 0)); break
  }
  return out
}

/** The `where` filter of `search` and `facet_count`; the server refuses flat filters next to it. */
function buildWhere(f: FacetState, allRealms: string[] | null): Record<string, unknown> {
  const where: Record<string, unknown> = {}
  const realms = f.realm.size ? [...f.realm] : allRealms
  if (realms?.length === 1 && realms[0] === NO_REALM) where.realm = NO_REALM
  else if (realms) where.realm_in = realms
  if (f.tag.size) where.tags = [...f.tag]
  if (f.signal.size === 1) where.signal = [...f.signal][0] // several types: filterResults()
  return where
}

/** The counts of the hits themselves, for a field the server returned no counts for. */
function countHits(rows: SearchResult[], field: KnowledgeFacetKey): FacetValue[] {
  const counts = new Map<string, number>()
  for (const c of rows) {
    const values = field === 'tag' ? c.tags ?? [] : field === 'realm' ? [c.realm ?? NO_REALM] : c.signal ? [c.signal] : []
    for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1)
  }
  return [...counts].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count)
}

const LIMIT = 50
const HOME_LIMIT = 20
const FIELDS: KnowledgeFacetKey[] = ['realm', 'signal', 'tag']
// `include` REPLACES the server's default field set. Opened results are cached as they are:
// a partial row would render a blank reader (C3).
const INCLUDE = ['content', 'tags', 'key_points', 'insight', 'importance', 'summary', 'created_at', 'valid_from', 'valid_until', 'scores']

function createSearchState() {
  const query = ref('')
  const facets = reactive<FacetState>({ realm: new Set(), signal: new Set(), tag: new Set() })
  const sort = ref<KnowledgeSort>('relevance')
  const results = ref<SearchResult[]>([])
  const facetCounts = ref<Record<string, FacetValue[]>>({})
  const loading = ref(false)
  const error = ref<string | null>(null)
  // What the rows on screen are the answer to; `query` may already be further.
  const shownQuery = ref('')
  const isHome = ref(true)
  const limitReached = ref(false)
  const archiveEmpty = ref(false)
  // Monotonic token: only the latest run() may commit results, so an older,
  // slower response can never overwrite a newer one (search-as-you-type race, M53).
  let requestSeq = 0

  // Counts for the filter lists. Each list is counted without its own selection, or choosing
  // one realm would remove all the others from the list.
  async function countFacets(allRealms: string[] | null, text: string): Promise<Record<string, FacetValue[]>> {
    const counts = (f: FacetState, realms: string[] | null, fields: KnowledgeFacetKey[]) =>
      useApi().call<Record<string, Array<{ value: string | null; count: number }>>>('facet_count', {
        fields, limit: 100, where: { ...buildWhere(f, realms), ...(text ? { query: text } : {}) },
      }).catch(() => ({})) // filters without counts are tolerable, a failed search is not
    const own = FIELDS.filter(k => k === 'realm' || facets[k].size)
    const parts = await Promise.all([
      ...own.map(k => counts({ ...facets, [k]: new Set<string>() }, k === 'realm' ? null : allRealms, [k])),
      ...(own.length < FIELDS.length ? [counts(facets, allRealms, FIELDS.filter(k => !own.includes(k)))] : []),
    ])
    return normalizeFacetCounts(Object.assign({}, ...parts))
  }

  async function run() {
    const seq = ++requestSeq
    loading.value = true
    error.value = null
    try {
      const api = useApi()
      const text = query.value.trim()
      const home = !text && FIELDS.every(k => !facets[k].size)
      // Without a query the server needs a filter: all realms means the whole archive, newest first.
      let allRealms: string[] | null = null
      if (!text && !facets.realm.size) {
        allRealms = (await api.call<ListEntry[]>('list')).map(r => r.value)
        if (seq !== requestSeq) return
      }
      const empty = allRealms?.length === 0
      const limit = home ? HOME_LIMIT : LIMIT
      const where = buildWhere(facets, allRealms)
      const [rows, counts] = empty ? [[], {} as Record<string, FacetValue[]>] : await Promise.all([
        api.call<SearchResult[]>('search', {
          query: text, limit, include: INCLUDE, ...(Object.keys(where).length ? { where } : {}),
        }),
        countFacets(allRealms, text),
      ])
      if (seq !== requestSeq) return // stale — a newer run() owns the state now
      results.value = rows ?? []
      facetCounts.value = Object.fromEntries(FIELDS.map(k => [k, counts[k]?.length ? counts[k] : countHits(results.value, k)]))
      shownQuery.value = text
      isHome.value = home
      limitReached.value = !home && results.value.length >= limit
      archiveEmpty.value = empty
    } catch (e) {
      if (seq !== requestSeq) return // a newer run() already owns the state
      error.value = e instanceof Error ? e.message : 'search failed'
      results.value = []
    } finally {
      if (seq === requestSeq) loading.value = false
    }
  }

  /** Puts the new revision of a cell in the place of the old one. */
  function replaceResult(oldId: string, cell: Cell) {
    results.value = results.value.map(r => (r.id === oldId ? { ...r, ...cell, match: undefined } : r))
  }

  function toggleFacet(key: KnowledgeFacetKey, value: string) {
    const set = facets[key]
    if (set.has(value)) set.delete(value); else set.add(value)
    run().catch(() => {})
  }
  function setSort(s: KnowledgeSort) { sort.value = s }
  function clearFacets() {
    facets.realm.clear(); facets.signal.clear(); facets.tag.clear()
    run().catch(() => {})
  }

  const activeFilters = computed(() => facets.realm.size + facets.signal.size + facets.tag.size)
  const shown = computed(() => sortResults(filterResults(results.value, facets), sort.value))

  return {
    query, facets, sort, results, facetCounts, loading, error, shown, shownQuery, isHome, limitReached, archiveEmpty,
    activeFilters, run, replaceResult, toggleFacet, setSort, clearFacets,
  }
}

// One shared search across the app: the filters (SearchPanel) and the results list (the
// stage) are two views of the SAME search, so the state must be a singleton — a fresh
// instance per call would leave the stage showing an empty search while the panel filters.
let singleton: ReturnType<typeof createSearchState> | null = null
export function useKnowledgeSearch() {
  return (singleton ??= createSearchState())
}

/** Test-only: drop the shared instance so each spec starts from clean state. */
export function __resetKnowledgeSearch() { singleton = null }
