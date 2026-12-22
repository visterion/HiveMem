import { defineStore } from 'pinia'
import { useApi } from '../api/useApi'
import type { FacetCounts, ListEntry } from '../api/types'
import { NO_REALM, realmColorFor } from '../composables/realmMeta'

export interface RealmEntry {
  id: string
  count: number
  color: string
}

export const useRealmsStore = defineStore('realms', {
  state: () => ({
    realms: [] as RealmEntry[],
    loading: false,
    loaded: false,
    failed: false,
  }),
  getters: {
    maxCount(s): number {
      return s.realms.reduce((m, r) => Math.max(m, r.count), 0)
    },
    /** Without the entry for cells that have no realm. */
    realmCount(s): number {
      return s.realms.filter(r => r.id !== NO_REALM).length
    },
    totalCells(s): number {
      return s.realms.reduce((sum, r) => sum + r.count, 0)
    },
  },
  actions: {
    // Drop the cached realm list so the next loadRealms() refetches. Called after
    // writes that change realm counts (add_cell, Obsidian import) — otherwise a
    // brand-new realm never appears until a full page reload (M57).
    invalidate() {
      this.loaded = false
    },
    async loadRealms() {
      if (this.loaded || this.loading) return
      this.loading = true
      this.failed = false
      try {
        // `list`, not facet_count: a facet answers with at most ten buckets by default, which
        // left every realm past the tenth without an entry on this page.
        // `list` leaves out cells without a realm; only the facet has them, as a null bucket.
        const api = useApi()
        const [rows, facets] = await Promise.all([
          api.call<ListEntry[]>('list'),
          api.call<FacetCounts>('facet_count', { fields: ['realm'], status: 'committed', limit: 100 }).catch(() => null),
        ])
        const unassigned = facets?.realm?.find(f => f.value == null)?.count ?? 0
        this.realms = rows
          .map(({ value, cell_count }): RealmEntry =>
            ({ id: value, count: cell_count, color: realmColorFor(value) }))
          .sort((a, b) => b.count - a.count || a.id.localeCompare(b.id))
        if (unassigned) this.realms.push({ id: NO_REALM, count: unassigned, color: realmColorFor(null) })
        this.loaded = true
      } catch {
        this.failed = true
      } finally {
        this.loading = false
      }
    },
  },
})
