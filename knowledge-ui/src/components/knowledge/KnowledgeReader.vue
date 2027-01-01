<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter, type LocationQueryRaw } from 'vue-router'
import { useEventListener } from '@vueuse/core'
import { useCellStore } from '../../stores/cell'
import { useReaderStore } from '../../stores/reader'
import { useUiStore } from '../../stores/ui'
import { useWideStage } from '../../composables/useWideStage'
import { useKnowledgeSearch } from '../../composables/useKnowledgeSearch'
import type { SearchResult } from '../../api/types'
import SearchResults from './SearchResults.vue'
import CellView from './CellView.vue'
import NewCellDialog from './NewCellDialog.vue'

// The stage of the search page: the results, and the opened cell over them or beside them.
const search = useKnowledgeSearch()
const cellStore = useCellStore()
const reader = useReaderStore()
const ui = useUiStore()
const { t } = useI18n()
// Optional: some unit tests mount this without a router.
const route = useRoute()
const router = useRouter()

const results = ref<InstanceType<typeof SearchResults> | null>(null)
const view = ref<InstanceType<typeof CellView> | null>(null)
const creating = ref(false)
const cellOpen = computed(() => !!cellStore.current || cellStore.loading)
// Matches the media query below: wide enough to keep the list beside the cell.
const listBeside = useWideStage()

// ── Selection and address (?cell=<id>) ───────────────────────────────────────
// Opening a cell adds one history entry, so Back closes it; stepping through hits replaces it.
let followLink = false
// Set while a way out waits for an answer or a save: the address then belongs to that way out.
let leaving = false
// Set while the cell makes room for the search field, which then takes the focus instead of the row.
let toField = false
let moving = 0 // own changes of the address still under way: it names an older cell until then
function go(how: 'push' | 'replace', query: LocationQueryRaw) {
  moving++
  void router[how]({ query }).finally(() => { moving-- })
}
watch(() => cellStore.currentId, (id, oldId) => {
  if (route?.name === 'search' && !(id && leaving)) {
    const { cell: shown, ...rest } = route.query
    if (id && (id !== shown || moving)) { // the same address again calls off the change under way
      go(!shown || followLink ? 'push' : 'replace', { ...rest, cell: id })
    } else if (!id) dropCellFromAddress()
    followLink = false
  }
  if (!id && !toField) void nextTick(() => results.value?.focusRow(oldId ?? null))
})
function dropCellFromAddress() {
  if (route?.name !== 'search' || !(route.query.cell || moving)) return
  const { cell: _closed, ...rest } = route.query
  const list = router.resolve({ name: 'search', query: rest }).fullPath
  if (_closed && window.history.state?.back === list) router.back()
  else go('replace', rest)
}
function closeCell() {
  const selected = cellStore.currentId
  cellStore.clear()
  if (!selected) dropCellFromAddress() // still loading, so the watcher above sees no change
}
watch(() => route?.query.cell, (id) => {
  if (route.name !== 'search') return
  if (typeof id === 'string') { if (id !== cellStore.currentId) load(id) }
  else if (cellOpen.value) cellStore.clear()
})
function load(id: string) {
  const pending = cellStore.load(id)
  const seq = cellStore.loadSeq
  pending.catch(() => {
    if (cellStore.loadSeq !== seq) return // closed or overtaken meanwhile
    followLink = false
    ui.pushToast('error', t('common.loadFailed'))
    // A dead link: show what is really open.
    const { cell: _dead, ...rest } = route.query
    void router.replace({ query: { ...rest, ...(cellStore.currentId ? { cell: cellStore.currentId } : {}) } })
  })
}
// Back changes only the query, which the editor's own guard lets through. Leaving the page is the
// editor's to ask about, except during a save: then there is nothing to ask, only to wait for.
const removeGuard = router?.beforeEach(async (to, from) => {
  if (!view.value?.isEditing()) return true
  if (to.path === from.path) return to.query.cell === from.query.cell || canLeave()
  if (!view.value.isSaving()) return true
  const left = await canLeave()
  await nextTick() // the editor is gone before its own guard is asked
  return left
})
onBeforeUnmount(() => removeGuard?.())

