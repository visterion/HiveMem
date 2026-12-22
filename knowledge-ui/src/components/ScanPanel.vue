<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useCellStore } from '../stores/cell'
import { useReaderStore } from '../stores/reader'
import { useCanvasStore } from '../stores/canvas'
import { docName } from '../api/cellLabel'
import { realmColorFor } from '../composables/realmMeta'
import { colorForRelation } from '../graph/colors'
import type { Tunnel } from '../api/types'
import HmIcon from './shell/HmIcon.vue'

const cellStore = useCellStore()
const reader = useReaderStore()
const canvas = useCanvasStore()
const { t, te } = useI18n()
const d = computed(() => cellStore.current)

// Without a topic the title is the summary itself while that is short enough: do not print it twice.
const summary = computed(() => {
  const s = d.value?.cell.summary?.trim()
  return s && d.value && s !== docName(d.value.cell) ? s : ''
})
const links = computed(() => {
  if (!d.value) return []
  const id = d.value.cell.id
  return d.value.tunnels.map((tunnel: Tunnel) => {
    const target = tunnel.to_cell === id ? tunnel.from_cell : tunnel.to_cell
    const cell = canvas.cells.find(c => c.id === target)
    return { tunnel, target, title: cell ? docName(cell) : t('graph.unknownCell') }
  })
})
function relation(name: string): string {
  return te(`graph.relation.${name}`) ? t(`graph.relation.${name}`) : name.replace(/_/g, ' ')
}

function openReader() { if (d.value) reader.openReader(d.value.cell.id) }
async function jumpTo(id: string) {
  const previousFocus = canvas.focusedId
  canvas.setHover(null)

  try {
    const result = cellStore.load(id)
    if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
      await result
    }
    canvas.setFocus(id)
  } catch {
    canvas.setFocus(previousFocus)
    canvas.setHover(null)
  }
}
function close() {
  cellStore.clear()
  canvas.setFocus(null)
  canvas.setHover(null)
}
</script>

<template>
  <aside v-if="cellStore.loading" class="scan" data-test="scan-panel-skeleton" aria-busy="true">
    <div class="skeleton-line" style="width:40%;height:14px" />
    <div class="skeleton-line" style="width:85%;height:20px" />
    <div class="skeleton-line" style="width:100%;height:80px" />
  </aside>
  <aside v-else-if="d" class="scan" :aria-label="t('graph.panel')">
    <header>
      <div class="head-txt">
        <div class="meta">
          <span class="dot" :style="{ background: realmColorFor(d.cell.realm) }" />
          <span class="realm">{{ d.cell.realm ?? t('timemachine.noRealm') }}</span>
        </div>
        <h2>{{ docName(d.cell) }}</h2>
      </div>
      <button class="close" data-testid="scan-panel-close" :aria-label="t('common.close')" @click="close">
        <HmIcon name="close" :size="20" />
      </button>
    </header>
    <div :key="d.cell.id" class="body">
      <p v-if="summary" class="lead">{{ summary }}</p>
      <section v-if="d.cell.key_points?.length">
        <h3>{{ t('graph.keyPoints') }}</h3>
        <ul class="points"><li v-for="k in d.cell.key_points" :key="k">{{ k }}</li></ul>
      </section>
      <section v-if="d.cell.insight">
        <h3>{{ t('graph.insight') }}</h3>
        <p>{{ d.cell.insight }}</p>
      </section>
      <section v-if="links.length">
        <h3>{{ t('graph.links') }} <span class="num">{{ links.length }}</span></h3>
        <button v-for="l in links" :key="l.tunnel.id" class="tunnel" @click="jumpTo(l.target)">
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
        <h3>{{ t('graph.text') }}</h3>
        <div class="content">{{ d.cell.content }}</div>
      </section>
    </div>
    <footer><button class="open" data-test="scan-panel-open" @click="openReader">{{ t('graph.open') }}</button></footer>
  </aside>
</template>

<style scoped>
.scan { flex:none; width:min(var(--inspector-w), 50%); min-height:0; display:flex; flex-direction:column; overflow:hidden;
  background:var(--bg-1); border-left:1px solid var(--line); color:var(--text-0); animation:panel-in .18s ease-out; }
