<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useElementSize, useMediaQuery } from '@vueuse/core'
import { useI18n } from 'vue-i18n'
import GraphDock from '../components/graph/GraphDock.vue'
import HiveSearch from '../components/graph/HiveSearch.vue'
import HiveStage from '../components/graph/HiveStage.vue'
import ScanPanel from '../components/ScanPanel.vue'
import HmIcon from '../components/shell/HmIcon.vue'
import LoadError from '../components/shell/LoadError.vue'
import StateMessage from '../components/shell/StateMessage.vue'
import { useKeybindings } from '../composables/keybindings'
import { useGraphTrail } from '../composables/useGraphTrail'
import { useCanvasStore } from '../stores/canvas'
import { useCellStore } from '../stores/cell'
import { useHiveGraphStore } from '../stores/hiveGraph'
import { usePrefsStore } from '../stores/prefs'
import { useUiStore } from '../stores/ui'

// The rail, side panels and the global Reader are owned by AppShell; this page is the graph,
// what floats on it, and the panel of the selected cell.
const ForceGraphBridge = defineAsyncComponent(() => import('../components/graph/ForceGraphBridge.vue'))

const canvas = useCanvasStore()
const cell = useCellStore()
const hive = useHiveGraphStore()
const prefs = usePrefsStore()
const ui = useUiStore()
const { t, n } = useI18n()

/* ---- which graph ---- */

/** The 3D view does not start here. Only for this visit: the stored choice stays. */
const failed = ref(false)
const noteClosed = ref(false)
const view = computed(() => (failed.value ? '2d' : prefs.graphView))
function switchView() {
  const next = view.value === '3d' ? '2d' : '3d'
  failed.value = unloaded.value = false
  prefs.setGraphView(next)
}
function onFailed() {
  failed.value = true
  noteClosed.value = false
}
/** From now on the calm view opens without trying the other one first. */
function keepCalm() {
  prefs.setGraphView('2d')
  failed.value = false
}

/** The code of the 3D view could not be fetched: a bad connection, or a page from before an update. */
const unloaded = ref(false)
let fetchedAgain = false
function fetchAgain() {
  // Some browsers remember a failed download until the page is loaded anew.
  if (fetchedAgain) location.reload()
  fetchedAgain = true
  unloaded.value = false
}

// The stores keep a failure in loadError, which the template shows.
function load() {
  if (view.value === '3d') void hive.load()
  else if (!canvas.loaded || canvas.loadError) canvas.loadTopLevel()?.catch(() => {})
}
watch(view, load, { immediate: true })

const state = computed(() => {
  if (view.value === '3d') {
    if (unloaded.value) return 'unloaded'
    if (hive.data) return hive.data.cells.length ? 'ready' : 'empty'
    return hive.loadError ? 'failed' : 'loading'
  }
  if (canvas.loadError) return 'failed'
  if (canvas.cells.length) return 'ready'
  return canvas.loaded && !canvas.loading ? 'empty' : 'loading'
})

const graph = ref<{ zoom: (factor: number) => void; home: () => void } | null>(null)
const legend = ref(false)

/* ---- the panel and the room it leaves ---- */

const panelOpen = computed(() => cell.loading || !!cell.current)
const stacked = useMediaQuery('(max-width: 959px) and (min-height: 501px)')
const small = useMediaQuery('(max-width: 959px)')
const page = ref<HTMLElement | null>(null)
const { width, height } = useElementSize(page)
/** Notch and home bar in px, while the page stands alone. Inside the app the shell keeps clear of them. */
const safe = ref({ top: 0, right: 0, bottom: 0, left: 0 })
watch([page, width, height, () => ui.stageOnly], () => {
  if (!page.value) return
  const style = getComputedStyle(page.value)
  const px = (side: string) => parseFloat(style.getPropertyValue(`--safe-${side}`)) || 0
  safe.value = { top: px('top'), right: px('right'), bottom: px('bottom'), left: px('left') }
}, { flush: 'post', immediate: true })
/** Size of the panel, and what it covers together with its margin, in px. */
const panel = computed(() => {
  const margin = small.value ? 8 : 16
  const free = {
    width: width.value - safe.value.left - safe.value.right,
    height: height.value - safe.value.top - safe.value.bottom,
  }
  const size = stacked.value
    ? { width: free.width - 2 * margin, height: Math.min(free.height * 0.54, 480) }
    : { width: Math.min(400, free.width * 0.5 - margin), height: free.height - 2 * margin }
  return { margin, width: Math.max(0, Math.round(size.width)), height: Math.max(0, Math.round(size.height)) }
})
const covered = computed(() => ({
  right: panelOpen.value && !stacked.value ? panel.value.width + panel.value.margin + safe.value.right : 0,
  bottom: panelOpen.value && stacked.value ? panel.value.height + panel.value.margin + safe.value.bottom : 0,
}))
const sizes = computed(() => ({
  '--panel-width': `${panel.value.width}px`, '--panel-height': `${panel.value.height}px`, '--margin': `${panel.value.margin}px`,
  '--cover-right': `${covered.value.right}px`, '--cover-bottom': `${covered.value.bottom}px`,
  // Where the panel stands, it is the panel that keeps clear of the edge.
  '--edge-right': `${covered.value.right ? 0 : safe.value.right}px`, '--edge-bottom': `${covered.value.bottom ? 0 : safe.value.bottom}px`,
}))

