import { defineStore } from 'pinia'
import { useApi } from '../api/useApi'
import { i18n } from '../i18n'
import { useCellStore } from './cell'
import { useReaderStore } from './reader'
import { useUiStore } from './ui'
import type { Cell, DocumentRow, FacetCounts, SavedSearch, SearchDocumentRow } from '../api/types'

export type FacetKey = 'tag' | 'realm' | 'year' | 'signal' | 'correspondent'
/** Which documents the list shows. A view, not a filter: it is always set and never counted. */
export type StatusView = 'committed' | 'pending' | 'rejected' | 'all'
export const STATUS_VIEWS: StatusView[] = ['committed', 'pending', 'rejected', 'all']
export const FACET_KEYS: FacetKey[] = ['correspondent', 'tag', 'year', 'realm', 'signal']
/** `status` holds the status view; views saved before it was stored have none. */
export type ViewFilter = Partial<Record<FacetKey | 'status', string[]>>
/** What a bulk action did: documents changed, out of those it was sent for. */
/** `outdated`: proposals left pending because the document they change was changed meanwhile. */
export interface BulkResult { done: number; asked: number; outdated?: number }
export interface SavedView { id: string; name: string; icon?: string; filter: ViewFilter }

const REALM = 'documents'
/** Standard server-side facet fields (no correspondent — that's derived client-side) */
const SERVER_FACET_FIELDS = ['tag', 'realm', 'year', 'signal'] as const
/** Page size for both browse (list_documents, paginated) and search (capped). */
const PAGE_SIZE = 100
/** Buckets per facet; the tool's own default of 10 hides most tags. */
const FACET_LIMIT = 50
/** A tag on this share of all documents says nothing about a single one ... */
const UBIQUITOUS_SHARE = 0.95
/** ... unless there are only a few documents. */
const UBIQUITOUS_MIN_DOCS = 20
const NO_TAGS: Set<string> = new Set()

function emptyFacets(): Record<FacetKey, Set<string>> {
  return { tag: new Set(), realm: new Set(), year: new Set(), signal: new Set(), correspondent: new Set() }
}

