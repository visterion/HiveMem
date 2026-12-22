<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useScansStore } from '../../stores/scans'
import type { FacetKey } from '../../stores/scans'
import { useUiStore } from '../../stores/ui'
import { useAuthStore } from '../../stores/auth'
import { useLayout } from '../../composables/useLayout'
import { useSignalLabel } from '../../composables/useSignalLabel'
import { tagLabel } from './docDisplay'
import FacetGroup from './FacetGroup.vue'
import FilterPanel from '../shell/FilterPanel.vue'
import DialogShell from '../knowledge/DialogShell.vue'
import HmIcon from '../shell/HmIcon.vue'

const { t, n } = useI18n()
const store = useScansStore()
const ui = useUiStore()
const { isMobile } = useLayout()
const signalLabel = useSignalLabel()

/** Options worth offering: a single value covers everything, so it filters nothing. */
function useful(key: FacetKey) {
  const options = (store.facetCounts[key] ?? []).filter(o =>
    store.facets[key].has(o.value) || !(key === 'tag' && store.ubiquitousTags.has(o.value)))
  return options.length > 1 || store.facets[key].size ? options : []
}
const tagLabels = computed(() =>
  Object.fromEntries((store.facetCounts.tag ?? []).map(o => [o.value, tagLabel(o.value)])))
const signalLabels = computed(() =>
  Object.fromEntries((store.facetCounts.signal ?? []).map(o => [o.value, signalLabel(o.value)])))
const showLabel = computed(() => store.totalKnown
  ? t('scans.showCount', { n: n(store.shownCount) }, store.shownCount) : t('scans.show'))
/** The server refuses readers saved views altogether, even the list. */
const viewsAllowed = useAuthStore().role !== 'reader'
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

const naming = ref(false)
const viewName = ref('')
const saving = ref(false)
function closeNaming() { naming.value = false; viewName.value = '' }
async function onSaveView() {
  const name = viewName.value.trim()
  if (!name || saving.value) return
  saving.value = true
  try {
    await store.saveView(name, store.currentFilter())
    closeNaming()
  } catch {
    ui.pushToast('error', t('common.actionFailed'))
  } finally {
    saving.value = false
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
  if (viewsAllowed) store.loadSavedViews().catch(() => {}) // filtering works without them
})
</script>

<template>
  <FilterPanel :docked="!isMobile" :active="store.activeCount" :resettable="canSave" :show-label="showLabel" @reset="onReset">
    <h3 class="sv-title">{{ t('scans.savedViews') }}</h3>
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
    <button v-if="canSave && viewsAllowed" class="sv-save-btn" data-test="save-view" @click="naming = true">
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
      :labels="signalLabels"
      @toggle="onToggle"
    />

    <Teleport to="body">
      <DialogShell v-if="naming" :width="400" :title="t('scans.saveView')" data-test="save-view-dialog" @close="closeNaming">
        <form id="save-view" @submit.prevent="onSaveView">
          <label class="sv-field">{{ t('scans.viewName') }}<input v-model="viewName" data-autofocus data-test="view-name" autocomplete="off" /></label>
        </form>
        <template #footer>
          <button type="button" class="hm-btn" @click="closeNaming">{{ t('common.cancel') }}</button>
          <button type="submit" form="save-view" class="hm-btn primary" data-test="view-save" :disabled="!viewName.trim() || saving">{{ t('common.save') }}</button>
        </template>
      </DialogShell>
    </Teleport>
  </FilterPanel>
</template>

<style scoped>
/* Saved views */
button { cursor: pointer; }
button:focus-visible { outline: 2px solid var(--honey); outline-offset: -2px; }
.sv-title { margin: 0; font-size: var(--fs-small); font-weight: 600; color: var(--text-0); padding: 6px 8px 8px; }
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
.sv-field { display: flex; flex-direction: column; gap: 4px; font-size: var(--fs-small); font-weight: 500; }
.sv-field input { min-height: 40px; padding: 8px 12px; border: 1px solid var(--line-2); border-radius: 8px; background: var(--bg-0); color: var(--text-0); }
.sv-field input:focus { outline: 2px solid var(--honey); outline-offset: -1px; }
@media (pointer: coarse) { .sv-field input { min-height: var(--tap); } }
</style>