// Toasts stand above the buttons and above "open cell", whichever reaches higher.
const root = document.documentElement
watch([panel, covered, view, state, () => cell.loading, () => cell.currentId], () => {
  const at = page.value
  if (!at) return
  const tall = (selector: string) => at.querySelector<HTMLElement>(selector)?.offsetHeight ?? 0
  const { margin } = panel.value
  const dock = tall('.dock')
  const button = tall('.scan footer')
  const top = Math.max(dock && dock + margin + (covered.value.bottom || safe.value.bottom), button && button + margin + safe.value.bottom)
  root.style.setProperty('--toast-lift', `${Math.round(window.innerHeight - at.getBoundingClientRect().bottom + top)}px`)
}, { flush: 'post', immediate: true })
onUnmounted(() => root.style.removeProperty('--toast-lift'))

// The focus does not vanish with the panel it was in.
const search = ref<{ takeFocus: () => void } | null>(null)
watch(panelOpen, async open => {
  if (open || !page.value?.querySelector('.scan')?.contains(document.activeElement)) return
  await nextTick()
  if (search.value) search.value.takeFocus()
  else page.value?.querySelector<HTMLElement>('.dock button')?.focus()
})

const trail = useGraphTrail()
watch(() => cell.currentId, id => (id ? trail.visit(id) : trail.reset()), { immediate: true })

onMounted(() => {
  // Arriving through "show in graph": the panel is open already, mark its node too.
  if (cell.currentId && !canvas.focusedId) canvas.setFocus(cell.currentId)
})
// After the panel is gone, so that it cannot ask for its neighbours again.
onUnmounted(() => hive.leave())

useKeybindings()
</script>

<template>
  <div ref="page" :class="['graph-stage', { night: view === '3d', alone: ui.stageOnly }]" :style="sizes">
    <HiveStage v-if="view === '3d' && (state === 'ready' || state === 'loading')" ref="graph" :inset="covered"
      @failed="onFailed" @unloaded="unloaded = true" />
    <div :class="['free', { covered: panelOpen }]">
      <ForceGraphBridge v-if="view === '2d' && canvas.loaded && !canvas.loadError" ref="graph" />

      <LoadError v-if="state === 'failed'" class="message" fill @retry="load" />
      <LoadError v-else-if="state === 'unloaded'" class="message" fill :title="t('graph.notLoaded')" @retry="fetchAgain" />
      <StateMessage v-else-if="state === 'empty'" class="message" fill :title="t('search.emptyTitle')" />
      <div v-else-if="state === 'loading' && view === '3d'" class="building" role="status"><span class="hm-comb lit" />{{ t('graph.loading') }}</div>
      <StateMessage v-else-if="state === 'loading'" class="message splash" fill :text="t('common.loading')" />

      <div class="overlay">
        <HiveSearch v-if="view === '3d' && state === 'ready'" ref="search" class="search" :folded="panelOpen || legend" @focus="legend = false" />
        <div v-if="failed && !noteClosed" class="note glass no3d" role="status" data-test="graph-no3d">
          <span>{{ t('graph.no3d') }}</span>
          <button type="button" class="hm-btn" data-test="graph-keep-calm" @click="keepCalm">{{ t('graph.keepCalm') }}</button>
          <button type="button" class="shut" data-test="graph-note-close" :aria-label="t('common.close')" @click="noteClosed = true"><HmIcon name="close" :size="18" /></button>
        </div>
        <p v-if="view === '2d' && state === 'ready' && canvas.loading" class="note glass" role="status">{{ t('graph.loadingCount', { n: n(canvas.cells.length) }) }}</p>
        <GraphDock v-model:legend="legend" class="tools" :view="view" :ready="state === 'ready'" :full="ui.stageOnly"
          @zoom="graph?.zoom($event)" @home="graph?.home()" @view="switchView" @full="ui.stageOnly = !ui.stageOnly" />
      </div>
    </div>
    <ScanPanel class="cell-panel" :trail="trail" :on-stage="view === '3d'" />
  </div>
