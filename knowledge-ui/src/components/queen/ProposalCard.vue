<script setup lang="ts">
import { computed, ref } from 'vue'
import { useResizeObserver } from '@vueuse/core'
import { useI18n } from 'vue-i18n'
import type { PendingApproval } from '../../api/types'
import { parseTunnelTitle } from '../../composables/queenFormat'
import { realmColorFor } from '../../composables/realmMeta'
import HmIcon from '../shell/HmIcon.vue'

const props = defineProps<{ proposal: PendingApproval; busy: boolean }>()
const emit = defineEmits<{ decide: [approved: boolean] }>()
const { t, te } = useI18n()

const tunnel = computed(() => parseTunnelTitle(props.proposal.title))
// Two cells of one realm and topic carry the same name (the common case in real data); the
// short id is then the only thing that tells the two sides apart.
const ends = computed(() => {
  if (!tunnel.value) return null
  const { from, to } = tunnel.value
  const end = (name: string, cell: string | null) => ({
    cell, name,
    realm: name.includes('/') ? name.slice(0, name.indexOf('/')) : null,
    id: from === to ? cell?.slice(0, 8) : undefined,
  })
  return { from: end(from, props.proposal.from_cell), to: end(to, props.proposal.to_cell) }
})
const relationLabel = computed(() => {
  const r = tunnel.value?.relation ?? ''
  return te(`queen.relation.${r}`) ? t(`queen.relation.${r}`) : r
})
const kindLabel = computed(() => {
  const k = props.proposal.type
  return te(`queen.kind.${k}`) ? t(`queen.kind.${k}`) : k
})

const expanded = ref(false)
const clamped = ref(false)
const detail = ref<HTMLElement | null>(null)
useResizeObserver(detail, () => {
  const el = detail.value
  if (el && !expanded.value) clamped.value = el.scrollHeight > el.clientHeight + 1
})
</script>

<template>
  <li class="prop-card">
    <div class="prop-main">
      <div v-if="ends" class="prop-title">
        <!-- The relation belongs to the second end, so both move to the next line together. -->
        <span v-for="(e, side) in ends" :key="side" class="prop-side">
          <span v-if="side === 'to'" :class="['prop-rel', { contra: tunnel?.relation === 'contradicts' }]">{{ relationLabel }}</span>
          <component :is="e.cell ? 'RouterLink' : 'span'" :class="['prop-end', { link: e.cell }]"
                     :to="e.cell ? { name: 'search', query: { cell: e.cell } } : undefined">
            <span class="rdot" :style="{ background: realmColorFor(e.realm) }" />
            <span class="end-name">{{ e.name }} <span v-if="e.id" class="end-id">{{ e.id }}</span></span>
          </component>
        </span>
      </div>
      <div v-else class="prop-title">
        <span class="prop-rel">{{ kindLabel }}</span>
        <span class="rdot" :style="{ background: realmColorFor(proposal.realm) }" />
        <span class="end-name">{{ proposal.title }}</span>
      </div>
      <p v-if="proposal.description" ref="detail" :class="['prop-detail', { open: expanded }]">{{ proposal.description }}</p>
      <button v-if="clamped" type="button" class="prop-more" :aria-expanded="expanded" @click="expanded = !expanded">
        {{ expanded ? t('queen.less') : t('queen.more') }}
      </button>
    </div>
    <!-- aria-disabled, not disabled: a disabled button drops the focus. The page ignores the click. -->
    <div class="prop-actions">
      <button type="button" class="btn accept" data-act="accept" :aria-disabled="busy" @click="emit('decide', true)">
        <HmIcon name="check" :size="16" /> {{ t('queen.accept') }}
      </button>
      <button type="button" class="btn" data-act="reject" :aria-disabled="busy" @click="emit('decide', false)">
        <HmIcon name="close" :size="16" /> {{ t('queen.reject') }}
      </button>
    </div>
  </li>
</template>

<style scoped>
.prop-card { display:flex; align-items:center; gap:24px; padding:16px 20px; border-top:1px solid var(--line); }
.prop-card:first-child { border-top:none; }
.prop-main { flex:1; min-width:0; }
.prop-title { display:flex; align-items:center; flex-wrap:wrap; gap:4px 10px; font-size:var(--fs-body); font-weight:600; color:var(--text-0); }
.prop-side { display:flex; align-items:center; gap:10px; min-width:0; }
.prop-end { display:inline-flex; align-items:center; gap:8px; min-width:0; color:inherit; text-decoration:none; border-radius:6px; }
.prop-end.link:hover .end-name { text-decoration:underline; text-underline-offset:3px; }
.prop-end:focus-visible, .prop-more:focus-visible { outline:2px solid var(--honey); outline-offset:2px; }
.end-name { min-width:0; overflow-wrap:anywhere; }
.end-id { font-family:var(--font-mono); font-size:var(--fs-label); font-weight:400; color:var(--text-2); }
.rdot { width:8px; height:8px; border-radius:50%; flex:none; }
.prop-rel { flex:none; font-size:var(--fs-label); font-weight:500; padding:2px 8px; border-radius:6px; background:var(--bg-3); color:var(--text-1); border:1px solid var(--line); }
.prop-rel.contra { color:var(--danger-text); }
.prop-detail { font-size:var(--fs-small); line-height:1.5; color:var(--text-1); margin:6px 0 0; max-width:80ch; overflow-wrap:anywhere;
  display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:3; overflow:hidden; }
.prop-detail.open { -webkit-line-clamp:unset; display:block; }
.prop-more { padding:2px 0; background:none; border:none; color:var(--honey-text); font-size:var(--fs-small); font-weight:500; text-align:left; cursor:pointer; }
.prop-actions { display:flex; gap:8px; flex:none; }
.btn { display:inline-flex; align-items:center; justify-content:center; gap:6px; min-height:36px; padding:0 14px; border-radius:10px;
  font-size:var(--fs-small); font-weight:600; background:none; color:var(--text-1); border:1px solid var(--line-2); cursor:pointer; transition:background .14s; }
.btn:hover { background:var(--bg-3); color:var(--text-0); }
.btn.accept { color:var(--honey-text); background:var(--honey-dim); border-color:var(--line-honey); }
.btn.accept:hover { border-color:var(--honey); }
.btn:focus-visible { outline:2px solid var(--honey); outline-offset:2px; }
.btn[aria-disabled="true"] { opacity:.55; cursor:default; }
@media (max-width: 699px) {
  .prop-card { flex-direction:column; align-items:stretch; gap:12px; padding:12px 16px 16px; }
  .prop-actions .btn { flex:1; }
  .prop-detail { margin-top:4px; }
}
@media (pointer:coarse) {
  .btn { min-height:var(--tap); }
  .prop-title { row-gap:0; }
  .prop-end.link { min-height:var(--tap); min-width:var(--tap); }
}
</style>
