<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useCanvasStore } from '../stores/canvas'
import { useCellStore } from '../stores/cell'
import { useReaderStore } from '../stores/reader'
import { useLayout } from '../composables/useLayout'
import { cellsOnDay, dayOf, dayToIso, formatDay, monthMarks, sortByValidFrom, today } from '../composables/timeline'
import { realmColorFor } from '../composables/realmMeta'
import LoadError from '../components/shell/LoadError.vue'

const LIST_LIMIT = 20

const { t, n, locale } = useI18n()
const canvas = useCanvasStore()
const cellStore = useCellStore()
const { isMobile } = useLayout()

const now = today()
const day = ref(now)

const sorted = computed(() => sortByValidFrom(canvas.cells))
const range = computed(() => {
  let min = now
  let max = now
  for (const c of canvas.cells) {
    const d = dayOf(c.valid_from) ?? dayOf(c.created_at)
    if (d === null) continue
    min = Math.min(min, d)
    max = Math.max(max, d)
  }
  return { min, max }
})
const known = computed(() => cellsOnDay(sorted.value, day.value))
const visible = computed(() => known.value.slice(-LIST_LIMIT).reverse())

// The stream delivers only the most recently created cells. Say so, or the count
// would pass for the size of the whole archive.
const total = computed(() => canvas.realms.reduce((sum, r) => sum + r.cell_count, 0))
const partial = computed(() => !canvas.loading && total.value > canvas.cells.length)

const position = (d: number) => (d - range.value.min) / Math.max(1, range.value.max - range.value.min)
const marks = computed(() => {
  const { days, yearly } = monthMarks(range.value.min, range.value.max, isMobile.value ? 5 : 12)
  return days.map(d => ({
    day: d,
    at: position(d),
    label: formatDay(d, locale.value, yearly ? { year: 'numeric' } : { month: 'short', year: '2-digit' }),
  }))
})
const longDate = computed(() => formatDay(day.value, locale.value, { day: 'numeric', month: 'long', year: 'numeric' }))

function setDay(value: number) {
  day.value = Math.min(range.value.max, Math.max(range.value.min, value))
}
// A date field reports half-typed years ("0202-04-01"), so while the field is in use only
// days in range count and its text stays untouched. Leaving it settles on the shown day.
const field = ref(dayToIso(day.value))
watch(day, d => { field.value = dayToIso(d) })
function onDateInput(e: Event) {
  field.value = (e.target as HTMLInputElement).value
  const picked = dayOf(field.value)
  if (picked !== null && picked >= range.value.min && picked <= range.value.max) day.value = picked
}
function onDateDone(e: Event) {
  const input = e.target as HTMLInputElement
  const picked = dayOf(input.value)
  if (picked !== null) setDay(picked)
  input.value = field.value = dayToIso(day.value)
}
function cellDate(iso: string | null): string {
  const d = dayOf(iso)
  return d === null ? t('timemachine.noDate') : formatDay(d, locale.value, { dateStyle: 'medium' })
}

// Load the cell into the store and open the fullscreen reader on the overview tab —
// the visible payoff of a card click (same reader as Hive's cell open). Reader.vue only
// writes deep-link params on scans/search (Task 8 allowlist), so no ?cell= here.
function openCell(id: string) {
  void cellStore.load(id)
  useReaderStore().openReader(id, 'info')
}

// The store keeps the failure in loadError, which the template shows.
function load() { canvas.loadTopLevel().catch(() => {}) }
onMounted(() => { if (canvas.cells.length === 0) load() })
</script>

<template>
  <div class="page">
    <LoadError v-if="canvas.loadError" @retry="load" />
    <div v-else-if="!sorted.length" class="tm-empty">
      {{ canvas.loaded && !canvas.loading ? t('timemachine.empty') : t('common.loading') }}
    </div>
    <div v-else class="tm-wrap">
      <h1>{{ t('timemachine.title', { date: longDate }) }}</h1>
      <p class="tm-lead">{{ t('timemachine.lead') }}</p>

      <section class="tm-control">
        <div class="tm-bar">
          <label class="tm-date">
            <span>{{ t('timemachine.day') }}</span>
            <input type="date" data-test="tm-date" required :value="field"
                   :min="dayToIso(range.min)" :max="dayToIso(range.max)" 
                   @input="onDateInput" @change="onDateInput" @blur="onDateDone" @keydown.enter="onDateDone" />
          </label>
          <button v-if="day !== now" class="tm-today" data-test="tm-today" @click="setDay(now)">{{ t('timemachine.today') }}</button>
          <div class="tm-count" data-test="tm-count">{{ t('timemachine.count', { n: n(known.length) }, known.length) }}</div>
        </div>
        <div v-if="range.max > range.min" class="tm-slider">
          <input class="tm-range" type="range" step="1" :min="range.min" :max="range.max" :value="day"
                 :style="{ '--at': position(day) }" :aria-label="t('timemachine.day')" :aria-valuetext="longDate"
                 @input="setDay(Number(($event.target as HTMLInputElement).value))" />
          <div class="tm-marks" aria-hidden="true">
            <span v-for="m in marks" :key="m.day" class="tm-mark" :style="{ '--at': m.at }">{{ m.label }}</span>
          </div>
        </div>
        <p v-if="partial" class="tm-note" data-test="tm-partial">
          {{ t('timemachine.partial', { loaded: n(canvas.cells.length), total: n(total) }) }}
        </p>
      </section>

      <template v-if="visible.length">
        <h2>{{ known.length > LIST_LIMIT ? t('timemachine.latestOf', { shown: LIST_LIMIT }) : t('timemachine.latest') }}</h2>
        <ul class="tm-list">
          <li v-for="c in visible" :key="c.id">
            <button class="tm-card" data-test="tm-card" @click="openCell(c.id)">
              <span class="tm-meta">
                <span class="tm-dot" :style="{ background: realmColorFor(c.realm) }" />
                <span class="tm-realm">{{ c.realm ?? t('timemachine.noRealm') }}</span>
                <span class="tm-when">{{ cellDate(c.valid_from) }}</span>
              </span>
              <!-- the title is only the summary cut at 80 characters: show one of them -->
              <span class="tm-text">{{ c.summary?.trim() || c.title }}</span>
            </button>
          </li>
        </ul>
      </template>
      <p v-else class="tm-none">{{ t('timemachine.none') }}</p>
    </div>
  </div>
