<script setup lang="ts">
import { ref, reactive, computed, watch, nextTick, onUnmounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { useApi } from '../../api/useApi'
import { useCellStore } from '../../stores/cell'
import { useUiStore } from '../../stores/ui'
import { useEscapeLayer } from '../../composables/useEscapeLayer'
import { cellTitle, rowSnippet } from '../../composables/cellText'
import type { Cell, Relation } from '../../api/types'
import HmIcon from '../shell/HmIcon.vue'

// Links of the current cell to others. The form to add one opens on demand.
const emit = defineEmits<{ (e: 'open', id: string): void }>()

const cellStore = useCellStore()
const api = useApi()
const ui = useUiStore()
const { t, te } = useI18n()

const RELATIONS: Relation[] = ['related_to', 'builds_on', 'contradicts', 'refines']
const FIRST = 8
const fromId = computed(() => cellStore.currentId)
const tunnels = computed(() => cellStore.current?.tunnels ?? [])
const showAll = ref(false)

// ── Existing links ───────────────────────────────────────────────────────────
// A tunnel only knows ids. '' = still loading, null = the cell cannot be read.
const titles = reactive(new Map<string, string | null>())
const links = computed(() => (showAll.value ? tunnels.value : tunnels.value.slice(0, FIRST)).map((tu) => {
  const incoming = tu.to_cell === fromId.value
  const key = `knowledge.${incoming ? 'relationsIn' : 'relations'}.${tu.relation}`
  return { ...tu, other: incoming ? tu.from_cell : tu.to_cell, label: te(key) ? t(key) : tu.relation }
}))
watch(links, (list) => {
  for (const id of new Set(list.map(l => l.other))) {
    if (titles.has(id)) continue
    const cached = cellStore.cache.get(id)?.cell
    if (cached) { titles.set(id, cellTitle(cached)); continue }
    titles.set(id, '')
    api.call<Cell>('get_cell', { cell_id: id, include: ['summary'] })
      .then(c => titles.set(id, cellTitle(c)), () => titles.set(id, null))
  }
}, { immediate: true })

// ── New link ─────────────────────────────────────────────────────────────────
const formOpen = ref(false)
const field = ref<HTMLInputElement | null>(null)
const query = ref('')
const results = ref<Cell[]>([])
const searched = ref(false)
const target = ref<{ id: string; label: string } | null>(null)
const relation = ref<Relation>('related_to')
const note = ref('')
const adding = ref(false)
let timer: ReturnType<typeof setTimeout> | null = null
let searchSeq = 0 // stale-response guard: only the latest search may write results

async function openForm() {
  formOpen.value = true
  await nextTick()
  field.value?.focus()
}
function closeForm() {
  if (timer) { clearTimeout(timer); timer = null }
  searchSeq++
  formOpen.value = false
  query.value = ''
  results.value = []
  searched.value = false
  target.value = null
  relation.value = 'related_to'
  note.value = ''
}
useEscapeLayer(closeForm, formOpen)
watch(fromId, () => { closeForm(); showAll.value = false })

function onSearch() {
  target.value = null
  if (timer) clearTimeout(timer)
  timer = setTimeout(async () => {
    timer = null
    const q = query.value.trim()
    const seq = ++searchSeq
    if (!q) { results.value = []; searched.value = false; return }
    const rows = await api.call<Cell[]>('search', { query: q, limit: 8 }).catch(() => [] as Cell[])
    if (seq !== searchSeq) return
    results.value = rows.filter(c => c.id !== fromId.value)
    searched.value = true
  }, 180)
}
onUnmounted(() => {
  if (timer) { clearTimeout(timer); timer = null }
  searchSeq++ // drop any in-flight response after unmount
})

function pick(c: Cell) {
  target.value = { id: c.id, label: cellTitle(c) }
  query.value = target.value.label
  results.value = []
  searched.value = false
}

async function add() {
  if (!target.value || !fromId.value) return
  const { id, label } = target.value
  adding.value = true
  try {
    await cellStore.addTunnel(fromId.value, id, relation.value, note.value.trim() || undefined)
    titles.set(id, label)
    closeForm()
  } catch {
    // Keep the form state so the user can retry.
    ui.pushToast('error', t('common.actionFailed'))
  } finally {
    adding.value = false
  }
}
</script>

<template>
  <section class="tn" data-test="tunnel-editor">
    <h2 class="tn-h">{{ t('knowledge.links') }}</h2>
    <p v-if="!tunnels.length && !formOpen" class="tn-none">{{ t('knowledge.noLinks') }}</p>

    <ul v-if="links.length" class="tn-list" data-test="tunnel-existing">
      <li v-for="l in links" :key="l.id" data-test="tunnel-row">
        <button type="button" class="tn-row" data-test="tunnel-open" :disabled="titles.get(l.other) === null" @click="emit('open', l.other)">
          <span class="tn-rel">{{ l.label }}</span>
          <span class="tn-to">{{ titles.get(l.other) === null ? t('knowledge.linkUnavailable') : titles.get(l.other) || '…' }}</span>
          <span v-if="l.note" class="tn-note">{{ l.note }}</span>
        </button>
      </li>
    </ul>
    <button v-if="tunnels.length > FIRST && !showAll" type="button" class="tn-btn quiet" @click="showAll = true">
      {{ t('knowledge.allLinks', { n: tunnels.length }) }}
    </button>

    <button v-if="!formOpen" type="button" class="tn-btn" data-test="tunnel-open-form" @click="openForm">
      <HmIcon name="plus" :size="18" /> {{ t('knowledge.addLink') }}
    </button>
    <form v-else class="tn-form" @submit.prevent="add">
      <label class="tn-field wide">
        <span>{{ t('knowledge.linkTarget') }}</span>
        <input ref="field" v-model="query" class="tn-input" data-test="tunnel-search" autocomplete="off" :placeholder="t('knowledge.linkTargetHint')" @input="onSearch" />
      </label>
      <ul v-if="results.length" class="tn-results" data-test="tunnel-results">
        <li v-for="c in results" :key="c.id"><button type="button" data-test="tunnel-result" @click="pick(c)">
          <span>{{ cellTitle(c) }}</span><small v-if="rowSnippet(c, '')">{{ rowSnippet(c, '') }}</small>
        </button></li>
      </ul>
      <p v-else-if="searched" class="tn-none">{{ t('knowledge.linkNoHits') }}</p>
      <label class="tn-field">
        <span>{{ t('knowledge.linkRelation') }}</span>
        <select v-model="relation" class="tn-input" data-test="tunnel-relation">
          <option v-for="r in RELATIONS" :key="r" :value="r">{{ t(`knowledge.relations.${r}`) }}</option>
        </select>
      </label>
      <label class="tn-field">
        <span>{{ t('knowledge.linkNote') }}</span>
        <input v-model="note" class="tn-input" data-test="tunnel-note" />
      </label>
      <div class="tn-actions">
        <button type="button" class="tn-btn" @click="closeForm">{{ t('knowledge.cancel') }}</button>
        <button type="submit" class="tn-btn primary" data-test="tunnel-add" :disabled="!target || adding">{{ t('knowledge.linkSave') }}</button>
      </div>
    </form>
  </section>
</template>

<style scoped>
.tn { margin-top:32px; }
.tn-h { margin:0 0 12px; font-family:var(--font-display); font-size:var(--fs-h3); font-weight:600; line-height:1.3; color:var(--text-0); }
.tn-none { margin:0 0 12px; color:var(--text-1); font-size:var(--fs-small); }
.tn-list { margin:0 0 12px; padding:0; list-style:none; border-top:1px solid var(--line); }
.tn-list li { border-bottom:1px solid var(--line); }
.tn-row { display:grid; grid-template-columns:128px 1fr; align-items:baseline; gap:2px 12px; width:100%; min-height:44px; padding:10px 0; border:none;
  background:none; text-align:left; cursor:pointer; }
.tn-rel { font-size:var(--fs-small); color:var(--text-2); }
.tn-to { font-size:var(--fs-body); line-height:1.4; color:var(--text-0); overflow-wrap:anywhere;
  display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:2; overflow:hidden; }
.tn-row:hover:not(:disabled) .tn-to { text-decoration:underline; text-underline-offset:3px; }
.tn-row:disabled { cursor:default; }
.tn-row:disabled .tn-to { color:var(--text-2); }
.tn-note { grid-column:2; font-size:var(--fs-small); color:var(--text-1); overflow-wrap:anywhere; }
.tn-btn { display:inline-flex; align-items:center; justify-content:center; gap:8px; min-height:36px; padding:0 16px; border:1px solid var(--line-2);
  border-radius:var(--radius-sm); background:var(--bg-3); color:var(--text-0); font-size:var(--fs-small); font-weight:500; cursor:pointer; }
.tn-btn > svg { margin-left:-4px; }
.tn-btn.quiet { margin-right:8px; border-color:transparent; background:none; color:var(--honey-text); }
.tn-btn.primary { border-color:var(--line-honey); background:var(--honey-dim); color:var(--honey-text); }
.tn-btn:hover:not(:disabled) { border-color:currentColor; }
.tn-btn:disabled { opacity:.5; cursor:default; }
.tn-form { display:grid; grid-template-columns:1fr 1fr; gap:16px; padding:20px; border:1px solid var(--line-2); border-radius:var(--radius); }
.tn-form .tn-none { grid-column:1 / -1; margin:0; }
.tn-field { min-width:0; display:flex; flex-direction:column; gap:6px; }
.tn-field.wide, .tn-results, .tn-actions { grid-column:1 / -1; }
.tn-field span { font-size:var(--fs-small); color:var(--text-1); }
.tn-input { width:100%; min-height:40px; padding:0 12px; border:1px solid var(--line-2); border-radius:var(--radius-sm); background:var(--bg-0); color:var(--text-0); font-size:var(--fs-body); }
.tn-input:focus { outline:none; border-color:var(--honey); box-shadow:0 0 0 1px var(--honey); }
.tn-results { margin:-8px 0 0; padding:4px; list-style:none; max-height:280px; overflow-y:auto; border:1px solid var(--line-2); border-radius:var(--radius-sm); background:var(--bg-0); }
.tn-results button { display:block; width:100%; min-height:40px; padding:8px 10px; border:none; border-radius:6px; background:none; color:var(--text-0);
  font-size:var(--fs-small); text-align:left; cursor:pointer; }
.tn-results :is(span, small) { display:block; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.tn-results small { font-size:var(--fs-label); color:var(--text-2); }
.tn-results button:hover { background:var(--bg-3); }
.tn-actions { display:flex; justify-content:flex-end; gap:8px; }
:is(.tn-row, .tn-btn, .tn-results button):focus-visible { outline:2px solid var(--honey); outline-offset:-2px; }
@media (max-width: 599px) {
  .tn-row { grid-template-columns:1fr; }
  .tn-note { grid-column:1; }
  .tn-form { grid-template-columns:1fr; padding:16px; }
  .tn-actions .tn-btn { flex:1; }
}
@media (pointer:coarse) { .tn-input, .tn-btn, .tn-results button { min-height:var(--tap); } }
</style>
