<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useQueenStore } from '../stores/queen'
import { useUiStore } from '../stores/ui'
import { realmColorFor } from '../composables/realmMeta'
import HmIcon from '../components/shell/HmIcon.vue'

const store = useQueenStore()
const ui = useUiStore()
const { t } = useI18n()
const detailOpen = ref(false)
let timer: number | null = null

function fmtCost(micros: number | null) { return micros == null ? '—' : `$${(micros / 1_000_000).toFixed(4)}` }
function fmtDuration(ms: number | null) { return ms == null ? '—' : `${(ms / 1000).toFixed(1)}s` }
function fmtTime(iso: string | null) { return iso ? new Date(iso).toLocaleString() : '—' }
function fmtAge(seconds: number) {
  if (seconds < 3600) return `${Math.round(seconds / 60)}m`
  if (seconds < 86_400) return `${(seconds / 3600).toFixed(1)}h`
  return `${(seconds / 86_400).toFixed(1)}d`
}

const STATUS: Record<string, { label: string; color: string }> = {
  done: { label: 'done', color: 'var(--good-text)' },
  running: { label: 'running', color: 'var(--honey-text)' },
  failed: { label: 'error', color: 'var(--danger-text)' },
  skip: { label: 'skip', color: 'var(--text-2)' },
}
function statusMeta(s: string) { return STATUS[s] ?? { label: s, color: 'var(--text-2)' } }
function statusStyle(s: string) {
  const c = statusMeta(s).color
  return { color: c, borderColor: `color-mix(in srgb, ${c} 35%, transparent)`, background: `color-mix(in srgb, ${c} 8%, transparent)` }
}
function kindIcon(type: string | null): string {
  switch (type) {
    case 'tunnel': return 'graph'
    case 'cell': return 'reader'
    case 'stale': return 'history'
    default: return 'sparkle'
  }
}
const sumCost = computed(() =>
  store.costAvailable ? store.runs.reduce((s, r) => s + (r.costMicros ?? 0), 0) : null)
const detailRun = computed(() => store.selectedRun?.run as Record<string, any> | undefined)
// Row counts per ledger state. countsByState() has no WHERE clause, so `done` grows
// monotonically and reads 5000 after a bulk run — this is an all-time census of the ledger,
// NOT a queue depth, and the label says so. Sorted descending so the biggest group leads.
const ingestStateCounts = computed(() =>
  Object.entries(store.ingestQueue?.stateCounts ?? {}).sort((a, b) => b[1] - a[1]))

async function openRun(id: string) {
  try {
    await store.selectRun(id)
    detailOpen.value = true
  } catch {
    ui.pushToast('error', t('common.loadFailed'))
  }
}
function closeDetail() { detailOpen.value = false }

async function decide(id: string, approved: boolean) {
  try {
    await store.approve(id, approved)
  } catch {
    ui.pushToast('error', t('common.actionFailed'))
  }
}

const confirmingAcceptAll = ref(false)

// Any change to the pending set invalidates an existing arm: the background poll
// (refreshSafe, every 10s) reassigns store.pending independently of this button, so an
// armed confirmation must not survive the list emptying, growing, or being replaced
// 1-for-1 by a different set of rows (same count, different ids) — all three would let
// the confirm button commit a set the user never armed against. Keyed on the id list, not
// just the length, so a same-size swap disarms too.
watch(() => store.pending.map(p => p.id).join(','), () => { confirmingAcceptAll.value = false })

// True while approve_pending is in flight. Committing 666 proposals is one long request, and
// acceptAll() disarms the confirmation immediately, so without this guard the arm button is back
// on screen while the first call is still open: arming and confirming again fires a second
// approve_pending, which matches nothing (the backend filters on status = 'pending') and reports
// count = 0 -- a toast that flatly contradicts the successful one still to come.
const acceptAllBusy = ref(false)

async function acceptAll() {
  if (acceptAllBusy.value) return
  confirmingAcceptAll.value = false
  acceptAllBusy.value = true
  try {
    const count = await store.approveAll()
    // Pluralised on the backend's own count: "1 Vorschläge angenommen." is reachable, since the
    // button renders from a single pending row upward.
    ui.pushToast('success', t('queen.acceptAllDone', { count }, count))
  } catch {
    ui.pushToast('error', t('common.actionFailed'))
  } finally {
    acceptAllBusy.value = false
  }
}

