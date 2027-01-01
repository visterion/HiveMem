<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useCellStore } from '../../stores/cell'
import { useUiStore } from '../../stores/ui'
import { useKnowledgeSearch, type KnowledgeFacetKey, type KnowledgeSort } from '../../composables/useKnowledgeSearch'
import { useFiltersDocked } from '../../composables/useFiltersDocked'
import { useSignalLabel } from '../../composables/useSignalLabel'
import { cellTitle, formatDay, highlight, rowSnippet } from '../../composables/cellText'
import { NO_REALM, realmColorFor } from '../../composables/realmMeta'
import type { SearchMatch, SearchResult } from '../../api/types'
import HmIcon from '../shell/HmIcon.vue'
import LoadError from '../shell/LoadError.vue'
import StateMessage from '../shell/StateMessage.vue'
import SortMenu from '../scans/SortMenu.vue'

// Search field, filters in use and the list of hits; without a query the newest cells.
const emit = defineEmits<{ (e: 'open', cell: SearchResult): void; (e: 'create'): void }>()

const {
  query, facets, sort, facetCounts, shown, shownQuery, isHome, limitReached, archiveEmpty, loading, error,
  activeFilters, run, toggleFacet, setSort, clearFacets,
} = useKnowledgeSearch()
const cellStore = useCellStore()
const ui = useUiStore()
const docked = useFiltersDocked()
const { t, n, locale } = useI18n()
const signalLabel = useSignalLabel()

const field = ref<HTMLInputElement | null>(null)
const list = ref<HTMLElement | null>(null)

// ── Query ────────────────────────────────────────────────────────────────────
let timer: ReturnType<typeof setTimeout> | null = null
function stopTimer() { if (timer) { clearTimeout(timer); timer = null } }
watch(query, () => { stopTimer(); timer = setTimeout(submit, 180) })
onBeforeUnmount(stopTimer)
function submit() { stopTimer(); void run() }
function onEnter() {
  submit()
  if (window.matchMedia?.('(pointer:coarse)').matches) field.value?.blur() // puts the keyboard away
}
function clearQuery() { query.value = ''; submit(); field.value?.focus() }

const shortcut = /Mac|iP(hone|ad)/.test(navigator.platform) ? '⌘ K' : computed(() => (locale.value === 'de' ? 'Strg K' : 'Ctrl K')).value

// ── Heading, sorting, filters in use ─────────────────────────────────────────
const heading = computed(() => error.value ? '' : isHome.value ? t('search.recent')
  : t('search.hits', { n: `${n(shown.value.length)}${limitReached.value ? '+' : ''}` }, shown.value.length))
const sortOptions = computed<[string, string][]>(() => [
  ...(shownQuery.value ? [['relevance', t('knowledge.sortRelevance')] as [string, string]] : []),
  ['newest', t('scans.newestFirst')],
  ['oldest', t('scans.oldestFirst')],
  ['title', t('scans.titleAZ')],
])
// Without words there is no relevance; the server then answers newest first.
const sortShown = computed(() => (sort.value === 'relevance' && !shownQuery.value ? 'newest' : sort.value))

function facetLabel(field: KnowledgeFacetKey, value: string): string {
  if (field === 'realm') return value === NO_REALM ? t('knowledge.noRealm') : value
  return field === 'signal' ? signalLabel(value) : value
}
const inUse = computed(() => (['realm', 'signal', 'tag'] as const)
  .flatMap(field => [...facets[field]].map(value => ({ field, value, label: facetLabel(field, value) }))))
// Quick entry on the start page of a phone, where the filter column is not in sight.
const realmChips = computed(() => (docked.value || shownQuery.value || cellStore.currentId ? []
  : (facetCounts.value.realm ?? []).filter(o => !facets.realm.has(o.value))))

// ── Rows ─────────────────────────────────────────────────────────────────────
// Page numbers only when the matched passage carries them (design §3.7).
function pageLabel(m: SearchMatch | undefined): string | null {
  if (!m || m.page_from == null) return null
  if (m.page_to == null || m.page_to === m.page_from) return t('search.page', { n: m.page_from })
  return t('search.pageRange', { from: m.page_from, to: m.page_to })
}
const rows = computed(() => shown.value.map(c => ({
  cell: c,
  title: highlight(cellTitle(c), shownQuery.value),
  snippet: highlight(rowSnippet(c, shownQuery.value), shownQuery.value),
  day: formatDay(c.created_at, locale.value),
  page: pageLabel(c.match),
})))

