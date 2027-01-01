<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useCellStore } from '../stores/cell'
import { useReaderStore } from '../stores/reader'
import { useCanvasStore } from '../stores/canvas'
import { useHiveGraphStore } from '../stores/hiveGraph'
import { titleOrName } from '../api/cellLabel'
import { realmColorFor } from '../composables/realmMeta'
import { colorForRelation } from '../graph/colors'
import { hiveColor } from '../graph/hive/tones'
import type { Tunnel } from '../api/types'
import type { GraphTrail } from '../composables/useGraphTrail'
import HmIcon from './shell/HmIcon.vue'

/**
 * With a trail, the header has buttons to walk back and forward along it. `onStage`: shown over the
 * 3D view, whose colours it takes.
 */
const props = defineProps<{ trail?: GraphTrail; onStage?: boolean }>()

const cellStore = useCellStore()
const reader = useReaderStore()
const canvas = useCanvasStore()
const hive = useHiveGraphStore()
const { t, te } = useI18n()
const d = computed(() => cellStore.current)

// The graph's own row of a cell, which carries the title.
const graphCell = (id: string) => hive.byId.get(id) ?? canvas.cells.find(c => c.id === id)
const heading = computed(() => {
  if (!d.value) return ''
  const cell = d.value.cell
  return titleOrName({ ...cell, title: graphCell(cell.id)?.title })
})
// The heading may be the summary itself: do not print it twice.
const summary = computed(() => {
  const s = d.value?.cell.summary?.trim()
  return s && s !== heading.value ? s : ''
})
const neighbours = computed(() => {
  if (!d.value) return []
  const id = d.value.cell.id
  return d.value.tunnels.map((tunnel: Tunnel) => {
    const target = tunnel.to_cell === id ? tunnel.from_cell : tunnel.to_cell
    return { tunnel, target, cell: graphCell(target) }
  }).filter(n => !hive.missing.has(n.target))
})
const links = computed(() => neighbours.value.map(({ tunnel, target, cell }) =>
  ({ tunnel, target, title: cell ? titleOrName(cell) : t('graph.unknownCell') })))
// Once the hive is there, each neighbour must be part of it to fly in; a title from the 2D
// graph is not enough. A string, so that only a changed set of ids asks again.
const unknown = computed(() => neighbours.value
  .filter(n => !hive.byId.has(n.target) && (hive.data || !n.cell)).map(n => n.target).join(','))
watch(unknown, ids => { if (ids) void hive.ensure(ids.split(',')) }, { immediate: true })
function relation(name: string): string {
  return te(`knowledge.relations.${name}`) ? t(`knowledge.relations.${name}`) : name.replace(/_/g, ' ')
}

function openReader() { if (d.value) reader.openReader(d.value.cell.id) }
function jumpTo(id: string) {
  canvas.setHover(null)
  void hive.open(id)
}
const realmColor = computed(() => {
  const realm = d.value?.cell.realm
  return props.onStage ? hiveColor(realm) : realmColorFor(realm)
})

// What opened the cell, a hit or a link, is gone by now. Focus that is still somewhere stays there.
const title = ref<HTMLElement | null>(null)
watch(() => (cellStore.loading ? null : d.value?.cell.id), async id => {
  if (!id) return
  await nextTick()
  const at = document.activeElement
  if (!at || at === document.body || (at as HTMLButtonElement).disabled) title.value?.focus({ preventScroll: true })
}, { immediate: true, flush: 'post' })
</script>