async function onRetry(sha256: string) {
  try {
    const res = await store.retryIngest(sha256)
    if (res.restaged) {
      // The ledger row is untouched until the next poll re-hashes the file (~15-25 s), so the
      // immediate refresh() still shows this row. Without this toast a second click looks like
      // the only feedback, and it reports an error that contradicts the first, successful retry.
      ui.pushToast('success', t('queen.ingest.retryQueued'))
    } else {
      ui.pushToast('error', res.error ? t('queen.ingest.retryFailedReason', { error: res.error }) : t('queen.ingest.retryFailed'))
    }
  } catch {
    ui.pushToast('error', t('queen.ingest.retryFailed'))
  }
}

// Background refresh must never surface as an unhandled rejection (e.g. during a
// backend restart) — remember the failure and recover silently on the next tick.
const refreshFailed = ref(false)
function refreshSafe() {
  Promise.all([store.refresh(), store.loadArchivistLog()])
    .then(() => { refreshFailed.value = false })
    .catch(() => { refreshFailed.value = true })
}

onMounted(async () => {
  try {
    await store.refresh()
    await store.loadArchivistLog()
  } catch {
    refreshFailed.value = true
    ui.pushToast('error', t('common.loadFailed'))
  }
  timer = window.setInterval(refreshSafe, 10_000)
})
onUnmounted(() => { if (timer) clearInterval(timer) })
</script>