onMounted(() => {
  const { realm, cell } = route?.query ?? {}
  if (typeof realm === 'string' && realm) {
    for (const set of Object.values(search.facets)) set.clear()
    search.query.value = ''
    search.facets.realm.add(realm)
  }
  void search.run()
  if (typeof cell === 'string' && cellStore.currentId !== cell) load(cell)
})

async function canLeave(): Promise<boolean> {
  if (!view.value?.isEditing()) return true
  leaving = true
  try { return await view.value.confirmLeave() } finally { leaving = false }
}
async function open(c: SearchResult) {
  if (c.id !== cellStore.currentId && await canLeave()) void cellStore.open(c)
}
async function openLink(id: string) {
  if (!await canLeave()) return
  followLink = true
  load(id)
}
async function close() {
  if (await canLeave() && cellOpen.value) closeCell() // a second click waited for the same save
}
async function create() {
  if (!await canLeave()) return
  // Saved meanwhile: the address still names the version before.
  const id = cellStore.currentId
  if (id && route?.name === 'search' && route.query.cell !== id) await router.replace({ query: { ...route.query, cell: id } })
  creating.value = true
}
function onCreated() {
  creating.value = false // addCell has already selected the new cell
  void search.run()
}

// ?realm= only starts the search; it must not come back with a reload after another choice.
watch(() => [...search.facets.realm], (realms) => {
  if (route?.name !== 'search' || !route.query.realm || (realms.length === 1 && realms[0] === route.query.realm)) return
  const { realm: _start, ...rest } = route.query
  void router.replace({ query: rest })
})

// ── Steps through the hits, keyboard ─────────────────────────────────────────
const position = computed(() => {
  const index = search.shown.value.findIndex(c => c.id === cellStore.currentId)
  return index < 0 ? null : { index, count: search.shown.value.length }
})
async function step(by: 1 | -1) {
  const next = position.value && search.shown.value[position.value.index + by]
  if (!next) return
  await open(next)
  results.value?.showRow(next.id)
}

useEventListener(window, 'keydown', async (e: KeyboardEvent) => {
  if (e.defaultPrevented || e.isComposing || reader.open || creating.value || document.querySelector('[role="alertdialog"]')) return
  if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
    e.preventDefault()
    if (cellOpen.value && !listBeside.value) {
      if (!await canLeave()) return
      toField = true
      if (cellOpen.value) closeCell()
      await nextTick()
      toField = false
    }
    results.value?.focusField()
    return
  }
  if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || view.value?.isEditing()) return
  if ((e.target as Element | null)?.closest?.('input, textarea, select, [contenteditable="true"], [role="menu"]')) return
  if (e.key === 'ArrowRight') void step(1)
  else if (e.key === 'ArrowLeft') void step(-1)
})
</script>

<template>
  <div :class="['ks', { 'has-cell': cellOpen }]">
    <SearchResults ref="results" class="ks-list" :inert="cellOpen && !listBeside" @open="open" @create="create" />
    <CellView v-if="cellOpen" ref="view" class="ks-cell" :position="position" @close="close" @step="step" @open-link="openLink" />
  </div>
  <NewCellDialog v-if="creating" @created="onCreated" @close="creating = false" />
</template>

<style scoped>
.ks { position:absolute; inset:0; }
.ks-cell { position:absolute; inset:var(--gap); z-index:6; }
/* The cell floats on the sky, not on the list. */
@media (max-width: 1279px) { .has-cell .ks-list { visibility:hidden; } }
@media (min-width: 1280px) {
  .ks.has-cell { display:grid; grid-template:minmax(0, 1fr) / 348px minmax(0, 1fr); }
  .ks-cell { position:static; margin:var(--gap) 0; }
}
/* A page of its own, over the top bar and the navigation. */
@media (max-width: 959px) { .ks-cell { position:fixed; inset:0; z-index:60; } }
</style>
