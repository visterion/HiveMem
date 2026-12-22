<script setup lang="ts">
import { useI18n } from 'vue-i18n'

defineEmits<{ (e: 'retry'): void }>()
const { t } = useI18n()
</script>

<template>
  <div class="load-error" role="alert">
    <p>{{ t('common.loadFailed') }}</p>
    <button data-test="load-retry" @click="$emit('retry')">{{ t('common.retry') }}</button>
  </div>
</template>

<style scoped>
.load-error { display:flex; flex-direction:column; align-items:center; justify-content:center; gap:16px;
  height:100%; min-height:240px; padding:24px; text-align:center; }
p { margin:0; font-size:var(--fs-body); color:var(--text-0); }
button { min-height:40px; padding:0 18px; border-radius:var(--radius-sm); border:1px solid var(--line-honey);
  background:var(--honey-dim); color:var(--honey-text); font-size:var(--fs-small); font-weight:600; cursor:pointer; }
button:hover { border-color:var(--honey); }
button:focus-visible { outline:2px solid var(--honey); outline-offset:2px; }
@media (pointer:coarse) { button { min-height:var(--tap); } }
</style>
