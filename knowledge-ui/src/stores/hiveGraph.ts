import { defineStore } from 'pinia'
import { markRaw } from 'vue'
import { fetchGraph, fetchGraphCells } from '../api/graphClient'
import { useApi } from '../api/useApi'
import { useCanvasStore } from './canvas'
import { useCellStore } from './cell'
import { useUiStore } from './ui'
import { i18n } from '../i18n'
import type { GraphCell, GraphData, SearchResult } from '../api/types'

const HIT_LIMIT = 30
/** Data older than this is fetched again when the page is entered. */
const STALE_MS = 5 * 60_000

export const useHiveGraphStore = defineStore('hiveGraph', {
  state: () => ({
    data: null as GraphData | null,
    loadedAt: 0,
    loading: false,
    loadError: false,
    // Cells outside the selection that are needed for now: neighbours and search hits.
    guests: [] as GraphCell[],
    // Asked for and left out by the server: deleted.
    missing: new Set<string>(),
    query: '',
    hits: null as string[] | null,
    searching: false,
    // The load under way, so that every caller can wait for it.
    pending: null as Promise<void> | null,
    searchSeq: 0,
    // Cells on their way, so that the stage and the panel share one request for the same ones.
    fetching: markRaw(new Map<string, Promise<Map<string, GraphCell> | null>>()),
    // Counts the times the page was left: answers asked for before are dropped.
    visit: 0,
  }),
  getters: {
    /** Selection and guests. */
    byId: (s): Map<string, GraphCell> => new Map([...(s.data?.cells ?? []), ...s.guests].map(c => [c.id, c])),
  },
  actions: {
    // What is there stays until newer data has arrived, also when that fails.
    load(force = false): Promise<void> {
      if (this.pending) return this.pending
      if (this.data && !force && Date.now() - this.loadedAt < STALE_MS) return Promise.resolve()
      this.loading = true
      this.loadError = false
      this.pending = fetchGraph()
        .then(data => {
          this.loadedAt = Date.now()
          // Replaced as a whole, never changed: no need to watch thousands of fields. The same answer
          // again keeps the object, so that nothing is built anew.
          if (JSON.stringify(data) !== JSON.stringify(this.data)) this.data = markRaw(data)
          this.missing = new Set()
          const selected = new Set(data.cells.map(c => c.id))
          this.guests = this.guests.filter(g => !selected.has(g.id))
        })
        .catch(() => { this.loadError = !this.data })
        .finally(() => {
          this.loading = false
          this.pending = null
        })
      return this.pending
    },
    // Never rejects: a cell that cannot be fetched stays unknown and is asked for again.
    // `wanted` is asked once the answer is there: cells nobody waits for any more stay out.
    async ensure(ids: string[], wanted: () => boolean = () => true) {
      const unknown = [...new Set(ids)].filter(id => !this.byId.has(id) && !this.missing.has(id))
      if (!unknown.length) return
      const visit = this.visit
      const { fetching } = this
      const ask = unknown.filter(id => !fetching.has(id))
      if (ask.length) {
        const request = fetchGraphCells(ask)
          .then(rows => new Map(rows.map(r => [r.id, r])), () => null)
          .finally(() => { for (const id of ask) fetching.delete(id) })
        for (const id of ask) fetching.set(id, request)
      }
      const answers = await Promise.all(unknown.map(id => fetching.get(id)!))
      if (visit !== this.visit || !wanted()) return
      // Whoever shares the request may have added some of them already.
      const left = unknown.flatMap((id, i) => (answers[i] && !this.byId.has(id) ? [{ id, cell: answers[i]!.get(id) }] : []))
      for (const { id, cell } of left) if (!cell) this.missing.add(id)
      const fresh = left.flatMap(l => l.cell ?? [])
      if (fresh.length) this.guests = [...this.guests, ...fresh]
    },
    releaseGuests(keep: string[]) {
      const kept = new Set(keep)
      this.guests = this.guests.filter(g => kept.has(g.id))
    },
    // Rejects only while it is the newest search.
    async search(q: string) {
      const text = q.trim()
      if (!text) {
        this.clearSearch()
        return
      }
      const seq = ++this.searchSeq
      this.query = q
      this.searching = true
      try {
        const rows = await useApi().call<SearchResult[]>('search', { query: text, limit: HIT_LIMIT })
        if (seq !== this.searchSeq) return
        const ids = rows.map(r => r.id)
        await this.ensure(ids, () => seq === this.searchSeq)
        if (seq === this.searchSeq) this.hits = ids.filter(id => !this.missing.has(id))
      } catch (e) {
        if (seq !== this.searchSeq) return
        this.hits = null
        throw e
      } finally {
        if (seq === this.searchSeq) this.searching = false
      }
    },
    clearSearch() {
      ++this.searchSeq
      this.query = ''
      this.hits = null
      this.searching = false
    },
    /** The page is left: nothing under way may change the graph, and the guests go. */
    leave() {
      this.clearSearch()
      ++this.visit
      this.guests = []
    },
    /** Opens a cell and moves the focus to it, unless a newer tap came first. */
    async open(id: string): Promise<boolean> {
      const cell = useCellStore()
      const load = cell.load(id)
      const seq = cell.loadSeq
      try {
        const newest = await load
        if (newest) useCanvasStore().setFocus(id)
        return newest
      } catch {
        if (seq === cell.loadSeq) {
          // The panel may show a cell tapped in between, whose own focus was overtaken.
          if (cell.currentId) useCanvasStore().setFocus(cell.currentId)
          useUiStore().pushToast('error', i18n.global.t('graph.cellFailed'))
        }
        return false
      }
    },
    /** Back to the overview, also from a cell that is still loading. */
    close() {
      useCellStore().clear()
      const canvas = useCanvasStore()
      canvas.setFocus(null)
      canvas.setHover(null)
    },
  },
})
