<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useMediaQuery } from '@vueuse/core'
import { useI18n } from 'vue-i18n'
import { titleOrName } from '../../api/cellLabel'
import { hiveColor } from '../../graph/hive/tones'
import { useCanvasStore } from '../../stores/canvas'
import { useCellStore } from '../../stores/cell'
import { useHiveGraphStore } from '../../stores/hiveGraph'
import HmIcon from '../shell/HmIcon.vue'

/** `folded`: something else needs the room of the hit list. The search itself stays. */
defineProps<{ folded?: boolean }>()
const emit = defineEmits<{ focus: [] }>()

const PAUSE_MS = 300

const hive = useHiveGraphStore()
const canvas = useCanvasStore()
const cell = useCellStore()
const { t } = useI18n()

const field = ref<HTMLInputElement | null>(null)
const text = ref(hive.query)
const failed = ref(false)
let timer: ReturnType<typeof setTimeout> | null = null
/** What was on screen at the last key press: a cell opened after it stays open. */
let typedAt = -1
/** The hit opened last. */
let opened = ''
const list = ref<HTMLElement | null>(null)
const touch = useMediaQuery('(pointer: coarse)')

const hits = computed(() => (hive.hits ?? []).map(id => {
  const found = hive.byId.get(id)
  return {
    id,
    title: found ? titleOrName(found) : t('graph.titleNotLoaded'),
    realm: found ? found.realm ?? t('knowledge.noRealm') : '',
    tone: hiveColor(found?.realm),
  }
}))
const message = computed(() => {
  if (failed.value) return t('graph.searchFailed')
  return hive.hits && !hive.hits.length ? t('graph.noHits') : ''
})

function cancel() {
  if (timer) clearTimeout(timer)
  timer = null
}
function onInput() {
  cancel()
  failed.value = false
  typedAt = cell.loadSeq
  if (text.value.trim()) timer = setTimeout(run, PAUSE_MS)
  else hive.clearSearch()
}
/** True when the hits on screen now belong to the text in the field. */
async function run(): Promise<boolean> {
  cancel()
  failed.value = false
  const wanted = text.value
  // Hits are lit in the overview, so an open cell makes room for them.
  if (typedAt === cell.loadSeq && (cell.currentId || cell.loading)) {
    hive.close()
  }
  try {
    await hive.search(wanted)
  } catch {
    failed.value = true
  }
  return !failed.value && wanted === text.value && !!hive.hits
}

async function openFirst(e: KeyboardEvent) {
  // A key held down opens the cell once, and not its full view after that.
  if (e.isComposing || e.repeat || !text.value.trim()) return
  const current = !timer && !hive.searching && !!hive.hits && hive.query === text.value
  if (!current) {
    const answer = run()
    const { loadSeq } = cell
    // A cell tapped meanwhile is the newer wish.
    if (!(await answer) || loadSeq !== cell.loadSeq) return
  }
  const first = hive.hits?.[0]
  if (first) open(first)
}
/** The query stays, so that closing the cell leads back to the lit hits. */
function open(id: string) {
  opened = id
  field.value?.blur()
  canvas.setHover(null)
  void hive.open(id)
}
function clear() {
  cancel()
  text.value = ''
  failed.value = false
  canvas.setHover(null)
  hive.clearSearch()
  field.value?.focus()
}
function onEscape(e: KeyboardEvent) {
  if (!text.value || e.isComposing) return
  e.stopPropagation()
  e.preventDefault()
  clear()
}

// Cleared from outside, by Escape on the page.
watch(() => hive.query, query => {
  if (query || !text.value) return
  cancel()
  text.value = ''
  failed.value = false
})

/** The cell is closed: back to the hit it was opened from, else to the field, if that opens no keyboard. */
function takeFocus() {
  const hit = list.value?.querySelector<HTMLElement>(`[data-id="${CSS.escape(opened)}"]`)
  if (hit) hit.focus()
  else if (!touch.value) field.value?.focus()
}
defineExpose({ takeFocus })

onBeforeUnmount(() => {
  cancel()
  hive.clearSearch()
})
</script>

<template>
  <div role="search" class="find" @keydown.esc="onEscape">
    <div :class="['field', { busy: hive.searching }]">
      <HmIcon name="search" :size="18" class="glass" />
      <input ref="field" v-model="text" type="search" enterkeyhint="search" autocomplete="off" spellcheck="false"
        data-test="hive-search" :placeholder="t('graph.search')" :aria-label="t('graph.search')"
        @input="onInput" @keydown.enter="openFirst" @focus="emit('focus')">
      <span class="count" role="status">{{ hits.length && !failed ? t('graph.hits', hits.length) : '' }}</span>
      <button v-if="text" type="button" class="clear" data-test="hive-search-clear" :aria-label="t('graph.clearSearch')" @click="clear">
        <HmIcon name="close" :size="18" />
      </button>
    </div>
    <p :class="['message', { on: message }]" role="status">{{ message }}</p>
    <ul v-if="hits.length && !folded" ref="list" class="hits" :aria-label="t('graph.results')">
      <li v-for="h in hits" :key="h.id">
        <button type="button" data-test="hive-hit" :data-id="h.id" @click="open(h.id)" @pointerenter="canvas.setHover(h.id)"
          @pointerleave="canvas.setHover(null)" @focus="canvas.setHover(h.id)" @blur="canvas.setHover(null)">
          <span class="edge"><span class="comb" :style="{ '--tone': h.tone }" /></span>
          <span class="txt"><span class="title">{{ h.title }}</span><span class="realm">{{ h.realm }}</span></span>
        </button>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.find { display:flex; flex-direction:column; gap:8px; min-height:0; }
