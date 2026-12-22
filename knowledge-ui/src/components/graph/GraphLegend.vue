<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useCanvasStore } from '../../stores/canvas'
import { useLayout } from '../../composables/useLayout'
import { NO_REALM } from '../../composables/realmMeta'
import { colorForRealm, colorForRelation } from '../../graph/colors'
import HmIcon from '../shell/HmIcon.vue'

const canvas = useCanvasStore()
const { t, te } = useI18n()
const { isMobile } = useLayout()

const realms = computed(() => {
  const counts = new Map<string, number>()
  for (const c of canvas.cells) counts.set(c.realm ?? NO_REALM, (counts.get(c.realm ?? NO_REALM) ?? 0) + 1)
  return [...counts].sort((a, b) => b[1] - a[1]).map(([id]) => ({
    id,
    name: id === NO_REALM ? t('knowledge.noRealm') : id,
    color: colorForRealm(id === NO_REALM ? null : id),
  }))
})
const RELATIONS = ['related_to', 'builds_on', 'refines', 'contradicts']
const relations = computed(() => RELATIONS.map(id => ({
  id, name: te(`knowledge.relations.${id}`) ? t(`knowledge.relations.${id}`) : id, color: colorForRelation(id),
})))
</script>

<template>
  <details class="legend" :open="!isMobile">
    <summary><HmIcon name="chevron" :size="16" class="chev" />{{ t('graph.legend') }}</summary>
    <div class="cols">
      <ul :aria-label="t('graph.legendRealms')">
        <li v-for="r in realms" :key="r.id"><span class="dot" :style="{ background: r.color }" /><span class="nm">{{ r.name }}</span></li>
      </ul>
      <ul :aria-label="t('knowledge.links')">
        <li v-for="r in relations" :key="r.id"><span class="line" :style="{ background: r.color }" /><span class="nm">{{ r.name }}</span></li>
      </ul>
      <p>{{ t('graph.legendSize') }}</p>
    </div>
  </details>
</template>

<style scoped>
.legend { position:absolute; left:12px; bottom:12px; width:200px; max-width:calc(100% - 24px); max-height:calc(100% - 24px);
  overflow-y:auto; border:1px solid var(--line-2); border-radius:12px; font-size:var(--fs-small); color:var(--text-1);
  background:var(--bg-1); }
.legend:not([open]) { width:auto; }
summary { display:flex; align-items:center; gap:6px; min-height:40px; padding:0 14px 0 10px; list-style:none; cursor:pointer;
  font-weight:600; color:var(--text-0); border-radius:12px; }
summary::-webkit-details-marker { display:none; }
summary:focus-visible { outline:2px solid var(--honey); outline-offset:-2px; }
.chev { transition:transform .15s; }
.legend[open] .chev { transform:rotate(90deg); }
.cols { padding:0 14px 12px; }
ul { list-style:none; margin:0; padding:0; }
ul + ul { margin-top:8px; padding-top:8px; border-top:1px solid var(--line); }
li { display:flex; align-items:center; gap:10px; min-height:24px; }
.nm { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.dot { flex:none; width:10px; height:10px; margin:0 4px; border-radius:50%; }
.line { flex:none; width:18px; height:3px; border-radius:2px; }
p { margin:8px 0 0; padding-top:8px; border-top:1px solid var(--line); color:var(--text-2); }
@media (pointer:coarse) { summary { min-height:var(--tap); } }
</style>