export const useScansStore = defineStore('scans', {
  state: () => ({
    query: '',
    savedView: 'all' as string,
    facets: emptyFacets(),
    statusView: 'committed' as StatusView,
    sort: 'newest' as 'newest' | 'oldest' | 'title',
    mode: 'grid' as 'grid' | 'list',
    selection: new Set<string>(),
    results: [] as (DocumentRow | SearchDocumentRow)[],
    facetCounts: {} as FacetCounts,
    /** Documents over all statuses, each once. The status buckets do not add up to it: they count
     *  an open change proposal beside the document it changes. */
    allDocs: 0,
    /** Tags on (nearly) every document, per status view; learned while browsing, still used in a search. */
    ubiquitousByView: {} as Partial<Record<StatusView, Set<string>>>,
    openId: null as string | null,
    loading: false,
    /** reload() is fetching the list (not loadMore(), not the facets): the rows shown are the old ones. */
    reloading: false,
    /** How the list part of the last reload() ended; `failed` makes the list show an error with a retry. */
    loadState: 'idle' as 'idle' | 'ok' | 'failed',
    reloadSeq: 0,
    offset: 0,
    /** True when the last list_documents page was full — more docs may exist (M54). */
    hasMore: false,
    // Monotonic token: only the latest load()/loadMore() commits results, so an
    // older, slower response can't overwrite a newer one (M53).
    loadSeq: 0,
    /** Same for loadFacets(); its own token, because loadMore() must not discard running facets. */
    facetSeq: 0,
    savedViews: [] as SavedView[],
    // Meta of the current status view (emptied when it changes), collected from every
    // successful list_documents load (browse load()/
    // loadMore()), keyed by cell id. `search` never returns has_thumbnail/
    // attachment_id/page_count/status/correspondent (see SearchDocumentRow), so
    // search-mode results are enriched from this map instead. Limitation: only
    // docs seen via a list_documents page (capped at PAGE_SIZE=100, newest first)
    // are covered — a search hit outside the newest 100 browse rows keeps the
    // placeholder (no thumbnail meta available client-side).
    metaById: new Map<string, { has_thumbnail?: boolean; attachment_id?: string | null; page_count?: number | null; status?: string; correspondent?: string | null }>(),
  }),
  getters: {
    /**
     * Client-side refinement:
     * - year / realm / signal: server returns all; refine locally
     * - correspondent: filter against the `correspondent` field on DocumentRow (derived from fact:vendor/party)
     */
    filtered(s): (DocumentRow | SearchDocumentRow)[] {
      // search rows never carry `correspondent` (it's derived from fact:vendor/
      // fact:party via facet_count, which only covers browse mode) — applying a
      // stale correspondent facet selection while a query is active would filter
      // out every single search result (M17).
      const applyCorrespondent = !s.query.trim()
      return s.results.filter(d => {
        if (s.facets.year.size && !s.facets.year.has((d.created_at || '').slice(0, 4))) return false
        if (s.facets.realm.size && !s.facets.realm.has(d.realm)) return false
        if (s.facets.signal.size && !(d.signal && s.facets.signal.has(d.signal))) return false
        if (applyCorrespondent && s.facets.correspondent.size && !(d.correspondent && s.facets.correspondent.has(d.correspondent))) return false
        return true
      })
    },
    activeCount(s): number {
      return FACET_KEYS.reduce((n, k) => n + s.facets[k].size, 0)
    },
    /** Search results are capped at PAGE_SIZE (no server pagination) — a full page means truncation (M54). */
    searchTruncated(s): boolean {
      return !!s.query.trim() && s.results.length >= PAGE_SIZE
    },
    /** Documents in the selected status view. While searching it is the number of hits:
     * the facets count full-text matches, which is not what the semantic search returns.
     * Falls back to the loaded rows while the facets have not loaded yet. */
    totalDocs(s): number {
      const buckets = s.facetCounts.status
      if (s.query.trim() || !buckets?.length) return s.results.length
      if (s.statusView === 'all') return s.allDocs
      return buckets.find(b => b.value === s.statusView)?.count ?? 0
    },
    /** How many documents the current filters leave; year, realm, signal and correspondent
     * only narrow the loaded rows. */
    shownCount(): number {
      return this.filtered.length === this.results.length ? this.totalDocs : this.filtered.length
    },
    /** False while more documents exist than are loaded and the facets did not say how many. */
    totalKnown(s): boolean {
      return !s.hasMore || !!s.facetCounts.status?.length
    },
    /** The selected documents that are on screen. Every bulk action starts from these, so none
     * can reach a document the user does not see. */
    selectedRows(s): (DocumentRow | SearchDocumentRow)[] {
      return this.filtered.filter(r => s.selection.has(r.id))
    },
    selectedIds(): string[] { return this.selectedRows.map(r => r.id) },
    /** Those a decision can apply to: approve_pending only touches pending ones.
     * Search hits under `all` may have no known status, so they count as undecided. */
    decidableIds(): string[] {
      return this.selectedRows.filter(r => !r.status || r.status === 'pending').map(r => r.id)
    },
    /** Those that can change realm: reclassify refuses the whole batch over one rejected document. */
    movableIds(): string[] {
      return this.selectedRows.filter(r => r.status !== 'rejected').map(r => r.id)
    },
    /** Tags on (nearly) every document: noise on a card and useless as a filter. */
    ubiquitousTags(s): Set<string> { return s.ubiquitousByView[s.statusView] ?? NO_TAGS },
  },
  actions: {
    serverArgs(): Record<string, unknown> {
      const tags = [...this.facets.tag]
      const args: Record<string, unknown> = { realm: REALM, status: this.statusView }
      if (tags.length) args.tags = tags
      return args
    },
    // Record has_thumbnail/attachment_id/page_count/status/correspondent for every
    // row of a list_documents page, so search-mode results (which never carry these
    // fields) can be enriched later via `metaById.get(id)`.
    updateMetaById(rows: DocumentRow[]) {
      for (const r of Array.isArray(rows) ? rows : []) {
        this.metaById.set(r.id, {
          has_thumbnail: r.has_thumbnail, attachment_id: r.attachment_id,
          page_count: r.page_count, status: r.status, correspondent: r.correspondent,
        })
      }
    },
    async load() {
      const seq = ++this.loadSeq
      this.loading = true
      try {
        const api = useApi()
        if (this.query.trim()) {
          // `include` REPLACES the tool's default field set (same as get_cell), so
          // 'summary' must be listed explicitly or every search-mode card/snippet
          // silently loses its text (M17). `status`, `attachment_id`,
          // `has_thumbnail`, `page_count` and `correspondent` are never returned by
          // search regardless of `include` — SearchDocumentRow types those as
          // optional so card/table rendering degrades gracefully instead of
          // assuming the full DocumentRow shape. Fetch list_documents in parallel
          // (same status view) to fill metaById with thumbnail meta for search results
          // to merge against — unless a prior load of this view already populated it
          // (avoids a redundant round-trip on every keystroke).
          const searchPromise = api.call<SearchDocumentRow[]>('search', {
            query: this.query, ...this.serverArgs(),
            include: ['content', 'tags', 'created_at', 'summary'], limit: PAGE_SIZE,
          })
          const metaPromise = this.metaById.size === 0
            ? api.call<DocumentRow[]>('list_documents', { realm: REALM, status: this.statusView, sort: 'newest', limit: PAGE_SIZE })
            : Promise.resolve(null)
          const [searchRows, metaRows] = await Promise.all([searchPromise, metaPromise])
          if (seq !== this.loadSeq) return // stale — a newer load() owns the state (M53)
          if (metaRows) this.updateMetaById(metaRows)
          // Meta first, search fields last, so summary/score always win over any
          // stale browse-derived value (there shouldn't be an overlap, but this is
          // the documented precedence). NOTE: only covers docs within the newest
          // PAGE_SIZE (100) list_documents rows — a search hit outside that window
          // keeps the placeholder (no thumbnail meta available client-side).
          // Every hit of a single-status search has that status, known or not.
          const stamp = this.statusView === 'all' ? {} : { status: this.statusView }
          this.results = (searchRows ?? []).map(r => ({ ...this.metaById.get(r.id), ...r, ...stamp }))
          this.keepSelected()
          this.offset = this.results.length
          this.hasMore = false // search has no pagination; see searchTruncated getter
        } else {
          const rows = await api.call<DocumentRow[]>('list_documents', {
            ...this.serverArgs(), sort: this.sort, limit: PAGE_SIZE, offset: 0,
          }) ?? []
          if (seq !== this.loadSeq) return
          this.updateMetaById(rows)
          this.results = rows
          this.keepSelected()
          this.offset = rows.length
          this.hasMore = rows.length >= PAGE_SIZE
        }
      } finally {
        if (seq === this.loadSeq) this.loading = false
      }
    },
    // Fetch the next list_documents page and append it (browse mode only) — before
    // this, `offset` never advanced and the collection was silently capped at 100 (M54).
    async loadMore() {
      if (this.loading || !this.hasMore || this.query.trim()) return
      const seq = ++this.loadSeq
      this.loading = true
      try {
        const rows = await useApi().call<DocumentRow[]>('list_documents', {
          ...this.serverArgs(), sort: this.sort, limit: PAGE_SIZE, offset: this.offset,
        }) ?? []
        if (seq !== this.loadSeq) return
        this.updateMetaById(rows)
        this.results = [...this.results, ...rows]
        this.offset += rows.length
        this.hasMore = rows.length >= PAGE_SIZE
      } finally {
        if (seq === this.loadSeq) this.loading = false
      }
    },
    async loadFacets() {
      // Mirror load()'s M53 guard: a slower loadFacets() triggered by an earlier
      // reload() must not clobber facetCounts computed for a newer one (e.g. rapid
      // facet toggling / typing).
      const seq = ++this.facetSeq
      const api = useApi()
      const args: Record<string, unknown> = {
        realm: REALM,
        fields: [...SERVER_FACET_FIELDS, 'fact:vendor', 'fact:party'],
        limit: FACET_LIMIT,
      }
      if (this.query.trim()) args.query = this.query
      const tags = [...this.facets.tag]; if (tags.length) args.tags = tags
      const statusArgs = { ...args, fields: ['status', 'realm'] }
      // facet_count has no `all`: leaving the status out counts every status.
      const view = this.statusView
      if (view !== 'all') args.status = view
      let raw: FacetCounts, statuses: FacetCounts
      try {
        [raw, statuses] = await Promise.all([
          api.call<FacetCounts>('facet_count', args),
          api.call<FacetCounts>('facet_count', statusArgs),
        ])
      } catch (e) {
        // Counts of the previous view would be wrong for this one: show none.
        if (seq === this.facetSeq) this.facetCounts = {}
        throw e
      }
      if (seq !== this.facetSeq) return // stale — a newer loadFacets() owns the state

      // Merge fact:vendor + fact:party into a synthetic 'correspondent' facet.
      // Counts are summed by value (deduplicated: same entity appearing in both
      // vendor and party for different docs is summed — expected to be rare in practice).
      const corrMap = new Map<string, number>()
      for (const entry of (raw['fact:vendor'] ?? [])) {
        corrMap.set(entry.value, (corrMap.get(entry.value) ?? 0) + entry.count)
      }
      for (const entry of (raw['fact:party'] ?? [])) {
        corrMap.set(entry.value, (corrMap.get(entry.value) ?? 0) + entry.count)
      }
      const correspondentFacet = [...corrMap.entries()]
        .sort((a, b) => b[1] - a[1])
        .map(([value, count]) => ({ value, count }))

      // Expose standard facets + correspondent; drop the raw fact: keys
      const merged: FacetCounts = {}
      if (statuses.status) merged.status = statuses.status
      this.allDocs = (statuses.realm ?? statuses.status ?? []).reduce((n, b) => n + b.count, 0)
      for (const k of SERVER_FACET_FIELDS) {
        if (raw[k]) merged[k] = raw[k]
      }
      if (correspondentFacet.length) merged['correspondent'] = correspondentFacet
      this.facetCounts = merged
      // A search counts something else, and under a tag filter the chosen tag is on everything.
      if (!args.query && (!tags.length || !this.ubiquitousByView[view])) {
        const total = view === 'all' ? this.allDocs : merged.status?.find(b => b.value === view)?.count ?? 0
        this.ubiquitousByView[view] = new Set(total < UBIQUITOUS_MIN_DOCS ? []
          : (merged.tag ?? []).filter(x => x.count >= total * UBIQUITOUS_SHARE).map(x => x.value))
      }
    },
    /** Rejects only when the list cannot be loaded; without facets it just has no counts. */
    async reload() {
      const seq = ++this.reloadSeq
      this.reloading = true
      let state: 'ok' | 'failed' = 'failed'
      const facets = this.loadFacets().catch(() => {})
      try {
        await this.load()
        state = 'ok'
      } finally {
        if (seq === this.reloadSeq) { this.reloading = false; this.loadState = state }
      }
      await facets
    },
    /** Reload after a successful write. The write stands even when this fails, so it never
     * rejects: the list shows the failure (loadState) instead. */
    async refresh() { await this.reload().catch(() => {}) },
    // Every change of what the list shows drops the selection: the documents may leave the screen.
    setQuery(q: string) {
      if (q.trim() !== this.query.trim()) this.clearSelection()
      this.query = q
    },
    setSort(s: 'newest' | 'oldest' | 'title') { this.sort = s },
    setMode(m: 'grid' | 'list') { this.mode = m },
    toggleFacet(key: FacetKey, val: string) {
      const set = this.facets[key]
      set.has(val) ? set.delete(val) : set.add(val)
      this.clearSelection()
    },
    setStatusView(v: StatusView) {
      if (v === this.statusView) return
      this.statusView = v
      this.metaById = new Map()
      this.clearSelection()
    },
    clearFacets() {
      this.facets = emptyFacets()
      this.savedView = 'all'
      this.clearSelection()
      this.setStatusView('committed')
    },
    /** The current filters and status view in the shape a saved view stores. */
    currentFilter(): ViewFilter {
      const filter: ViewFilter = { status: [this.statusView] }
      for (const k of FACET_KEYS) if (this.facets[k].size) filter[k] = [...this.facets[k]]
      return filter
    },
    setSavedView(id: string) {
      if (id === 'all') return this.clearFacets()
      this.savedView = id
      this.facets = emptyFacets()
      this.clearSelection()
      const filter = this.savedViews.find(x => x.id === id)?.filter ?? {}
      for (const k of FACET_KEYS) if (filter[k]) this.facets[k] = new Set(filter[k])
      const status = filter.status?.[0] as StatusView | undefined
      this.setStatusView(status && STATUS_VIEWS.includes(status) ? status : 'all')
    },

    // ── Saved views via server tools (replaces localStorage) ────────────────
    async loadSavedViews() {
      const api = useApi()
      const rows = await api.call<SavedSearch[]>('saved_searches', { action: 'list' })
      this.savedViews = rows.map(r => {
        let filter: ViewFilter
        if (typeof r.filter === 'string') {
          try { filter = JSON.parse(r.filter) } catch { filter = {} }
        } else {
          filter = (r.filter ?? {}) as ViewFilter
        }
        return { id: r.id, name: r.name, filter }
      })
    },
    async saveView(name: string, filter: ViewFilter) {
      const api = useApi()
      await api.call('saved_searches', { action: 'save', name, filter })
      await this.loadSavedViews()
    },
    async deleteView(id: string) {
      const api = useApi()
      await api.call('saved_searches', { action: 'delete', id })
      if (this.savedView === id) this.savedView = 'all'
      await this.loadSavedViews()
    },

    // ── Bulk actions ─────────────────────────────────────────────────────────
    async bulkTag(addTags?: string[], removeTags?: string[]): Promise<BulkResult> {
      const cell_ids = this.selectedIds
      if (!cell_ids.length) return { done: 0, asked: 0 }
      const add = addTags?.length ? addTags : undefined
      const remove = removeTags?.length ? removeTags : undefined
      const res = await useApi().call<{ updated?: number }>('manage_tags', { cell_ids, add, remove })
      await this.refresh()
      return { done: res?.updated ?? cell_ids.length, asked: cell_ids.length }
    },
    async bulkReclassify(realm?: string, signal?: string, topic?: string): Promise<BulkResult> {
      const cell_ids = this.movableIds
      if (!cell_ids.length) return { done: 0, asked: 0 }
      const res = await useApi().call<{ updated?: number }>('reclassify', { cell_ids, realm, signal, topic })
      this.clearSelection()
      await this.refresh()
      return { done: res?.updated ?? cell_ids.length, asked: cell_ids.length }
    },
    /** Approve or reject the selected pending documents. */
    async decideSelected(decision: 'committed' | 'rejected'): Promise<BulkResult> {
      const ids = this.decidableIds
      if (!ids.length) return { done: 0, asked: 0 }
      const res = await useApi().call<{ count?: number; outdated?: string[] }>('approve_pending', { ids, decision })
      this.clearSelection()
      this.metaById = new Map() // its statuses are outdated now
      await this.refresh()
      return { done: res?.count ?? ids.length, asked: ids.length, outdated: res?.outdated?.length }
    },

    // ── Selection ────────────────────────────────────────────────────────────
    toggleSelect(id: string) {
      if (this.reloading) return // these rows are about to be replaced
      this.selection.has(id) ? this.selection.delete(id) : this.selection.add(id)
    },
    /** Drop selected documents the list no longer holds. */
    keepSelected() {
      if (this.selection.size) this.selection = new Set(this.results.filter(r => this.selection.has(r.id)).map(r => r.id))
    },
    clearSelection() { this.selection = new Set() },
    open(id: string) { this.openId = id },
    closeDetail() { this.openId = null },

    // Open a scan straight into the fullscreen document view. Fetches the full cell
    // (content + layers + attachments) and seeds the cellStore so the reader renders
    // the right document, then jumps to the scanned page (first attachment) — the
    // layered overview lives one tab away. Replaces the old click→detail-modal step.
    // focus 'document' lands on the scanned page (first attachment); 'info' lands on the
    // overview tab (summaries + raw text). Tapping the thumbnail wants the document, tapping
    // the title/text wants the info — the viewer stays reachable via its tab either way.
    async openDocument(id: string, focus: 'document' | 'info' = 'document') {
      this.openId = id
      const cells = useCellStore()
      const reader = useReaderStore()
      let initialTab = 'info'
      try {
        // include REPLACES get_cell's default field set, so the layers (summary/
        // key_points/insight) must be listed explicitly or the overview tab loses them.
        const full = await useApi().call<Cell>('get_cell', {
          cell_id: id,
          include: ['content', 'summary', 'key_points', 'insight', 'tags', 'attachments'],
        })
        await cells.open(full)
        const firstAtt = full.attachments?.[0]?.id
        if (focus === 'document' && firstAtt) initialTab = firstAtt
      } catch {
        // Rich fetch failed. Fall back to a plain load; if that fails too, do NOT
        // open the reader — it would render the previously selected cell (stale
        // cellStore.current) under this document (M55).
        try { await cells.load(id) } catch { /* handled below */ }
        if (cells.currentId !== id) {
          this.openId = null
          useUiStore().pushToast('error', i18n.global.t('reader.viewer.loadError'))
          return
        }
      }
      reader.openReader(id, initialTab)
    },
  },
})
