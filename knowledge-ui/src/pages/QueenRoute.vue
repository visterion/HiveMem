<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useQueenStore } from '../stores/queen'
import { useUiStore } from '../stores/ui'
import { fmtCost, fmtDateTime, fmtDuration } from '../composables/queenFormat'
import HmIcon from '../components/shell/HmIcon.vue'
import ProposalCard from '../components/queen/ProposalCard.vue'
import LoadFailed from '../components/queen/LoadFailed.vue'
import DialogShell from '../components/knowledge/DialogShell.vue'
import IngestPanel from '../components/queen/IngestPanel.vue'

const store = useQueenStore()
const ui = useUiStore()
const { t, te, locale } = useI18n()
const detailOpen = ref(false)
const panel = ref<HTMLElement | null>(null)
let timer: number | null = null

// --- tabs ---
const TABS = ['proposals', 'ingest', 'runs', 'log'] as const
type Tab = typeof TABS[number]
const tab = ref<Tab>('proposals')
// True once the first load has answered, either way. Before that the lists are empty because
// nothing is known yet, and neither a count nor "nothing there" may be shown.
const ready = ref(false)
const archivistFailed = ref(false)
const tabCount = computed<Record<Tab, number | null>>(() => {
  const q = store.ingestQueue
  return {
    proposals: store.pendingFailed && !store.pending.length ? null : store.pending.length,
    ingest: !q || q.unavailable ? null : q.failedFiles.length + q.degradedBatches.length + q.stalledRows.length,
    runs: store.unavailable || (store.runsFailed && !store.runs.length) ? null : store.total || store.runs.length,
    log: archivistFailed.value ? null : store.archivistLog.length,
  }
})
function selectTab(next: Tab) {
  if (next !== tab.value) confirmingAcceptAll.value = false
  tab.value = next
  const el = document.getElementById(`queen-tab-${next}`)
  el?.focus({ preventScroll: true })
  el?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
}
function onTabKey(e: KeyboardEvent) {
  const i = TABS.indexOf(tab.value), last = TABS.length - 1
  const next = { ArrowRight: i === last ? 0 : i + 1, ArrowLeft: i === 0 ? last : i - 1, Home: 0, End: last }[e.key]
  if (next === undefined) return
  e.preventDefault()
  selectTab(TABS[next])
}

// --- runs ---
const STATUS_COLOR: Record<string, string> = {
  done: 'var(--good-text)', running: 'var(--honey-text)', failed: 'var(--danger-text)',
}
function statusLabel(s: string) { return te(`queen.runStatus.${s}`) ? t(`queen.runStatus.${s}`) : s }
function statusStyle(s: string) {
  const c = STATUS_COLOR[s] ?? 'var(--text-2)'
  return { color: c, borderColor: `color-mix(in srgb, ${c} 35%, transparent)`, background: `color-mix(in srgb, ${c} 8%, transparent)` }
}
const sumCost = computed(() =>
  store.costAvailable ? store.runs.reduce((s, r) => s + (r.costMicros ?? 0), 0) : null)
const detailRun = computed(() => store.selectedRun?.run as Record<string, any> | undefined)

// --- proposals ---
const PAGE = 20
const limit = ref(PAGE)
const visible = computed(() => store.pending.slice(0, limit.value))
const hiddenCount = computed(() => store.pending.length - visible.value.length)

// When the cards move, the pointer is suddenly over the buttons of another proposal. A click in
// the next moment was meant for the one that stood there before, so it decides nothing.
const SETTLE_MS = 500
let settledAt = 0
function layoutMoved() { settledAt = performance.now() + SETTLE_MS }
watch(() => visible.value.map(p => p.id), (now, before) => {
  if (before.some((id, i) => id !== now[i])) layoutMoved()
})

/** True when no control has the focus, as after the focused one was removed. */
function focusLost() { return !document.activeElement || document.activeElement === document.body }
function focusPanel() { panel.value?.focus({ preventScroll: true }) }

