<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useKnowledgeSearch, type KnowledgeFacetKey } from '../../composables/useKnowledgeSearch'
import { useFiltersDocked } from '../../composables/useFiltersDocked'
import { useSignalLabel } from '../../composables/useSignalLabel'
import { NO_REALM } from '../../composables/realmMeta'
import FilterPanel from '../shell/FilterPanel.vue'
import FacetGroup from '../scans/FacetGroup.vue'
import type { FacetValue } from '../../api/types'

// The filters of the search: a column beside the results, or a drawer where that has no room
// (small screens, and while a cell is open).
const { facets, facetCounts, loading, shown, limitReached, isHome, shownQuery, activeFilters, toggleFacet, clearFacets } = useKnowledgeSearch()
const { t, n } = useI18n()
const signalLabel = useSignalLabel()
const docked = useFiltersDocked()

// A chosen value stays in the list even when it has no hits, or it could not be switched off.
function options(field: KnowledgeFacetKey): FacetValue[] {
  const counted = facetCounts.value[field] ?? []
  const missing = [...facets[field]].filter(v => !counted.some(o => o.value === v))
  return [...counted, ...missing.map(value => ({ value, count: 0 }))]
}
const groups = computed(() => [
  { field: 'realm' as const, title: t('knowledge.facetsRealm'), max: 8, labels: { [NO_REALM]: t('knowledge.noRealm') } },
  { field: 'signal' as const, title: t('knowledge.facetsSignal'), labels: Object.fromEntries(options('signal').map(o => [o.value, signalLabel(o.value)])) },
  { field: 'tag' as const, title: t('knowledge.facetsTag'), max: 10 },
])
const nothing = computed(() => !loading.value && groups.value.every(g => !options(g.field).length))
const onToggle = (f: string, v: string) => toggleFacet(f as KnowledgeFacetKey, v)
const hits = computed(() => isHome.value ? t('common.close') : t('search.showHits', { n: `${n(shown.value.length)}${limitReached.value ? '+' : ''}` }, shown.value.length))
</script>

<template>
  <!-- The server counts words literally, the hits are found by meaning too: the numbers would not match. -->
  <FilterPanel :docked="docked" :active="activeFilters" :show-label="hits" @reset="clearFacets()">
    <FacetGroup
      v-for="g in groups" :key="g.field" :title="g.title" :field="g.field" :options="options(g.field)"
      :selected="facets[g.field]" :labels="g.labels" :max="g.max" :no-counts="!!shownQuery" @toggle="onToggle"
    />
    <p v-if="nothing" class="sp-nothing" data-test="filters-empty">{{ t('search.noFilters') }}</p>
  </FilterPanel>
</template>

<style scoped>
.sp-nothing { margin:0; padding:4px 8px; font-size:var(--fs-small); color:var(--text-2); }
</style>
