<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import DialogShell from './DialogShell.vue'

// The question that belongs to useDraftGuard.
defineEmits<{ (e: 'answer', discard: boolean): void }>()
const { t } = useI18n()
</script>

<template>
  <Teleport to="body">
    <DialogShell alert :width="400" :title="t('editor.discardTitle')" data-test="discard-draft" @close="$emit('answer', false)">
      <p class="dd-text">{{ t('editor.discardText') }}</p>
      <template #footer>
        <button type="button" class="hm-btn danger" data-test="discard-confirm" @click="$emit('answer', true)">
          {{ t('editor.discard') }}
        </button>
        <button type="button" class="hm-btn primary" data-test="discard-keep" data-autofocus @click="$emit('answer', false)">
          {{ t('editor.keepWriting') }}
        </button>
      </template>
    </DialogShell>
  </Teleport>
</template>

<style scoped>
.dd-text { margin: 0; font-size: var(--fs-body); line-height: 1.5; }
</style>
