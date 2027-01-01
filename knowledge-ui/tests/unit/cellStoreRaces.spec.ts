import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { resetApi } from '../../src/api/useApi'
import { MockApiClient } from '../../src/api/mockClient'
import { useCellStore } from '../../src/stores/cell'
import type { Cell } from '../../src/api/types'

function fullCell(id: string): Cell {
  return {
    id, realm: 'work', signal: 'facts', topic: 'topic',
    title: '', content: `content of ${id}`, summary: null,
    key_points: [], insight: null, tags: [], importance: 1,
    status: 'committed', created_by: 'x',
    created_at: '2026-01-01T00:00:00Z', valid_from: '2026-01-01T00:00:00Z', valid_until: null,
  }
}

/** Spy that answers get_cell/traverse/entity_overview; get_cell for `slowId` stays pending until resolved. */
function stubApi(slowId?: string) {
  let resolveSlow!: (c: Cell) => void
  const slow = new Promise<Cell>(res => { resolveSlow = res })
  vi.spyOn(MockApiClient.prototype, 'call').mockImplementation(async (tool: string, args?: Record<string, unknown>) => {
    if (tool === 'get_cell') {
      const id = args?.cell_id as string
      return (slowId && id === slowId) ? slow : fullCell(id)
    }
    if (tool === 'traverse') return { edges: [] }
    if (tool === 'entity_overview') return { cells: [], facts: [], tunnels: [] }
    return {}
  })
  return { resolveSlow }
}