<template>
  <div class="page">
    <div class="hexfield" style="opacity:.5" />
    <div class="queen-wrap">
      <div class="q-head">
        <div class="q-hex">♛</div>
        <div>
          <div class="h-eyebrow">{{ t('nav.queen') }}</div>
          <h1 class="h-display" style="font-size:30px;margin:2px 0 0">{{ t('queen.activity') }}</h1>
        </div>
        <div class="q-kpis">
          <div class="kpi"><div class="kpi-v">{{ store.runs.length }}</div><div class="kpi-k">{{ t('queen.kpiRuns') }}</div></div>
          <div class="kpi"><div class="kpi-v" style="color:var(--honey-text)">{{ store.pending.length }}</div><div class="kpi-k">{{ t('queen.kpiProposals') }}</div></div>
          <div v-if="store.costAvailable" class="kpi"><div class="kpi-v">{{ fmtCost(sumCost) }}</div><div class="kpi-k">{{ t('queen.kpiCost') }}</div></div>
        </div>
      </div>

      <div v-if="store.unavailable" class="notice">{{ t('queen.unavailable') }}</div>
      <div v-if="refreshFailed" class="notice">{{ t('common.loadFailed') }}</div>

      <div class="card q-card">
        <div class="qtable">
          <div class="qrow qhead">
            <span>{{ t('queen.started') }}</span><span>{{ t('queen.agent') }}</span><span>{{ t('queen.trigger') }}</span>
            <span>{{ t('queen.status') }}</span><span>{{ t('queen.duration') }}</span><span>{{ t('queen.cost') }}</span>
          </div>
          <button v-for="r in store.runs" :key="r.id" type="button" class="qrow qrow-btn" @click="openRun(r.id)">
            <span class="q-time">{{ fmtTime(r.startedAt) }}</span>
            <span class="q-agent"><span class="bee-dot" /> {{ r.agent }}</span>
            <span><span class="chip">{{ r.trigger ?? '—' }}</span></span>
            <span><span class="qstatus" :style="statusStyle(r.status)">{{ statusMeta(r.status).label }}</span></span>
            <span class="q-mono">{{ fmtDuration(r.durationMs) }}</span>
            <span class="q-mono">{{ fmtCost(r.costMicros) }}<span v-if="(r.llmCalls ?? 0) > 0" class="q-found"> · {{ r.llmCalls }} {{ t('queen.llmCalls') }}</span></span>
          </button>
          <div v-if="store.runs.length === 0" class="q-empty">{{ t('queen.noRuns') }}</div>
        </div>
      </div>

      <div class="q-prop-head">
        <h2 class="h-display" style="font-size:22px;margin:0">{{ t('queen.openProposals') }}</h2>
        <span class="panel-sub">{{ t('queen.queenSub') }}</span>
        <template v-if="store.pending.length">
          <button v-if="!confirmingAcceptAll" data-test="accept-all" class="btn ghost accept-all"
                  :disabled="acceptAllBusy" @click="confirmingAcceptAll = true">
            {{ t('queen.acceptAll', { count: store.pending.length }) }}
          </button>
          <!-- Invariant: the confirm button must never occupy the spot the arm button just
               vacated, or the second click of a double-click commits everything irreversibly.
               The arm button is right-aligned (margin-left:auto), so this wrapper is too, and
               Cancel is its LAST child -- Cancel is what lands under the pointer. Do not
               reorder these two buttons, and do not drop the wrapper: giving both buttons
               margin-left:auto instead splits the free space between them and puts Confirm
               back on the right edge. Pinned by queenRoute.spec.ts. -->
          <div v-else class="accept-all-pair">
            <button data-test="accept-all-confirm" class="btn" :disabled="acceptAllBusy"
                    @click="acceptAll">
              {{ t('queen.acceptAllConfirm', { count: store.pending.length }) }}
            </button>
            <button data-test="accept-all-cancel" class="btn ghost" :disabled="acceptAllBusy"
                    @click="confirmingAcceptAll = false">
              {{ t('queen.acceptAllCancel') }}
            </button>
          </div>
        </template>
      </div>
      <div v-if="store.pending.length === 0" class="card q-noprop">{{ t('queen.noProposals') }}</div>
      <div v-else class="prop-grid">
        <div v-for="p in store.pending" :key="p.id" class="prop-card">
          <div class="prop-top">
            <span class="prop-bee"><HmIcon :name="kindIcon(p.type)" :size="15" /></span>
            <div class="prop-head-text">
              <div class="prop-title">{{ p.title }}</div>
              <div class="prop-bee-name">{{ p.type || 'queen' }}</div>
            </div>
            <span class="prop-pending">{{ t('queen.pending') }}</span>
          </div>
          <div v-if="p.realm" class="prop-cell"><span class="rdot" :style="{ background: realmColorFor(p.realm) }" /> {{ p.realm }}</div>
          <p v-if="p.description" class="prop-detail">{{ p.description }}</p>
          <!-- Both endpoints, not just one: when a tunnel joins two cells of the same
               realm/topic (the common case in this data), the title alone cannot tell
               them apart, and the user has to be able to read each side before deciding. -->
          <div v-if="p.from_cell && p.to_cell" class="prop-links">
            <RouterLink :to="{ name: 'search', query: { cell: p.from_cell } }" class="prop-link">
              {{ t('queen.linkFrom') }} {{ p.from_cell.slice(0, 8) }}
            </RouterLink>
            <RouterLink :to="{ name: 'search', query: { cell: p.to_cell } }" class="prop-link">
              {{ t('queen.linkTo') }} {{ p.to_cell.slice(0, 8) }}
            </RouterLink>
          </div>
          <div class="prop-actions">
            <button class="btn" style="flex:1" @click="decide(p.id, true)"><HmIcon name="check" :size="15" /> {{ t('queen.accept') }}</button>
            <button class="btn ghost" style="flex:1" @click="decide(p.id, false)"><HmIcon name="close" :size="15" /> {{ t('queen.reject') }}</button>
          </div>
        </div>
      </div>

      <section class="q-card q-archivist">
        <div class="q-prop-head">
          <HmIcon name="reader" />
          <span>{{ t('queen.archivistLog') }}</span>
        </div>
        <p v-if="!store.archivistLog.length" class="q-empty">{{ t('queen.archivistEmpty') }}</p>
        <ul v-else class="alog">
          <li v-for="(e, i) in store.archivistLog" :key="i" class="alog-row">
            <template v-if="e.op_type === 'reclassify_cell'">
              <span class="alog-badge alog-filed">{{ t('queen.filed') }}</span>
              <RouterLink :to="{ name: 'search', query: { cell: e.cell_id } }" class="alog-cell">{{ e.cell_id.slice(0, 8) }}</RouterLink>
              <span class="alog-move">{{ e.old_realm }}/{{ e.old_topic }} → {{ e.new_realm }}/{{ e.new_topic }} · {{ e.new_signal }}</span>
            </template>
            <template v-else>
              <span class="alog-badge alog-skip">{{ t('queen.skipped') }}</span>
              <RouterLink :to="{ name: 'search', query: { cell: e.cell_id } }" class="alog-cell">{{ e.cell_id.slice(0, 8) }}</RouterLink>
            </template>
            <span class="alog-reason" :title="e.reason || ''">{{ e.reason }}</span>
          </li>
        </ul>
      </section>

      <section v-if="store.ingestQueue" class="q-card q-ingest">
        <div class="q-prop-head">
          <HmIcon name="reader" />
          <span>{{ t('queen.ingest.title') }}</span>
        </div>

        <div v-if="store.ingestQueue.unavailable" class="notice">{{ t('queen.ingest.unavailable') }}</div>
        <template v-else>
          <p class="ingest-recon">
            {{ t('queen.ingest.reconciliation', {
              orphans: store.ingestQueue.reconciliation.orphansRestaged,
              missing: store.ingestQueue.reconciliation.rowsWithoutFile,
              misplaced: store.ingestQueue.reconciliation.misplacedFailed,
            }) }}
          </p>
          <p v-if="ingestStateCounts.length" class="ingest-states">
            <span class="ingest-states-label">{{ t('queen.ingest.stateCounts') }}</span>
            <span v-for="[state, count] in ingestStateCounts" :key="state" class="ingest-state-chip">{{ state }}: {{ count }}</span>
          </p>

          <div class="section-label">{{ t('queen.ingest.failedFiles') }}</div>
          <p v-if="!store.ingestQueue.failedFiles.length" class="q-empty">{{ t('queen.ingest.none') }}</p>
          <div v-else class="ingest-table">
            <div v-for="f in store.ingestQueue.failedFiles" :key="f.sha256" class="ingest-row">
              <span class="ingest-file">{{ f.filename }}</span>
              <span class="q-mono">{{ f.attempts }}</span>
              <span class="ingest-err">{{ f.lastError ?? '—' }}</span>
              <button class="btn ghost ingest-retry" @click="onRetry(f.sha256)">{{ t('queen.ingest.retry') }}</button>
            </div>
          </div>

          <div class="section-label">{{ t('queen.ingest.degradedBatches') }}</div>
          <p v-if="!store.ingestQueue.degradedBatches.length" class="q-empty">{{ t('queen.ingest.none') }}</p>
          <div v-else class="ingest-table">
            <div v-for="b in store.ingestQueue.degradedBatches" :key="b.sha256" class="ingest-row">
              <span class="ingest-file">{{ b.filename }}</span>
              <span class="q-mono">{{ b.degradedPages }} / {{ b.totalPages }}</span>
              <span class="q-mono" :title="t('queen.ingest.blankPages')">{{ b.blankPages ?? '—' }} {{ t('queen.ingest.blankPagesShort') }}</span>
              <span class="q-mono">{{ fmtTime(b.updatedAt) }}</span>
              <button class="btn ghost ingest-retry" @click="onRetry(b.sha256)">{{ t('queen.ingest.retry') }}</button>
            </div>
          </div>

          <div class="section-label">{{ t('queen.ingest.stalledRows') }}</div>
          <p v-if="!store.ingestQueue.stalledRows.length" class="q-empty">{{ t('queen.ingest.none') }}</p>
          <div v-else class="ingest-table">
            <div v-for="s in store.ingestQueue.stalledRows" :key="s.sha256" class="ingest-row">
              <span class="ingest-file">{{ s.filename }}</span>
              <span class="q-mono">{{ s.state }}</span>
              <span class="q-mono">{{ fmtAge(s.ageSeconds) }}</span>
              <button class="btn ghost ingest-retry" @click="onRetry(s.sha256)">{{ t('queen.ingest.retry') }}</button>
            </div>
          </div>
        </template>
      </section>
    </div>

    <div v-if="detailOpen" class="q-detail-backdrop" @click="closeDetail">
      <div class="q-detail card fade-in" @click.stop>
        <button class="q-detail-close" @click="closeDetail"><HmIcon name="close" :size="18" /></button>
        <div class="h-eyebrow">{{ t('queen.run', { id: detailRun?.id ?? '' }) }}</div>
        <div v-if="detailRun" style="margin-top:8px">
          <span class="qstatus" :style="statusStyle(String(detailRun.status ?? ''))">{{ statusMeta(String(detailRun.status ?? '')).label }}</span>
        </div>
        <p class="prop-detail" style="margin-top:12px">{{ detailRun?.summary ?? '' }}</p>
        <p v-if="detailRun?.error" class="q-err">{{ detailRun.error }}</p>
        <div class="section-label">{{ t('queen.events') }}</div>
        <div class="q-events">
          <div v-for="(e, i) in (store.selectedRun?.events ?? [])" :key="i" class="q-event">
            <span class="q-mono">{{ fmtTime((e as any).at ?? null) }}</span>
            <span>{{ e.type }}</span>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.page { flex:1; overflow-y:auto; min-height:0; height:100%; position:relative; }
