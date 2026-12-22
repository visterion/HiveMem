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
  <div class="vt">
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
.vt {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 6px 10px;
  background: var(--bg-1, #16161e);
  border-bottom: 1px solid var(--line, #2a2a3a);
  color: var(--text-1, #eee);
  font-size: 13px;
}
.vt-group { display: flex; align-items: center; gap: 6px; }
.vt-btn {
  min-width: 44px; min-height: 44px;
  display: inline-flex; align-items: center; justify-content: center;
  background: none; border: none; color: inherit; cursor: pointer;
  font-size: 18px; border-radius: 8px;
}
.vt-btn:hover:not(:disabled) { background: var(--bg-3); }
.vt-btn:disabled { opacity: .4; cursor: default; }
.vt-btn:focus-visible { outline: 2px solid var(--honey-text); outline-offset: -2px; }
.vt-pageno, .vt-pct { min-width: 56px; text-align: center; font-variant-numeric: tabular-nums; }
.vt-dl {
  margin-left: auto;
  min-width: 40px; min-height: 40px;
  border: 1px solid var(--line, #2a2a3a);
  color: var(--text-2, #b8b8c8);
}
.vt-dl:hover { background: var(--bg-3, rgba(255,255,255,.08)); color: var(--text-1, #eee); border-color: var(--honey); }
.vt-ic { width: 20px; height: 20px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
@media (max-width: 700px) {
  .vt { gap: 8px; padding: 4px 6px; }
  .vt-pageno, .vt-pct { min-width: 48px; font-size: 12px; }
}
@media (pointer:coarse) { .vt-dl { min-width: var(--tap); min-height: var(--tap); } }
</style>
