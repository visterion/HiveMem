import { defineStore } from 'pinia'
import { useApi } from '../api/useApi'
import type { QueenRun, QueenRunList, QueenRunDetail, PendingApproval, ArchivistLogEntry, IngestQueue } from '../api/types'

/** Marker for a section whose call rejected, so refresh() can tell "loaded nothing" from
 *  "could not load" without letting the first failure abandon the other two sections. */
const FAILED = Symbol('failed')
function tolerate<T>(p: Promise<T>): Promise<T | typeof FAILED> {
  return p.catch(() => FAILED)
}

export const useQueenStore = defineStore('queen', {
  state: () => ({
    runs: [] as QueenRun[],
    total: 0,
    costAvailable: false,
    unavailable: false,
    selectedRun: null as QueenRunDetail | null,
    pending: [] as PendingApproval[],
    // The last pending_approvals call failed: an empty list then means "unknown", not "none".
    pendingFailed: false,
    runsFailed: false,
    ingestFailed: false,
    archivistLog: [] as ArchivistLogEntry[],
    ingestQueue: null as IngestQueue | null,
    loading: false,
    // Monotonic token: only the latest selectRun() may commit selectedRun, so a
    // slower earlier queen_run_detail response can't overwrite a later selection
    // (mirrors cell.ts/scans.ts's loadSeq guard).
    selectSeq: 0,
    refreshSeq: 0, // last refresh() started
    appliedSeq: 0, // last refresh() whose answer was used
    decisionSeq: 0, // decisions the backend has confirmed
  }),
  actions: {
    async refresh() {
      this.loading = true
      try {
        const api = useApi()
        const seq = ++this.refreshSeq
        const decisions = this.decisionSeq
        // Every section is tolerated individually, in BOTH directions: a Vistierie outage
        // (queen_runs) must not blank the ingest queue, and a consumption_queue error must not
        // blank the runs.
        const [list, pending, ingest] = await Promise.all([
          tolerate(api.call<QueenRunList>('queen_runs')),
          tolerate(api.call<PendingApproval[]>('pending_approvals')),
          tolerate(api.call<IngestQueue>('consumption_queue')),
        ])
        // Answers can arrive out of order; an older poll must not overwrite a newer one.
        if (seq < this.appliedSeq) return
        this.appliedSeq = seq
        // A section that failed keeps what was loaded before and says so. `unavailable` stays
        // reserved for the backend reporting that the Queen or the pipeline is switched off.
        this.runsFailed = list === FAILED
        if (list !== FAILED) {
          this.runs = list.items
          this.total = list.total
          this.costAvailable = list.costAvailable
          this.unavailable = !!list.unavailable
        }
        this.pendingFailed = pending === FAILED
        // Asked before a decision, answered after it: this list may still hold the decided rows.
        if (pending !== FAILED && decisions === this.decisionSeq) {
          this.pending = pending.filter(p => p.created_by === 'queen')
        }
        this.ingestFailed = ingest === FAILED
        if (ingest !== FAILED) this.ingestQueue = ingest
        // The per-section state above is already assigned and rendered; the throw only drives
        // QueenRoute's toast on the first load.
        if (list === FAILED || pending === FAILED) throw new Error('queen refresh partially failed')
      } finally {
        this.loading = false
      }
    },
    async selectRun(runId: string) {
      const seq = ++this.selectSeq
      const detail = await useApi().call<QueenRunDetail>('queen_run_detail', { run_id: runId })
      if (seq !== this.selectSeq) return // stale — a newer selectRun() owns the state
      this.selectedRun = detail
    },
    async loadArchivistLog() {
      const res = await useApi().call<{ entries: ArchivistLogEntry[] }>('archivist_log')
      this.archivistLog = res.entries
    },
    async approve(id: string, approved: boolean) {
      // Backend `approve_pending` expects a UUID list + a decision enum, not {id, approved}.
      await useApi().call('approve_pending', { ids: [id], decision: approved ? 'committed' : 'rejected' })
      this.decisionSeq++
      this.pending = this.pending.filter(p => p.id !== id)
    },
    /**
     * Commit every proposal currently in `pending` — which is exactly what the user sees,
     * since refresh() filters the list to Queen-authored rows. A button that also committed
     * rows off-screen would be lying about its own count.
     *
     * One approve_pending call, not one per id: the backend applies the whole list in a
     * single transaction (WriteToolRepository.approvePending), so a partial failure cannot
     * leave half the proposals committed. On failure the exception propagates and `pending`
     * stays as it was — nothing may disappear from the list that was not committed.
     */
    async approveAll(): Promise<number> {
      const ids = this.pending.map(p => p.id)
      if (ids.length === 0) return 0
      const res = await useApi().call<{ decision: string; count: number }>(
        'approve_pending', { ids, decision: 'committed' })
      this.decisionSeq++
      this.pending = this.pending.filter(p => !ids.includes(p.id))
      // The commit succeeded; a refresh that fails afterwards must not be reported as a
      // failed commit, so its rejection is swallowed (same reasoning as retryIngest).
      await this.refresh().catch(() => {})
      return res.count
    },
    // Returns the full result (not just the boolean) so the caller can surface *why* a retry
    // did not work — consumption_retry answers `restaged: false` with an error for an unknown
    // hash, a file that no longer exists, or a disabled pipeline, and a retry button that looks
    // like it worked when it did not is exactly the failure class this queue exists to catch.
    async retryIngest(sha256: string) {
      const api = useApi()
      const res = await api.call<{ sha256: string; restaged: boolean; error?: string }>(
        'consumption_retry', { sha256 })
      // The retry itself succeeded; a refresh that partially fails afterwards must not turn that
      // into an error toast, so its rejection is swallowed here.
      if (res.restaged) await this.refresh().catch(() => {})
      return res
    },
  },
})
