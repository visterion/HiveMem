import { defineStore } from 'pinia'
import { useApi } from '../api/useApi'
import { realmColorFor, realmKey } from '../composables/realmMeta'

export interface RealmEntry {
  id: string
  count: number
  color: string
}

/** One row of `list` without arguments (ListToolHandler). */
interface RealmRow { value: string | null; cell_count: number }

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
        const rows = await useApi().call<RealmRow[]>('list')
        this.realms = rows
          .map(({ value, cell_count }): RealmEntry =>
            ({ id: realmKey(value), count: cell_count, color: realmColorFor(value) }))
          .sort((a, b) => b.count - a.count || a.id.localeCompare(b.id))
        this.loaded = true
      } catch {
        this.failed = true
      } finally {
        this.loading = false
      }
    },
  },
})