async function openRun(id: string, e: Event) {
  // DialogShell returns the focus to where it was; Safari does not focus a clicked button.
  const row = e.currentTarget as HTMLElement
  try {
    await store.selectRun(id)
    row.focus({ preventScroll: true })
    detailOpen.value = true
  } catch {
    ui.pushToast('error', t('common.loadFailed'))
  }
}
function closeDetail() { detailOpen.value = false }

// Ids with a decision on its way: a second click must not send the same id again.
const deciding = ref(new Set<string>())

async function decide(id: string, approved: boolean) {
  if (acceptAllBusy.value || deciding.value.has(id) || performance.now() < settledAt) return
  deciding.value.add(id)
  try {
    const index = visible.value.findIndex(p => p.id === id)
    await store.approve(id, approved)
    await nextTick()
    // Only if the focus went away with the card; it may have been moved on purpose meanwhile.
    if (tab.value === 'proposals' && focusLost()) {
      const cards = panel.value?.querySelectorAll('.prop-card') ?? []
      const next = cards[Math.min(index, cards.length - 1)]
        ?.querySelector<HTMLElement>(`[data-act="${approved ? 'accept' : 'reject'}"]`)
      if (next) next.focus({ preventScroll: true })
      else focusPanel()
    }
  } catch {
    ui.pushToast('error', t('common.actionFailed'))
  } finally {
    deciding.value.delete(id)
  }
}

const confirmingAcceptAll = ref(false)
// Width of the arm button at the moment it was pressed. Cancel takes at least this width, so it
// covers the whole spot and no part of Confirm can end up under the pointer.
const armWidth = ref(0)
function armAcceptAll(e: Event) {
  armWidth.value = (e.currentTarget as HTMLElement).offsetWidth
  confirmingAcceptAll.value = true
}
const pair = ref<HTMLElement | null>(null)
const armBtn = ref<HTMLButtonElement | null>(null)
const cancelBtn = ref<HTMLButtonElement | null>(null)
watch(confirmingAcceptAll, async on => {
  layoutMoved() // the bar changes height
  const hadFocus = !!pair.value?.contains(document.activeElement)
  await nextTick()
  if (on) cancelBtn.value?.focus({ preventScroll: true })
  else if (hadFocus) armBtn.value?.focus({ preventScroll: true })
})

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
    await nextTick()
    if (tab.value === 'proposals' && focusLost()) {
      if (armBtn.value) armBtn.value.focus({ preventScroll: true })
      else focusPanel()
    }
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
// backend restart) — each tab shows its own failure and recovers on the next tick.
async function refreshSafe(): Promise<boolean> {
  const [main, log] = await Promise.allSettled([store.refresh(), store.loadArchivistLog()])
  archivistFailed.value = log.status === 'rejected'
  return main.status === 'fulfilled' && log.status === 'fulfilled' && !store.ingestFailed
}
const retrying = ref(false)
async function retryLoad() {
  retrying.value = true
  await refreshSafe()
  retrying.value = false
  await nextTick()
  if (focusLost()) focusPanel()
}

onMounted(async () => {
  timer = window.setInterval(refreshSafe, 10_000)
  const ok = await refreshSafe()
  ready.value = true
  if (!ok) ui.pushToast('error', t('common.loadFailed'))
})
onUnmounted(() => { if (timer) clearInterval(timer) })
</script>

