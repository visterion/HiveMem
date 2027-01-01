import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchGraph, fetchGraphCells } from '../../src/api/graphClient'
import { isMockApi, resetApi } from '../../src/api/useApi'
import { triggerReauth } from '../../src/api/reauth'
import { authMode } from '../../src/api/authMode'
import { palace } from '../../src/data/mock'

vi.mock('../../src/api/useApi', async original => {
  const real = await original<typeof import('../../src/api/useApi')>()
  return { ...real, isMockApi: vi.fn(real.isMockApi) }
})
vi.mock('../../src/api/authMode', () => ({ authMode: vi.fn() }))
vi.mock('../../src/api/reauth', () => ({ triggerReauth: vi.fn() }))

const answer = (status: number, body: unknown = {}) =>
  ({ status, ok: status < 300, json: async () => body }) as Response
const ids = (n: number) => Array.from({ length: n }, (_, i) => `id-${i}`)

describe('graph client over HTTP', () => {
  const fetchMock = vi.fn()
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(isMockApi).mockReturnValue(false)
    vi.mocked(authMode).mockReturnValue('legacy')
    vi.stubGlobal('fetch', fetchMock)
  })
  afterEach(() => vi.unstubAllGlobals())

  it('reads the selection with the session cookie', async () => {
    const data = { realms: [], cells: [], tunnels: [] }
    fetchMock.mockResolvedValue(answer(200, data))
    expect(await fetchGraph()).toEqual(data)
    expect(fetchMock).toHaveBeenCalledWith('/api/gui/graph', { credentials: 'same-origin', redirect: 'manual' })
    expect(triggerReauth).not.toHaveBeenCalled()
  })

  it('asks for cells in requests of 50 and joins the answers in order', async () => {
    fetchMock.mockImplementation(async (url: string) => answer(200, {
      cells: new URL(url, 'http://localhost').searchParams.get('ids')!.split(',').map(id => ({ id })),
    }))
    const rows = await fetchGraphCells([...ids(101), 'id-0'])
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(rows.map(r => r.id)).toEqual(ids(101))
    expect(fetchMock.mock.calls[0][0]).toContain('/api/gui/graph/cells?ids=id-0,id-1,')
  })

  it('sends nothing for no ids', async () => {
    expect(await fetchGraphCells([])).toEqual([])
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('an expired session takes the re-login path', async () => {
    fetchMock.mockResolvedValue(answer(401))
    await expect(fetchGraph()).rejects.toThrow('re-authenticating')
    expect(triggerReauth).toHaveBeenCalledWith('legacy')
  })

  it.each(['access', 'legacy'] as const)('a redirect of the edge takes the re-login path (%s)', async mode => {
    vi.mocked(authMode).mockReturnValue(mode)
    fetchMock.mockResolvedValue({ type: 'opaqueredirect', status: 0, ok: false } as Response)
    await expect(fetchGraphCells(['a'])).rejects.toThrow('re-authenticating')
    expect(triggerReauth).toHaveBeenCalledWith(mode)
  })

  it('a 401 behind Access is an ordinary error: signing in again cannot fix it', async () => {
    vi.mocked(authMode).mockReturnValue('access')
    fetchMock.mockResolvedValue(answer(401))
    await expect(fetchGraph()).rejects.toThrow('401')
    expect(triggerReauth).not.toHaveBeenCalled()
  })

  it('throws on any other failure', async () => {
    fetchMock.mockResolvedValue(answer(500))
    await expect(fetchGraphCells(['a'])).rejects.toThrow('500')
    expect(triggerReauth).not.toHaveBeenCalled()
  })
})

describe('graph client in mock mode', () => {
  const length = palace.cells.length
  const tunnels = palace.tunnels.length
  const cell = (id: string, over: Record<string, unknown> = {}) => ({
    ...palace.cells[0], id, title: `Title ${id}`, realm: 'zz-mock', importance: 1, valid_until: null, ...over,
  }) as (typeof palace.cells)[number]
  const link = (from: string, to: string) => ({
    ...palace.tunnels[0], id: `${from}-${to}`, from_cell: from, to_cell: to, relation: 'refines' as const, valid_until: null,
  })

  beforeEach(() => {
    vi.mocked(isMockApi).mockReturnValue(true)
    resetApi()
  })
  afterEach(() => {
    palace.cells.splice(length)
    palace.tunnels.splice(tunnels)
  })

  it('caps a realm at 169: linked ones first, then the 42 newest of the rest', async () => {
    for (let i = 0; i < 180; i++) {
      // The older the id, the more important: the newest never make the first block.
      palace.cells.push(cell(`m${String(i).padStart(3, '0')}`, {
        importance: i < 140 ? 3 : 1,
        created_at: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString(),
      }))
    }
    palace.cells.push(cell('other', { realm: 'zz-other' }), cell('gone', { valid_until: '2026-01-01T00:00:00Z' }))
    palace.tunnels.push(link('m150', 'other'), link('m151', 'm152'), link('m153', 'gone'), link('m154', 'm154'))
    const data = await fetchGraph()
    expect(data.realms.find(r => r.name === 'zz-mock')).toEqual({ name: 'zz-mock', cell_count: 180, shown: 169 })
    const mine = data.cells.filter(c => c.realm === 'zz-mock')
    expect(mine).toHaveLength(169)
    expect(mine.slice(0, 3).map(c => c.id)).toEqual(['m150', 'm152', 'm151'])
    expect(mine.slice(127).map(c => c.id)[0]).toBe('m179')
    expect(mine.find(c => c.id === 'm153')?.degree).toBe(0) // its only link ends in an ended cell
    expect(mine.find(c => c.id === 'm154')?.degree).toBe(0) // linked to itself only
    expect(mine.some(c => c.id === 'm000')).toBe(false) // neither linked, important nor new
    expect(mine[0]).toEqual({ id: 'm150', realm: 'zz-mock', signal: 'facts', topic: 'contracts', title: 'Title m150', importance: 1, degree: 1 })
    const pairs = data.tunnels.map(([from, to]) => `${data.cells[from].id}>${data.cells[to].id}`)
    expect(pairs).toContain('m150>other')
    expect(pairs).toContain('m151>m152')
    expect(pairs.some(p => p.includes('gone'))).toBe(false)
    expect(data.realms[0].name).toBe('zz-mock') // largest first
  })

  it('answers ids in request order, once each, without unknown or ended cells', async () => {
    palace.cells.push(cell('m1'), cell('m2'), cell('gone', { valid_until: '2026-01-01T00:00:00Z' }))
    const rows = await fetchGraphCells(['m2', 'nope', 'gone', 'm1', 'm2'])
    expect(rows.map(r => r.id)).toEqual(['m2', 'm1'])
  })
})
