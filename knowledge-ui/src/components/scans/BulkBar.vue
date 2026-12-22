<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useScansStore } from '../../stores/scans'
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

const decidable = computed(() => store.decidableIds.length)
const heading = computed(() => {
  if (mode.value === 'approve') return t('scans.confirmApprove', { n: decidable.value })
  if (mode.value === 'reject') return t('scans.confirmReject', { n: decidable.value })
  return `${store.selection.size} ${t('scans.selected')}`
})

// An armed question must not survive a change of what it is about.
watch(() => [...store.selection].join(), () => {
  if (mode.value === 'approve' || mode.value === 'reject') mode.value = 'idle'
})

async function open(m: Mode) {
  mode.value = m
  value.value = ''
  await nextTick()
  // The pressed button is gone: put the focus on the field, or on the harmless choice.
  root.value?.querySelector<HTMLElement>('input, .bulk-cancel')?.focus()
}

async function run(action: () => Promise<string>) {
  if (busy.value) return
  busy.value = true
  try {
    ui.pushToast('success', await action())
    mode.value = 'idle'
  } catch {
    // Keep the selection so the user can retry.
    ui.pushToast('error', t('common.actionFailed'))
  } finally {
    busy.value = false
  }
}

function decide() {
  const approve = mode.value === 'approve'
  return run(async () => {
    const n = await store.decideSelected(approve ? 'committed' : 'rejected')
    return t(approve ? 'scans.approvedN' : 'scans.rejectedN', { n })
  })
}

function submitValue() {
  const n = store.selection.size
  if (mode.value === 'tag') {
    const tags = value.value.split(',').map(s => s.trim()).filter(Boolean)
    if (tags.length) return run(async () => { await store.bulkTag(tags); return t('scans.taggedN', { n }) })
  } else {
    const realm = value.value.trim()
    if (realm) return run(async () => { await store.bulkReclassify(realm); return t('scans.movedN', { n }) })
  }
}
</script>

<template>
  <div ref="root" class="bulkbar" :style="lift">
    <span class="bulk-count" aria-live="polite">{{ heading }}</span>

    <div v-if="mode === 'idle'" class="bulk-actions">
      <button class="bulk-btn" data-test="bulk-tag" @click="open('tag')">{{ t('scans.tag') }}</button>
      <button class="bulk-btn" data-test="bulk-realm" @click="open('realm')">{{ t('scans.realm') }}</button>
      <template v-if="decidable">
        <button class="bulk-btn" data-test="bulk-reject" @click="open('reject')">{{ t('scans.reject') }}</button>
        <button class="bulk-btn primary" data-test="bulk-approve" @click="open('approve')">{{ t('scans.approve') }}</button>
      </template>
    </div>

    <!-- Cancel sits where the approve button was, so a double tap cannot confirm. -->
    <div v-else-if="mode === 'approve' || mode === 'reject'" class="bulk-actions">
      <button :class="['bulk-btn', mode === 'approve' ? 'primary' : 'danger']" data-test="bulk-confirm" :disabled="busy" @click="decide">
        {{ t(mode === 'approve' ? 'scans.yesApprove' : 'scans.yesReject') }}
      </button>
      <button class="bulk-btn bulk-cancel" data-test="bulk-cancel" @click="mode = 'idle'">{{ t('scans.cancel') }}</button>
    </div>

    <form v-else class="bulk-actions form" @submit.prevent="submitValue">
      <input
        v-model="value" class="bulk-input" autocapitalize="off" autocomplete="off"
        :placeholder="t(mode === 'tag' ? 'scans.bulkTagPrompt' : 'scans.bulkRealmPrompt')"
        :aria-label="t(mode === 'tag' ? 'scans.bulkTagPrompt' : 'scans.bulkRealmPrompt')"
      />
      <button type="submit" class="bulk-btn primary" :disabled="busy || !value.trim()">
        {{ t(mode === 'tag' ? 'scans.apply' : 'scans.move') }}
      </button>
      <button type="button" class="bulk-btn bulk-cancel" @click="mode = 'idle'">{{ t('scans.cancel') }}</button>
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
  padding: 8px 8px 8px 18px;
  background: var(--raise);
  border: 1px solid var(--line-2);
  border-radius: 14px;
  box-shadow: 0 12px 40px -8px rgba(0, 0, 0, 0.45);
  z-index: 10;
}
.bulk-count { grid-area: count; font-size: var(--fs-small); font-weight: 600; color: var(--text-0); }
.bulk-actions { grid-area: actions; display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); gap: 8px; }
.bulk-actions.form { grid-template-columns: minmax(0, 1fr); grid-auto-columns: auto; }

.bulk-btn {
  min-height: 38px;
  padding: 0 10px;
  font-size: var(--fs-small);
  font-weight: 600;
  white-space: nowrap;
  border-radius: 9px;
  border: 1px solid var(--line-2);
  background: var(--bg-3);
  color: var(--text-0);
  cursor: pointer;
}
.bulk-btn:hover:not(:disabled) { border-color: var(--text-3); }
.bulk-btn:disabled { opacity: 0.5; cursor: not-allowed; }
.bulk-btn.primary { background: var(--honey); border-color: var(--honey); color: #1a1206; }
.bulk-btn.danger { background: none; border-color: var(--danger); color: var(--danger-text); }

.bulk-input {
  min-width: 0;
  min-height: 38px;
  padding: 0 12px;
  font-family: inherit;
  font-size: var(--fs-small);
  color: var(--text-0);
  background: var(--bg-1);
  border: 1px solid var(--line-2);
  border-radius: 9px;
}
.bulk-close {
  grid-area: close;
  width: 38px;
  height: 38px;
  display: grid;
  place-items: center;
  border: none;
  border-radius: 9px;
  background: none;
  color: var(--text-1);
  cursor: pointer;
}
.bulk-close:hover { background: var(--bg-3); color: var(--text-0); }
.bulkbar :is(button, input):focus-visible { outline: 2px solid var(--honey-text); outline-offset: 2px; }

/* `scans-stage` is the container. */
@container (max-width: 699px) {
  .bulkbar {
    bottom: 12px;
    width: calc(100% - 24px);
    grid-template: 'count close' auto 'actions actions' auto / minmax(0, 1fr) auto;
    gap: 4px 8px;
    padding: 6px 12px 12px;
  }
  .bulk-count { font-size: var(--fs-body); }
  .bulk-close { margin-right: -8px; }
  .bulk-btn { padding: 0 6px; }
  .bulk-actions.form { grid-template-columns: 1fr 1fr; grid-auto-flow: row; }
  .bulk-input { grid-column: 1 / -1; }
}
@media (pointer: coarse) {
  .bulk-btn, .bulk-input { min-height: var(--tap); }
  .bulk-close { width: var(--tap); height: var(--tap); }
}
</style>
