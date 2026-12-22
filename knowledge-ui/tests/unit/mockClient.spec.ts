import { describe, it, expect } from 'vitest'
import { MockApiClient } from '../../src/api/mockClient'
import type { StatusSummary, Cell } from '../../src/api/types'

describe('MockApiClient', () => {
  it('returns deterministic status', async () => {
    const c = new MockApiClient()
    const s = await c.call<StatusSummary>('status')
    expect(s.cell_count).toBeGreaterThan(0)
    expect(s.realm_count).toBeGreaterThan(0)
    expect(typeof s.last_activity).toBe('string')
  })

  it('fails the tools named in localStorage', async () => {
    localStorage.setItem('hivemem_mock_fail', 'revise_cell,status')
    const c = new MockApiClient()
    await expect(c.call('status')).rejects.toThrow('simulated failure')
    await expect(c.call('list')).resolves.toBeTruthy()
    localStorage.removeItem('hivemem_mock_fail')
    await expect(c.call('status')).resolves.toBeTruthy()
  })

  it('search returns cells array', async () => {
    const c = new MockApiClient()
    const res = await c.call<Cell[]>('search', { query: '' })
    expect(Array.isArray(res)).toBe(true)
    expect(res.length).toBeGreaterThan(0)
  })

  it('get_cell returns cell with matching id', async () => {
    const c = new MockApiClient()
    const all = await c.call<Cell[]>('search', { query: '' })
    const cell = await c.call<Cell>('get_cell', { cell_id: all[0].id })
    expect(cell.id).toBe(all[0].id)
  })

  it('subscribe returns a working unsubscribe and ticker stays silent', async () => {
    // Streaming moved to the hivemem_stream_next long-poll; the subscribe ticker is
    // intentionally silent (see MockApiClient.startTicker). Subscribers attach without
    // error and receive no synthetic events.
    const c = new MockApiClient({ eventInterval: 10 })
    const events: string[] = []
    const unsub = c.subscribe(e => events.push(e.type))
    expect(typeof unsub).toBe('function')
    await new Promise(r => setTimeout(r, 50))
    unsub()
    expect(events.length).toBe(0)
  })

  it('list returns value/label/cell_count rows like CellReadRepository', async () => {
    const c = new MockApiClient()
    const realms = await c.call<Array<Record<string, unknown>>>('list')
    expect(realms.length).toBeGreaterThan(1)
    for (const r of realms) expect(Object.keys(r)).toEqual(['value', 'label', 'cell_count'])
    const values = realms.map(r => r.value as string)
    expect(values).toEqual([...values].sort())

    const signals = await c.call<Array<Record<string, unknown>>>('list', { realm: values[0] })
    expect(signals.length).toBeGreaterThan(0)
    for (const r of signals) expect(Object.keys(r)).toEqual(['value', 'label', 'cell_count'])
  })

  it('list counts a cell that was just added', async () => {
    const c = new MockApiClient()
    await c.call('add_cell', { content: 'x', realm: 'list-count-realm', signal: 'facts', topic: 'seeds' })
    const row = { cell_count: 1 }
    expect(await c.call('list')).toContainEqual({ value: 'list-count-realm', label: 'list-count-realm', ...row })
    expect(await c.call('list', { realm: 'list-count-realm' })).toEqual([{ value: 'facts', label: 'facts', ...row }])
    expect(await c.call('list', { realm: 'list-count-realm', signal: 'facts' }))
      .toEqual([{ value: 'seeds', label: 'seeds', ...row }])
  })
})