.scan[aria-busy] { gap:14px; padding:18px; }
header { flex:none; display:flex; align-items:flex-start; gap:8px; padding:14px 8px 12px 18px; }
.head-txt { flex:1; min-width:0; }
.meta { display:flex; align-items:center; gap:8px; min-width:0; font-size:var(--fs-small); color:var(--text-2); }
.realm { min-width:0; color:var(--text-1); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.dot { flex:none; width:8px; height:8px; border-radius:50%; }
h2 { margin:4px 0 0; font-family:var(--font-display); font-size:var(--fs-h3); font-weight:600; line-height:1.3; letter-spacing:-.01em;
  overflow-wrap:anywhere; display:-webkit-box; -webkit-line-clamp:3; -webkit-box-orient:vertical; overflow:hidden; }
.close { flex:none; width:44px; height:44px; margin-top:-8px; display:grid; place-items:center; border:none; border-radius:11px;
  background:none; color:var(--text-1); cursor:pointer; }
.close:hover { background:var(--bg-3); color:var(--text-0); }

.body { flex:1; min-height:0; overflow-y:auto; overscroll-behavior:contain; padding:14px 18px 18px;
  border-top:1px solid var(--line); font-size:var(--fs-body); }
.body p { margin:0; color:var(--text-1); overflow-wrap:anywhere; }
section { margin-top:20px; }
.body > section:first-child { margin-top:0; }
h3 { margin:0 0 6px; font-size:var(--fs-small); font-weight:600; color:var(--text-2); }
.num { font-weight:400; }
.points { margin:0; padding-left:18px; color:var(--text-1); }
.points li + li { margin-top:4px; }
.tunnel { display:block; width:calc(100% + 20px); margin:0 -10px; padding:8px 10px; border:none; border-radius:var(--radius-sm);
  background:none; color:inherit; text-align:left; cursor:pointer; }
@media (hover:hover) { .tunnel:hover { background:var(--bg-3); } }
.rel { display:flex; align-items:center; gap:8px; font-size:var(--fs-small); color:var(--text-2); }
.to { display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; overflow-wrap:anywhere; }
.note { display:block; font-size:var(--fs-small); color:var(--text-1); overflow-wrap:anywhere; }
.facts { margin:0; }
.facts > div { display:flex; flex-wrap:wrap; gap:0 12px; padding:6px 0; }
.facts > div + div { border-top:1px solid var(--line); }
dt { flex:0 0 38%; color:var(--text-2); font-size:var(--fs-small); line-height:22px; overflow-wrap:anywhere; }
dd { flex:1 1 120px; margin:0; overflow-wrap:anywhere; }
.content { white-space:pre-wrap; overflow-wrap:anywhere; font-size:var(--fs-small); color:var(--text-1); }

footer { flex:none; padding:12px 18px; border-top:1px solid var(--line); }
.open { width:100%; min-height:40px; border:none; border-radius:11px; background:var(--honey); color:#1a1206;
  font-size:var(--fs-body); font-weight:600; cursor:pointer; }
.open:hover { background:var(--honey-bright); }
button:focus-visible { outline:2px solid var(--honey); outline-offset:-2px; }
.open:focus-visible { outline-color:var(--text-0); }

.skeleton-line { border-radius:6px; background:linear-gradient(90deg,var(--bg-3) 25%,var(--raise) 50%,var(--bg-3) 75%);
  background-size:200% 100%; animation:skeleton-shimmer 1.4s ease-in-out infinite; }
@keyframes skeleton-shimmer { 0% { background-position:200% 0; } 100% { background-position:-200% 0; } }
@keyframes panel-in { from { opacity:0; } }

@media (max-width: 959px) and (min-height: 501px) {
  /* GraphRoute stacks: a sheet in the lower part, fixed height so the graph does not jump. */
  .scan { width:auto; height:min(60dvh, 58%); border-left:none; border-top:1px solid var(--line-2);
    border-radius:18px 18px 0 0; box-shadow:0 -12px 32px -20px rgba(0,0,0,.6); }
}
@media (max-width: 959px) and (max-height: 500px) {
  /* phone on its side: the text gets the height, title and button stay in reach */
  h2 { -webkit-line-clamp:1; font-size:var(--fs-body); }
  header { padding:8px 4px 6px 16px; }
  .close { margin-top:0; }
  .body { padding:10px 16px 14px; }
  footer { padding:6px 16px; }
}
@media (pointer:coarse) { .open, .tunnel { min-height:var(--tap); } }
@media (prefers-reduced-motion:reduce) { .scan, .skeleton-line { animation:none; } }
</style>
