<script setup lang="ts">
import { useI18n } from 'vue-i18n'
defineProps<{ busy: boolean }>()
const emit = defineEmits<{ retry: [] }>()
const { t } = useI18n()
</script>

<template>
  <div class="load-failed" role="alert">
    <span>{{ t('common.loadFailed') }}</span>
    <button type="button" data-test="retry-load" :aria-disabled="busy" @click="busy || emit('retry')">{{ t('common.retry') }}</button>
  </div>
</template>

<style scoped>
.load-failed { display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:8px 16px; margin-bottom:16px; padding:12px 12px 12px 20px;
  border-radius:var(--radius); background:var(--bg-2); border:1px solid var(--line-2); color:var(--text-0); }
button { min-height:36px; padding:0 14px; border-radius:10px; font-size:var(--fs-small); font-weight:600; background:none;
  color:var(--text-0); border:1px solid var(--line-2); cursor:pointer; }
button:hover { background:var(--bg-3); }
button:focus-visible { outline:2px solid var(--honey); outline-offset:2px; }
button[aria-disabled="true"] { opacity:.55; cursor:default; }
@media (pointer:coarse) { button { min-height:var(--tap); } }
</style>
