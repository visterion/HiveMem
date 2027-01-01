<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useEventListener, useResizeObserver } from '@vueuse/core'
import { useScansStore } from '../../stores/scans'
import type { BulkResult } from '../../stores/scans'
import { useUiStore } from '../../stores/ui'
import { useEscapeLayer } from '../../composables/useEscapeLayer'
import { useKeyboardArea } from '../../composables/useKeyboardArea'
import HmIcon from '../shell/HmIcon.vue'

// Actions on the selected scans. Each one opens in place of the buttons: approve and reject
// ask first, tag and realm take their value.
type Mode = 'idle' | 'approve' | 'reject' | 'tag' | 'realm'

const { t } = useI18n()
const store = useScansStore()
const ui = useUiStore()

const mode = ref<Mode>('idle')
const value = ref('')
const busy = ref(false)
const root = ref<HTMLElement | null>(null)

useEscapeLayer(() => { mode.value = 'idle' }, () => mode.value !== 'idle')

// The bar hangs at the bottom of the stage, where the on-screen keyboard would cover its field.
const keyboard = useKeyboardArea()
const lift = computed(() => {
  const stage = root.value?.parentElement
  if (!keyboard.value || !stage) return undefined
  const hidden = stage.getBoundingClientRect().bottom - (keyboard.value.top + keyboard.value.height)
  return hidden > 0 ? { transform: `translateY(-${Math.round(hidden)}px)` } : undefined
})

// Toasts stand above the bar (controls.css), wherever its steps and the keyboard put it.
const page = document.documentElement
function liftToasts() {
  if (root.value) page.style.setProperty('--toast-lift', `${Math.round(window.innerHeight - root.value.getBoundingClientRect().top)}px`)
}
onMounted(liftToasts)
useResizeObserver(root, liftToasts)
useEventListener(window, 'resize', liftToasts)
watch(lift, liftToasts, { flush: 'post' })
onUnmounted(() => page.style.removeProperty('--toast-lift'))

const decidable = computed(() => store.decidableIds.length)
const movable = computed(() => store.movableIds.length)
/** "3", or "2 von 3" when not all of them take part. */
const nOf = (n: number, m: number) => n < m ? t('scans.nOfM', { n, m }) : String(n)
const heading = computed(() => {
  if (mode.value === 'approve') return t('scans.confirmApprove', { n: decidable.value })
  if (mode.value === 'reject') return t('scans.confirmReject', { n: decidable.value })
  if (mode.value === 'realm') return t('scans.moveCount', { n: nOf(movable.value, store.selectedIds.length) })
  return `${store.selectedIds.length} ${t('scans.selected')}`
})

// An armed question must not survive a change of what it is about.
watch(() => store.selectedIds.join(), () => {
  if (mode.value === 'approve' || mode.value === 'reject' || (mode.value === 'realm' && !movable.value)) mode.value = 'idle'
})

async function open(m: Mode) {
  mode.value = m
  value.value = ''
  await nextTick()
  // The pressed button is gone: put the focus on the field, or on the harmless choice.
  root.value?.querySelector<HTMLElement>('input, .bulk-cancel')?.focus()
}

async function run(done: 'approvedN' | 'rejectedN' | 'taggedN' | 'movedN', action: () => Promise<BulkResult>) {
  if (busy.value) return
  busy.value = true
  try {
    const r = await action()
    // Fewer than asked: someone else changed or decided the others meanwhile.
    const message = t('scans.' + done, { n: nOf(r.done, r.asked) })
    ui.pushToast(r.done < r.asked ? 'info' : 'success',
      r.outdated ? `${message}. ${t('scans.outdatedN', { count: r.outdated }, r.outdated)}` : message)
    mode.value = 'idle'
  } catch (e) {
    // Keep the selection so the user can retry.
    const reason = e instanceof Error ? e.message : ''
    ui.pushToast('error', reason ? t('scans.failedBecause', { reason }) : t('common.actionFailed'))
  } finally {
    busy.value = false
  }
}

function decide() {
  const approve = mode.value === 'approve'
  return run(approve ? 'approvedN' : 'rejectedN', () => store.decideSelected(approve ? 'committed' : 'rejected'))
}

function submitValue() {
  if (mode.value === 'tag') {
    const tags = value.value.split(',').map(s => s.trim()).filter(Boolean)
    if (tags.length) return run('taggedN', () => store.bulkTag(tags))
  } else {
    const realm = value.value.trim()
    if (realm) return run('movedN', () => store.bulkReclassify(realm))
  }
}
</script>

