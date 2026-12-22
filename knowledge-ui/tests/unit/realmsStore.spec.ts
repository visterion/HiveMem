import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useRealmsStore } from '../../src/stores/realms'
import { resetApi } from '../../src/api/useApi'
import { MockApiClient } from '../../src/api/mockClient'

describe('realms store', () => {
  beforeEach(() => {
    setActivePinia(createPinia()); localStorage.clear()
    localStorage.setItem('hivemem_mock', 'true'); resetApi(); vi.useFakeTimers()
  })
  afterEach(() => vi.useRealTimers())

  it('loadRealms lists every realm with its colour, sorted by count desc', async () => {
    const s = useRealmsStore()
    const p = s.loadRealms(); await vi.advanceTimersByTimeAsync(300); await p
    expect(s.realms.length).toBeGreaterThan(1)
    const named = s.realms.filter(r => r.id !== 'none')
    for (let i = 1; i < named.length; i++) {
      expect(named[i - 1].count).toBeGreaterThanOrEqual(named[i].count)
    }
    const docs = s.realms.find(r => r.id === 'documents')
    expect(docs).toBeDefined()
    expect(docs!.color).toBe('var(--r-docs)')
  })

  // The two answers as the backend sends them: `list` leaves cells without a realm out
  // (WHERE realm IS NOT NULL), facet_count returns them as a bucket with a JSON null.
  function backend(rows: Array<{ value: string; cell_count: number }>, facet: unknown) {
    return vi.spyOn(MockApiClient.prototype, 'call').mockImplementation((async (tool: string) => {
      if (tool === 'list') return rows.map(r => ({ value: r.value, label: r.value, cell_count: r.cell_count }))
      if (facet instanceof Error) throw facet
      return { realm: facet }
    }) as never)
  }

  it('takes the counts from `list`, which has no bucket limit', async () => {
    // facet_count returns at most 10 buckets per field, so realms past the tenth were unreachable.
    const spy = backend(Array.from({ length: 16 }, (_, i) => ({ value: `r${i}`, cell_count: i + 1 })), [])
    const s = useRealmsStore()
    await s.loadRealms()
    expect(s.realms).toHaveLength(16)
    expect(s.realms[0]).toMatchObject({ id: 'r15', count: 16 })
    expect(s.realmCount).toBe(16)
    expect(s.totalCells).toBe(136)
    spy.mockRestore()
  })

  it('adds the cells without a realm from the null bucket, last and not counted as a realm', async () => {
    const spy = backend([{ value: 'work', cell_count: 2 }], [{ value: null, count: 5 }, { value: 'work', count: 2 }])
    const s = useRealmsStore()
    await s.loadRealms()
    expect(spy).toHaveBeenCalledWith('facet_count', { fields: ['realm'], status: 'committed', limit: 100 })
    expect(s.realms.map(r => [r.id, r.count])).toEqual([['work', 2], ['none', 5]])
    expect(s.realmCount).toBe(1)
    expect(s.totalCells).toBe(7)
    spy.mockRestore()
  })

  it('still lists the realms when the null bucket cannot be read', async () => {
    const spy = backend([{ value: 'work', cell_count: 2 }], new Error('offline'))
    const s = useRealmsStore()
    await s.loadRealms()
    expect(s.failed).toBe(false)
    expect(s.realms.map(r => r.id)).toEqual(['work'])
    spy.mockRestore()
  })

  it('records a failed load and recovers on the next one', async () => {
    const spy = vi.spyOn(MockApiClient.prototype, 'call').mockRejectedValue(new Error('offline'))
    const s = useRealmsStore()
    await s.loadRealms()
    expect(s.failed).toBe(true)
    expect(s.loaded).toBe(false)
    spy.mockRestore()
    const good = backend([{ value: 'work', cell_count: 2 }], [])
    await s.loadRealms()
    expect(s.failed).toBe(false)
    expect(s.realms.map(r => r.id)).toEqual(['work'])
    good.mockRestore()
  })

  it('maxCount getter returns the largest realm count', async () => {
    const s = useRealmsStore()
    const p = s.loadRealms(); await vi.advanceTimersByTimeAsync(300); await p
    expect(s.maxCount).toBe(Math.max(...s.realms.map(r => r.count)))
  })

  it('loadRealms is idempotent (skips when already loaded)', async () => {
    const s = useRealmsStore()
    const p = s.loadRealms(); await vi.advanceTimersByTimeAsync(300); await p
    const first = s.realms
    const p2 = s.loadRealms(); await vi.advanceTimersByTimeAsync(300); await p2
    expect(s.realms).toBe(first)
  })
})