<template>
  <div class="page">
    <div class="queen-wrap">
      <header class="q-head">
        <span class="q-hex"><HmIcon name="queen" :size="24" /></span>
        <h1>{{ t('queen.title') }}</h1>
      </header>

      <div class="tabs" role="tablist" :aria-label="t('queen.tabs.label')">
        <button v-for="k in TABS" :id="`queen-tab-${k}`" :key="k" type="button" role="tab" class="tab"
                :data-test="`tab-${k}`" :aria-selected="tab === k" aria-controls="queen-panel"
                :tabindex="tab === k ? 0 : -1" @click="selectTab(k)" @keydown="onTabKey">
          {{ t(`queen.tabs.${k}`) }}
          <span v-if="ready && tabCount[k] !== null" class="tab-n">{{ tabCount[k]!.toLocaleString(locale) }}</span>
        </button>
      </div>

      <div id="queen-panel" ref="panel" role="tabpanel" tabindex="-1" :aria-labelledby="`queen-tab-${tab}`">
        <template v-if="tab === 'proposals'">
          <LoadFailed v-if="ready && store.pendingFailed" :busy="retrying" @retry="retryLoad" />
          <template v-if="store.pending.length">
            <div class="prop-bar">
              <p class="prop-count">
                {{ hiddenCount ? t('queen.shown', { shown: visible.length, total: store.pending.length })
                  : t('queen.waiting', { count: store.pending.length }, store.pending.length) }}
              </p>
              <button v-if="!confirmingAcceptAll" ref="armBtn" type="button" data-test="accept-all" class="btn accept-all"
                      :disabled="acceptAllBusy" @click="armAcceptAll">
                {{ t('queen.acceptAll', { count: store.pending.length }) }}
              </button>
              <!-- Invariant: the confirm button must never occupy the spot the arm button just
                   vacated, or the second click of a double-click commits everything irreversibly.
                   The arm button is right-aligned (margin-left:auto), so this wrapper is too, and
                   Cancel is its LAST child -- Cancel is what lands under the pointer, at least as
                   wide as the arm button was. Where both do not fit on one line, wrap-reverse keeps
                   Cancel on the upper line, which is where the arm button was. Do not reorder
                   these two buttons, and do not drop the wrapper: giving both buttons
                   margin-left:auto instead splits the free space between them and puts Confirm
                   back on the right edge. Pinned by queenRoute.spec.ts and queen.spec.ts (e2e). -->
              <div v-else ref="pair" class="accept-all-pair">
                <button type="button" data-test="accept-all-confirm" class="btn primary" :disabled="acceptAllBusy"
                        @click="acceptAll">
                  {{ t('queen.acceptAllConfirm', { count: store.pending.length }) }}
                </button>
                <button ref="cancelBtn" type="button" data-test="accept-all-cancel" class="btn" :disabled="acceptAllBusy"
                        :style="{ minWidth: armWidth + 'px' }" @click="confirmingAcceptAll = false">
                  {{ t('queen.acceptAllCancel') }}
                </button>
              </div>
            </div>
            <p v-if="confirmingAcceptAll && hiddenCount" class="accept-all-hint" role="status">
              {{ t('queen.acceptAllHint', { count: hiddenCount }, hiddenCount) }}
            </p>
            <!-- A held Enter key would decide one proposal after the other. -->
            <ul class="card prop-list" @keydown.enter="e => { if (e.repeat) e.preventDefault() }">
              <ProposalCard v-for="p in visible" :key="p.id" :proposal="p"
                            :busy="acceptAllBusy || deciding.has(p.id)" @decide="ok => decide(p.id, ok)" />
            </ul>
            <button v-if="hiddenCount" type="button" data-test="show-more" class="btn show-more" @click="limit += PAGE">
              {{ t('queen.showMore', { count: Math.min(PAGE, hiddenCount) }) }}
            </button>
          </template>
          <p v-else-if="!ready" class="card state" role="status">{{ t('common.loading') }}</p>
          <div v-else-if="!store.pendingFailed" class="card state">
            <strong>{{ t('queen.noProposals') }}</strong>
            <span>{{ t('queen.noProposalsSub') }}</span>
          </div>
        </template>

        <template v-else-if="tab === 'ingest'">
          <LoadFailed v-if="store.ingestFailed" :busy="retrying" @retry="retryLoad" />
          <IngestPanel v-if="store.ingestQueue" :queue="store.ingestQueue" @retry="onRetry" />
          <p v-else-if="!store.ingestFailed" class="card state" role="status">{{ t('common.loading') }}</p>
        </template>

        <template v-else-if="tab === 'runs'">
          <LoadFailed v-if="store.runsFailed" :busy="retrying" @retry="retryLoad" />
          <div v-if="store.unavailable" class="notice">{{ t('queen.unavailable') }}</div>
          <template v-else-if="store.runs.length">
            <p v-if="store.costAvailable" class="runs-cost">{{ t('queen.runsCost', { cost: fmtCost(sumCost, locale) }) }}</p>
            <div class="card qtable">
              <div class="qrow qhead">
                <span>{{ t('queen.agent') }}</span><span>{{ t('queen.status') }}</span><span>{{ t('queen.started') }}</span>
                <span>{{ t('queen.trigger') }}</span><span>{{ t('queen.duration') }}</span><span>{{ t('queen.cost') }}</span>
              </div>
              <button v-for="r in store.runs" :key="r.id" type="button" class="qrow qrow-btn" @click="openRun(r.id, $event)">
                <span class="q-agent">{{ r.agent }}</span>
                <span><span class="qstatus" :style="statusStyle(r.status)">{{ statusLabel(r.status) }}</span></span>
                <span class="q-time">{{ fmtDateTime(r.startedAt, locale) }}</span>
                <span>{{ r.trigger ?? '—' }}</span>
                <span>{{ fmtDuration(r.durationMs, locale) }}</span>
                <span>{{ fmtCost(r.costMicros, locale) }}<template v-if="(r.llmCalls ?? 0) > 0"> · {{ t('queen.llmCalls', { n: r.llmCalls }, r.llmCalls!) }}</template></span>
              </button>
            </div>
          </template>
          <p v-else-if="!store.runsFailed" class="card state">{{ ready ? t('queen.noRuns') : t('common.loading') }}</p>
        </template>

        <template v-else>
          <LoadFailed v-if="archivistFailed" :busy="retrying" @retry="retryLoad" />
          <ul v-if="store.archivistLog.length" class="card alog">
            <li v-for="(e, i) in store.archivistLog" :key="i" class="alog-row">
              <div class="alog-head">
                <span :class="['alog-badge', { filed: e.op_type === 'reclassify_cell' }]">
                  {{ e.op_type === 'reclassify_cell' ? t('queen.filed') : t('queen.skipped') }}
                </span>
                <RouterLink :to="{ name: 'search', query: { cell: e.cell_id } }" class="alog-cell">
                  <template v-if="e.op_type === 'reclassify_cell'">
                    {{ [e.old_realm, e.old_topic].filter(Boolean).join('/') || '—' }} →
                    {{ [e.new_realm, e.new_topic].filter(Boolean).join('/') || '—' }}
                  </template>
                  <template v-else>{{ e.cell_id.slice(0, 8) }}</template>
                </RouterLink>
                <span v-if="e.new_signal" class="alog-badge">{{ e.new_signal }}</span>
                <span class="alog-time">{{ fmtDateTime(e.at, locale) }}</span>
              </div>
              <p v-if="e.reason" class="alog-reason">{{ e.reason }}</p>
            </li>
          </ul>
          <p v-else-if="!archivistFailed" class="card state">{{ ready ? t('queen.archivistEmpty') : t('common.loading') }}</p>
        </template>
      </div>
    </div>

    <DialogShell v-if="detailOpen" :title="t('queen.run', { id: detailRun?.id ?? '' })" :width="520" @close="closeDetail">
      <div class="q-detail">
        <span v-if="detailRun" class="qstatus" :style="statusStyle(String(detailRun.status ?? ''))">{{ statusLabel(String(detailRun.status ?? '')) }}</span>
        <p v-if="detailRun?.summary" class="q-summary">{{ detailRun.summary }}</p>
        <p v-if="detailRun?.error" class="q-err">{{ detailRun.error }}</p>
        <h3>{{ t('queen.events') }}</h3>
        <ul v-if="store.selectedRun?.events.length" class="q-events">
          <li v-for="(e, i) in store.selectedRun.events" :key="i">
            <span class="q-time">{{ fmtDateTime((e as any).at ?? null, locale) }}</span>
            <span>{{ e.type }}</span>
          </li>
        </ul>
        <p v-else class="q-summary">{{ t('queen.noEvents') }}</p>
      </div>
    </DialogShell>
  </div>