<template>
  <aside v-if="cellStore.loading || d" class="scan glass" :aria-label="t('graph.panel')" :aria-busy="cellStore.loading">
    <header>
      <div class="bar">
        <div v-if="d && !cellStore.loading" class="meta">
          <span class="edge"><span class="dot hm-dot" :style="{ background: realmColor }" /></span>
          <span class="realm">{{ d.cell.realm ?? t('knowledge.noRealm') }}</span>
        </div>
        <div v-else class="meta" />
        <template v-if="trail">
          <button class="icon" data-test="trail-back" :aria-label="t('graph.back')" :title="t('graph.back')" :disabled="!trail.canBack" @click="trail.back()">
            <HmIcon name="back" :size="20" />
          </button>
          <button class="icon" data-test="trail-forward" :aria-label="t('graph.forward')" :title="t('graph.forward')" :disabled="!trail.canForward" @click="trail.forward()">
            <HmIcon name="forward" :size="20" />
          </button>
        </template>
        <button class="icon ring" data-testid="scan-panel-close" :aria-label="t('common.close')" @click="hive.close()">
          <HmIcon name="close" :size="20" />
        </button>
      </div>
      <h2 v-if="d && !cellStore.loading" ref="title" tabindex="-1"><span class="grad-title">{{ heading }}</span></h2>
    </header>
    <div v-if="cellStore.loading" class="body waiting" data-test="scan-panel-skeleton">
      <div class="skeleton-line" style="width:85%;height:24px" />
      <div class="skeleton-line" style="width:60%;height:24px" />
      <div class="skeleton-line" style="width:100%;height:96px" />
    </div>
    <div v-else-if="d" :key="d.cell.id" class="body">
      <p v-if="summary" class="lead">{{ summary }}</p>
      <section v-if="d.cell.key_points?.length">
        <h3>{{ t('knowledge.keyPoints') }}</h3>
        <ul class="points"><li v-for="k in d.cell.key_points" :key="k">{{ k }}</li></ul>
      </section>
      <section v-if="d.cell.insight" class="insight">
        <h3>{{ t('knowledge.insight') }}</h3>
        <p>{{ d.cell.insight }}</p>
      </section>
      <section v-if="links.length">
        <h3>{{ t('knowledge.links') }} <span class="num">{{ links.length }}</span></h3>
        <button v-for="l in links" :key="l.tunnel.id" class="tunnel" @click="jumpTo(l.target)"
          @pointerenter="canvas.setHover(l.target)" @pointerleave="canvas.setHover(null)">
          <span class="rel"><span class="dot" :style="{ background: colorForRelation(l.tunnel.relation) }" />{{ relation(l.tunnel.relation) }}</span>
          <span class="to">{{ l.title }}</span>
          <span v-if="l.tunnel.note" class="note">{{ l.tunnel.note }}</span>
        </button>
      </section>
      <section v-if="d.facts.length">
        <h3>{{ t('graph.facts') }} <span class="num">{{ d.facts.length }}</span></h3>
        <dl class="facts">
          <div v-for="f in d.facts" :key="f.id"><dt>{{ f.predicate.replace(/_/g, ' ') }}</dt><dd>{{ f.object }}</dd></div>
        </dl>
      </section>
      <section v-if="d.cell.content">
        <h3>{{ t('knowledge.text') }}</h3>
        <div class="content">{{ d.cell.content }}</div>
      </section>
    </div>
    <footer v-if="d && !cellStore.loading"><button class="hm-btn primary open" data-test="scan-panel-open" @click="openReader">{{ t('graph.open') }}</button></footer>
  </aside>
</template>

<style scoped>
.scan { min-height:0; display:flex; flex-direction:column; overflow:hidden;
  box-shadow:var(--shadow-2), 0 10px 40px -12px var(--honey-glow);
  animation:panel-in .45s cubic-bezier(.2,.8,.2,1); }