</template>

<style scoped>
.page { height:100%; overflow-y:auto; }
.tm-wrap { max-width:900px; margin:0 auto; padding:32px 24px 48px; }
h1 { margin:0; font-family:var(--font-display); font-size:var(--fs-h1); font-weight:600; line-height:1.2; letter-spacing:-.02em; }
.tm-lead { margin:8px 0 24px; color:var(--text-1); }
h2 { margin:28px 0 8px; font-size:var(--fs-small); font-weight:600; color:var(--text-2); }

.tm-control { padding:16px; background:var(--bg-2); border:1px solid var(--line); border-radius:var(--radius); }
.tm-bar { display:flex; flex-wrap:wrap; align-items:center; gap:8px 12px; }
.tm-date { display:flex; align-items:center; gap:10px; font-size:var(--fs-small); color:var(--text-1); }
.tm-date input { min-height:38px; padding:0 10px; border-radius:var(--radius-sm); border:1px solid var(--line-2);
  background:var(--bg-3); color:var(--text-0); font:inherit; }
.tm-today { min-height:38px; padding:0 14px; border-radius:var(--radius-sm); border:1px solid var(--line-honey);
  background:var(--honey-dim); color:var(--honey-text); font-size:var(--fs-small); font-weight:600; cursor:pointer; }
.tm-count { margin-left:auto; font-size:var(--fs-body); font-weight:600; font-variant-numeric:tabular-nums; }

/* 44px high for the finger; the visible track is drawn 6px thick inside. */
.tm-slider { --thumb:24px; margin-top:8px; }
.tm-range { -webkit-appearance:none; appearance:none; display:block; width:100%; height:44px; margin:0; background:none; cursor:pointer;
  --fill:calc(var(--thumb) / 2 + (100% - var(--thumb)) * var(--at)); }
.tm-range::-webkit-slider-runnable-track { height:6px; border-radius:3px;
  background:linear-gradient(90deg, var(--honey) var(--fill), var(--line-2) var(--fill)); }
.tm-range::-moz-range-track { height:6px; border-radius:3px;
  background:linear-gradient(90deg, var(--honey) var(--fill), var(--line-2) var(--fill)); }
.tm-range::-webkit-slider-thumb { -webkit-appearance:none; appearance:none; width:24px; height:24px; margin-top:-9px;
  border-radius:50%; border:3px solid var(--bg-2); background:var(--honey); box-shadow:0 0 0 1px var(--honey); }
.tm-range::-moz-range-thumb { width:24px; height:24px; box-sizing:border-box; border-radius:50%;
  border:3px solid var(--bg-2); background:var(--honey); box-shadow:0 0 0 1px var(--honey); }
.tm-marks { position:relative; height:24px; margin:-6px calc(var(--thumb) / 2) 0; font-size:var(--fs-label); color:var(--text-2); }
.tm-mark { position:absolute; left:calc(100% * var(--at)); transform:translateX(-50%); padding-top:8px; line-height:1.3; white-space:nowrap; }
.tm-mark::before { content:''; position:absolute; top:0; left:50%; width:1px; height:5px; background:var(--text-3); }
.tm-note { margin:14px 0 0; padding-top:12px; border-top:1px solid var(--line); font-size:var(--fs-small); color:var(--text-1); }

.tm-list { list-style:none; margin:0; padding:0; background:var(--bg-2); border:1px solid var(--line); border-radius:var(--radius); overflow:hidden; }
.tm-list li + li { border-top:1px solid var(--line); }
.tm-card { display:block; width:100%; padding:12px 16px; border:none; background:none; color:inherit; text-align:left; cursor:pointer; }
@media (hover:hover) { .tm-card:hover { background:var(--bg-3); } }
.tm-meta { display:flex; align-items:center; gap:8px; margin-bottom:2px; font-size:var(--fs-small); color:var(--text-2); }
.tm-dot { flex:none; width:8px; height:8px; border-radius:50%; }
.tm-realm { min-width:0; color:var(--text-1); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.tm-when { flex:none; margin-left:auto; font-variant-numeric:tabular-nums; }
.tm-text { display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; font-size:var(--fs-body); overflow-wrap:anywhere; }
.tm-none { margin:28px 0; color:var(--text-1); }
.tm-empty { display:grid; place-items:center; height:100%; padding:24px; color:var(--text-1); }

button:focus-visible, input:focus-visible { outline:2px solid var(--honey); outline-offset:2px; }
.tm-card:focus-visible { outline-offset:-2px; }
@media (max-width: 959px) {
  .tm-wrap { padding:20px 16px 32px; }
  /* Title and count keep their lines for every date, or the slider would move under the finger. */
  h1 { font-size:min(var(--fs-h2), 5vw); }
  .tm-count { flex-basis:100%; margin-left:0; }
  .tm-lead { margin:4px 0 16px; font-size:var(--fs-small); }
}
@media (pointer:coarse) { .tm-date input, .tm-today { min-height:var(--tap); } }
</style>