.queen-wrap { position:relative; padding:34px 44px 60px; max-width:1180px; margin:0 auto; }
.h-eyebrow { font-size:var(--fs-label); letter-spacing:.14em; text-transform:uppercase; color:var(--text-2); font-weight:600; }
.h-display { font-family:var(--font-display); font-weight:600; letter-spacing:-.02em; color:var(--text-0); }
.panel-sub { font-size:12px; color:var(--text-2); }
.notice { margin:18px 0; padding:14px 18px; border-radius:12px; background:var(--bg-2); border:1px solid var(--line); color:var(--text-1); }

.q-head { display:flex; align-items:center; gap:14px; }
.q-hex { width:44px; height:44px; display:grid; place-items:center; border-radius:12px;
  background:var(--honey-dim); color:var(--honey-text); font-size:22px; flex:none; }
.q-kpis { margin-left:auto; display:flex; gap:10px; }
.kpi { background:var(--bg-2); border:1px solid var(--line); border-radius:12px; padding:10px 16px; text-align:center; min-width:76px; }
.kpi-v { font-family:var(--font-display); font-size:22px; font-weight:700; }
.kpi-k { font-size:var(--fs-label); color:var(--text-2); text-transform:uppercase; letter-spacing:.06em; margin-top:2px; }

.card { background:var(--bg-2); border:1px solid var(--line); border-radius:14px; box-shadow:var(--shadow-1); }
.q-card { margin-top:28px; overflow:hidden; }
.qtable { display:flex; flex-direction:column; }
.qrow { display:grid; grid-template-columns:1.4fr 1.3fr .8fr .8fr .7fr 1.3fr; align-items:center; gap:12px;
  padding:14px 20px; border-bottom:1px solid var(--line); font-size:13.5px; text-align:left; }