const rowOf = (id: string | null) => list.value?.querySelector<HTMLElement>(`[data-id="${CSS.escape(id ?? '')}"]`)
function showRow(id: string | null) { rowOf(id)?.scrollIntoView?.({ block: 'nearest' }) }
function onRowKey(e: KeyboardEvent) {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
  const row = e.currentTarget as HTMLElement
  const next = (e.key === 'ArrowDown' ? row.nextElementSibling : row.previousElementSibling) as HTMLElement | null
  if (!next) return
  e.preventDefault()
  next.focus()
}

defineExpose({
  focusField: () => { field.value?.focus(); field.value?.select() },
  focusRow: (id: string | null) => rowOf(id)?.focus({ preventScroll: true }),
  showRow,
})
</script>

<template>
  <section class="stage-results" :aria-label="t('nav.search')">
    <div class="sr-top"><div class="sr-inner sr-head">
      <div class="sr-bar">
        <div class="sr-field">
          <HmIcon name="search" :size="20" />
          <input
            ref="field" v-model="query" type="search" data-test="search-field" enterkeyhint="search"
            autocomplete="off" autocapitalize="off" spellcheck="false"
            :placeholder="t('search.placeholder')" :aria-label="t('search.placeholder')" @keydown.enter="onEnter"
          />
          <button v-if="query" type="button" class="sr-clear" data-test="search-clear" :aria-label="t('search.clear')" @click="clearQuery">
            <HmIcon name="close" :size="18" />
          </button>
          <kbd v-else>{{ shortcut }}</kbd>
        </div>
        <button type="button" class="sr-new" data-test="reader-new" :aria-label="t('knowledge.newCell')" @click="emit('create')">
          <HmIcon name="plus" :size="20" /><span>{{ t('knowledge.newCell') }}</span>
        </button>
      </div>
    </div></div>

    <div class="sr-scroll"><div class="sr-inner">
      <div v-if="!archiveEmpty" class="sr-tools">
        <h2 class="sr-count" aria-live="polite">{{ loading && !rows.length && !isHome ? t('search.searching') : heading }}</h2>
        <SortMenu v-if="!isHome && rows.length > 1" :sort="sortShown" :options="sortOptions" @change="setSort($event as KnowledgeSort)" />
        <button
          v-if="!docked" type="button" :class="['sr-filter', { on: activeFilters }]" data-test="stage-filter"
          :aria-label="activeFilters ? t('search.filterOn', { n: activeFilters }) : t('search.filter')"
          :aria-expanded="ui.mobileDrawerOpen" @click="ui.setDrawer(true)"
        >
          <HmIcon name="filter" :size="18" /><span>{{ t('search.filter') }}</span><b v-if="activeFilters">{{ activeFilters }}</b>
        </button>
      </div>

      <div v-if="inUse.length || realmChips.length" class="sr-chips" data-hscroll>
        <button
          v-for="f in inUse" :key="f.field + f.value" type="button" class="sr-chip on" data-test="filter-chip"
          :aria-label="t('search.removeFilter', { name: f.label })" @click="toggleFacet(f.field, f.value)"
        >
          {{ f.label }}<HmIcon name="close" :size="14" />
        </button>
        <button
          v-for="r in realmChips" :key="r.value" type="button" class="sr-chip" data-test="realm-chip"
          @click="toggleFacet('realm', r.value)"
        >
          <span class="dot" :style="{ background: realmColorFor(r.value === NO_REALM ? null : r.value) }" />
          {{ facetLabel('realm', r.value) }}<small>{{ n(r.count) }}</small>
        </button>
      </div>

      <div v-if="rows.length" ref="list" :class="['rows', { stale: loading }]">
        <button
          v-for="{ cell: c, title, snippet, day, page } in rows" :key="c.id" type="button" :data-id="c.id"
          :class="['row', { sel: cellStore.currentId === c.id }]" :aria-current="cellStore.currentId === c.id || undefined"
          @click="emit('open', c)" @keydown="onRowKey"
        >
          <span class="row-title"><template v-for="(p, i) in title" :key="i"><mark v-if="p.hit">{{ p.text }}</mark><template v-else>{{ p.text }}</template></template></span>
          <span v-if="snippet.length" class="row-snip" :data-test="c.match ? 'row-match' : 'row-snippet'"><template v-for="(p, i) in snippet" :key="i"><mark v-if="p.hit">{{ p.text }}</mark><template v-else>{{ p.text }}</template></template></span>
          <span class="row-meta">
            <span class="row-realm"><span class="dot" :style="{ background: realmColorFor(c.realm) }" />{{ c.realm ?? t('knowledge.noRealm') }}</span>
            <span v-if="c.signal">{{ signalLabel(c.signal) }}</span>
            <span v-if="day">{{ day }}</span>
            <span v-if="page" data-test="row-match-page">{{ page }}</span>
          </span>
        </button>
      </div>

      <LoadError v-else-if="error" :title="t('search.searchError')" data-test="search-error" @retry="run()" />
      <div v-else-if="loading" class="sr-skeleton" data-test="search-skeleton" aria-hidden="true"><div v-for="n in 6" :key="n" /></div>
      <StateMessage v-else-if="archiveEmpty" data-test="archive-empty" :title="t('search.emptyTitle')" :text="t('search.emptyText')">
        <button type="button" class="hm-btn primary" @click="emit('create')">{{ t('knowledge.newCell') }}</button>
      </StateMessage>
      <StateMessage
        v-else data-test="no-hits" :title="shownQuery ? t('search.noHits', { q: shownQuery }) : t('search.noHitsFiltered')"
        :text="t(activeFilters ? 'search.noHitsFilteredHint' : 'search.noHitsHint')"
      >
        <button v-if="activeFilters" type="button" class="hm-btn" @click="clearFacets()">{{ t('search.reset') }}</button>
        <button v-else type="button" class="hm-btn" @click="clearQuery">{{ t('search.clear') }}</button>
      </StateMessage>
    </div></div>
  </section>
