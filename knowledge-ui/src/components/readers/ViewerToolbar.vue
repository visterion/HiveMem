<!-- knowledge-ui/src/components/readers/ViewerToolbar.vue -->
<script setup lang="ts">
import { useI18n } from 'vue-i18n'

defineProps<{ page: number; pageCount: number; scalePct: number }>()
defineEmits<{
  (e: 'prev'): void
  (e: 'next'): void
  (e: 'zoomIn'): void
  (e: 'zoomOut'): void
  (e: 'download'): void
}>()

const { t } = useI18n()
</script>

<template>
  <div class="vt glass">
    <div v-if="pageCount > 1" class="vt-group" data-test="vt-pages">
      <button class="vt-btn" data-test="vt-prev" :disabled="page <= 1" :title="t('reader.viewer.prevPage')" :aria-label="t('reader.viewer.prevPage')" @click="$emit('prev')">‹</button>
      <span class="vt-pageno">{{ page }} / {{ pageCount }}</span>
      <button class="vt-btn" data-test="vt-next" :disabled="page >= pageCount" :title="t('reader.viewer.nextPage')" :aria-label="t('reader.viewer.nextPage')" @click="$emit('next')">›</button>
    </div>

    <div class="vt-group" data-test="vt-zoom">
      <button class="vt-btn" data-test="vt-zoom-out" :title="t('reader.viewer.zoomOut')" :aria-label="t('reader.viewer.zoomOut')" @click="$emit('zoomOut')">−</button>
      <span class="vt-pct">{{ scalePct }}%</span>
      <button class="vt-btn" data-test="vt-zoom-in" :title="t('reader.viewer.zoomIn')" :aria-label="t('reader.viewer.zoomIn')" @click="$emit('zoomIn')">+</button>
    </div>

    <button class="vt-btn vt-dl" data-test="vt-download" :title="t('reader.viewer.download')" :aria-label="t('reader.viewer.download')" @click="$emit('download')">
      <svg class="vt-ic" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 3v10m0 0 4-4m-4 4-4-4" />
        <path d="M5 17v2a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-2" />
      </svg>
    </button>
  </div>
</template>

<style scoped>
.vt { flex:none; align-self:center; display:flex; align-items:center; gap:10px; max-width:calc(100% - 16px); margin:var(--gap) 0; padding:3px 6px;
  border-radius:var(--pill); color:var(--text-1); font-size:var(--fs-small); }
.vt-group { display:flex; align-items:center; gap:2px; }
.vt-btn { min-width:44px; min-height:44px; display:inline-flex; align-items:center; justify-content:center; border:none; border-radius:50%;
  background:none; color:var(--text-0); font-size:18px; cursor:pointer; }
.vt-btn:hover:not(:disabled) { background:var(--line); }
.vt-btn:disabled { opacity:.4; cursor:default; }
.vt-btn:focus-visible { outline:2px solid var(--honey-text); outline-offset:-2px; }
.vt-pageno, .vt-pct { min-width:52px; text-align:center; white-space:nowrap; font-variant-numeric:tabular-nums; }
.vt-dl { color:var(--honey-text); }
.vt-ic { width: 20px; height: 20px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
@media (max-width: 400px) { .vt { max-width:100%; gap:0; padding-inline:2px; } .vt-group { gap:0; } .vt-pageno, .vt-pct { min-width:36px; font-size:var(--fs-label); } }
</style>