<template>
  <div ref="root" class="bulkbar glass" :style="lift">
    <span class="bulk-count" aria-live="polite">{{ heading }}</span>

    <div v-if="mode === 'idle'" class="bulk-actions">
      <button class="hm-btn" data-test="bulk-tag" @click="open('tag')">{{ t('scans.tag') }}</button>
      <button v-if="movable" class="hm-btn" data-test="bulk-realm" @click="open('realm')">{{ t('scans.realm') }}</button>
      <template v-if="decidable">
        <button class="hm-btn" data-test="bulk-reject" @click="open('reject')">{{ t('scans.reject') }}</button>
        <button class="hm-btn primary" data-test="bulk-approve" @click="open('approve')">{{ t('scans.approve') }}</button>
      </template>
    </div>

    <!-- Cancel sits where the approve button was, so a double tap cannot confirm. -->
    <div v-else-if="mode === 'approve' || mode === 'reject'" class="bulk-actions">
      <button :class="['hm-btn', mode === 'approve' ? 'primary' : 'danger']" data-test="bulk-confirm" :disabled="busy" @click="decide">
        {{ t(mode === 'approve' ? 'scans.yesApprove' : 'scans.yesReject') }}
      </button>
      <button class="hm-btn bulk-cancel" data-test="bulk-cancel" @click="mode = 'idle'">{{ t('common.cancel') }}</button>
    </div>

    <form v-else class="bulk-actions form" @submit.prevent="submitValue">
      <input
        v-model="value" class="bulk-input hm-field" autocapitalize="off" autocomplete="off"
        :placeholder="t(mode === 'tag' ? 'scans.bulkTagPrompt' : 'scans.bulkRealmPrompt')"
        :aria-label="t(mode === 'tag' ? 'scans.bulkTagPrompt' : 'scans.bulkRealmPrompt')"
      />
      <button type="submit" class="hm-btn primary" :disabled="busy || !value.trim()">
        {{ t(mode === 'tag' ? 'scans.apply' : 'scans.move') }}
      </button>
      <button type="button" class="hm-btn bulk-cancel" @click="mode = 'idle'">{{ t('common.cancel') }}</button>
    </form>

    <button class="bulk-close" :title="t('scans.clearSelection')" :aria-label="t('scans.clearSelection')" @click="store.clearSelection()">
      <HmIcon name="close" :size="18" />
    </button>
  </div>
</template>

<style scoped>
/* One fixed width for every step, so the buttons do not jump under the pointer. */
.bulkbar {
  position: absolute;
  bottom: 16px;
  left: 0;
  right: 0;
  margin: 0 auto;
  width: calc(100% - 32px);
  max-width: 720px;
  display: grid;
  grid-template: 'count actions close' auto / minmax(120px, 1fr) minmax(0, 480px) auto;
  align-items: center;
  gap: 8px;
  padding: 8px 8px 8px 24px;
  border-color: var(--line-honey);
  border-radius: var(--pill);
  box-shadow: var(--glow), var(--shadow-2);
  z-index: 10;
}
.bulk-count { grid-area: count; font-size: var(--fs-small); font-weight: 600; color: var(--text-0); }
.bulk-actions { grid-area: actions; display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); gap: 8px; }
.bulk-actions.form { grid-template-columns: minmax(0, 1fr); grid-auto-columns: auto; }
.bulk-input { min-height: 40px; padding: 0 16px; font-size: var(--fs-small); }
.bulk-close {
  grid-area: close;
  width: 40px;
  height: 40px;
  display: grid;
  place-items: center;
  border: none;
  border-radius: 50%;
  background: none;
  color: var(--text-1);
  cursor: pointer;
}
.bulk-close:hover { background: var(--line); color: var(--text-0); }
.bulk-close:focus-visible { outline: 2px solid var(--honey-text); outline-offset: 2px; }

/* `scans-stage` is the container. */
@container (max-width: 699px) {
  .bulkbar {
    bottom: 12px;
    width: calc(100% - 24px);
    grid-template: 'count close' auto 'actions actions' auto / minmax(0, 1fr) auto;
    gap: 4px 8px;
    padding: 6px 12px 12px;
    border-radius: var(--radius);
  }
  .bulk-count { font-size: var(--fs-body); }
  .bulk-count { padding-left: 6px; }
  .bulk-close { margin-right: -6px; }
  .bulk-actions .hm-btn { padding: 0 6px; }
  .bulk-actions.form { grid-template-columns: 1fr 1fr; grid-auto-flow: row; }
  .bulk-input { grid-column: 1 / -1; }
}
@container (max-width: 359px) {
  .bulk-actions:not(.form) { grid-auto-columns: auto; }
  .bulk-actions .hm-btn { padding: 0 4px; }
}
@media (pointer: coarse) {
  .bulk-input { min-height: var(--tap); }
  .bulk-close { width: var(--tap); height: var(--tap); }
}
</style>