</template>

<style scoped>
.stage-results { height:100%; min-width:0; display:flex; flex-direction:column; overflow:hidden; container-type:inline-size; }
/* The bar stands above the scrolling part, so the sky shows through behind it. */
.sr-scroll { flex:1; min-height:0; overflow:hidden scroll; }
.sr-inner { width:100%; max-width:848px; margin:0 auto; padding:0 24px 40px; }
.sr-head { padding-bottom:0; }
/* Both always keep room for a scroll bar (this one never needs it), so bar and list share their edges.
   Not scrollbar-gutter: WebKit ignores it here. */
.sr-top { flex:none; overflow:hidden scroll; }
.sr-bar { display:flex; gap:12px; padding:16px 0 12px; }
.sr-field { flex:1; min-width:0; height:48px; display:flex; align-items:center; gap:10px; padding:0 14px; color:var(--text-2);
  background:var(--bg-2); border:1px solid var(--line-2); border-radius:12px; }
.sr-field:focus-within { border-color:var(--honey-text); box-shadow:0 0 0 1px var(--honey-text); }
.sr-field > svg { flex:none; }
.sr-field input { flex:1; min-width:0; height:46px; padding:0; border:none; outline:none; background:none; color:var(--text-0); font-size:16px; appearance:none; }
.sr-field input::-webkit-search-cancel-button { display:none; }
.sr-clear { flex:none; width:44px; height:44px; margin-right:-13px; display:grid; place-items:center; border:none; border-radius:10px;
  background:none; color:var(--text-1); cursor:pointer; }
.sr-field kbd { display:none; flex:none; padding:2px 6px; border:1px solid var(--line-2); border-radius:6px; font-family:var(--font-sans);
  font-size:var(--fs-label); color:var(--text-2); }
@media (hover:hover) and (pointer:fine) { .sr-field kbd { display:block; } }
.sr-new { flex:none; min-width:48px; height:48px; display:inline-flex; align-items:center; justify-content:center; gap:8px; padding:0 16px 0 12px;
  border:1px solid var(--line-honey); border-radius:12px; background:var(--honey-dim); color:var(--honey-text);
  font-size:var(--fs-body); font-weight:600; white-space:nowrap; cursor:pointer; }
.sr-new:hover { border-color:currentColor; }

