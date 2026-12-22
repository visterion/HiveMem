<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { useScansStore } from '../../stores/scans'
import type { FacetKey } from '../../stores/scans'
import { useUiStore } from '../../stores/ui'
import { useEscapeLayer } from '../../composables/useEscapeLayer'
import { tagLabel } from './docDisplay'
import FacetGroup from './FacetGroup.vue'
import HmIcon from '../shell/HmIcon.vue'

const { t } = useI18n()
const store = useScansStore()
const ui = useUiStore()
// Only the phone and tablet drawer is ever open; on desktop the panel is a column.
useEscapeLayer(() => ui.setDrawer(false), () => ui.mobileDrawerOpen)

/** Options worth offering: a single value covers everything, so it filters nothing. */
function useful(key: FacetKey) {
  const options = (store.facetCounts[key] ?? []).filter(o =>
    store.facets[key].has(o.value) || !(key === 'tag' && store.ubiquitousTags.has(o.value)))
  return options.length > 1 || store.facets[key].size ? options : []
}
const tagLabels = computed(() =>
  Object.fromEntries((store.facetCounts.tag ?? []).map(o => [o.value, tagLabel(o.value)])))
/** Anything a saved view would remember. */
const canSave = computed(() => store.activeCount > 0 || store.statusView !== 'committed')

function onToggle(field: string, value: string) {
  store.toggleFacet(field as FacetKey, value)
  store.reload().catch(() => {})
}

function selectView(id: string) {
  store.setSavedView(id)
  store.reload().catch(() => {})
}

function onReset() {
  store.clearFacets()
  store.reload().catch(() => {})
}

async function onSaveView() {
  const name = window.prompt(t('scans.saveViewPrompt'))
  if (!name?.trim()) return
  try {
    await store.saveView(name.trim(), store.currentFilter())
  } catch {
    ui.pushToast('error', t('common.actionFailed'))
  }
}

async function onDeleteView(id: string) {
  try {
    await store.deleteView(id)
  } catch {
    ui.pushToast('error', t('common.actionFailed'))
  }
}

onMounted(() => {
  store.loadSavedViews()
})
</script>

<template>
  <div class="panel scans-panel" :class="{ open: ui.mobileDrawerOpen }">
    <div class="panel-head">
      <div>
        <div class="panel-title">{{ t('nav.scans') }}</div>
        <div v-if="store.totalKnown" class="panel-sub">{{ t('scans.count', { n: store.totalDocs }, store.totalDocs) }}</div>
      </div>
      <button class="panel-close" :aria-label="t('scans.closeFilter')" @click="ui.setDrawer(false)">
        <HmIcon name="close" :size="18" />
      </button>
    </div>
    <div class="panel-body">
      <div class="sv-title">{{ t('scans.savedViews') }}</div>
      <div :class="['sv-row', { on: store.savedView === 'all' }]">
        <button class="sv-open" :aria-pressed="store.savedView === 'all'" @click="selectView('all')">
          <HmIcon name="document" :size="16" /><span class="sv-name">{{ t('scans.allDocs') }}</span>
        </button>
      </div>
      <div v-for="v in store.savedViews" :key="v.id" :class="['sv-row', { on: store.savedView === v.id }]">
        <button class="sv-open" :aria-pressed="store.savedView === v.id" @click="selectView(v.id)">
          <HmIcon name="bookmark" :size="16" /><span class="sv-name">{{ v.name }}</span>
        </button>
        <button class="sv-del" :title="t('scans.deleteView')" :aria-label="`${t('scans.deleteView')}: ${v.name}`" @click="onDeleteView(v.id)">
          <HmIcon name="trash" :size="16" />
        </button>
      </div>
      <button v-if="canSave" class="sv-save-btn" @click="onSaveView">
        <HmIcon name="bookmark" :size="16" /> {{ t('scans.saveView') }}
      </button>

      <div class="facet-div" />

      <!-- Correspondent is derived from fact:vendor/fact:party via facet_count,
           which only covers browse mode — search-mode rows never carry a
           `correspondent` field, so this facet can't match them (M17). -->
      <FacetGroup
        v-if="!store.query.trim()"
        :title="t('scans.correspondent')"
        field="correspondent"
        :options="useful('correspondent')"
        :selected="store.facets.correspondent"
        :max="8"
        @toggle="onToggle"
      />
      <FacetGroup
        :title="t('scans.tags')"
        field="tag"
        :options="useful('tag')"
        :selected="store.facets.tag"
        :labels="tagLabels"
        :max="8"
        @toggle="onToggle"
      />
      <FacetGroup
        :title="t('scans.year')"
        field="year"
        :options="useful('year')"
        :selected="store.facets.year"
        @toggle="onToggle"
      />
      <FacetGroup
        :title="t('scans.signal')"
        field="signal"
        :options="useful('signal')"
        :selected="store.facets.signal"
        @toggle="onToggle"
      />
    </div>
    <div class="panel-foot">
      <button class="pf-reset" :disabled="!canSave" @click="onReset">{{ t('scans.reset') }}</button>
      <button class="pf-show" @click="ui.setDrawer(false)">{{ store.totalKnown ? t('scans.showCount', { n: store.shownCount }) : t('scans.show') }}</button>
    </div>
  </div>