</template>

<style scoped>
.page { overflow-y:auto; height:100%; position:relative; }
.queen-wrap { padding:32px 40px 56px; max-width:1100px; margin:0 auto; }
.q-head { display:flex; align-items:center; gap:12px; }
.q-head h1 { margin:0; font-family:var(--font-display); font-size:var(--fs-h1); line-height:1.2; font-weight:600; letter-spacing:-.02em; color:var(--text-0); }
.q-hex { width:44px; height:44px; display:grid; place-items:center; border-radius:12px; background:var(--honey-dim); color:var(--honey-text); flex:none; }

.tabs { display:flex; gap:4px; margin:20px 0 24px; border-bottom:1px solid var(--line-2); overflow-x:auto; scrollbar-width:none; }
.tabs::-webkit-scrollbar { display:none; }
.tab { flex:none; display:inline-flex; align-items:center; gap:8px; min-height:44px; padding:0 14px; background:none; border:none;
  border-bottom:2px solid transparent; color:var(--text-1); font-size:var(--fs-body); font-weight:500; white-space:nowrap; cursor:pointer; }
.tab:hover { color:var(--text-0); }
.tab[aria-selected="true"] { color:var(--text-0); border-bottom-color:var(--honey); }
.tab:focus-visible { outline:2px solid var(--honey); outline-offset:-3px; border-radius:8px; }
.tab-n { min-width:22px; padding:0 6px; border-radius:20px; background:var(--bg-2); border:1px solid var(--line-2); color:var(--text-1); font-size:var(--fs-label);
  line-height:18px; text-align:center; font-variant-numeric:tabular-nums; }
