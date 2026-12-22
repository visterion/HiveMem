<script setup lang="ts">
import { computed, nextTick, ref, watch, onMounted, onUnmounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { useScansStore } from '../../stores/scans'
import { FACET_KEYS, STATUS_VIEWS } from '../../stores/scans'
import type { FacetKey, StatusView } from '../../stores/scans'
import { useUiStore } from '../../stores/ui'
import { useLayout } from '../../composables/useLayout'
import DocCard from './DocCard.vue'
import DocTable from './DocTable.vue'
import SortMenu from './SortMenu.vue'
import BulkBar from './BulkBar.vue'
import { tagLabel } from './docDisplay'
import HmIcon from '../shell/HmIcon.vue'

const { t } = useI18n()
const store = useScansStore()
const ui = useUiStore()
const { isMobile } = useLayout()
// Optional: some unit tests mount ScansResults without a router installed.
const route = useRoute()

// A failed reload ends up in store.loadState and shows an error with a retry, never the
// misleading "no results" (E5).
function doReload() { return store.refresh() }

// Local debounced query, kept in sync when the store's query changes elsewhere
// (e.g. saved views or programmatic resets).
const q = ref(store.query)
watch(() => store.query, v => { if (v !== q.value) q.value = v })
let debounceTimer: ReturnType<typeof setTimeout> | null = null

function onInput() {
  if (debounceTimer) clearTimeout(debounceTimer)
  debounceTimer = setTimeout(() => {
    debounceTimer = null
    store.setQuery(q.value)
    doReload()
  }, 200)
}

onUnmounted(() => { if (debounceTimer) { clearTimeout(debounceTimer); debounceTimer = null } })

// Infinite scroll: the store already exposes loadMore()/hasMore (M54), but nothing
// called it — results silently capped at PAGE_SIZE. Observe a sentinel at the end
// of the scroll container and page in more while it's visible (H8).
const canvasEl = ref<HTMLElement | null>(null)
const sentinelEl = ref<HTMLElement | null>(null)
const moreError = ref(false)
let sentinelObserver: IntersectionObserver | null = null

async function loadNextPage(): Promise<boolean> {
  if (!store.hasMore || store.loading) return false
  try {
    await store.loadMore()
    return true
  } catch {
    moreError.value = true
    return false
  }
}

// The observer only reports changes. When year, correspondent or signal leave few of the
// loaded rows, the sentinel simply stays visible, so keep paging until the view is full.
function sentinelInView(): boolean {
  if (!sentinelEl.value || !canvasEl.value) return false
  return sentinelEl.value.getBoundingClientRect().top < canvasEl.value.getBoundingClientRect().bottom
}
async function fillView() {
  await nextTick()
  while (!moreError.value && sentinelInView() && await loadNextPage()) await nextTick()
}

async function retryMore() {
  moreError.value = false
  if (await loadNextPage()) await fillView()
}

// Whoever started the reload (toolbar, filter panel, bulk action): start paging afresh.
watch(() => store.reloading, running => {
  if (running) return
  moreError.value = false
  if (store.loadState === 'ok') fillView()
})

onMounted(() => {
  if (typeof IntersectionObserver === 'undefined') return
  sentinelObserver = new IntersectionObserver(async entries => {
    if (!moreError.value && entries.some(e => e.isIntersecting) && await loadNextPage()) await fillView()
  })
  if (sentinelEl.value) sentinelObserver.observe(sentinelEl.value)
})
onUnmounted(() => { sentinelObserver?.disconnect(); sentinelObserver = null })

function onSort(v: string) {
  store.setSort(v as 'newest' | 'oldest' | 'title')
  doReload()
}

function onFacetChip(key: FacetKey, val: string) {
  store.toggleFacet(key, val)
  doReload()
}

function onClearFacets() {
  store.clearFacets()
  doReload()
}

function onStatus(v: StatusView) {
  store.setStatusView(v)
  doReload()
}

function searchAllStates() { onStatus('all') }

/** The error takes the place of the rows. */
const failed = computed(() => store.loadState === 'failed' && !store.reloading)

/** Count per segment. Not while searching: facets count full-text matches, the list shows semantic ones. */
function statusCount(v: StatusView): number | null {
  const buckets = store.facetCounts.status
  if (v === 'all' || store.query.trim() || !buckets) return null
  return buckets.find(b => b.value === v)?.count ?? 0
}

const chips = computed(() => FACET_KEYS.flatMap(key =>
  [...store.facets[key]].map(val => ({ key, val, label: key === 'tag' ? tagLabel(val) : val }))))

const emptyText = computed(() => {
  const filtered = store.activeCount > 0 || !!store.query.trim()
  if (!filtered && store.statusView === 'pending') return { title: t('scans.nothingPending'), sub: t('scans.nothingPendingSub') }
  if (!filtered && store.statusView === 'rejected') return { title: t('scans.noRejected'), sub: '' }
  return { title: t('scans.noResults'), sub: filtered ? t('scans.noResultsSub') : '' }
})

onMounted(async () => {
  doReload()
  // Deep link: /scans?doc=<id> opens the reader for that document directly.
  const doc = route?.query.doc
  if (typeof doc === 'string') {
    await store.load()
    await store.openDocument(doc, 'document')
  }
})
</script>

<template>
  <div class="scans-stage">
    <div class="scans-toolbar">
      <div class="searchbar">
        <HmIcon name="search" :size="18" />
        <input
          v-model="q"
          class="search-input"
          type="text"
          enterkeyhint="search"
          :placeholder="isMobile ? t('scans.searchShort') : t('scans.searchPlaceholder')"
          :aria-label="t('scans.searchPlaceholder')"
          @input="onInput"
        />
      </div>

      <div class="tools">
        <button
          v-if="isMobile"
          :class="['filter-btn', { on: store.activeCount > 0 }]"
          data-test="scans-filter"
          :aria-label="store.activeCount ? t('scans.filterWithCount', { n: store.activeCount }) : t('scans.filter')"
          :aria-expanded="ui.mobileDrawerOpen"
          @click="ui.toggleDrawer()"
        >
          <HmIcon name="filter" :size="16" /> {{ t('scans.filter') }}
          <span v-if="store.activeCount" class="filter-count">{{ store.activeCount }}</span>
        </button>

        <SortMenu :sort="store.sort" :compact="isMobile" :align="isMobile ? 'left' : 'right'"
                  :fixed="store.query.trim() ? t('scans.relevance') : undefined" @change="onSort" />

        <div class="toggle" role="group" :aria-label="t('scans.view')">
          <button
            :class="['toggle-btn', { active: store.mode === 'grid' }]"
            :title="t('scans.gridView')" :aria-label="t('scans.gridView')" :aria-pressed="store.mode === 'grid'"
            @click="store.setMode('grid')"
          >
            <HmIcon name="grid" :size="18" />
          </button>
          <button
            :class="['toggle-btn', { active: store.mode === 'list' }]"
            :title="t('scans.listView')" :aria-label="t('scans.listView')" :aria-pressed="store.mode === 'list'"
            @click="store.setMode('list')"
          >
            <HmIcon name="list" :size="18" />
          </button>
        </div>
      </div>
    </div>

    <div ref="canvasEl" :class="['scan-canvas', { selecting: store.selectedIds.length > 0 }]" :aria-busy="store.reloading">
      <div class="seg" role="group" :aria-label="t('scans.status')">
        <button
          v-for="v in STATUS_VIEWS" :key="v"
          :class="['seg-btn', { on: store.statusView === v }]" :data-test="'status-' + v"
          :aria-pressed="store.statusView === v"
          @click="onStatus(v)"
        >
          {{ t('scans.' + v) }}<span v-if="statusCount(v) !== null" class="seg-ct">{{ statusCount(v) }}</span>
        </button>
      </div>

      <div class="res-bar">
        <span v-if="store.totalKnown && !failed" class="res-count">
          <template v-if="store.hasMore && store.filtered.length === store.results.length && store.totalDocs > store.results.length">
            {{ t('scans.itemsOfTotal', { loaded: store.results.length, total: store.totalDocs }) }}
          </template>
          <template v-else>{{ t('scans.count', { n: store.filtered.length }, store.filtered.length) }}</template>
        </span>
        <button
          v-for="c in chips" :key="c.key + '-' + c.val"
          class="fchip" :aria-label="t('scans.removeFilter', { name: c.label })"
          @click="onFacetChip(c.key, c.val)"
        >
          <span class="fchip-pill"><span class="fchip-lbl">{{ c.label }}</span><HmIcon name="close" :size="12" /></span>
        </button>
        <button v-if="store.activeCount > 0" class="fchip clear" :aria-label="t('scans.resetFilters')" @click="onClearFacets">{{ t('scans.reset') }}</button>
      </div>

      <div v-if="failed" class="empty error">
        <HmIcon name="scans" :size="44" />
        <span class="empty-title">{{ t('scans.loadError') }}</span>
        <button class="retry-btn" @click="doReload">{{ t('common.retry') }}</button>
      </div>

      <div v-else-if="store.reloading && store.results.length === 0" class="docgrid" data-test="scans-loading">
        <div v-for="i in 8" :key="i" class="skeleton" />
      </div>

      <!-- Gated on loadState: a failed load must not show "no results" —
           that's misleading when the real problem is a network/backend error (E5).
           Gated on hasMore: a later page can still hold a match. -->
      <div v-else-if="store.filtered.length === 0 && !store.loading && !store.hasMore && store.loadState === 'ok'" class="empty">
        <HmIcon name="document" :size="44" />
        <span class="empty-title">{{ emptyText.title }}</span>
        <span v-if="emptyText.sub">{{ emptyText.sub }}</span>
        <button v-if="store.query.trim() && store.statusView !== 'all'" class="retry-btn" @click="searchAllStates">
          {{ t('scans.searchAllStates') }}
        </button>
        <button v-else-if="store.activeCount > 0" class="retry-btn" @click="onClearFacets">{{ t('scans.resetFilters') }}</button>
      </div>

      <!-- While reloading these are the old rows: not to be opened or selected any more. -->
      <div
        v-else-if="store.mode === 'grid'" :class="['docgrid', { stale: store.reloading }]"
        :inert="store.reloading || undefined"
      >
        <DocCard
          v-for="d in store.filtered"
          :key="d.id"
          :d="d"
          :q="store.query"
          :selected="store.selection.has(d.id)"
          :hidden-tags="store.ubiquitousTags"
          @open="store.openDocument(d.id, 'document')"
          @openInfo="store.openDocument(d.id, 'info')"
          @select="store.toggleSelect(d.id)"
        />
      </div>

      <DocTable
        v-else
        :class="{ stale: store.reloading }"
        :inert="store.reloading || undefined"
        :rows="store.filtered"
        :q="store.query"
        :selection="store.selection"
        :hidden-tags="store.ubiquitousTags"
        @open="store.openDocument"
        @select="store.toggleSelect"
      />

      <div v-if="store.searchTruncated" class="list-hint">{{ t('scans.searchTruncated') }}</div>
      <div v-if="store.loading && !store.reloading" class="list-hint" role="status">{{ t('scans.loadingMore') }}</div>
      <div v-if="moreError" class="list-hint">
        {{ t('scans.loadError') }} <button class="retry-btn" @click="retryMore">{{ t('common.retry') }}</button>
      </div>
      <div ref="sentinelEl" class="scroll-sentinel" />
    </div>

    <BulkBar v-if="store.selectedIds.length > 0 && !failed" />
  </div>
</template>

<style scoped>
/* The filter panel takes a varying share of the window, so the stage's own width
   (a container query), not the viewport's, decides how the toolbar folds. */
.scans-stage {
  container-type: inline-size;
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  position: relative;
}

/* ── Toolbar ── */
.scans-toolbar {
  position: relative;
  z-index: 5; /* the sort menu opens over the list */
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px 24px;
  border-bottom: 1px solid var(--line);
  flex-shrink: 0;
}
.tools { display: flex; align-items: center; gap: 8px; flex: none; }

.searchbar {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 1;
  min-width: 0;
  min-height: 38px;
  background: var(--bg-2);
  border: 1px solid var(--line-2);
  border-radius: 9px;
  padding: 0 12px;
  color: var(--text-2);
}
.searchbar:focus-within { border-color: var(--honey); }
.searchbar svg { flex: none; }
.search-input {
  border: none;
  outline: none;
  background: transparent;
  font-family: inherit;
  font-size: var(--fs-small);
  color: var(--text-0);
  width: 100%;
  min-width: 0;
}

.filter-btn {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-height: 38px;
  padding: 0 11px;
  border: 1px solid var(--line-2);
  border-radius: 9px;
  background: var(--bg-2);
  color: var(--text-1);
  font-size: var(--fs-small);
  white-space: nowrap;
  cursor: pointer;
}
.filter-btn.on { color: var(--text-0); border-color: var(--honey); }
.filter-count {
  min-width: 20px;
  padding: 0 5px;
  border-radius: 10px;
  background: var(--honey);
  color: #1a1206;
  font-size: var(--fs-label);
  font-weight: 600;
  line-height: 20px;
  text-align: center;
}

.toggle {
  display: flex;
  flex: none;
  border: 1px solid var(--line-2);
  border-radius: 9px;
  background: var(--bg-2);
  overflow: hidden;
}
.toggle-btn {
  display: grid;
  place-items: center;
  width: 40px;
  min-height: 36px;
  background: none;
  border: none;
  color: var(--text-2);
  cursor: pointer;
  transition: background 0.12s, color 0.12s;
}
.toggle-btn:hover { color: var(--text-0); }
.toggle-btn.active { background: var(--honey-dim); color: var(--honey-text); }

button:focus-visible { outline: 2px solid var(--honey); outline-offset: -2px; }

/* ── Scrolling part: status, count, documents ── */
.scan-canvas {
  flex: 1;
  overflow-y: auto;
  padding: 16px 24px 32px;
  min-height: 0;
}
.scan-canvas.selecting { padding-bottom: 140px; }

.seg {
  display: inline-flex;
  max-width: 100%;
  padding: 3px;
  gap: 2px;
  border-radius: 11px;
  background: var(--bg-3);
  border: 1px solid var(--line);
}
.seg-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 32px;
  padding: 0 14px;
  border: none;
  border-radius: 8px;
  background: none;
  color: var(--text-1);
  font-size: var(--fs-small);
  white-space: nowrap;
  cursor: pointer;
}
.seg-btn:hover { color: var(--text-0); }
.seg-btn.on { background: var(--raise); color: var(--text-0); font-weight: 600; box-shadow: 0 1px 3px rgba(0, 0, 0, 0.22); }
.seg-ct { font-size: var(--fs-label); font-weight: 400; color: var(--text-2); font-variant-numeric: tabular-nums; }
.seg-btn.on .seg-ct { color: var(--text-1); }

