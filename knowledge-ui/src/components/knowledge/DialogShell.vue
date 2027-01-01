<script setup lang="ts">
import { computed, ref, onMounted, onBeforeUnmount, provide, useId, type CSSProperties } from 'vue'
import { useI18n } from 'vue-i18n'
import HmIcon from '../shell/HmIcon.vue'
import { useEscapeLayer } from '../../composables/useEscapeLayer'
import { keyboardHandledKey, useKeyboardArea } from '../../composables/useKeyboardArea'

// Frame shared by the dialogs: centred box, full-screen sheet on a phone. It only asks to be
// closed (backdrop, Escape, close button); the host decides.
withDefaults(defineProps<{ title: string; width?: number; closeTest?: string; closeDisabled?: boolean; alert?: boolean }>(),
  { width: 560 })
const emit = defineEmits<{ (e: 'close'): void }>()

const { t } = useI18n()
const titleId = useId()
const panel = ref<HTMLElement | null>(null)
const returnFocusTo = document.activeElement as HTMLElement | null

useEscapeLayer(() => emit('close'))

// A text selection that ends on the backdrop also fires a click there.
let pressedBackdrop = false
function onPointerdown(e: PointerEvent) { pressedBackdrop = e.target === e.currentTarget }
function onBackdropClick() { if (pressedBackdrop) emit('close') }

function trapTab(e: KeyboardEvent) {
  const items = [...panel.value!.querySelectorAll<HTMLElement>(
    'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea, a[href], [contenteditable="true"]')]
    .filter(el => el.getClientRects().length)
  if (!items.length) return
  const edge = e.shiftKey ? items[0] : items[items.length - 1]
  if (document.activeElement !== edge && document.activeElement !== panel.value) return
  e.preventDefault()
  ;(e.shiftKey ? items[items.length - 1] : items[0]).focus()
}

// Shrink to the area above the on-screen keyboard; content need not care about it then.
const keyboard = useKeyboardArea()
const visibleArea = computed<CSSProperties>(() => keyboard.value
  ? { top: `${keyboard.value.top}px`, height: `${keyboard.value.height}px`, bottom: 'auto' }
  : {})
provide(keyboardHandledKey, true)

onMounted(() => {
  if (panel.value?.contains(document.activeElement)) return
  const target = panel.value?.querySelector<HTMLElement>('[data-autofocus]') ?? panel.value
  target?.focus()
})
onBeforeUnmount(() => {
  if (returnFocusTo?.isConnected) returnFocusTo.focus()
})
</script>

<template>
  <div :class="['ds-overlay', { alert }]" :style="visibleArea" @pointerdown="onPointerdown" @click.self="onBackdropClick">
    <div
      ref="panel" class="ds-panel glass" :role="alert ? 'alertdialog' : 'dialog'" aria-modal="true"
      :aria-labelledby="titleId" tabindex="-1" :style="{ '--ds-width': `${width}px` }" @keydown.tab="trapTab"
    >
      <header class="ds-head">
        <h2 :id="titleId" class="ds-title grad-title">{{ title }}</h2>
        <button
          v-if="!alert" type="button" class="ds-close" :data-test="closeTest" :disabled="closeDisabled"
          :aria-label="t('common.close')" :title="t('common.close')" @click="emit('close')"
        >
          <HmIcon name="close" :size="20" />
        </button>
      </header>
      <div class="ds-body"><slot /></div>
      <footer v-if="$slots.footer" class="ds-foot"><slot name="footer" /></footer>
    </div>
  </div>
</template>

<style scoped>
.ds-overlay { position: fixed; inset: 0; z-index: 60; display: grid; place-items: center; padding: 24px;
  background: rgba(4, 7, 24, .6); }
.ds-overlay.alert { z-index: 70; }
.ds-panel { width: min(var(--ds-width), 100%); max-height: 100%; min-height: 0; display: flex; flex-direction: column;
  color: var(--text-1); box-shadow: var(--shadow-2); outline: none; overflow: hidden; }
.ds-head { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 16px 16px 12px 24px; }
.ds-title { font-family: var(--font-display); font-size: var(--fs-h2); font-weight: 600; line-height: 1.25; margin: 0; color: var(--text-0); overflow-wrap: anywhere; }
.ds-close { flex: none; width: 40px; height: 40px; display: grid; place-items: center; background: none; border: 1px solid var(--line-2);
  border-radius: 50%; color: var(--text-2); cursor: pointer; }
.ds-close:hover:not(:disabled) { background: var(--line); color: var(--text-0); }
.ds-close:disabled { opacity: .4; cursor: default; }
.ds-close:focus-visible { outline: 2px solid var(--honey-text); outline-offset: 1px; }
.ds-body { flex: 1 1 auto; min-height: 0; overflow-y: auto; --ds-pad: 24px; padding: 4px 24px var(--ds-pad); display: flex; flex-direction: column; gap: 16px; }
.ds-foot { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; padding: 12px 24px 20px; }
.alert .ds-head { padding: 24px 24px 8px; }
.alert .ds-title { font-size: var(--fs-h3); }
.alert .ds-body { --ds-pad: 12px; }
@media (max-width: 599px), (max-height: 500px) {
  .ds-overlay:not(.alert) { padding: 0; }
  .ds-overlay:not(.alert) .ds-panel { width: 100%; height: 100%; border: 0; border-radius: 0;
    padding: env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left); }
  .ds-overlay:not(.alert) .ds-head { padding: 8px 12px 8px 16px; border-bottom: 1px solid var(--line); }
  .ds-overlay:not(.alert) .ds-body { --ds-pad: 16px; padding: 16px; }
  .ds-overlay:not(.alert) .ds-foot { padding: 12px 16px; border-top: 1px solid var(--line); }
}
@media (pointer:coarse) { .ds-close { width: var(--tap); height: var(--tap); } }
</style>