.field { position:relative; flex:none; display:flex; align-items:center; height:48px; padding-left:18px; border-radius:999px;
  border:1px solid var(--ov-line); background:var(--ov-bg); box-shadow:var(--ov-shadow); color:var(--text-0);
  transition:border-color .18s, box-shadow .18s; }
.field:focus-within { border-color:var(--honey); box-shadow:var(--ov-glow); }
.glass { flex:none; color:var(--honey-text); }
.busy .glass { animation:seek 1s ease-in-out infinite alternate; }
@keyframes seek { to { opacity:.35; } }
input { flex:1; min-width:0; height:100%; padding:0 10px; border:none; outline:none; background:none; color:inherit;
  font:500 var(--fs-body)/1.2 var(--font-sans); appearance:none; }
input::-webkit-search-cancel-button { display:none; }
.count { flex:none; padding-right:18px; font-size:var(--fs-small); color:var(--text-1); font-variant-numeric:tabular-nums; }
.count:empty { display:none; }
.count:has(+ .clear) { padding-right:0; }
.clear { flex:none; width:46px; height:46px; display:grid; place-items:center; border:none; border-radius:50%; background:none;
  color:var(--text-1); cursor:pointer; }
@media (hover:hover) { .clear:hover { color:var(--text-0); } }
.clear:focus-visible { outline:2px solid var(--honey-text); outline-offset:-4px; }

.message { align-self:flex-start; margin:0; font-size:var(--fs-small); color:var(--text-0); }
.message.on { padding:9px 18px; border-radius:999px; border:1px solid var(--ov-line); background:var(--ov-bg); box-shadow:var(--ov-shadow); }
.message:not(.on) { position:absolute; }

.hits { flex:0 1 auto; min-height:0; max-height:min(62cqh, 440px); margin:0; padding:6px; list-style:none; overflow:hidden auto; overscroll-behavior:contain;
  scrollbar-width:thin; scrollbar-color:var(--line-2) transparent;
  border:1px solid var(--ov-line); border-radius:22px; background:var(--ov-bg); box-shadow:var(--ov-shadow); animation:drop .2s ease-out; }
@keyframes drop { from { opacity:0; transform:translateY(-6px); } }
.hits button { display:flex; align-items:center; gap:12px; width:100%; min-height:52px; padding:7px 12px; border:none; border-radius:15px;
  background:none; color:var(--text-0); text-align:left; cursor:pointer; transition:background .14s; }
@media (hover:hover) { .hits button:hover { background:var(--honey-dim); } }
.hits button:focus-visible { outline:2px solid var(--honey-text); outline-offset:-2px; }
/* Keeps the bone tones visible on the light surface. */
.edge { flex:none; filter:drop-shadow(0 0 .8px var(--text-1)); }
.comb { display:block; width:18px; height:20px; clip-path:polygon(50% 0,100% 25%,100% 75%,50% 100%,0 75%,0 25%);
  background:radial-gradient(circle at 50% 42%, color-mix(in srgb, var(--tone), #fff 45%), var(--tone) 48%, color-mix(in srgb, var(--tone), #3a1400 45%)); }
.txt { flex:1; min-width:0; display:grid; }
.title { font-weight:500; line-height:1.35; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.realm { font-size:var(--fs-small); color:var(--text-1); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }

/* Little room: a row of cards to swipe through, so that the lit hits stay in view. */
@container free (max-width: 599px) or (max-height: 419px) {
  .hits { flex:none; display:flex; gap:8px; width:100cqw; max-width:none; margin:0 calc(-1 * var(--margin)); padding:0 var(--margin) 12px; border:none; border-radius:0; background:none; box-shadow:none;
    overflow:auto hidden; scroll-snap-type:x proximity; scroll-padding:var(--margin); scrollbar-width:none; }
  .hits::-webkit-scrollbar { display:none; }
  .hits li { flex:none; width:min(232px, 74cqw); scroll-snap-align:start; }
  .hits button, .hits button:hover { border:1px solid var(--ov-line); border-radius:18px; background:var(--ov-bg); box-shadow:var(--ov-shadow); }
}
@media (prefers-reduced-motion:reduce) { .hits, .busy .glass { animation:none; } }
</style>
