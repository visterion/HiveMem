import { defineStore } from 'pinia'
import { useApi } from '../api/useApi'
import { authMode } from '../api/authMode'
import { triggerReauth } from '../api/reauth'
import type { Cell, Realm, Tunnel } from '../api/types'

interface StreamResponse { cells: Cell[]; tunnels: Tunnel[]; done: boolean }

export const useCanvasStore = defineStore('canvas', {
  state: () => ({
    realms: [] as Realm[],
    cells: [] as Cell[],
    tunnels: [] as Tunnel[],
    loaded: false,
    // The realm list or the cell stream failed: `cells` being empty then means "unknown",
    // not "nothing stored". Views must check this before they show an empty state.
    loadError: false,
    zoom: 1,
    pan: { x: 0, y: 0 },
    focusedId: null as string | null,
    hoveredId: null as string | null,
    streamActive: false,
    _streamAbort: false,
    _loadingTopLevel: false,
  }),
  getters: {
    // Covers a retry too, where `loaded` is still true from the run before. While this is
    // set, `cells` being empty says nothing: views show "loading" then, never "empty".
    loading: (s): boolean => s._loadingTopLevel || s.streamActive,
  },
  actions: {
    async loadTopLevel() {
      // Guard against double-runs (e.g. two routes mounting in quick succession):
      // a second call while the first load or its stream is still active would
      // append every cell/tunnel a second time (M56).
      if (this.loading) return
      this._loadingTopLevel = true
      this.loadError = false
      try {
        const api = useApi()
        const rows = await api.call<Array<{ value: string; label?: string; cell_count: number }>>('list')
        this.realms = rows.map(r => ({ name: r.value, cell_count: r.cell_count, signals: [] }))
        this.cells = []
        this.tunnels = []
        this.loaded = true
        this._streamAbort = false
        void this._longPoll() // sets streamActive synchronously before first await
      } catch (e) {
        this.loadError = true
        throw e
      } finally {
        this._loadingTopLevel = false
      }
    },
    async _longPoll() {
      this.streamActive = true
      try {
        // Mock mode: the real /api/gui/stream endpoint doesn't exist, so drive the
        // graph from the mock client's hivemem_stream_next long-poll (one batch per
        // call until done) — gives a progressive reveal in local dev.
        if (localStorage.getItem('hivemem_mock') === 'true') {
          const api = useApi()
          let done = false
          while (!done && !this._streamAbort) {
            const resp = await api.call<StreamResponse>('hivemem_stream_next', { timeout_ms: 25000 })
            if (resp.cells?.length) this.cells = [...this.cells, ...resp.cells]
            if (resp.tunnels?.length) this.tunnels = [...this.tunnels, ...resp.tunnels]
            done = resp.done
          }
          return
        }
        const res = await fetch('/api/gui/stream', { credentials: 'same-origin' })
        if (res.status === 401) triggerReauth(authMode())
        if (!res.ok) { this.loadError = true; return }
        const resp = await res.json() as StreamResponse
        if (resp.cells?.length) this.cells = [...this.cells, ...resp.cells]
        if (resp.tunnels?.length) this.tunnels = [...this.tunnels, ...resp.tunnels]
      } catch {
        // Nobody awaits the stream, so this is the only place that can report the failure.
        this.loadError = true
      } finally {
        this.streamActive = false
      }
    },
    stopStream() { this._streamAbort = true },
    setFocus(id: string | null) { this.focusedId = id },
    setHover(id: string | null) { this.hoveredId = id }
  }
})
