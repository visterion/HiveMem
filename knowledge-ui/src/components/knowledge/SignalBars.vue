<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
const props = defineProps<{ scores: Record<string, number> }>()
const { t } = useI18n()
const KEYS = ['semantic','keyword','recency','importance','popularity','graph_proximity'] as const
const rows = computed(() => KEYS.map(k => ({ k, label: t(`inspector.sig_${k}`), percent: Math.round((props.scores['score_' + k] ?? 0) * 100) })))
</script>
<template>
  <div class="signals">
    <div v-for="s in rows" :key="s.k" class="sig">
      <span class="lbl">{{ s.label }}</span>
      <span class="track"><span class="fill" :style="{ width: Math.min(100, s.percent) + '%' }" /></span>
      <span class="val">{{ s.percent }} %</span>
    </div>
  </div>
</template>
<style scoped>
.signals { display:flex; flex-direction:column; gap:10px; }
.sig { display:grid; grid-template-columns:100px 1fr 44px; align-items:center; gap:10px; font-size:var(--fs-small); }
.sig .lbl { color:var(--text-1); }
.sig .track { display:block; height:6px; border-radius:var(--pill); background:var(--line-2); overflow:hidden; }
/* display:block: width and height do nothing on an inline span, and every bar looked empty. */
.sig .fill { display:block; height:100%; border-radius:var(--pill); background:var(--grad-action) var(--honey); }
.sig .val { font-variant-numeric:tabular-nums; color:var(--text-1); text-align:right; }
</style>
