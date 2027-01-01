import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MockApiClient } from '../../src/api/mockClient'
import { resetApi, useApi } from '../../src/api/useApi'
import { HIVE_TONES } from '../../src/graph/hive/tones'
import { realmTone } from '../../src/composables/realmMeta'
import { pickRing } from '../../src/graph/hive/ring'
import { demoWorld } from '../../src/data/demoWorld'
import { palace } from '../../src/data/mock'
import type { ApiClient, Cell, FacetValue, GraphData, ListEntry, SearchResult, StatusSummary, Tunnel } from '../../src/api/types'

const LEAD = 'Database migration, step by step'
const NEXT = 'Swallows migrate in short hops'

describe('demo world', () => {
  const world = demoWorld()
  const byId = new Map(world.cells.map(c => [c.id, c]))

  it('is the same on every call', () => {
    expect(demoWorld()).toEqual(world)
  })

  it('has about 400 cells in 8 realms, each realm with a tone of its own', () => {
    expect(world.cells.length).toBeGreaterThan(380)
    expect(world.cells.length).toBeLessThan(440)
    expect(world.realms).toHaveLength(8)
    expect(world.realms.reduce((n, r) => n + r.cell_count, 0)).toBe(world.cells.length)
    expect(new Set(world.realms.map(r => realmTone(r.name))).size).toBe(HIVE_TONES.length)
  })

  it('every note is complete, and no two have the same id or title', () => {
    expect(byId.size).toBe(world.cells.length)
    expect(new Set(world.cells.map(c => c.title)).size).toBe(world.cells.length)
    for (const c of world.cells) {
      expect(c.title.length, c.title).toBeLessThanOrEqual(32) // longer ones are cut in the ring
      expect(c.summary, c.title).toMatch(/[.!?]$/)
      expect(c.key_points.length, c.title).toBeGreaterThanOrEqual(2)
    }
  })

  it('every link leads to two different cells, once per pair', () => {
    const pairs = world.tunnels.map(t => [t.from_cell, t.to_cell].sort().join())
    expect(new Set(pairs).size).toBe(pairs.length)
    for (const t of world.tunnels) {
      expect(byId.has(t.from_cell) && byId.has(t.to_cell), t.id).toBe(true)
      expect(t.from_cell).not.toBe(t.to_cell)
    }
    const across = world.tunnels.filter(t => byId.get(t.from_cell)!.realm !== byId.get(t.to_cell)!.realm)
    expect(across.length).toBeGreaterThan(90)
  })
})

describe('mock backend with the demo world', () => {
  let api: ApiClient
  beforeEach(() => {
    localStorage.setItem('hivemem_mock_world', 'demo')
    resetApi()
    api = useApi()
  })
  afterEach(() => {
    localStorage.removeItem('hivemem_mock_world')
    resetApi()
  })

  it('all counts agree', async () => {
    const status = await api.call<StatusSummary>('status')
    const graph = await api.call<GraphData>('gui_graph')
    const list = await api.call<ListEntry[]>('list')
    const { realm } = await api.call<Record<string, FacetValue[]>>('facet_count', { fields: ['realm'] })
    const sum = (rows: { n: number }[]) => rows.reduce((total, r) => total + r.n, 0)
    expect(status.realm_count).toBe(8)
    expect(graph.cells).toHaveLength(status.cell_count)
    expect(graph.tunnels).toHaveLength(status.tunnel_count)
    expect(sum(list.map(r => ({ n: r.cell_count })))).toBe(status.cell_count)
    expect(sum(realm!.map(r => ({ n: r.count })))).toBe(status.cell_count)
  })

  it('the story of the film: a search, its first hit, and a neighbour in another realm', async () => {
    const hits = await api.call<SearchResult[]>('search', { query: 'migration', limit: 30 })
    expect(hits[0]!.title).toBe(LEAD)
    expect(hits.length).toBeGreaterThanOrEqual(8)
    expect(hits.length).toBeLessThanOrEqual(12) // as many as get a label
    expect(new Set(hits.map(h => h.realm)).size).toBeGreaterThanOrEqual(5)

    const graph = await api.call<GraphData>('gui_graph')
    const cells = new Map(graph.cells.map(c => [c.id, c]))
    const ringOf = async (id: string) => {
      const { edges } = await api.call<{ edges: Tunnel[] }>('traverse', { cell_id: id, max_depth: 1 })
      const links = edges.map(t => ({ id: t.from_cell === id ? t.to_cell : t.from_cell, relation: t.relation }))
      return pickRing(id, links, cells, new Set()).map(l => cells.get(l.id)!)
    }
    const ring = await ringOf(hits[0]!.id)
    expect(ring.length).toBeGreaterThanOrEqual(6)
    expect(ring.length).toBeLessThanOrEqual(8)
    const next = ring.find(c => c.title === NEXT)!
    expect(next.realm).not.toBe(hits[0]!.realm)
    expect((await ringOf(next.id)).map(c => c.title)).toContain(LEAD)
    const full = await api.call<Cell>('get_cell', { cell_id: next.id })
    expect(full.insight).toBeTruthy()
  })

  it('the samples of the other pages belong to this world', async () => {
    const ids = new Set(demoWorld().cells.map(c => c.id))
    const pending = await api.call<{ from_cell: string; to_cell: string }[]>('pending_approvals')
    for (const p of pending) expect(ids.has(p.from_cell) && ids.has(p.to_cell)).toBe(true)
    const { entries } = await api.call<{ entries: { cell_id: string }[] }>('archivist_log')
    for (const e of entries) expect(ids.has(e.cell_id)).toBe(true)
    expect(await api.call('list_media')).toEqual([])
  })

  it('without the flag nothing changes', async () => {
    localStorage.removeItem('hivemem_mock_world')
    resetApi()
    const cells = await useApi().call<Cell[]>('search', { limit: 1000 })
    expect(cells.map(c => c.id)).toEqual(palace.cells.map(c => c.id))
    expect(cells.some(c => c.id.startsWith('demo-'))).toBe(false)
  })

  it('says so when the world cannot be loaded', async () => {
    const broken = new MockApiClient({ latencyMs: [0, 0], loadWorld: () => Promise.reject(new Error('404')) })
    await expect(broken.call('status')).rejects.toThrow('Mock world could not be loaded')
  })

  it('changes stay in this client', async () => {
    await api.call('add_cell', { content: 'x', realm: 'Birds' })
    const fresh = new MockApiClient({ loadWorld: async () => demoWorld() })
    expect((await fresh.call<StatusSummary>('status')).cell_count).toBe(demoWorld().cells.length)
  })
})