header { flex:none; padding:10px 10px 14px 24px; }
.bar { display:flex; align-items:center; }
.meta { flex:1; display:flex; align-items:center; gap:10px; min-width:0; font-weight:600; color:var(--honey-text); }
.realm { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.dot { flex:none; width:8px; height:8px; border-radius:50%; }
/* Keeps the bone tones visible on the light surface. */
.edge { flex:none; display:flex; filter:drop-shadow(0 0 .8px var(--text-1)); }
.meta .dot { width:16px; height:18px; border-radius:0; }
h2 { margin:4px 14px 0 0; font-family:var(--font-display); font-size:var(--fs-h1); font-weight:600; line-height:1.14; letter-spacing:-.015em; }
h2:focus { outline:none; }
h2:focus-visible { outline:2px solid var(--honey-text); outline-offset:4px; border-radius:6px; }
h2 span { display:-webkit-box; -webkit-line-clamp:4; -webkit-box-orient:vertical; overflow:hidden; overflow-wrap:anywhere; text-wrap:balance; }
.icon { flex:none; width:44px; height:44px; display:grid; place-items:center; border:none; border-radius:50%;
  background:none; color:var(--text-1); cursor:pointer; }
@media (hover:hover) { .icon:hover:not(:disabled) { background:var(--honey-dim); color:var(--honey-text); } }
.icon.ring { border:1px solid var(--line-2); }
.icon:disabled { opacity:.35; cursor:default; }

.body { flex:1; min-height:0; overflow:hidden auto; overscroll-behavior:contain; padding:2px 24px 22px; font-size:var(--fs-body);
  scrollbar-width:thin; scrollbar-color:var(--line-2) transparent; }
.waiting { display:flex; flex-direction:column; gap:12px; }
.body p { margin:0; color:var(--text-1); overflow-wrap:anywhere; }
section { margin-top:22px; }
.body > section:first-child { margin-top:0; }
h3 { margin:0 0 6px; font-size:var(--fs-small); font-weight:600; color:var(--text-2); }
.num { font-weight:400; }
.points { margin:0; padding:0; list-style:none; color:var(--text-1); }
.points li { position:relative; padding-left:20px; overflow-wrap:anywhere; }
.points li::before { content:''; position:absolute; left:0; top:.42em; width:10px; height:11.5px; clip-path:var(--hex); background:var(--comb-lit); }
.points li + li { margin-top:6px; }
.insight { padding:12px 16px 14px; border:1px solid var(--line-honey); border-radius:var(--radius-sm); background:var(--honey-dim); }
.insight h3, .insight p { color:var(--text-0); }
.tunnel { display:block; width:calc(100% + 20px); margin:0 -10px; padding:8px 10px; border:none; border-radius:var(--radius-sm);
  background:none; color:inherit; text-align:left; cursor:pointer; }
@media (hover:hover) { .tunnel:hover { background:var(--honey-dim); } }
.rel { display:flex; align-items:center; gap:8px; font-size:var(--fs-small); color:var(--text-2); }
.to { display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; overflow-wrap:anywhere; }
.note { display:block; font-size:var(--fs-small); color:var(--text-1); overflow-wrap:anywhere; }
.facts { margin:0; }
.facts > div { display:flex; flex-wrap:wrap; gap:0 12px; padding:6px 0; }
.facts > div + div { border-top:1px solid var(--line); }
dt { flex:0 0 38%; color:var(--text-2); font-size:var(--fs-small); line-height:22px; overflow-wrap:anywhere; }
dd { flex:1 1 120px; margin:0; overflow-wrap:anywhere; }
.content { white-space:pre-wrap; overflow-wrap:anywhere; font-size:var(--fs-small); color:var(--text-1); }

footer { flex:none; padding:14px 20px 18px; border-top:1px solid var(--line); }
button:focus-visible { outline:2px solid var(--honey-text); outline-offset:-2px; }
.open { width:100%; min-height:48px; font-size:var(--fs-body); }

.skeleton-line { border-radius:var(--radius-sm); background:linear-gradient(90deg,var(--bg-3) 25%,var(--raise) 50%,var(--bg-3) 75%);
  background-size:200% 100%; animation:skeleton-shimmer 1.4s ease-in-out infinite; }
@keyframes skeleton-shimmer { 0% { background-position:200% 0; } 100% { background-position:-200% 0; } }
@keyframes panel-in { from { opacity:0; transform:translateX(40px); } }

@keyframes sheet-in { from { opacity:0; transform:translateY(40px); } }
@media (max-width: 959px) {
  header { padding:6px 6px 10px 18px; }
  h2 { font-size:var(--fs-h2); }
  h2 span { -webkit-line-clamp:2; }
  .body { padding:2px 18px 16px; }
  footer { padding:10px 14px 14px; }
}
/* A sheet at the lower edge. */
@media (max-width: 959px) and (min-height: 501px) { .scan { animation-name:sheet-in; } }
@media (max-height: 500px) {
  /* phone on its side: the text gets the height, title and button stay in reach */
  header { padding:2px 4px 6px 16px; }
  h2 { margin-top:0; font-size:var(--fs-h3); }
  h2 span { -webkit-line-clamp:1; }
  footer { padding:6px 12px 8px; }
}
@media (pointer:coarse) { .tunnel { min-height:var(--tap); } }
@media (prefers-reduced-motion:reduce) { .scan, .skeleton-line { animation:none; } }
</style>