.qrow:last-child { border-bottom:none; }
.qrow-btn { background:none; border:none; border-bottom:1px solid var(--line); cursor:pointer; color:var(--text-0); width:100%; }
.qrow-btn:hover { background:var(--bg-3); }
.qhead { font-size:var(--fs-label); letter-spacing:.08em; text-transform:uppercase; color:var(--text-2); background:var(--bg-1); }
.q-empty { color:var(--text-2); }
.q-time { color:var(--text-1); }
.q-agent { display:inline-flex; align-items:center; gap:8px; font-weight:500; }
.bee-dot { width:8px; height:8px; border-radius:50%; background:var(--honey); box-shadow:0 0 7px var(--honey); flex:none; }
.q-mono { font-family:var(--font-mono); font-size:12px; color:var(--text-1); }
.q-found { color:var(--honey-text); }
.qstatus { font-size:12px; padding:3px 10px; border-radius:7px; border:1px solid; font-weight:500; text-transform:capitalize; }
.chip { font-size:var(--fs-label); padding:2px 8px; border-radius:6px; font-weight:500; background:var(--bg-4); color:var(--text-1);
  border:1px solid var(--line); display:inline-flex; align-items:center; gap:5px; white-space:nowrap; }

.q-prop-head { display:flex; align-items:baseline; gap:12px; margin:36px 0 16px; }
.q-noprop { padding:28px; color:var(--text-2); }
.prop-grid { display:grid; grid-template-columns:repeat(auto-fill, minmax(330px, 1fr)); gap:16px; }
.prop-card { background:var(--bg-2); border:1px solid var(--line); border-radius:14px; padding:18px; box-shadow:var(--shadow-1); }
.prop-top { display:flex; align-items:flex-start; gap:12px; }
.prop-head-text { flex:1; min-width:0; }
.prop-bee { width:36px; height:36px; border-radius:10px; background:var(--honey-dim); color:var(--honey-text); display:grid; place-items:center; flex:none; }
.prop-title { font-weight:600; font-size:15px; }
.prop-bee-name { font-size:12px; color:var(--text-2); margin-top:2px; }
.prop-pending { margin-left:auto; font-size:var(--fs-label); padding:3px 9px; border-radius:7px; background:var(--honey-dim); color:var(--honey-text); font-weight:500; }
.prop-cell { display:flex; align-items:center; gap:8px; font-size:13px; color:var(--text-1); margin:14px 0 8px; }
.rdot { width:9px; height:9px; border-radius:50%; flex:none; }
.prop-detail { font-size:13.5px; line-height:1.55; color:var(--text-1); margin:0 0 16px; }
.prop-links { display:flex; gap:14px; margin:0 0 16px; }
.prop-link { font-family:var(--font-mono); font-size:12px; color:var(--text-2); text-decoration:none; }
.prop-link:hover { color:var(--honey-text); }
.accept-all { margin-left:auto; padding:8px 14px; font-size:13px; }
.accept-all-pair { margin-left:auto; display:flex; gap:9px; }
.accept-all-pair .btn { padding:8px 14px; font-size:13px; }
.btn:disabled { opacity:.55; cursor:not-allowed; }
.prop-actions { display:flex; gap:9px; }
.btn { display:inline-flex; align-items:center; justify-content:center; gap:8px; padding:11px 16px; border-radius:11px;
  font-size:14px; font-weight:600; background:var(--honey); color:#1a1206; transition:.14s; border:none; cursor:pointer; }
.btn:hover { background:var(--honey-bright); }
.btn.ghost { background:var(--bg-3); color:var(--text-0); border:1px solid var(--line-2); }
.btn.ghost:hover { background:var(--bg-4); }

.q-detail-backdrop { position:fixed; inset:0; z-index:200; background:rgba(5,6,9,0.78); backdrop-filter:blur(10px);
  display:flex; align-items:center; justify-content:center; padding:40px; animation:fadeIn .2s; }
.q-detail { position:relative; width:100%; max-width:520px; max-height:80vh; overflow-y:auto; padding:26px; }
.q-detail-close { position:absolute; top:16px; right:16px; background:none; border:none; color:var(--text-2); cursor:pointer; }
.q-detail-close:hover { color:var(--text-0); }
.section-label { font-size:var(--fs-label); letter-spacing:.1em; text-transform:uppercase; color:var(--text-2); font-weight:600; margin:18px 0 8px; }
.q-events { display:flex; flex-direction:column; gap:8px; }
.q-event { display:flex; gap:12px; font-size:13px; color:var(--text-1); }
.q-err { color:var(--danger-text); font-size:13px; margin:8px 0 0; }

.q-archivist { margin-top:28px; padding:18px 20px; }
.q-archivist .q-prop-head { margin:0 0 14px; font-weight:600; font-size:14px; }
.alog { display:flex; flex-direction:column; gap:10px; padding:0; margin:0; list-style:none; }
.alog-row { display:flex; align-items:center; gap:12px; flex-wrap:wrap; font-size:13px; padding:8px 0; border-bottom:1px solid var(--line); }
.alog-row:last-child { border-bottom:none; padding-bottom:0; }
.alog-badge { font-size:var(--fs-label); padding:3px 9px; border-radius:7px; font-weight:500; flex:none; }
.alog-filed { background:var(--honey-dim); color:var(--honey-text); }
.alog-skip { background:var(--bg-3); color:var(--text-2); }
.alog-cell { font-family:var(--font-mono); font-size:12px; color:var(--text-1); text-decoration:none; }
.alog-cell:hover { color:var(--honey-text); }
.alog-move { color:var(--text-1); font-size:12.5px; }
.alog-reason { color:var(--text-2); font-size:12.5px; margin-left:auto; max-width:340px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }

.q-ingest { padding:18px 20px; }
.q-ingest .q-prop-head { margin:0 0 14px; font-weight:600; font-size:14px; }
.ingest-recon { font-size:12.5px; color:var(--text-2); margin:0 0 8px; }
.ingest-states { display:flex; flex-wrap:wrap; align-items:center; gap:8px; font-size:12px; margin:0 0 16px; }
.ingest-states-label { color:var(--text-2); text-transform:uppercase; letter-spacing:.06em; font-size:var(--fs-label); }
.ingest-state-chip { background:var(--bg-4); color:var(--text-1); border:1px solid var(--line); border-radius:6px; padding:2px 8px; font-family:var(--font-mono); }
.ingest-table { display:flex; flex-direction:column; gap:0; margin-bottom:18px; }
.ingest-row { display:flex; align-items:center; gap:14px; padding:10px 0; border-bottom:1px solid var(--line); font-size:13px; }
.ingest-row:last-child { border-bottom:none; }
.ingest-file { flex:1; min-width:0; font-weight:500; color:var(--text-0); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.ingest-err { flex:2; min-width:0; color:var(--danger-text); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.ingest-retry { flex:none; padding:6px 12px; font-size:12px; }
</style>
