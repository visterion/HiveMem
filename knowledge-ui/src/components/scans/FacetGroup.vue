<script setup lang="ts">
import { ref, computed } from 'vue'
import { useI18n } from 'vue-i18n'
import HmIcon from '../shell/HmIcon.vue'
interface Opt { value: string; count: number }
const props = defineProps<{ title: string; field: string; options: Opt[]; selected: Set<string>; labels?: Record<string,string>; max?: number; noCounts?: boolean }>()
const emit = defineEmits<{ (e:'toggle', field:string, value:string): void }>()
const { t, n } = useI18n()
const open = ref(true); const showAll = ref(false)
const opts = computed(() => props.options.filter(o => o.count > 0 || props.selected.has(o.value)).slice().sort((a,b)=>b.count-a.count))
const shown = computed(() => (showAll.value || !props.max) ? opts.value : opts.value.slice(0, props.max))
</script>
<template>
  <div v-if="opts.length" class="facet">
    <button class="facet-title row" :aria-expanded="open" @click="open=!open"><span>{{ title }}</span><HmIcon name="chevdown" :size="14" :style="{ transform: open ? '' : 'rotate(-90deg)' }" /></button>
    <template v-if="open">
      <button v-for="o in shown" :key="o.value" :class="['facet-row', { on: selected.has(o.value) }]" :aria-pressed="selected.has(o.value)" @click="emit('toggle', field, o.value)">
        <span class="facet-box"><HmIcon v-if="selected.has(o.value)" name="check" :size="13" /></span>
        <span class="facet-lbl">{{ labels?.[o.value] ?? o.value }}</span>
        <span v-if="!noCounts" class="facet-ct">{{ n(o.count) }}</span>
      </button>
      <button v-if="max && opts.length > max" class="facet-more" @click="showAll=!showAll">{{ showAll ? t('scans.less') : t('scans.more', { n: opts.length - max }) }}</button>
    </template>
  </div>
</template>
<style scoped>
.facet { margin-bottom:16px; }
.facet button { min-height:36px; border-radius:var(--radius-sm); background:none; border:none; cursor:pointer; text-align:left; }
.facet button:focus-visible { outline:2px solid var(--honey-text); outline-offset:-2px; }
.facet-title { font-size:var(--fs-small); color:var(--text-0); font-weight:600; padding:6px 8px; }
.facet-title.row { display:flex; align-items:center; justify-content:space-between; width:100%; }
.facet-title svg { color:var(--text-2); transition:transform .15s; }
.facet-row { display:flex; align-items:center; gap:10px; padding:6px 8px; font-size:var(--fs-small); color:var(--text-1); width:100%; }
.facet-row:hover { background:var(--line); color:var(--text-0); }
.facet-row.on { color:var(--text-0); font-weight:600; }
.facet-box { width:18px; height:18px; border-radius:6px; border:1.5px solid var(--field-line); background:var(--field); display:grid; place-items:center; flex:none; color:var(--on-honey); }
.facet-row.on .facet-box { background:var(--grad-action) border-box var(--honey); border-color:transparent; }
.facet-lbl { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; min-width:0; flex:1; }
.facet-ct { margin-left:auto; font-size:var(--fs-label); font-weight:400; font-variant-numeric:tabular-nums; color:var(--text-2); flex:none; padding-left:8px; }
.facet-more { font-size:var(--fs-small); color:var(--honey-text); padding:6px 8px; width:100%; }
@media (prefers-reduced-motion:reduce) { .facet-title svg { transition:none; } }
@media (pointer:coarse) { .facet button { min-height:var(--tap); } }
</style>
