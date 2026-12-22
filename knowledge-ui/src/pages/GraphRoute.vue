<script setup lang="ts">
import { onMounted } from 'vue'
import ScanPanel from '../components/ScanPanel.vue'
import ForceGraphBridge from '../components/graph/ForceGraphBridge.vue'
import GraphLegend from '../components/graph/GraphLegend.vue'
import LoadError from '../components/shell/LoadError.vue'
import StateMessage from '../components/shell/StateMessage.vue'
import { useCanvasStore } from '../stores/canvas'
import { useCellStore } from '../stores/cell'
import { useKeybindings } from '../composables/keybindings'
import { useI18n } from 'vue-i18n'

// The rail, side panels and the global Reader are owned by AppShell (SP-A); this
// route is just the force-graph constellation stage plus the node-detail ScanPanel.
// (Search and Realms are their own routes — no in-graph panels.)
const canvas = useCanvasStore()
const cellStore = useCellStore()
const { t, n } = useI18n()

// The store keeps the failure in loadError, which the template shows.
function load() { canvas.loadTopLevel()?.catch(() => {}) }

onMounted(() => {
  if (!canvas.loaded || canvas.loadError) load()
  // Arriving through "show in graph": the panel is open already, mark its node too.
  if (cellStore.currentId && !canvas.focusedId) canvas.setFocus(cellStore.currentId)
})

useKeybindings()
</script>

<template>
  <div class="graph-stage">
    <div class="graph-main">
      <LoadError v-if="canvas.loadError" fill @retry="load" />
      <template v-else>
        <ForceGraphBridge v-if="canvas.loaded" />
        <StateMessage v-if="!canvas.cells.length" class="splash" fill v-bind="canvas.loaded && !canvas.loading ? { title: t('search.emptyTitle') } : { text: t('common.loading') }" />
        <template v-else>
          <GraphLegend />
          <div v-if="canvas.loading" class="progress" role="status">{{ t('graph.loadingCount', { n: n(canvas.cells.length) }) }}</div>
        </template>
      </template>
    </div>
    <ScanPanel />
  </div>
</template>

<style scoped>
/* The panel takes its own column (a phone held upright: the lower half) instead of
   covering the graph, so the selected node stays in view. */
.graph-stage { position:absolute; inset:0; display:flex; overflow:hidden; }
.graph-main { flex:1; min-width:0; min-height:0; position:relative; }
.splash { position:absolute; inset:0; pointer-events:none; }
.progress { position:absolute; top:12px; left:50%; transform:translateX(-50%); padding:6px 14px; border-radius:999px;
  border:1px solid var(--line-2); background:var(--bg-1); font-size:var(--fs-small); color:var(--text-1); pointer-events:none; }
@media (max-width: 959px) and (min-height: 501px) { .graph-stage { flex-direction:column; } }
</style>
