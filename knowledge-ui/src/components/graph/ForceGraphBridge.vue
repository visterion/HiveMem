<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { forceX, forceY } from 'd3-force'
import type { ForceGraphMethods } from 'react-force-graph-2d'
import { useCanvasStore } from '../../stores/canvas'
import { useHiveGraphStore } from '../../stores/hiveGraph'
import { mapCanvasToForceGraph } from '../../graph/mapCanvasToForceGraph'
import { colorForRealm } from '../../graph/colors'
import { realmClusterCenters } from '../../graph/clusterForce'
import type { GraphLink, GraphNode } from '../../graph/types'
import { ForceGraphRoot, type GraphColors } from './ForceGraphRoot'
import { NO_REALM } from '../../composables/realmMeta'
import { cssToken } from '../../composables/cssToken'
import { usePrefsStore } from '../../stores/prefs'
import { useI18n } from 'vue-i18n'

const el = ref<HTMLElement | null>(null)
const canvas = useCanvasStore()
const hive = useHiveGraphStore()
const prefs = usePrefsStore()
const { t, locale } = useI18n()
const graph = computed(() => mapCanvasToForceGraph({ cells: canvas.cells, tunnels: canvas.tunnels }))
const clusterCenters = computed(() => realmClusterCenters(canvas.cells.map(c => c.realm ?? NO_REALM)))
const size = ref({ width: 0, height: 0 })

let root: Root | null = null
let resizeObserver: ResizeObserver | null = null
let zoomTimer: ReturnType<typeof setInterval> | null = null
const fgRef: { current: ForceGraphMethods<GraphNode, GraphLink> | undefined } = { current: undefined }

// Framing is automatic only until the user takes over: a deferred fit that fires after a
// zoom or drag would throw the camera back.
let userInteracted = false
function markUserInteracted() {
  userInteracted = true
}

function updateSize(measurement?: { width: number; height: number }) {
  if (!el.value && !measurement) return
  const { width, height } = measurement ?? el.value!.getBoundingClientRect()
  size.value = { width: Math.round(width), height: Math.round(height) }
}

function themeColors(): GraphColors {
  const theme = prefs.theme
  return {
    text: cssToken('--text-0'), muted: cssToken('--text-1'), background: cssToken('--bg-0'),
    realm: name => colorForRealm(name, theme),
  }
}

function centreOn(id: string) {
  const node = graph.value.nodes.find(n => n.id === id) as { x?: number; y?: number } | undefined
  if (node?.x !== undefined && node.y !== undefined) fgRef.current?.centerAt?.(node.x, node.y, 400)
}
/** Automatic camera: the selected node if there is one, else the whole graph. */
function frame() {
  if (userInteracted) { stopFraming(); return }
  if (canvas.focusedId) centreOn(canvas.focusedId)
  else showAll()
}
function stopFraming() {
  if (zoomTimer) { clearInterval(zoomTimer); zoomTimer = null }
}
function onSettled() { frame(); stopFraming() }
function showAll() {
  const margin = Math.min(60, 0.07 * Math.min(size.value.width, size.value.height))
  fgRef.current?.zoomToFit?.(500, margin)
}
function zoomBy(factor: number) {
  const fg = fgRef.current
  if (!fg) return
  userInteracted = true
  fg.zoom(fg.zoom() * factor, 200)
}

/** For the buttons of the page; HiveStage offers the same two. */
defineExpose({ zoom: zoomBy, home: showAll })

function renderReact() {
  if (!root) return
  root.render(createElement(ForceGraphRoot, {
    graph: graph.value,
    width: size.value.width,
    height: size.value.height,
    focusedId: canvas.focusedId,
    hoveredId: canvas.hoveredId,
    colors: themeColors(),
    noRealmLabel: t('knowledge.noRealm'),
    onSettled,
    forceGraphRef: fgRef,
    onNodeHover: id => canvas.setHover(id),
    onNodeClick: id => {
      canvas.setHover(null)
      void hive.open(id)
    },
    onBackgroundClick: () => hive.close()
  }))
}

// Install per-realm cluster forces on the live ForceGraph2D instance. Runs only on
// data/cluster changes (NOT on hover/focus) so the layout doesn't jitter. React mounts the
// instance some time after render(), so wait for it: giving up here would leave a graph
// that is opened with its data already loaded without clusters and without framing.
let forcesTimer: ReturnType<typeof setTimeout> | null = null
function installClusterForces() {
  if (forcesTimer) { clearTimeout(forcesTimer); forcesTimer = null }
  if (!root) return
  const fg = fgRef.current
  if (!fg) { forcesTimer = setTimeout(installClusterForces, 50); return }
  const centers = clusterCenters.value
  fg.d3Force('charge')?.strength(-120)
  fg.d3Force('link')?.distance(38)
  fg.d3Force('x', forceX((n: unknown) => centers[(n as GraphNode).realm ?? NO_REALM]?.x ?? 0).strength(0.22))
  fg.d3Force('y', forceY((n: unknown) => centers[(n as GraphNode).realm ?? NO_REALM]?.y ?? 0).strength(0.22))
  fg.d3ReheatSimulation()
  // Keep the graph in frame while it spreads out; a slow phone takes many seconds for that.
  zoomTimer ??= setInterval(frame, 1000)
}

onMounted(() => {
  if (!el.value) return
  root = createRoot(el.value)
  updateSize()
  resizeObserver = new ResizeObserver(entries => updateSize(entries[0]?.contentRect))
  resizeObserver.observe(el.value)
  // Track genuine user zoom/pan gestures so the deferred auto zoomToFit (installClusterForces)
  // never overrides them — see the root-cause comment on `userInteracted` above. MUST be
  // registered with `capture: true`: d3-zoom's own wheel/pointerdown handlers on the canvas
  // call event.stopImmediatePropagation() (d3-zoom's `nopropagation`/`noevent` helpers), which
  // kills bubble-phase listeners on ancestors before they ever run. A capture-phase listener
  // on this wrapper fires on the way down, before the event reaches the canvas, so it isn't
  // affected by that later stopImmediatePropagation() call.
  el.value.addEventListener('wheel', markUserInteracted, { passive: true, capture: true })
  el.value.addEventListener('pointerdown', markUserInteracted, { capture: true })
  renderReact()
  queueMicrotask(installClusterForces)
})

// Data (and therefore cluster) changes: re-render AND reinstall forces (react-force-graph
// resets forces to defaults when graphData changes).
watch(graph, () => {
  renderReact()
  queueMicrotask(installClusterForces)
})

// Pure visual changes: re-render only, no force reinstall.
watch([size, () => canvas.focusedId, () => canvas.hoveredId, () => prefs.theme, locale], renderReact)

// The detail panel narrows the graph: bring the selected node back into the middle.
watch(() => canvas.focusedId, id => {
  if (id) centreOn(id)
})

onBeforeUnmount(() => {
  stopFraming()
  if (forcesTimer) { clearTimeout(forcesTimer); forcesTimer = null }
  resizeObserver?.disconnect()
  resizeObserver = null
  el.value?.removeEventListener('wheel', markUserInteracted, { capture: true })
  el.value?.removeEventListener('pointerdown', markUserInteracted, { capture: true })
  root?.unmount()
  root = null
  fgRef.current = undefined
})
</script>

<template>
  <div class="graph-wrap">
    <div ref="el" data-testid="force-graph-bridge" class="graph-bridge" />
  </div>
</template>

<style scoped>
.graph-wrap { position:absolute; inset:0; }
.graph-bridge { width:100%; height:100%; }
</style>
