<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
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
watch(() => cellStore.currentId, (id, oldId) => {
  if (route?.name === 'search') {
    const { cell: shown, ...rest } = route.query
    if (id && id !== shown) {
      const to = { query: { ...rest, cell: id } }
      if (!shown || followLink) void router.push(to)
      else void router.replace(to)
    } else if (!id && shown) {
      const list = router.resolve({ name: 'search', query: rest }).fullPath
      if (window.history.state?.back === list) router.back()
      else void router.replace({ query: rest })
    }
    followLink = false
  }
  if (!id) void nextTick(() => results.value?.focusRow(oldId ?? null))
})
watch(() => route?.query.cell, (id) => {
  if (route.name !== 'search') return
  if (typeof id === 'string') { if (id !== cellStore.currentId) load(id) }
  else if (cellStore.currentId) cellStore.clear()
})
function load(id: string) {
  cellStore.load(id).catch(() => {
    ui.pushToast('error', t('common.loadFailed'))
    // A dead link: show what is really open.
    const { cell: _dead, ...rest } = route.query
    void router.replace({ query: { ...rest, ...(cellStore.currentId ? { cell: cellStore.currentId } : {}) } })
  })
}
// Back changes only the query, which the editor's own guard lets through.
const removeGuard = router?.beforeEach((to, from) =>
  to.path !== from.path || to.query.cell === from.query.cell || !view.value?.isEditing() || view.value.confirmLeave())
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

const canLeave = async () => (await view.value?.confirmLeave()) ?? true
async function open(c: SearchResult) {
  if (c.id !== cellStore.currentId && await canLeave()) void cellStore.open(c)
}
async function openLink(id: string) {
  if (!await canLeave()) return
  followLink = true
  load(id)
}
async function close() {
  if (await canLeave()) cellStore.clear()
}
function onCreated() {
  creating.value = false // addCell has already selected the new cell
  void search.run()
}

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
      cellStore.clear()
      await nextTick()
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
    <SearchResults ref="results" class="ks-list" :inert="cellOpen && !listBeside" @open="open" @create="creating = true" />
    <CellView v-if="cellOpen" ref="view" class="ks-cell" :position="position" @close="close" @step="step" @open-link="openLink" />
  </div>
  <NewCellDialog v-if="creating" @created="onCreated" @close="creating = false" />
</template>

<style scoped>
.ks { position:absolute; inset:0; }
.ks-cell { position:absolute; inset:0; z-index:6; }
@media (min-width: 1280px) {
  .ks.has-cell { display:grid; grid-template:minmax(0, 1fr) / 348px minmax(0, 1fr); }
  .has-cell .ks-list { border-right:1px solid var(--line); }
  .ks-cell { position:static; }
}
/* A page of its own, over the top bar and the navigation. */
@media (max-width: 959px) { .ks-cell { position:fixed; z-index:60; } }
</style>
