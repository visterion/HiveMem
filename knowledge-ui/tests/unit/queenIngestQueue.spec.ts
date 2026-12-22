import { setActivePinia, createPinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useQueenStore } from '../../src/stores/queen'

const call = vi.fn()
vi.mock('../../src/api/useApi', () => ({ useApi: () => ({ call }) }))

// Follows the queenArchivistLog.spec.ts pattern: mock useApi directly rather than routing
// through MockApiClient, so refresh()'s Promise.all shape (queen_runs / pending_approvals /
// consumption_queue) is exercised without depending on mock-client wiring.
function mockRefreshCalls(ingestQueue: unknown) {
  call.mockImplementation(async (tool: string) => {
    if (tool === 'queen_runs') return { items: [], total: 0, costAvailable: false }
    if (tool === 'pending_approvals') return []
    if (tool === 'consumption_queue') return ingestQueue
    throw new Error(`unexpected tool: ${tool}`)
  })
}

describe('queen store — ingest queue', () => {
  beforeEach(() => { setActivePinia(createPinia()); call.mockReset() })

  it('loads the ingest queue alongside runs and pending approvals', async () => {
    mockRefreshCalls({
      failedFiles: [{ sha256: 'aaaa0001', filename: 'scan-0001.pdf', state: 'failed', attempts: 2,
        lastError: 'page count 240 exceeds max-pages 200' }],
      degradedBatches: [], stalledRows: [],
      reconciliation: { orphansRestaged: 0, rowsWithoutFile: 0, misplacedFailed: 0 },
      stateCounts: { done: 20, failed: 1 },
    })
    const store = useQueenStore()
    await store.refresh()
    expect(store.ingestQueue).not.toBeNull()
    expect(Array.isArray(store.ingestQueue!.failedFiles)).toBe(true)
    expect(store.ingestQueue!.failedFiles[0].filename).toBe('scan-0001.pdf')
  })

  it('marks the unavailable state distinctly from a healthy empty queue', async () => {
    mockRefreshCalls({
      failedFiles: [], degradedBatches: [], stalledRows: [],
      reconciliation: { orphansRestaged: 0, rowsWithoutFile: 0, misplacedFailed: 0 },
      stateCounts: {}, unavailable: true,
    })
    const store = useQueenStore()
    await store.refresh()
    expect(store.ingestQueue!.unavailable).toBe(true)
    expect(store.ingestQueue!.failedFiles).toEqual([])
  })

  it('a failed retry leaves the entry in place and surfaces the error', async () => {
    mockRefreshCalls({
      failedFiles: [{ sha256: 'aaaa0001', filename: 'scan-0001.pdf', state: 'failed', attempts: 2,
        lastError: 'page count 240 exceeds max-pages 200' }],
      degradedBatches: [], stalledRows: [],
      reconciliation: { orphansRestaged: 0, rowsWithoutFile: 0, misplacedFailed: 0 },
      stateCounts: { done: 20, failed: 1 },
    })
    const store = useQueenStore()
    await store.refresh()
    const before = store.ingestQueue!.failedFiles.length

    call.mockResolvedValueOnce({ sha256: 'unknown-hash', restaged: false, error: 'unknown sha256' })
    const res = await store.retryIngest('unknown-hash')

    expect(res.restaged).toBe(false)
    expect(res.error).toBe('unknown sha256')
    expect(store.ingestQueue!.failedFiles.length).toBe(before)
  })

  it('a consumption_queue failure degrades only the ingest section, not the whole refresh', async () => {
    call.mockImplementation(async (tool: string) => {
      if (tool === 'queen_runs') {
        return { items: [{ id: 'r1', agent: 'queen', trigger: null, status: 'done', startedAt: null,
          finishedAt: null, durationMs: null, llmCalls: null, costMicros: null }], total: 1, costAvailable: false }
      }
      if (tool === 'pending_approvals') return [{ type: 'tunnel', id: 'p1', description: null,
        realm: null, signal: null, created_by: 'queen', created_at: 't' }]
      if (tool === 'consumption_queue') throw new Error('backend restarting')
      throw new Error(`unexpected tool: ${tool}`)
    })
    const store = useQueenStore()
    await store.refresh()

    // Runs and pending approvals loaded fine — a consumption_queue error must not blank them.
    expect(store.runs).toHaveLength(1)
    expect(store.pending).toHaveLength(1)
    // The ingest section reports its own failure instead of throwing out of refresh(), and does
    // not pass for a pipeline that is switched off.
    expect(store.ingestFailed).toBe(true)
    expect(store.ingestQueue).toBeNull()
  })

  it('a queen_runs failure does not take the ingest queue down with it', async () => {
    // The other direction of the same isolation. A Vistierie outage is the ordinary reason
    // queen_runs rejects, and it used to leave ingestQueue null — so QueenRoute rendered no
    // ingest section at all, not even the unavailable notice.
    call.mockImplementation(async (tool: string) => {
      if (tool === 'queen_runs') throw new Error('vistierie unreachable')
      if (tool === 'pending_approvals') return []
      if (tool === 'consumption_queue') {
        return {
          failedFiles: [{ sha256: 'aaaa0001', filename: 'scan-0001.pdf', state: 'failed',
            attempts: 2, lastError: 'page count 240 exceeds max-pages 200' }],
          degradedBatches: [], stalledRows: [],
          reconciliation: { orphansRestaged: 0, rowsWithoutFile: 0, misplacedFailed: 0 },
          stateCounts: { done: 20, failed: 1 },
        }
      }
      throw new Error(`unexpected tool: ${tool}`)
    })
    const store = useQueenStore()
    await expect(store.refresh()).rejects.toThrow()

    // The ingest queue loaded fine and must be readable.
    expect(store.ingestQueue).not.toBeNull()
    expect(store.ingestQueue!.unavailable).toBeFalsy()
    expect(store.ingestQueue!.failedFiles[0].filename).toBe('scan-0001.pdf')
    // The request failed. That is not the backend reporting that the Queen is switched off.
    expect(store.runsFailed).toBe(true)
    expect(store.unavailable).toBe(false)
  })

  it('keeps what was loaded when a later poll fails, and clears the failure on the next good one', async () => {
    const queue = { failedFiles: [], degradedBatches: [], stalledRows: [],
      reconciliation: { orphansRestaged: 0, rowsWithoutFile: 0, misplacedFailed: 0 }, stateCounts: { done: 7 } }
    mockRefreshCalls(queue)
    const store = useQueenStore()
    await store.refresh()
    call.mockRejectedValue(new Error('offline'))
    await expect(store.refresh()).rejects.toThrow()
    expect(store.ingestFailed).toBe(true)
    expect(store.ingestQueue!.stateCounts).toEqual({ done: 7 })
    mockRefreshCalls(queue)
    await store.refresh()
    expect([store.ingestFailed, store.runsFailed, store.pendingFailed]).toEqual([false, false, false])
  })

  it('a pending_approvals failure leaves runs and the ingest queue intact', async () => {
    call.mockImplementation(async (tool: string) => {
      if (tool === 'queen_runs') {
        return { items: [{ id: 'r1', agent: 'queen', trigger: null, status: 'done', startedAt: null,
          finishedAt: null, durationMs: null, llmCalls: null, costMicros: null }], total: 1, costAvailable: false }
      }
      if (tool === 'pending_approvals') throw new Error('approvals unavailable')
      if (tool === 'consumption_queue') {
        return {
          failedFiles: [], degradedBatches: [], stalledRows: [],
          reconciliation: { orphansRestaged: 0, rowsWithoutFile: 0, misplacedFailed: 0 },
          stateCounts: {},
        }
      }
      throw new Error(`unexpected tool: ${tool}`)
    })
    const store = useQueenStore()
    await expect(store.refresh()).rejects.toThrow()

    expect(store.runs).toHaveLength(1)
    expect(store.ingestQueue).not.toBeNull()
    expect(store.ingestQueue!.unavailable).toBeFalsy()
  })

  it('exposes stalled rows so a file that neither finished nor failed can be acted on', async () => {
    mockRefreshCalls({
      failedFiles: [], degradedBatches: [],
      stalledRows: [{ sha256: 'cccc0003', filename: 'scan-0003.pdf', state: 'processing',
        updatedAt: '2026-08-02T08:30:00Z', ageSeconds: 5400 }],
      reconciliation: { orphansRestaged: 0, rowsWithoutFile: 0, misplacedFailed: 0 },
      stateCounts: { processing: 1 },
    })
    const store = useQueenStore()
    await store.refresh()
    expect(store.ingestQueue!.stalledRows).toHaveLength(1)
    expect(store.ingestQueue!.stalledRows[0].state).toBe('processing')
    expect(store.ingestQueue!.stalledRows[0].ageSeconds).toBe(5400)
  })
})
