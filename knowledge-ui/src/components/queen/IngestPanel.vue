<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { IngestQueue } from '../../api/types'
import { fmtAge, fmtDateTime } from '../../composables/queenFormat'

const props = defineProps<{ queue: IngestQueue }>()
const emit = defineEmits<{ retry: [sha256: string] }>()
const { t, locale } = useI18n()

const nothing = computed(() =>
  !props.queue.failedFiles.length && !props.queue.degradedBatches.length && !props.queue.stalledRows.length)
// Row counts per ledger state. countsByState() has no WHERE clause, so `done` grows
// monotonically and reads 5000 after a bulk run — this is an all-time census of the ledger,
// NOT a queue depth, and the label says so. Sorted descending so the biggest group leads.
const stateCounts = computed(() => Object.entries(props.queue.stateCounts ?? {}).sort((a, b) => b[1] - a[1]))
</script>

<template>
  <section class="q-ingest">
    <div v-if="queue.unavailable" class="notice">{{ t('queen.ingest.unavailable') }}</div>
    <template v-else>
      <div v-if="nothing" class="card none">
        <strong>{{ t('queen.ingest.none') }}</strong>
        <span>{{ t('queen.ingest.noneSub') }}</span>
      </div>

      <template v-if="queue.failedFiles.length">
        <h2 class="group">{{ t('queen.ingest.failedFiles') }}</h2>
        <ul class="card rows">
          <li v-for="f in queue.failedFiles" :key="f.sha256" class="ingest-row">
            <div class="ingest-main">
              <div class="ingest-file">{{ f.filename }}</div>
              <div v-if="f.lastError" class="ingest-err">{{ f.lastError }}</div>
              <div class="ingest-meta"><span>{{ t('queen.ingest.attempts', { n: f.attempts }, f.attempts) }}</span></div>
            </div>
            <button type="button" class="ingest-retry" @click="emit('retry', f.sha256)">{{ t('queen.ingest.retry') }}</button>
          </li>
        </ul>
      </template>

      <template v-if="queue.stalledRows.length">
        <h2 class="group">{{ t('queen.ingest.stalledRows') }}</h2>
        <ul class="card rows">
          <li v-for="s in queue.stalledRows" :key="s.sha256" class="ingest-row">
            <div class="ingest-main">
              <div class="ingest-file">{{ s.filename }}</div>
              <div class="ingest-meta"><span>{{ s.state }}</span><span>{{ fmtAge(s.ageSeconds, locale) }}</span></div>
            </div>
            <button type="button" class="ingest-retry" @click="emit('retry', s.sha256)">{{ t('queen.ingest.retry') }}</button>
          </li>
        </ul>
      </template>

      <template v-if="queue.degradedBatches.length">
        <h2 class="group">{{ t('queen.ingest.degradedBatches') }}</h2>
        <ul class="card rows">
          <li v-for="b in queue.degradedBatches" :key="b.sha256" class="ingest-row">
            <div class="ingest-main">
              <div class="ingest-file">{{ b.filename }}</div>
              <div class="ingest-meta">
                <span>{{ t('queen.ingest.degraded', { n: b.degradedPages, total: b.totalPages }) }}</span>
                <span :title="t('queen.ingest.blankPages')">{{ b.blankPages ?? '—' }} {{ t('queen.ingest.blankPagesShort') }}</span>
                <span>{{ fmtDateTime(b.updatedAt, locale) }}</span>
              </div>
            </div>
            <button type="button" class="ingest-retry" @click="emit('retry', b.sha256)">{{ t('queen.ingest.retry') }}</button>
          </li>
        </ul>
      </template>

      <div class="ledger">
        <p v-if="stateCounts.length" class="ingest-states">
          <span>{{ t('queen.ingest.stateCounts') }}</span>
          <span v-for="[state, count] in stateCounts" :key="state" class="ingest-state-chip">{{ state }}: {{ count.toLocaleString(locale) }}</span>
        </p>
        <p>
          {{ t('queen.ingest.reconciliation', {
            orphans: queue.reconciliation.orphansRestaged,
            missing: queue.reconciliation.rowsWithoutFile,
            misplaced: queue.reconciliation.misplacedFailed,
          }) }}
        </p>
      </div>
    </template>
  </section>
</template>

<style scoped>
.card { background:var(--bg-2); border:1px solid var(--line); border-radius:var(--radius); box-shadow:var(--shadow-1); }
.notice { padding:16px 20px; border-radius:var(--radius); background:var(--bg-2); border:1px solid var(--line); color:var(--text-1); }
.none { display:flex; flex-direction:column; gap:4px; padding:32px 20px; text-align:center; color:var(--text-2); font-size:var(--fs-small); }
.none strong { font-size:var(--fs-body); color:var(--text-0); font-weight:600; }
.group { margin:24px 0 8px; font-size:var(--fs-body); font-weight:600; line-height:1.4; color:var(--text-0); }
.group:first-child { margin-top:0; }
.rows { list-style:none; margin:0; padding:0; }
.ingest-row { display:flex; align-items:center; gap:24px; padding:16px 20px; border-top:1px solid var(--line); }
.ingest-row:first-child { border-top:none; }
.ingest-main { flex:1; min-width:0; }
.ingest-file { font-weight:500; color:var(--text-0); overflow-wrap:anywhere; }
.ingest-err { margin-top:4px; font-size:var(--fs-small); color:var(--danger-text); overflow-wrap:anywhere; }
.ingest-meta { display:flex; flex-wrap:wrap; gap:2px 16px; margin-top:4px; font-size:var(--fs-small); color:var(--text-2); }
.ingest-retry { flex:none; min-height:36px; padding:0 14px; border-radius:10px; font-size:var(--fs-small); font-weight:600;
  background:none; color:var(--text-0); border:1px solid var(--line-2); cursor:pointer; }
.ingest-retry:hover { background:var(--bg-3); }
.ingest-retry:focus-visible { outline:2px solid var(--honey); outline-offset:2px; }
.ledger { margin-top:24px; font-size:var(--fs-small); color:var(--text-2); }
.ledger p { margin:0 0 8px; }
.ingest-states { display:flex; flex-wrap:wrap; align-items:center; gap:8px; }
.ingest-state-chip { background:var(--bg-3); color:var(--text-1); border:1px solid var(--line); border-radius:6px; padding:2px 8px;
  font-family:var(--font-mono); font-size:var(--fs-label); }
@media (max-width: 699px) {
  .ingest-row { flex-direction:column; align-items:stretch; gap:12px; padding:16px; }
}
@media (pointer:coarse) { .ingest-retry { min-height:var(--tap); } }
</style>
