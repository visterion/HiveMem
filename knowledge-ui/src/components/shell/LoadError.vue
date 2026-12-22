<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import StateMessage from './StateMessage.vue'

/** `bar`: a line above content that is still there, instead of a message in its place. */
withDefaults(defineProps<{ title?: string; bar?: boolean; busy?: boolean; fill?: boolean }>(), { title: undefined })
const emit = defineEmits<{ (e: 'retry'): void }>()
const { t } = useI18n()
</script>

<template>
  <div v-if="bar" class="load-bar" role="alert">
    <span>{{ title ?? t('common.loadFailed') }}</span>
    <button type="button" class="hm-btn" data-test="load-retry" :aria-disabled="busy" @click="busy || emit('retry')">{{ t('common.retry') }}</button>
  </div>
  <StateMessage v-else :title="title ?? t('common.loadFailed')" :fill="fill" role="alert">
    <button type="button" class="hm-btn" data-test="load-retry" :aria-disabled="busy" @click="busy || emit('retry')">{{ t('common.retry') }}</button>
  </StateMessage>
</template>

<style scoped>
.load-bar { display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:8px 16px; margin-bottom:16px;
  padding:12px 12px 12px 20px; border:1px solid var(--line-2); border-radius:var(--radius); background:var(--bg-2); color:var(--text-0); }
</style>
