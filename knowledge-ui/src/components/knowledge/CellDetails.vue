<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { useCellStore } from '../../stores/cell'
import { formatDay } from '../../composables/cellText'
import { useSignalLabel } from '../../composables/useSignalLabel'
import SignalBars from './SignalBars.vue'
import HmIcon from '../shell/HmIcon.vue'

// What is known about the current cell, beside (inspector) or below (phone) its text.
const cellStore = useCellStore()
const router = useRouter()
const { t, locale } = useI18n()
const signalLabel = useSignalLabel()

const cell = computed(() => cellStore.current?.cell ?? null)
const scores = computed(() => cellStore.selectedScores as unknown as Record<string, number> | null)

/** Three different facts: not loaded (undefined), the archive has no date (null), a date. */
function day(value: string | null | undefined, none: string): string {
  if (value === null) return none
  return formatDay(value, locale.value) ?? '—'
}

const rows = computed(() => {
  const c = cell.value
  if (!c) return []
  return [
    ['realm', t('inspector.realm'), c.realm ?? t('knowledge.noRealm')],
    ['type', t('inspector.type'), signalLabel(c.signal)],
    ['importance', t('inspector.importance'), c.importance ? t('inspector.importanceOf', { n: c.importance }) : '—'],
    ['added', t('inspector.added'), day(c.created_at, t('inspector.unknown'))],
    ['from', t('inspector.validFrom'), day(c.valid_from, t('inspector.unknown'))],
    ['until', t('inspector.validUntil'), day(c.valid_until, t('inspector.unlimited'))],
  ]
})

async function showGraph() {
  // Leaving the search route clears the selection; here it is the point to keep it.
  cellStore.preserveOnce = true
  const failure = await router.push({ name: 'graph' })
  if (failure) cellStore.preserveOnce = false // stayed here to keep a draft
}
</script>

<template>
  <div v-if="cell" class="cd">
    <dl class="cd-grid">
      <div v-for="[key, label, value] in rows" :key="key" :data-test="`detail-${key}`">
        <dt>{{ label }}</dt><dd>{{ value }}</dd>
      </div>
    </dl>
    <details v-if="scores" class="cd-why" data-test="why-hit">
      <summary>{{ t('inspector.whyHit') }}<HmIcon name="chevdown" :size="16" /></summary>
      <div data-test="signal-bars"><SignalBars :scores="scores" /></div>
    </details>
    <button type="button" class="cd-btn" data-test="show-graph" @click="showGraph">
      <HmIcon name="graph" :size="18" /> {{ t('inspector.showGraph') }}
    </button>
  </div>
</template>

<style scoped>
.cd { display:flex; flex-direction:column; gap:20px; }
.cd-grid { display:grid; grid-template-columns:repeat(auto-fill, minmax(116px, 1fr)); gap:16px; margin:0; }
.cd-grid dt { font-size:var(--fs-label); color:var(--text-2); }
.cd-grid dd { margin:2px 0 0; font-size:var(--fs-body); color:var(--text-0); overflow-wrap:anywhere; }
.cd-why { border-block:1px solid var(--line); }
.cd-why summary { display:flex; align-items:center; justify-content:space-between; min-height:44px; cursor:pointer;
  list-style:none; font-size:var(--fs-small); font-weight:500; color:var(--text-0); }
.cd-why summary::-webkit-details-marker { display:none; }
.cd-why summary:focus-visible { outline:2px solid var(--honey); outline-offset:2px; border-radius:6px; }
.cd-why[open] summary svg { transform:rotate(180deg); }
.cd-why > div { padding:4px 0 16px; }
.cd-btn { display:inline-flex; align-items:center; justify-content:center; gap:8px; min-height:40px; padding:8px 16px;
  border-radius:var(--radius-sm); border:1px solid var(--line-2); background:var(--bg-3); color:var(--text-0);
  font-size:var(--fs-small); font-weight:500; cursor:pointer; }
.cd-btn:hover { border-color:currentColor; }
.cd-btn:focus-visible { outline:2px solid var(--honey); outline-offset:2px; }
@media (pointer:coarse) { .cd-btn { min-height:var(--tap); } }
</style>