</template>

<style scoped>
/* Floats on the sky like the other panels; the 3D view is a window into the night, in both themes. */
.graph-stage { position:absolute; inset:var(--gap); overflow:hidden; }
.night { border-radius:var(--radius); background:radial-gradient(90% 70% at 50% 0,#1c2866,#0c1238 55%,#070c29);
  box-shadow:0 0 0 1px var(--glass-line), var(--shadow-2);
  /* for what floats on it */ --shadow-1:0 12px 32px -14px rgba(2,4,18,.85); --on-night:#FF9E0D; }
.alone { inset:0; border-radius:0; box-shadow:none; }
/* Alone on the screen, the page itself keeps clear of notch and home bar. */
.alone { --safe-top:env(safe-area-inset-top); --safe-right:env(safe-area-inset-right);
  --safe-bottom:env(safe-area-inset-bottom); --safe-left:env(safe-area-inset-left); }

/* The part that the panel leaves. Everything in it measures itself against this box. */
.free { position:absolute; inset:0 var(--cover-right) var(--cover-bottom) 0; container:free / size; }
.night .free { pointer-events:none; }
.night .message { pointer-events:auto; background:var(--sky); }
.message { position:absolute; inset:0; }
.splash { pointer-events:none; }

.overlay { position:absolute; display:flex; flex-direction:column; align-items:flex-start; gap:12px; pointer-events:none;
  inset:calc(var(--margin) + var(--safe-top, 0px)) calc(var(--margin) + var(--edge-right))
    calc(var(--margin) + var(--edge-bottom)) calc(var(--margin) + var(--safe-left, 0px)); }
.overlay > * { pointer-events:auto; }
.search { width:min(360px, 100%); flex:0 1 auto; min-height:48px; }
.tools { margin-top:auto; max-width:100%; }
.overlay > .tools { pointer-events:none; }
.tools > :deep(*) { pointer-events:auto; }
@container free (max-width: 599px) { .search { width:100%; } .tools { align-self:center; } }
@container free (max-height: 419px) { .search { width:min(240px, 100%); } }
.note { align-self:center; margin:0; padding:9px 18px; font-size:var(--fs-small); text-align:center; text-wrap:balance; }

.no3d { display:flex; flex-wrap:wrap; align-items:center; justify-content:center; gap:8px 12px; padding:8px 8px 8px 18px; }
.no3d span { flex:1 1 220px; }
.shut { width:44px; height:44px; display:grid; place-items:center; border:none; border-radius:50%; background:none; color:var(--text-1); cursor:pointer; }
.shut:focus-visible { outline:2px solid var(--honey-text); outline-offset:-4px; }

.building { --comb:52px; position:absolute; inset:0; display:grid; place-content:center; justify-items:center; gap:18px; color:#efe7da; }
.building .hm-comb { animation:glow 1.3s ease-in-out infinite alternate; }
@keyframes glow { from { opacity:.45; transform:scale(.9); } }

.cell-panel { position:absolute; right:var(--margin); bottom:var(--margin); width:var(--panel-width); height:var(--panel-height); }
.alone .cell-panel { right:calc(var(--margin) + var(--safe-right)); bottom:calc(var(--margin) + var(--safe-bottom)); }

/* A sheet over the lower half of a phone, or a panel beside a low one: the little room left is for the cells. */
@container free (max-height: 419px) or (max-width: 419px) { .covered .tools, .covered .search { display:none; } }
/* Touch devices get the 3D view edge to edge with square corners: clipping a running canvas to round ones
   costs Safari an extra pass per frame, and tablets have none to spare. */
@media (max-width: 959px), (any-pointer: coarse) {
  .graph-stage:not(.alone) { inset:0; }
  .night:not(.alone) { border-radius:0; box-shadow:none; }
}
@media (prefers-reduced-motion:reduce) { .building .hm-comb { animation:none; } }
</style>