.tab[aria-selected="true"] .tab-n { background:var(--honey-dim); border-color:var(--line-honey); color:var(--honey-text); }

.card { background:var(--bg-2); border:1px solid var(--line); border-radius:var(--radius); box-shadow:var(--shadow-1); }
.notice { margin-bottom:16px; padding:16px 20px; border-radius:var(--radius); background:var(--bg-2); border:1px solid var(--line); color:var(--text-1); }
.state { display:flex; flex-direction:column; gap:4px; margin:0; padding:32px 20px; text-align:center; color:var(--text-2); font-size:var(--fs-small); }
.state strong { font-size:var(--fs-body); color:var(--text-0); font-weight:600; }

.btn { min-height:40px; padding:0 16px; border-radius:10px; font-size:var(--fs-small); font-weight:600; background:var(--bg-2);
  color:var(--text-0); border:1px solid var(--line-2); cursor:pointer; transition:background .14s; }
.btn:hover:not(:disabled) { background:var(--bg-3); }
.btn.primary { background:var(--honey); color:#1a1206; border-color:transparent; }
.btn.primary:hover:not(:disabled) { background:var(--honey-bright); }
.btn:focus-visible { outline:2px solid var(--honey); outline-offset:2px; }
.btn:disabled { opacity:.55; cursor:not-allowed; }

/* flex-start: when the pair wraps to two lines, Cancel has to stay at the height of the arm button. */
#queen-panel { outline:none; }
.prop-bar { display:flex; align-items:flex-start; gap:12px; margin-bottom:12px; }
.prop-count { margin:0; padding:10px 0; color:var(--text-1); font-size:var(--fs-small); line-height:20px; }
.accept-all { flex:none; margin-left:auto; }
.accept-all-pair { margin-left:auto; display:flex; flex-wrap:wrap-reverse; justify-content:flex-end; gap:8px; }
.accept-all-hint { margin:0 0 12px; text-align:right; color:var(--text-1); font-size:var(--fs-small); }
.prop-list { list-style:none; margin:0; padding:0; }
.show-more { display:block; margin:16px auto 0; }

.runs-cost { margin:0 0 12px; color:var(--text-1); font-size:var(--fs-small); }
.qtable { overflow:hidden; }
.qrow { display:grid; grid-template-columns:1.4fr .8fr 1.3fr .8fr .7fr 1.5fr; align-items:center; gap:12px; width:100%; padding:12px 20px;
  font-size:var(--fs-small); text-align:left; color:var(--text-1); }
.qhead { font-size:var(--fs-label); font-weight:500; color:var(--text-2); }
.qrow-btn { min-height:52px; background:none; border:none; border-top:1px solid var(--line); cursor:pointer; }
.qrow-btn:hover { background:var(--bg-3); }
.qrow-btn:focus-visible { outline:2px solid var(--honey); outline-offset:-2px; }
.q-agent { font-weight:500; font-size:var(--fs-body); color:var(--text-0); overflow-wrap:anywhere; }
.qstatus { display:inline-block; font-size:var(--fs-label); padding:2px 8px; border-radius:6px; border:1px solid; font-weight:500; }

.alog { list-style:none; margin:0; padding:0; }
.alog-row { padding:12px 20px; border-top:1px solid var(--line); }
.alog-row:first-child { border-top:none; }
.alog-head { display:flex; align-items:center; flex-wrap:wrap; gap:4px 12px; }
.alog-badge { font-size:var(--fs-label); padding:2px 8px; border-radius:6px; font-weight:500; background:var(--bg-3); color:var(--text-1); }
.alog-badge.filed { background:var(--honey-dim); color:var(--honey-text); }
.alog-cell { display:inline-flex; align-items:center; color:var(--text-0); font-weight:500; text-decoration:none; overflow-wrap:anywhere; }
.alog-cell:hover { text-decoration:underline; text-underline-offset:3px; }
.alog-cell:focus-visible { outline:2px solid var(--honey); outline-offset:2px; }
.alog-time { margin-left:auto; font-size:var(--fs-small); color:var(--text-2); }
.alog-reason { margin:4px 0 0; font-size:var(--fs-small); color:var(--text-1); overflow-wrap:anywhere; }

.q-summary, .q-err { margin:12px 0 0; font-size:var(--fs-body); color:var(--text-1); overflow-wrap:anywhere; }
.q-err { color:var(--danger-text); }
.q-detail h3 { margin:20px 0 8px; font-size:var(--fs-small); font-weight:600; color:var(--text-0); }
.q-events { list-style:none; margin:0; padding:0; display:flex; flex-direction:column; gap:8px; font-size:var(--fs-small); color:var(--text-1); }
.q-events li { display:flex; flex-wrap:wrap; gap:0 12px; }
.q-events .q-time { color:var(--text-2); }

@media (max-width: 959px) { .queen-wrap { padding:20px 16px 32px; } }
@media (max-width: 699px) {
  .q-head { gap:10px; }
  .q-hex { width:36px; height:36px; border-radius:10px; }
  .q-head h1 { font-size:var(--fs-h2); }
  .tabs { margin:12px -16px 16px; padding:0 8px; }
  .tab { padding:0 10px; }
  .qhead { display:none; }
  .qrow-btn { display:flex; flex-wrap:wrap; gap:4px 16px; padding:12px 16px; }
  .qhead + .qrow-btn { border-top:none; }
  .q-agent { flex:1 1 60%; }
  .alog-row { padding:12px 16px; }
  .alog-time { margin-left:0; }
}
@media (pointer:coarse) {
  .btn { min-height:var(--tap); }
  .alog-cell { min-height:var(--tap); }
}
</style>