.sr-tools { display:flex; align-items:center; gap:8px; min-height:44px; margin-top:4px; }
.sr-count { margin:0 auto 0 0; white-space:nowrap; font-family:var(--font-display); font-size:var(--fs-h3); font-weight:600; color:var(--text-0); }
.sr-filter { display:inline-flex; align-items:center; gap:8px; min-height:40px; padding:0 12px; border:1px solid var(--line-2); border-radius:9px;
  background:var(--bg-2); color:var(--text-1); font-size:var(--fs-small); cursor:pointer; }
.sr-filter:hover { color:var(--text-0); background:var(--bg-3); }
.sr-filter.on { border-color:var(--line-honey); background:var(--honey-dim); color:var(--honey-text); }
.sr-filter b { min-width:20px; padding:0 5px; border-radius:10px; background:var(--honey); color:var(--on-honey); font-size:var(--fs-label); line-height:20px; text-align:center; }

.sr-chips { display:flex; gap:8px; margin:8px -24px 0; padding:0 24px 4px; overflow-x:auto; scrollbar-width:none; }
.sr-chips::-webkit-scrollbar { display:none; }
.sr-chip { flex:none; display:inline-flex; align-items:center; gap:8px; min-height:36px; padding:0 14px; border:1px solid var(--line-2); border-radius:22px;
  background:none; color:var(--text-0); font-size:var(--fs-small); cursor:pointer; }
.sr-chip small { font-size:var(--fs-label); color:var(--text-2); }
.sr-chip:hover { background:var(--bg-3); }
.sr-chip.on { border-color:var(--line-honey); background:var(--honey-dim); color:var(--honey-text); }
.dot { flex:none; width:8px; height:8px; border-radius:2px; transform:rotate(45deg); }

.rows { margin:8px -12px 0; transition:opacity .15s; }
.rows.stale { opacity:.6; }
.row { display:flex; flex-direction:column; gap:4px; width:100%; padding:14px 12px; border:none; border-bottom:1px solid var(--line);
  background:none; text-align:left; font:inherit; cursor:pointer; }
.row:last-child { border-bottom-color:transparent; }
.row:hover { background:var(--bg-3); }
.row.sel { background:linear-gradient(var(--honey-dim), var(--honey-dim)) var(--bg-0); /* solid: the sky would cost contrast */ box-shadow:inset 3px 0 0 var(--honey); }
.row-title, .row-snip { display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:2; overflow:hidden; overflow-wrap:anywhere; }
.row-title { font-size:var(--fs-body); font-weight:600; line-height:1.35; color:var(--text-0); }
.row-snip { font-size:var(--fs-small); line-height:1.45; color:var(--text-1); }
.row mark { background:var(--honey-glow); color:var(--text-0); border-radius:3px; }
.row-meta { display:flex; flex-wrap:wrap; align-items:center; column-gap:14px; margin-top:2px; font-size:var(--fs-label); color:var(--text-2); }
.row-realm { display:inline-flex; align-items:center; gap:7px; }

.sr-skeleton { display:flex; flex-direction:column; gap:12px; margin-top:16px; }
.sr-skeleton div { height:78px; border:1px solid var(--line); border-radius:10px; background:var(--bg-2); animation:sr-pulse 1.4s ease-in-out infinite; }
@keyframes sr-pulse { 50% { opacity:.45; } }

:is(.sr-clear, .sr-new, .sr-filter, .sr-chip):focus-visible { outline:2px solid var(--honey-text); outline-offset:2px; }
.sr-chip:focus-visible, .row:focus-visible { outline:2px solid var(--honey-text); outline-offset:-2px; }

@media (pointer:coarse) { .sr-filter, .sr-chip { min-height:var(--tap); } }
@media (prefers-reduced-motion:reduce) { .sr-skeleton div { animation:none; } }
@container (max-width: 560px) {
  .sr-inner { padding-inline:16px; }
  .sr-bar { padding:12px 0 8px; gap:8px; }
  .sr-chips { margin-inline:-16px; padding-inline:16px; }
  .sr-new { padding:0; }
  .sr-new span { display:none; }
}
.sr-tools :deep(.sort-btn) { white-space:nowrap; }
/* Beside the sort button there is no room for the word; the button keeps its accessible name. */
@container (max-width: 440px) { .sr-tools:has(.sortmenu) .sr-filter span { display:none; } }
</style>