.res-bar { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 8px; min-height: 44px; }
.res-count { font-size: 13px; color: var(--text-2); white-space: nowrap; margin-right: 4px; }

.fchip {
  max-width: 100%;
  min-height: 36px;
  padding: 0;
  display: inline-flex;
  align-items: center;
  border: none;
  border-radius: 9px;
  background: none;
  color: var(--text-0);
  font-size: 13px;
  cursor: pointer;
}
.fchip-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  min-height: 30px;
  padding: 0 10px;
  border-radius: 8px;
  border: 1px solid var(--line-honey);
  background: var(--honey-dim);
}
.fchip:hover .fchip-pill { border-color: var(--honey); }
.fchip-pill svg { flex: none; }
.fchip-lbl { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.fchip.clear { padding: 0 6px; color: var(--text-1); text-decoration: underline; text-underline-offset: 3px; }
.fchip.clear:hover { color: var(--text-0); }

.docgrid { display: grid; grid-template-columns: repeat(auto-fill, minmax(210px, 1fr)); gap: 16px; }
.stale { opacity: 0.55; transition: opacity 0.15s 0.15s; }
.skeleton { height: 230px; border-radius: 12px; background: var(--bg-2); border: 1px solid var(--line); animation: pulse 1.4s ease-in-out infinite; }
@keyframes pulse { 50% { opacity: 0.45; } }
@media (prefers-reduced-motion: reduce) { .skeleton { animation: none; } }

/* Same breakpoint as the horizontal card in DocCard. */
@media (max-width: 599px), (max-height: 500px) {
  .docgrid { grid-template-columns: repeat(auto-fill, minmax(min(320px, 100%), 1fr)); gap: 10px; }
  .skeleton { height: 112px; }
}

/* ── Empty, error, end of list ── */
.empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 56px 20px;
  color: var(--text-1);
  font-size: var(--fs-small);
  text-align: center;
}
.empty > svg { color: var(--text-3); opacity: 0.6; margin-bottom: 4px; }
.empty-title { font-size: var(--fs-h3); font-weight: 600; color: var(--text-0); }
.empty.error .empty-title { color: var(--danger-text); }
.retry-btn {
  min-height: 36px;
  margin-top: 8px;
  padding: 0 16px;
  font-size: var(--fs-small);
  color: var(--text-0);
  background: var(--bg-3);
  border: 1px solid var(--line-2);
  border-radius: 9px;
  cursor: pointer;
}
.scroll-sentinel { height: 1px; }
.list-hint { text-align: center; font-size: 13px; color: var(--text-2); padding: 16px 0; }

@container (max-width: 599px) {
  /* The search field takes its own line; filter, sort and view share the second. */
  .scans-toolbar { flex-direction: column; align-items: stretch; padding: 10px 16px; }
  .searchbar { flex: none; }
  .tools .toggle { margin-left: auto; }
  .scan-canvas { padding-inline: 16px; padding-top: 12px; }
  .seg { display: flex; }
  .seg-btn { flex: 1 1 auto; padding: 0 6px; gap: 5px; }
}
@container (max-width: 359px) { .seg-ct { display: none; } }

@media (pointer: coarse) {
  .searchbar, .filter-btn, .toggle-btn, .seg-btn, .fchip, .retry-btn { min-height: var(--tap); }
  .toggle-btn { width: var(--tap); }
  .fchip-pill { min-height: 36px; }
}
</style>