describe('cell store — races, cache merge, LRU', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.setItem('hivemem_mock', 'true')
    resetApi()
  })
  afterEach(() => vi.restoreAllMocks())

  it('out-of-order load responses do not clobber the latest selection (M52)', async () => {
    const { resolveSlow } = stubApi('a')
    const store = useCellStore()
    const pa = store.load('a') // slow
    const pb = store.load('b') // fast
    await expect(pb).resolves.toBe(true)
    expect(store.currentId).toBe('b')
    expect(store.loading).toBe(false)
    resolveSlow(fullCell('a')) // stale response arrives late
    await expect(pa).resolves.toBe(false)
    expect(store.currentId).toBe('b')
    expect(store.loading).toBe(false)
    // the stale response is still cached for later use
    expect(store.cache.has('a')).toBe(true)
  })

  it('clear() ends a load: nothing reopens when it answers', async () => {
    const { resolveSlow } = stubApi('a')
    const store = useCellStore()
    const pending = store.load('a')
    expect(store.loading).toBe(true)
    store.clear()
    expect(store.loading).toBe(false)
    resolveSlow(fullCell('a'))
    await pending
    expect(store.currentId).toBeNull()
  })

  it('a load never replaces a cell that is being edited', async () => {
    stubApi()
    const store = useCellStore()
    await store.load('a')
    store.editingId = 'a'
    await expect(store.load('b')).resolves.toBe(false)
    expect(store.currentId).toBe('a')
    expect(store.loading).toBe(false)
  })

  it('load() of a cached cell answers false when a newer one overtook it', async () => {
    stubApi()
    const store = useCellStore()
    await store.load('a')
    const slow = store.load('a')
    await expect(store.load('b')).resolves.toBe(true)
    await expect(slow).resolves.toBe(false)
  })

  it('load() shows a cached cell at once and brings it up to date', async () => {
    stubApi()
    const store = useCellStore()
    await store.load('a')
    let answer!: (c: unknown) => void
    vi.mocked(MockApiClient.prototype.call).mockImplementation(async (tool: string) =>
      tool === 'get_cell' ? new Promise(res => { answer = res }) : tool === 'traverse' ? { edges: [] } : { facts: [] })
    const pending = store.load('a')
    expect(store.currentId).toBe('a')
    expect(store.loading).toBe(false)
    expect(store.refreshing).toBe(true)
    answer({ ...fullCell('a'), valid_until: '2026-02-01T00:00:00Z' })
    await pending
    expect(store.current?.cell.valid_until).toBe('2026-02-01T00:00:00Z')
    expect(store.refreshing).toBe(false)
  })

  it('open() brings a cached cell up to date, too', async () => {
    stubApi()
    const store = useCellStore()
    await store.load('a')
    vi.mocked(MockApiClient.prototype.call).mockImplementation(async (tool: string) =>
      tool === 'get_cell' ? { ...fullCell('a'), realm: 'home', tags: ['neu'] } : tool === 'traverse' ? { edges: [] } : { facts: [] })
    await store.open(fullCell('a'))
    expect(store.current?.cell).toMatchObject({ realm: 'home', tags: ['neu'] })
  })

  it('a link removed on the server goes, one added meanwhile stays', async () => {
    const link = (id: string) => ({ id, from_cell: 'a', to_cell: id, relation: 'refines' })
    stubApi()
    const store = useCellStore()
    await store.load('a')
    store.current!.tunnels = [link('old')] as never
    let answer!: (r: unknown) => void
    vi.mocked(MockApiClient.prototype.call).mockImplementation(async (tool: string) =>
      tool === 'traverse' ? new Promise(res => { answer = res }) : fullCell('a'))
    const pending = store.load('a')
    store.current!.tunnels = [...store.current!.tunnels, link('mine')] as never
    answer({ edges: [link('server')] })
    await pending
    expect(store.current?.tunnels.map(t => t.id)).toEqual(['server', 'mine'])
  })

  it('an update that answers after the cell was revised does not undo the replacement', async () => {
    stubApi()
    const store = useCellStore()
    await store.load('a')
    let late!: (c: unknown) => void
    let first = true
    vi.mocked(MockApiClient.prototype.call).mockImplementation(async (tool: string, args?: Record<string, unknown>) => {
      if (tool === 'revise_cell') return { old_id: 'a', new_id: 'a2' }
      if (tool === 'traverse') return { edges: [] }
      if (tool === 'get_cell' && first) { first = false; return new Promise(res => { late = res }) }
      return fullCell(args?.cell_id as string)
    })
    const slow = store.load('a')
    await store.load('a')
    await store.revise('a', { content: 'neu' })
    late(fullCell('a'))
    await slow
    expect(store.cache.get('a')?.cell.valid_until).toBeTruthy()
  })

  it('a failed update keeps the cached cell', async () => {
    stubApi()
    const store = useCellStore()
    await store.load('a')
    vi.mocked(MockApiClient.prototype.call).mockRejectedValue(new Error('offline'))
    await store.load('a')
    expect(store.current?.cell.content).toBe('content of a')
    expect(store.refreshing).toBe(false)
  })

  it('a revision that lands after the cell was closed does not reopen it', async () => {
    stubApi()
    const store = useCellStore()
    await store.load('a')
    let answer!: (r: unknown) => void
    vi.mocked(MockApiClient.prototype.call).mockImplementation(async (tool: string, args?: Record<string, unknown>) =>
      tool === 'revise_cell' ? new Promise(res => { answer = res }) : fullCell(args?.cell_id as string))
    const pending = store.revise('a', { content: 'neu' })
    store.clear()
    answer({ old_id: 'a', new_id: 'a2' })
    await pending
    expect(store.currentId).toBeNull()
    expect(store.cache.get('a2')).toBeDefined()
    expect(store.cache.get('a')?.cell.valid_until).toBeTruthy() // replaced
  })

  it('load() clears a stale search score breakdown (L-F9)', async () => {
    stubApi()
    const store = useCellStore()
    store.selectedScores = { ...fullCell('a'), score_total: 0.5 } as never
    await store.load('b')
    expect(store.selectedScores).toBeNull()
  })

  it('ensureAttachments merges the full get_cell row into a partial cached row (C3)', async () => {
    const store = useCellStore()
    // Partial search row: no content, no tags, no attachments (server `include`
    // replaced the default field set).
    const partial = {
      id: 'p1', realm: 'work', signal: 'facts', topic: null, summary: 'Partial row',
      status: 'committed', created_at: '2026-01-01T00:00:00Z',
      valid_from: '2026-01-01T00:00:00Z', valid_until: null,
    } as unknown as Cell
    const att = { id: 'a1', mime_type: 'application/pdf', original_filename: 'f.pdf', size_bytes: 3 }
    vi.spyOn(MockApiClient.prototype, 'call').mockImplementation(async (tool: string) => {
      if (tool === 'get_cell') return { ...fullCell('p1'), content: 'real content', tags: ['t1'], attachments: [att] }
      if (tool === 'traverse') return { edges: [] }
      if (tool === 'entity_overview') return { cells: [], facts: [], tunnels: [] }
      return {}
    })
    await store.open(partial)
    expect((store.current?.cell as Partial<Cell>).content).toBeUndefined()

    await store.ensureAttachments('p1')
    expect(store.current?.cell.content).toBe('real content')
    expect(store.current?.cell.tags).toEqual(['t1'])
    expect(store.current?.cell.attachments).toEqual([att])
    // locally-known fields are never overwritten by the merge
    expect(store.current?.cell.summary).toBe('Partial row')
  })

  it('open() upgrades an already-cached partial row with richer fields (C3)', async () => {
    stubApi()
    const store = useCellStore()
    const partial = { id: 'p2', realm: 'work', summary: 'S' } as unknown as Cell
    await store.open(partial)
    const rich = { ...fullCell('p2'), summary: 'S' }
    await store.open(rich)
    expect(store.current?.cell.content).toBe('content of p2')
  })

  it('open() shows the row before its links have arrived', async () => {
    let answer!: (r: unknown) => void
    vi.spyOn(MockApiClient.prototype, 'call').mockImplementation((tool: string) =>
      tool === 'traverse' ? new Promise(res => { answer = res }) : Promise.resolve({ facts: [] }))
    const store = useCellStore()
    const opened = store.open(fullCell('q1'))
    expect(store.currentId).toBe('q1')
    expect(store.loading).toBe(false)
    answer({ edges: [{ id: 't1', from_cell: 'q1', to_cell: 'q2', relation: 'refines' }] })
    await opened
    expect(store.current?.tunnels.map(t => t.id)).toEqual(['t1'])
  })

  it('cache eviction never removes the currently-displayed cell (L-F10)', () => {
    const store = useCellStore()
    store.store('keep', { cell: fullCell('keep'), facts: [], tunnels: [] })
    store.currentId = 'keep'
    for (let i = 0; i < 60; i++) {
      store.store(`x${i}`, { cell: fullCell(`x${i}`), facts: [], tunnels: [] })
    }
    expect(store.cache.has('keep')).toBe(true)
    expect(store.cache.size).toBeLessThanOrEqual(51)
  })

  it('touch() moves a cache hit to the back so LRU eviction spares it', () => {
    const store = useCellStore()
    store.store('a', { cell: fullCell('a'), facts: [], tunnels: [] })
    store.store('b', { cell: fullCell('b'), facts: [], tunnels: [] })
    store.touch('a')
    const keys = [...store.cache.keys()]
    expect(keys[keys.length - 1]).toBe('a')
  })
})