</template>

<style scoped>
.panel {
  grid-column: 2;
  width: var(--panel-w);
  background: var(--bg-1);
  border-right: 1px solid var(--line);
  display: flex;
  flex-direction: column;
  z-index: 20;
  min-height: 0;
}
.panel-head { padding: 18px 18px 14px; display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.panel-title { font-family: var(--font-display); font-size: 19px; font-weight: 600; letter-spacing: -0.01em; }
.panel-sub { font-size: 13px; color: var(--text-2); margin-top: 2px; }
.panel-body { flex: 1; overflow-y: auto; padding: 0 10px 16px; min-height: 0; }
.panel-close, .panel-foot { display: none; }
.panel button { cursor: pointer; }
.panel button:focus-visible { outline: 2px solid var(--honey); outline-offset: -2px; }

/* Saved views */
.sv-title { font-size: var(--fs-small); font-weight: 600; color: var(--text-0); padding: 6px 8px 8px; }
.sv-row { display: flex; align-items: center; border-radius: 9px; color: var(--text-1); }
.sv-row:hover { background: var(--bg-3); color: var(--text-0); }
.sv-row.on { background: var(--honey-dim); color: var(--text-0); font-weight: 600; }
.sv-open, .sv-del, .sv-save-btn { background: none; border: none; font: inherit; font-size: var(--fs-small); color: inherit; border-radius: 9px; }
.sv-open { flex: 1; min-width: 0; display: flex; align-items: center; gap: 10px; min-height: 36px; padding: 0 8px; text-align: left; }
.sv-open svg { flex: none; color: var(--text-2); }
.sv-row.on .sv-open svg { color: var(--honey-text); }
.sv-name { min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.sv-del { flex: none; width: 36px; height: 36px; display: grid; place-items: center; color: var(--text-2); }
.sv-del:hover { color: var(--danger-text); }
.sv-save-btn { display: flex; align-items: center; gap: 10px; min-height: 36px; padding: 0 8px; color: var(--honey-text); }
.sv-save-btn:hover { background: var(--bg-3); }

.facet-div { height: 1px; background: var(--line); margin: 12px 8px; }

@media (pointer: coarse) {
  .sv-open, .sv-save-btn { min-height: var(--tap); }
  .sv-del { width: var(--tap); height: var(--tap); }
}

/* Drawer with its own way out: close, or show what the filters leave. */
@media (max-width: 959px) {
  .panel {
    grid-column: 1; width: min(88vw, 366px); position: fixed; top: 0; bottom: 0; left: 0;
    z-index: 50; transform: translateX(-100%); visibility: hidden; transition: transform .2s ease, visibility .2s;
    box-shadow: var(--shadow-2);
    padding-top: env(safe-area-inset-top); padding-left: env(safe-area-inset-left);
    padding-bottom: calc(var(--nav-h, 60px) + env(safe-area-inset-bottom));
  }
  .panel.open { transform: translateX(0); visibility: visible; }
  .panel-head { padding: 12px 8px 12px 18px; }
  .panel-close { display: grid; place-items: center; width: var(--tap); height: var(--tap); border: none; border-radius: 9px; background: none; color: var(--text-1); }
  .panel-foot { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; padding: 12px 16px; border-top: 1px solid var(--line); }
  .panel-foot button { min-height: var(--tap); border-radius: 9px; font: inherit; font-size: var(--fs-small); font-weight: 600; }
  .pf-reset { border: 1px solid var(--line-2); background: none; color: var(--text-0); }
  .pf-reset:disabled { opacity: 0.5; cursor: default; }
  .pf-show { border: 1px solid var(--honey); background: var(--honey); color: #1a1206; }
}
</style>
