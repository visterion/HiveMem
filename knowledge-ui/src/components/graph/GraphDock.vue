<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { useEscapeLayer } from '../../composables/useEscapeLayer'
import HmIcon from '../shell/HmIcon.vue'
import GraphLegend from './GraphLegend.vue'

/** The buttons of the graph page. `ready`: there is a graph to zoom and to explain. */
const props = defineProps<{ view: '3d' | '2d'; ready: boolean; full: boolean }>()
const emit = defineEmits<{ zoom: [factor: number]; home: []; view: []; full: [] }>()
const legend = defineModel<boolean>('legend', { default: false })
const { t } = useI18n()

const STEP = 1.5
useEscapeLayer(() => { legend.value = false }, () => legend.value && props.ready && !props.full)
</script>

<template>
  <div class="dock-wrap">
    <GraphLegend v-if="legend && ready && !full" id="graph-legend" :view="view" />
    <div class="dock" role="group" :aria-label="t('graph.view')">
      <template v-if="ready">
        <button v-if="!full" type="button" data-test="graph-legend" :aria-expanded="legend" :aria-controls="legend ? 'graph-legend' : undefined"
          :aria-label="t('graph.legend')" :title="t('graph.legend')" @click="legend = !legend">
          <HmIcon name="list" :size="20" /><span class="word">{{ t('graph.legend') }}</span>
        </button>
        <span v-if="!full" class="gap" />
        <button type="button" data-test="graph-zoom-out" :aria-label="t('graph.zoomOut')" :title="t('graph.zoomOut')" @click="emit('zoom', 1 / STEP)"><HmIcon name="minus" :size="20" /></button>
        <button type="button" data-test="graph-zoom-in" :aria-label="t('graph.zoomIn')" :title="t('graph.zoomIn')" @click="emit('zoom', STEP)"><HmIcon name="plus" :size="20" /></button>
        <button type="button" data-test="graph-fit" :aria-label="t('graph.showAll')" :title="t('graph.showAll')" @click="emit('home')">
          <HmIcon name="fit" :size="20" /><span class="word">{{ t('graph.showAll') }}</span>
        </button>
        <span class="gap" />
      </template>
      <button type="button" data-test="graph-view" :aria-label="view === '3d' ? t('graph.view2d') : t('graph.view3d')"
        :title="view === '3d' ? t('graph.view2d') : t('graph.view3d')" @click="emit('view')">
        <HmIcon :name="view === '3d' ? 'graph' : 'hive'" :size="20" /><span class="word">{{ view === '3d' ? t('graph.view2d') : t('graph.view3d') }}</span>
      </button>
      <button type="button" data-test="graph-full" :aria-label="full ? t('graph.leaveFullscreen') : t('graph.fullscreen')"
        :title="full ? t('graph.leaveFullscreen') : t('graph.fullscreen')" @click="emit('full')">
        <HmIcon :name="full ? 'shrink' : 'expand'" :size="20" /><span class="word">{{ full ? t('graph.leaveFullscreen') : t('graph.fullscreen') }}</span>
      </button>
    </div>
  </div>
</template>

<style scoped>
.dock-wrap { display:flex; flex-direction:column; align-items:flex-start; gap:8px; min-height:0; }
.dock { flex:none; display:flex; align-items:center; max-width:100%; padding:3px; border:1px solid var(--ov-line); border-radius:999px;
  background:var(--ov-bg); box-shadow:var(--ov-shadow); color:var(--text-0); }
button { flex:none; display:flex; align-items:center; justify-content:center; gap:8px; min-width:44px; height:44px; padding:0 12px;
  border:none; border-radius:999px; background:none; color:inherit; font:600 var(--fs-small)/1 var(--font-sans); white-space:nowrap; cursor:pointer;
  transition:background .14s, color .14s; }
@media (hover:hover) { button:hover { background:var(--honey-dim); color:var(--honey-text); } }
button[aria-expanded=true] { background:var(--grad-action); color:var(--on-honey); }
button:focus-visible { outline:2px solid var(--honey-text); outline-offset:-2px; }
.gap { flex:none; width:1px; height:22px; margin:0 3px; background:var(--line-2); }
@container free (max-width: 699px) { .word { display:none; } button { padding:0; } }
@container free (max-width: 319px) { .gap { margin:0 1px; } }
</style>
