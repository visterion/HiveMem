import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { isReactive } from 'vue'
import { fetchGraph, fetchGraphCells } from '../../src/api/graphClient'
import { resetApi } from '../../src/api/useApi'
import { MockApiClient } from '../../src/api/mockClient'
import { useCanvasStore } from '../../src/stores/canvas'
import { useCellStore } from '../../src/stores/cell'
import { useHiveGraphStore } from '../../src/stores/hiveGraph'
import { useUiStore } from '../../src/stores/ui'
import type { GraphCell, GraphData } from '../../src/api/types'

vi.mock('../../src/api/graphClient', () => ({ fetchGraph: vi.fn(), fetchGraphCells: vi.fn() }))

const row = (id: string): GraphCell => ({ id, realm: 'garden', signal: 'facts', topic: null, title: `Title ${id}`, importance: 1, degree: 0 })
const data = (...ids: string[]): GraphData => ({ realms: [], cells: ids.map(row), tunnels: [] })
function deferred<T>() {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

/** Every tool answers at once, except what `slow` holds back. */
function stubTools(slow: Record<string, Promise<unknown>> = {}) {
  return vi.spyOn(MockApiClient.prototype, 'call').mockImplementation(async (tool: string, args?: Record<string, unknown>) => {
    const key = (args?.cell_id ?? args?.query) as string
    if ((tool === 'get_cell' || tool === 'search') && slow[key]) return slow[key]
    if (tool === 'get_cell') return { id: key, summary: null, topic: null }
    if (tool === 'traverse') return { edges: [] }
    if (tool === 'search') return [{ id: `hit-${key}` }]
    return { facts: [] }
  })
}

describe('hiveGraph store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    resetApi()
    vi.mocked(fetchGraph).mockReset()
    vi.mocked(fetchGraphCells).mockReset().mockImplementation(async ids => ids.filter(i => !i.startsWith('dead')).map(row))
  })
  afterEach(() => vi.restoreAllMocks())

  it('loads once, and again only when forced', async () => {
    vi.mocked(fetchGraph).mockResolvedValue(data('a'))
    const store = useHiveGraphStore()
    await Promise.all([store.load(), store.load()])
    await store.load()
    expect(fetchGraph).toHaveBeenCalledTimes(1)
    await store.load(true)
    expect(fetchGraph).toHaveBeenCalledTimes(2)
  })

  it('reports a failed load and clears the report on retry', async () => {
    vi.mocked(fetchGraph).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(data('a'))
    const store = useHiveGraphStore()
    await store.load()
    expect([store.loadError, store.loading, store.data]).toEqual([true, false, null])
    await store.load()
    expect([store.loadError, store.loading]).toEqual([false, false])
    expect(store.byId.get('a')?.title).toBe('Title a')
  })

  it('fetches data older than five minutes again and keeps what is there until then', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000)
    vi.mocked(fetchGraph).mockImplementation(async () => data('a'))
    const store = useHiveGraphStore()
    await store.load()
    const first = store.data
    now.mockReturnValue(1_000_000 + 299_000)
    await store.load()
    expect(fetchGraph).toHaveBeenCalledTimes(1)

    now.mockReturnValue(1_000_000 + 301_000)
    await store.load()
    expect(fetchGraph).toHaveBeenCalledTimes(2)
    expect(store.data).toBe(first) // the same answer: nothing is built anew

    now.mockReturnValue(1_000_000 + 900_000)
    vi.mocked(fetchGraph).mockRejectedValueOnce(new Error('offline'))
    await store.load()
    expect([store.data, store.loadError]).toEqual([first, false])

    vi.mocked(fetchGraph).mockResolvedValueOnce(data('a', 'b'))
    const load = store.load()
    expect(store.data).toBe(first)
    await load
    expect(store.data!.cells).toHaveLength(2)
  })

  it('open() says when a cell cannot be loaded, but not for one that was overtaken', async () => {
    const dead = deferred<unknown>(), late = deferred<unknown>()
    stubTools({ dead: dead.promise, late: late.promise })
    const store = useHiveGraphStore()
    const overtaken = store.open('late')
    await store.open('b')
    late.reject(new Error('offline'))
    expect(await overtaken).toBe(false)
    expect(useUiStore().toast).toBeNull()
    const newest = store.open('dead')
    dead.reject(new Error('offline'))
    expect(await newest).toBe(false)
    expect(useUiStore().toast).toMatchObject({ kind: 'error' })
  })

  it('a guest that the selection then delivers is not kept twice', async () => {
    vi.mocked(fetchGraph).mockResolvedValue(data('a'))
    const store = useHiveGraphStore()
    await store.ensure(['a', 'b'])
    await store.load()
    expect(store.guests.map(g => g.id)).toEqual(['b'])
    expect([...store.byId.keys()]).toEqual(['a', 'b'])
  })

  it('fetches only unknown ids and notes the ones the server leaves out', async () => {
    vi.mocked(fetchGraph).mockResolvedValue(data('a'))
    const store = useHiveGraphStore()
    await store.load()
    await store.ensure(['a', 'b', 'b', 'dead1'])
    expect(fetchGraphCells).toHaveBeenCalledWith(['b', 'dead1'])
    expect([...store.missing]).toEqual(['dead1'])
    await store.ensure(['b', 'dead1'])
    expect(fetchGraphCells).toHaveBeenCalledTimes(1)
  })

  it('two overlapping requests add a guest once', async () => {
    const store = useHiveGraphStore()
    await Promise.all([store.ensure(['b']), store.ensure(['b'])])
    expect(store.guests.map(g => g.id)).toEqual(['b'])
  })

  it('a failed request marks nothing as missing', async () => {
    vi.mocked(fetchGraphCells).mockRejectedValue(new Error('offline'))
    const store = useHiveGraphStore()
    await store.ensure(['b'])
    expect([store.guests, [...store.missing]]).toEqual([[], []])
  })

  it('releases all guests but the named ones', async () => {
    const store = useHiveGraphStore()
    await store.ensure(['a', 'b', 'c'])
    store.releaseGuests(['b'])
    expect(store.guests.map(g => g.id)).toEqual(['b'])
  })

  it('searches with a limit of 30 and fetches the hits', async () => {
    const call = stubTools()
    const store = useHiveGraphStore()
    await store.search(' rake ')
    expect(call).toHaveBeenCalledWith('search', { query: 'rake', limit: 30 })
    expect([store.query, store.hits, store.searching]).toEqual([' rake ', ['hit-rake'], false])
    expect(store.byId.has('hit-rake')).toBe(true)
  })

  it('an older search answer does not replace a newer one', async () => {
    const slow = deferred<unknown>()
    stubTools({ old: slow.promise })
    const store = useHiveGraphStore()
    const first = store.search('old')
    await store.search('new')
    slow.resolve([{ id: 'stale' }])
    await first
    expect(store.hits).toEqual(['hit-new'])
    expect(store.guests.map(g => g.id)).toEqual(['hit-new'])
    expect(store.searching).toBe(false)
  })

  it('clearing ends a search under way; a blank query clears', async () => {
    const slow = deferred<unknown>()
    stubTools({ old: slow.promise })
    const store = useHiveGraphStore()
    const first = store.search('old')
    await store.search('  ')
    slow.resolve([{ id: 'stale' }])
    await first
    expect([store.query, store.hits, store.searching]).toEqual(['', null, false])
    expect(store.guests).toEqual([])
    expect(fetchGraphCells).not.toHaveBeenCalled()
  })

  it.each(['clearSearch', 'leave'] as const)('%s while the hits are being fetched adds no guests', async action => {
    stubTools()
    const slow = deferred<GraphCell[]>()
    vi.mocked(fetchGraphCells).mockReturnValue(slow.promise)
    const store = useHiveGraphStore()
    const search = store.search('rake')
    await vi.waitFor(() => expect(fetchGraphCells).toHaveBeenCalled())
    store[action]()
    slow.resolve([row('hit-rake')])
    await search
    expect([store.guests, store.hits, store.searching]).toEqual([[], null, false])
  })

  it('leaving drops the guests and whatever is still being fetched for the page', async () => {
    const store = useHiveGraphStore()
    await store.ensure(['a'])
    const slow = deferred<GraphCell[]>()
    vi.mocked(fetchGraphCells).mockReturnValue(slow.promise)
    const late = store.ensure(['b'])
    store.leave()
    slow.resolve([row('b')])
    await late
    expect(store.guests).toEqual([])
  })

  it('does not call a cell missing that another request has brought', async () => {
    const slow = deferred<GraphCell[]>()
    vi.mocked(fetchGraphCells).mockReturnValueOnce(slow.promise)
    const store = useHiveGraphStore()
    const first = store.ensure(['b'])
    store.guests = [row('b')]
    slow.resolve([])
    await first
    expect([...store.missing]).toEqual([])
  })

  it('the stage and the panel share one request for the same cells', async () => {
    const slow = deferred<GraphCell[]>()
    vi.mocked(fetchGraphCells).mockReturnValueOnce(slow.promise)
    const store = useHiveGraphStore()
    const stage = store.ensure(['a', 'b'], () => false) // nobody waits for it there any more
    const panel = store.ensure(['b', 'c'])
    expect(vi.mocked(fetchGraphCells).mock.calls).toEqual([[['a', 'b']], [['c']]])
    slow.resolve([row('a'), row('b')])
    await Promise.all([stage, panel])
    expect(store.guests.map(g => g.id)).toEqual(['b', 'c'])
    // A request that failed is asked again, not remembered.
    vi.mocked(fetchGraphCells).mockRejectedValueOnce(new Error('offline'))
    await store.ensure(['d'])
    await store.ensure(['d'])
    expect(store.byId.has('d')).toBe(true)
  })

  it('keeps the selection out of deep reactivity', async () => {
    vi.mocked(fetchGraph).mockResolvedValue(data('a'))
    const store = useHiveGraphStore()
    await store.load()
    expect(isReactive(store.data)).toBe(false)
    expect(isReactive(store.data!.cells)).toBe(false)
  })

  it('a failed search is passed on only while it is the newest', async () => {
    const slow = deferred<unknown>()
    const call = stubTools({ old: slow.promise })
    const store = useHiveGraphStore()
    const first = store.search('old')
    await store.search('new')
    slow.reject(new Error('late'))
    await expect(first).resolves.toBeUndefined()
    call.mockRejectedValue(new Error('offline'))
    await expect(store.search('x')).rejects.toThrow('offline')
    expect([store.hits, store.searching]).toEqual([null, false])
  })

  it('open(): a slow first tap does not move the focus back', async () => {
    const slow = deferred<unknown>()
    stubTools({ a: slow.promise })
    const store = useHiveGraphStore()
    const canvas = useCanvasStore()
    const a = store.open('a')
    await expect(store.open('b')).resolves.toBe(true)
    slow.resolve({ id: 'a' })
    await expect(a).resolves.toBe(false)
    expect([useCellStore().currentId, canvas.focusedId]).toEqual(['b', 'b'])
  })

  it('open(): a late failure does not move the focus either', async () => {
    const slow = deferred<unknown>()
    stubTools({ a: slow.promise })
    const store = useHiveGraphStore()
    const a = store.open('a')
    await store.open('b')
    slow.reject(new Error('late'))
    await expect(a).resolves.toBe(false)
    expect(useCanvasStore().focusedId).toBe('b')
  })

  it('open(): when the newest load fails, the focus follows the cell on screen', async () => {
    const call = stubTools()
    const store = useHiveGraphStore()
    const cell = useCellStore()
    const canvas = useCanvasStore()
    await store.open('a')
    await store.open('x')
    const refresh = deferred<unknown>()
    const failing = deferred<unknown>()
    call.mockImplementation(async (tool: string, args?: Record<string, unknown>) =>
      tool !== 'get_cell' ? { edges: [] } : args?.cell_id === 'a' ? refresh.promise : failing.promise)
    const a = store.open('a') // cached: on screen at once, the focus waits for the refresh
    const b = store.open('b')
    failing.reject(new Error('offline'))
    await expect(b).resolves.toBe(false)
    refresh.resolve({ id: 'a' })
    await expect(a).resolves.toBe(false)
    expect([cell.currentId, canvas.focusedId]).toEqual(['a', 'a'])
  })

  it('open(): a failed load keeps the previous focus', async () => {
    const call = stubTools()
    const store = useHiveGraphStore()
    await store.open('a')
    call.mockRejectedValue(new Error('offline'))
    await expect(store.open('b')).resolves.toBe(false)
    expect(useCanvasStore().focusedId).toBe('a')
  })
})
