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
    for (let i = 1; i < s.realms.length; i++) {
      expect(s.realms[i - 1].count).toBeGreaterThanOrEqual(s.realms[i].count)
    }
    const docs = s.realms.find(r => r.id === 'documents')
    expect(docs).toBeDefined()
    expect(docs!.color).toBe('var(--r-docs)')
  })

  it('takes the counts from `list`, which has no bucket limit', async () => {
    // facet_count returns at most 10 buckets per field, so realms past the tenth were unreachable.
    const rows = Array.from({ length: 16 }, (_, i) => ({ value: `r${i}`, label: `r${i}`, cell_count: i + 1 }))
    const spy = vi.spyOn(MockApiClient.prototype, 'call').mockResolvedValue(rows as never)
    const s = useRealmsStore()
    await s.loadRealms()
    expect(spy).toHaveBeenCalledWith('list')
    expect(s.realms).toHaveLength(16)
    expect(s.realms[0]).toMatchObject({ id: 'r15', count: 16 })
    expect(s.totalCells).toBe(136)
    spy.mockRestore()
  })

  it('maps a missing realm value to the no-realm sentinel', async () => {
    const spy = vi.spyOn(MockApiClient.prototype, 'call')
      .mockResolvedValue([{ value: null, label: null, cell_count: 2 }] as never)
    const s = useRealmsStore()
    await s.loadRealms()
    expect(s.realms.map(r => r.id)).toEqual(['none'])
    spy.mockRestore()
  })

  it('records a failed load and recovers on the next one', async () => {
    const spy = vi.spyOn(MockApiClient.prototype, 'call').mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce([{ value: 'work', label: 'work', cell_count: 2 }] as never)
    const s = useRealmsStore()
    await s.loadRealms()
    expect(s.failed).toBe(true)
    expect(s.loaded).toBe(false)
    await s.loadRealms()
    expect(s.failed).toBe(false)
    expect(s.realms.map(r => r.id)).toEqual(['work'])
    spy.mockRestore()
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
