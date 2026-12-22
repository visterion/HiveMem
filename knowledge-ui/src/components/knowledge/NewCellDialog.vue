<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useCellStore } from '../../stores/cell'
import CellEditor from './CellEditor.vue'
import { useSignalLabel } from '../../composables/useSignalLabel'
import DialogShell from './DialogShell.vue'
import RealmField from './RealmField.vue'

const emit = defineEmits<{
  (e: 'created', id: string): void
  (e: 'close'): void
}>()

const { t } = useI18n()
const signalLabel = useSignalLabel()
const cellStore = useCellStore()

// Signal is a fixed enum on the backend.
const SIGNALS = ['facts', 'events', 'discoveries', 'preferences', 'advice']
const DEFAULT_IMPORTANCE = 3
const realm = ref('')
const signal = ref('')
const topic = ref('')
const importance = ref(DEFAULT_IMPORTANCE)
const saving = ref(false)
const error = ref(false)
const realmMissing = ref(false)
const editor = ref<InstanceType<typeof CellEditor> | null>(null)
const realmField = ref<InstanceType<typeof RealmField> | null>(null)

const dirtyFields = computed(() => !!(realm.value.trim() || topic.value.trim() || signal.value)
  || importance.value !== DEFAULT_IMPORTANCE)
watch(realm, () => { realmMissing.value = false })

async function onCreate(content: string) {
  if (saving.value) return
  const target = realm.value.trim()
  if (!target) {
    realmMissing.value = true
    realmField.value?.focus()
    return
  }
  saving.value = true
  error.value = false
  try {
    const res = await cellStore.addCell({
      content,
      realm: target,
      signal: signal.value || undefined,
      topic: topic.value.trim() || undefined,
      importance: importance.value,
    })
    emit('created', res.id)
  } catch {
    error.value = true
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <DialogShell
    :title="t('editor.newCellTitle')" :width="760" close-test="new-cell-close" :close-disabled="saving"
    data-test="new-cell-dialog" @close="editor?.requestCancel()"
  >
    <div class="nc-fields">
      <RealmField
        ref="realmField" v-model="realm" class="nc-realm" :label="t('editor.realm')" test="new-cell-realm"
        :error="realmMissing ? t('editor.realmRequired') : null"
      />
      <label class="nc-field nc-topic">
        <span class="nc-label">{{ t('editor.topic') }}</span>
        <input v-model="topic" class="nc-input" data-test="new-cell-topic" :placeholder="t('editor.topicPlaceholder')" />
      </label>
      <label class="nc-field">
        <span class="nc-label">{{ t('editor.signal') }}</span>
        <select v-model="signal" class="nc-input" data-test="new-cell-signal">
          <option value="">{{ t('editor.signalNone') }}</option>
          <option v-for="s in SIGNALS" :key="s" :value="s">{{ signalLabel(s) }}</option>
        </select>
      </label>
      <label class="nc-field">
        <span class="nc-label">{{ t('editor.importance') }}</span>
        <select v-model.number="importance" class="nc-input" data-test="new-cell-importance">
          <option v-for="n in [1, 2, 3, 4, 5]" :key="n" :value="n">{{ t('inspector.importanceOf', { n }) }}</option>
        </select>
      </label>
    </div>

    <CellEditor
      ref="editor" class="nc-editor" is-new content="" :saving="saving" :dirty-fields="dirtyFields"
      @save="onCreate" @cancel="emit('close')"
    >
      <p v-if="error" class="nc-error" role="alert" data-test="new-cell-error">{{ t('editor.createError') }}</p>
    </CellEditor>
  </DialogShell>
</template>

<style scoped>
.nc-fields { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 16px; align-items: start; }
.nc-realm, .nc-topic { grid-column: span 2; }
.nc-fields > :nth-child(n + 3) { grid-column: span 2; }
.nc-field { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.nc-label { font-size: var(--fs-small); font-weight: 500; color: var(--text-1); }
.nc-input { width: 100%; min-height: 40px; padding: 8px 12px; background-color: var(--bg-0); color: var(--text-0);
  border: 1px solid var(--line-2); border-radius: 8px; font-size: var(--fs-small); }
.nc-input:focus { outline: 2px solid var(--honey); outline-offset: -1px; }
/* Drawn here because WebKit's own select ignores the field colours. */
select.nc-input { appearance: none; padding-right: 32px; cursor: pointer;
  background-image: linear-gradient(45deg, transparent 50%, var(--text-2) 50%), linear-gradient(-45deg, transparent 50%, var(--text-2) 50%);
  background-size: 6px 6px; background-position: right 18px center, right 12px center; background-repeat: no-repeat; }
.nc-editor { flex: 1 0 auto; }
.nc-error { color: var(--danger-text); font-size: var(--fs-small); margin: 0; }
@media (max-width: 599px) { .nc-realm, .nc-topic { grid-column: 1 / -1; } .nc-fields { gap: 12px; } }
@media (min-width: 600px) and (max-height: 500px) { .nc-fields { grid-template-columns: 3fr 3fr 2fr 2fr; } .nc-fields > :nth-child(n) { grid-column: span 1; } }
@media (pointer:coarse) { .nc-input { min-height: var(--tap); } }
</style>
