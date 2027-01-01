<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useCellStore } from '../../stores/cell'
import { useWideStage } from '../../composables/useWideStage'
import CellDetails from './CellDetails.vue'

// Column beside the opened cell. On smaller screens the reader shows the same details below the
// text, so nothing may cover or squeeze it here.
const cellStore = useCellStore()
const wide = useWideStage()
const { t } = useI18n()
const cell = computed(() => cellStore.current?.cell ?? null)
</script>

<template>
  <aside v-if="wide && cellStore.loading" class="inspector" data-test="inspector-skeleton" aria-hidden="true">
    <div class="insp-title">{{ t('inspector.details') }}</div>
    <div v-for="n in 3" :key="n" class="skeleton-line" />
  </aside>
  <aside v-else-if="wide && cell" :key="cell.id" class="inspector" :aria-label="t('inspector.details')">
    <h2 class="insp-title">{{ t('inspector.details') }}</h2>
    <CellDetails />
  </aside>
</template>

<style scoped>
.inspector { grid-column:4; width:min(var(--inspector-w), 296px); margin:var(--gap); border:1px solid var(--glass-line);
  border-top-color:var(--glass-edge); border-radius:var(--radius); background:var(--grad-panel) border-box var(--bg-1); box-shadow:var(--shadow-1); z-index:20; min-height:0; overflow-y:auto; padding:18px 20px 28px; }
.insp-title { margin:0 0 20px; font-family:var(--font-display); font-size:var(--fs-h3); font-weight:600; line-height:1.3; color:var(--text-0); }
.skeleton-line { height:40px; margin-bottom:16px; border-radius:var(--radius-sm); background:var(--line); animation:insp-pulse 1.4s ease-in-out infinite; }
@keyframes insp-pulse { 50% { opacity:.5; } }
@media (prefers-reduced-motion:reduce) { .skeleton-line { animation:none; } }
</style>
