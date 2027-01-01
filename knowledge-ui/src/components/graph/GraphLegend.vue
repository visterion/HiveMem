<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { NO_REALM, realmColorFor } from '../../composables/realmMeta'
import { colorForRelation } from '../../graph/colors'
import { HIVE_TONES, hiveColor } from '../../graph/hive/tones'
import { useCanvasStore } from '../../stores/canvas'
import { useHiveGraphStore } from '../../stores/hiveGraph'

const props = defineProps<{ view: '3d' | '2d' }>()
const canvas = useCanvasStore()
const hive = useHiveGraphStore()
const { t, te } = useI18n()

// Most cells first. The stage has tones of its own, the same in both themes.
const realms = computed(() => {
  const nameOf = (realm: string | null) => realm ?? t('knowledge.noRealm')
  if (props.view === '3d') {
    return (hive.data?.realms ?? []).map(r => ({
      id: r.name ?? NO_REALM, name: nameOf(r.name),
      color: hiveColor(r.name),
    }))
  }
  const counts = new Map<string | null, number>()
  for (const c of canvas.cells) counts.set(c.realm ?? null, (counts.get(c.realm ?? null) ?? 0) + 1)
  return [...counts].sort((a, b) => b[1] - a[1])
    .map(([realm]) => ({ id: realm ?? NO_REALM, name: nameOf(realm), color: realmColorFor(realm) }))
})

const RELATIONS = ['related_to', 'builds_on', 'refines', 'contradicts']
const relationName = (id: string) => (te(`knowledge.relations.${id}`) ? t(`knowledge.relations.${id}`) : id)
// The stage draws every relation in amber light, and contradictions in red.
const links = computed(() => props.view === '3d'
  ? [{ id: 'any', name: t('graph.legendLink'), color: HIVE_TONES[0] },
      { id: 'contradicts', name: relationName('contradicts'), color: colorForRelation('contradicts') }]
  : RELATIONS.map(id => ({ id, name: relationName(id), color: colorForRelation(id) })))
</script>

<template>
  <section :class="['legend', { hive: view === '3d' }]"  tabindex="0" :aria-label="t('graph.legend')">
    <ul :aria-label="t('graph.legendRealms')">
      <li v-for="r in realms" :key="r.id"><span class="edge"><span class="dot" :style="{ background: r.color }" /></span><span class="nm">{{ r.name }}</span></li>
    </ul>
    <ul :aria-label="t('graph.legendLinks')">
      <li v-for="l in links" :key="l.id"><span class="line" :style="{ background: l.color }" /><span class="nm">{{ l.name }}</span></li>
      <li v-if="view === '3d'">
        <svg class="guest" viewBox="0 0 20 22" aria-hidden="true"><path d="M10 1.5 18.5 6.2v9.6L10 20.5 1.5 15.8V6.2z" /></svg>
        <span class="nm">{{ t('graph.legendGuest') }}</span>
      </li>
    </ul>
    <p v-if="view === '2d'">{{ t('graph.legendSize') }}</p>
  </section>
</template>

<style scoped>
.legend { min-height:0; width:260px; max-width:100%; padding:14px 18px; overflow:hidden auto; overscroll-behavior:contain;
  scrollbar-width:thin; scrollbar-color:var(--line-2) transparent; border:1px solid var(--ov-line); border-radius:22px;
  background:var(--ov-bg); box-shadow:var(--ov-shadow); font-size:var(--fs-small); color:var(--text-0); animation:rise .18s ease-out; }
.legend:focus-visible { outline:2px solid var(--honey-text); outline-offset:-3px; }
@keyframes rise { from { opacity:0; transform:translateY(6px); } }
ul { list-style:none; margin:0; padding:0; }
ul + ul { margin-top:10px; padding-top:10px; border-top:1px solid var(--line-2); }
li { display:flex; align-items:center; gap:12px; min-height:28px; }
.nm { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.dot { flex:none; width:10px; height:10px; margin:0 5px; border-radius:50%; }
.hive .dot { width:16px; height:18px; margin:0 2px; border-radius:0; clip-path:polygon(50% 0,100% 25%,100% 75%,50% 100%,0 75%,0 25%); }
/* Keeps the bone tones visible on the light surface. */
.hive .edge { filter:drop-shadow(0 0 .8px var(--text-1)); }
.edge { flex:none; display:flex; }
.line { flex:none; width:20px; height:3px; border-radius:2px; }
.guest { flex:none; width:16px; height:18px; margin:0 2px; fill:none; stroke:var(--honey-text); stroke-width:2; stroke-dasharray:3.4 2.4; }
p { margin:10px 0 0; padding-top:10px; border-top:1px solid var(--line-2); color:var(--text-1); }
@container free (max-height: 419px) and (min-width: 440px) {
  .legend { display:flex; gap:22px; width:auto; }
  /* A long name of a realm gives way, so that the key of the links stays in view. */
  ul { flex:1 1 0; min-width:96px; }
  ul + ul { flex:0 1 auto; min-width:0; }
  ul + ul { margin:0; padding:0 0 0 22px; border-top:none; border-left:1px solid var(--line-2); }
  p { display:none; }
}
@media (prefers-reduced-motion:reduce) { .legend { animation:none; } }
</style>
