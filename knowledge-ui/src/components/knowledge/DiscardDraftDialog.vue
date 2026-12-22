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
        <button type="button" class="dd-btn danger" data-test="discard-confirm" @click="$emit('answer', true)">
          {{ t('editor.discard') }}
        </button>
        <button type="button" class="dd-btn primary" data-test="discard-keep" data-autofocus @click="$emit('answer', false)">
          {{ t('editor.keepWriting') }}
        </button>
      </template>
    </DialogShell>
  </Teleport>
</template>

<style scoped>
.dd-text { margin: 0; font-size: var(--fs-body); line-height: 1.5; }
.dd-btn { min-height: 40px; padding: 8px 16px; border-radius: 8px; border: 1px solid var(--line-2); background: var(--bg-3);
  color: var(--text-0); font-size: var(--fs-small); font-weight: 500; cursor: pointer; }
.dd-btn.primary { background: var(--honey-dim); color: var(--honey-text); border-color: var(--line-honey); }
.dd-btn.danger { background: none; border-color: transparent; color: var(--danger-text); }
.dd-btn:hover { border-color: currentColor; }
.dd-btn:focus-visible { outline: 2px solid var(--honey); outline-offset: 2px; }
@media (pointer:coarse) { .dd-btn { min-height: var(--tap); } }
</style>
