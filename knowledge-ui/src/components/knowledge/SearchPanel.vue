<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useKnowledgeSearch, type KnowledgeFacetKey } from '../../composables/useKnowledgeSearch'
import { useEscapeLayer } from '../../composables/useEscapeLayer'
import { useFiltersDocked } from '../../composables/useFiltersDocked'
import { useLayout } from '../../composables/useLayout'
import { useUiStore } from '../../stores/ui'
import { NO_REALM } from '../../composables/realmMeta'
import HmIcon from '../shell/HmIcon.vue'
import FacetGroup from '../scans/FacetGroup.vue'
import type { FacetValue } from '../../api/types'

// The filters of the search: a column beside the results, or a drawer where that has no room
// (small screens, and while a cell is open).
const { facets, facetCounts, shown, limitReached, isHome, shownQuery, activeFilters, toggleFacet, clearFacets } = useKnowledgeSearch()
const ui = useUiStore()
const { t } = useI18n()
const { isMobile } = useLayout()
const docked = useFiltersDocked()

const drawerOpen = computed(() => !docked.value && ui.mobileDrawerOpen)
const close = () => ui.setDrawer(false)
useEscapeLayer(close, drawerOpen)

// A chosen value stays in the list even when it has no hits, or it could not be switched off.
function options(field: KnowledgeFacetKey): FacetValue[] {
  const counted = facetCounts.value[field] ?? []
  const missing = [...facets[field]].filter(v => !counted.some(o => o.value === v))
  return [...counted, ...missing.map(value => ({ value, count: 0 }))]
}
const SIGNALS = ['facts', 'events', 'discoveries', 'preferences', 'advice']
const groups = computed(() => [
  { field: 'realm' as const, title: t('knowledge.facetsRealm'), max: 8, labels: { [NO_REALM]: t('knowledge.noRealm') } },
  { field: 'signal' as const, title: t('knowledge.facetsSignal'), labels: Object.fromEntries(SIGNALS.map(s => [s, t(`knowledge.signals.${s}`)])) },
  { field: 'tag' as const, title: t('knowledge.facetsTag'), max: 10 },
])
const onToggle = (f: string, v: string) => toggleFacet(f as KnowledgeFacetKey, v)
const hits = computed(() => isHome.value ? t('knowledge.close') : t('search.showHits', { n: `${shown.value.length}${limitReached.value ? '+' : ''}` }, shown.value.length))
</script>

<template>
  <!-- AppShell draws the backdrop on small screens. -->
  <div v-if="drawerOpen && !isMobile" class="panel-scrim" @click="close" />
  <aside :class="['panel', { docked, open: drawerOpen, 'no-counts': shownQuery }]" :inert="!docked && !drawerOpen" :aria-label="t('search.filter')">
    <header class="panel-head">
      <h2 class="panel-title">{{ t('search.filter') }}</h2>
      <button v-if="activeFilters" type="button" class="clear-btn" @click="clearFacets()">
        {{ t('knowledge.clearFilters') }} ({{ activeFilters }})
      </button>
      <button v-if="!docked" type="button" class="panel-close" data-test="panel-close" :aria-label="t('search.closeFilter')" @click="close">
        <HmIcon name="close" :size="20" />
      </button>
    </header>
    <div class="panel-body">
      <FacetGroup
        v-for="g in groups" :key="g.field" :title="g.title" :field="g.field" :options="options(g.field)"
        :selected="facets[g.field]" :labels="g.labels" :max="g.max" @toggle="onToggle"
      />
    </div>
    <footer v-if="!docked" class="panel-foot">
      <button type="button" class="panel-show" data-test="panel-show" @click="close">{{ hits }}</button>
    </footer>
  </aside>
</template>

<style scoped>
.panel { background:var(--bg-1); display:flex; flex-direction:column; min-height:0; }
.panel.docked { grid-column:2; width:min(var(--panel-w), 280px); border-right:1px solid var(--line); z-index:20; }
.panel:not(.docked) { position:fixed; inset:0 auto 0 0; width:min(88vw, 366px); z-index:50; visibility:hidden;
  transform:translateX(-100%); transition:transform .2s ease, visibility .2s;
  padding:env(safe-area-inset-top) 0 env(safe-area-inset-bottom) env(safe-area-inset-left); }
.panel.open { transform:none; visibility:visible; box-shadow:var(--shadow-2); }
.panel-scrim { position:fixed; inset:0; z-index:46; background:rgba(5,6,9,.5); }
.panel-head { flex:none; display:flex; align-items:center; gap:8px; min-height:56px; padding:6px 10px 6px 18px; }
.panel-title { margin:0 auto 0 0; font-family:var(--font-display); font-size:var(--fs-h3); font-weight:600; color:var(--text-0); }
.panel-body { flex:1; min-height:0; overflow-y:auto; padding:4px 10px 16px; }
.clear-btn { padding:6px 8px; border:none; border-radius:8px; background:none; color:var(--honey-text); font-size:var(--fs-small); cursor:pointer; }
.clear-btn:hover { background:var(--bg-3); }
.panel-close { flex:none; width:44px; height:44px; display:grid; place-items:center; border:none; border-radius:10px;
  background:none; color:var(--text-1); cursor:pointer; }
.panel-close:hover { background:var(--bg-3); }
/* The server counts words literally, the hits are found by meaning too: the numbers would not match. */
.panel.no-counts :deep(.facet-ct) { display:none; }
.panel-foot { flex:none; padding:12px 16px; border-top:1px solid var(--line); }
.panel-show { width:100%; min-height:48px; border:none; border-radius:var(--radius-sm); background:var(--honey); color:#1a1206;
  font-size:var(--fs-body); font-weight:600; cursor:pointer; }
.panel :is(.clear-btn, .panel-close, .panel-show):focus-visible { outline:2px solid var(--honey); outline-offset:2px; }
@media (prefers-reduced-motion:reduce) { .panel:not(.docked) { transition:none; } }
</style>
