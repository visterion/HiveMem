<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import JSZip from 'jszip'
import { useCellStore } from '../../stores/cell'
import { buildPlan, type ImportPlan } from '../../composables/obsidianImport'
import { useLeaveGuard } from '../../composables/useLeaveGuard'
import HmIcon from '../shell/HmIcon.vue'
import DialogShell from './DialogShell.vue'
import RealmField from './RealmField.vue'

const emit = defineEmits<{ (e: 'imported'): void; (e: 'close'): void }>()

const { t } = useI18n()
const cellStore = useCellStore()

const defaultRealm = ref('obsidian')
const fileName = ref('')
const plan = ref<ImportPlan | null>(null)
const empty = ref(false)
const importing = ref(false)
const progress = ref(0)
const total = ref(0)
const done = ref<{ cells: number; stubs: number; tunnels: number; failed: number } | null>(null)
const error = ref<null | 'read' | 'import'>(null)

const percent = computed(() => total.value ? progress.value / total.value * 100 : 0)

// The run cannot be stopped halfway, and only this dialog can report its result, so it
// stays until the import is through.
function requestClose() { if (!importing.value) emit('close') }
useLeaveGuard(() => importing.value, () => false)

async function onFile(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  // Clear the input's value once we've read the file: without this, re-picking
  // the exact same filename (e.g. after fixing the zip and re-exporting under
  // the same name, or retrying a failed import) doesn't change the input's
  // value, so the browser never fires another 'change' event and onFile()
  // silently never runs again.
  input.value = ''
  if (!file) return
  fileName.value = file.name
  plan.value = null
  empty.value = false
  done.value = null
  error.value = null
  try {
    const zip = await JSZip.loadAsync(file)
    const files: { name: string; text: string }[] = []
    const entries = Object.values(zip.files).filter(f => !f.dir && /\.md$/i.test(f.name))
    for (const entry of entries) files.push({ name: entry.name, text: await entry.async('string') })
    if (!files.length) { empty.value = true; return }
    plan.value = buildPlan(files)
  } catch {
    // Corrupt / unreadable zip: surface the error instead of freezing the dialog.
    error.value = 'read'
  }
}

async function runImport() {
  if (!plan.value) return
  importing.value = true
  done.value = null
  error.value = null
  progress.value = 0
  total.value = plan.value.notes.length
  try {
    const res = await cellStore.importObsidian(plan.value.notes, {
      defaultRealm: defaultRealm.value.trim() || 'obsidian',
      onProgress: (d, tot) => { progress.value = d; total.value = tot },
    })
    // importObsidian counts failures instead of throwing.
    if (!res.cellsCreated && res.failed) { error.value = 'import'; return }
    done.value = { cells: res.cellsCreated, stubs: res.stubsCreated, tunnels: res.tunnelsCreated, failed: res.failed }
    emit('imported')
  } catch {
    error.value = 'import'
  } finally {
    importing.value = false
  }
}
</script>

<template>
  <DialogShell
    :title="t('editor.importTitle')" close-test="obsidian-close" :close-disabled="importing"
    data-test="obsidian-dialog" @close="requestClose"
  >
    <p class="oi-lead">{{ t('editor.importLead') }}</p>

    <template v-if="!done">
      <label :class="['oi-drop', { disabled: importing }]">
        <input type="file" class="oi-file" accept=".zip,application/zip" data-test="obsidian-file" :disabled="importing" @change="onFile" />
        <HmIcon name="upload" :size="22" class="oi-icon" />
        <span class="oi-droptext">
          <span class="oi-name">{{ fileName || t('editor.importPickZip') }}</span>
          <span v-if="fileName" class="oi-sub">{{ t('editor.importPickOther') }}</span>
        </span>
      </label>

      <p v-if="empty" class="oi-error" role="alert" data-test="obsidian-empty">{{ t('editor.importEmpty') }}</p>
      <p v-if="error" class="oi-error" role="alert" data-test="obsidian-error">
        {{ error === 'read' ? t('editor.importReadError') : t('editor.importError') }}
      </p>

      <div v-if="plan" class="oi-preview" data-test="obsidian-preview">
        <strong class="oi-heading">{{ t('editor.importPreview') }}</strong>
        <span>{{ t('editor.importNotes', { n: plan.stats.noteCount }) }}</span>
        <span>{{ t('editor.importTags', { n: plan.stats.tagCount }) }}</span>
        <span>{{ t('editor.importLinks', { n: plan.stats.linkCount }) }}</span>
        <span>{{ t('editor.importStubs', { n: plan.missingTargets.length }) }}</span>
      </div>

      <RealmField v-model="defaultRealm" :label="t('editor.importDefaultRealm')" test="obsidian-realm" :disabled="importing" />
    </template>

    <div v-if="importing" class="oi-progress" data-test="obsidian-progress">
      <div class="oi-track" role="progressbar" :aria-valuenow="progress" aria-valuemin="0" :aria-valuemax="total" :aria-label="t('editor.importing')">
        <div class="oi-bar" :style="{ width: `${percent}%` }" />
      </div>
      <span class="oi-pct">{{ progress < total ? `${progress} / ${total}` : t('editor.importLinking') }}</span>
    </div>

    <p v-if="importing" class="oi-lead" data-test="obsidian-wait">{{ t('editor.importWait') }}</p>

    <div v-if="done" class="oi-result" role="status">
      <p class="oi-done" data-test="obsidian-done">
        <HmIcon name="check" :size="20" class="oi-check" />
        <span>{{ t('editor.importDone', { cells: done.cells, stubs: done.stubs, tunnels: done.tunnels }) }}</span>
      </p>
      <p v-if="done.failed" class="oi-error" data-test="obsidian-failed">{{ t('editor.importFailed', { n: done.failed }) }}</p>
    </div>

    <template #footer>
      <button type="button" :class="['oi-btn', { primary: done }]" data-test="obsidian-cancel" :disabled="importing" @click="requestClose">
        {{ done ? t('editor.importFinish') : t('editor.cancel') }}
      </button>
      <button v-if="!done" type="button" class="oi-btn primary" data-test="obsidian-run" :disabled="!plan || importing" @click="runImport">
        {{ importing ? t('editor.importing') : t('editor.importRun') }}
      </button>
    </template>
  </DialogShell>
</template>

<style scoped>
.oi-lead { margin: 0; font-size: var(--fs-small); line-height: 1.5; color: var(--text-1); }
.oi-drop { position: relative; display: flex; align-items: center; gap: 16px; min-height: 72px; padding: 16px; cursor: pointer;
  border: 1px dashed var(--line-2); border-radius: 10px; background: var(--bg-0); }
.oi-drop:hover:not(.disabled) { border-color: var(--honey); }
.oi-drop:focus-within { outline: 2px solid var(--honey); outline-offset: 2px; }
.oi-drop.disabled { opacity: .6; cursor: default; }
/* Covers the whole area: a click opens the picker, a dropped file lands in it. */
.oi-file { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: inherit; }
.oi-icon { flex: none; color: var(--honey-text); }
.oi-droptext { display: flex; flex-direction: column; min-width: 0; }
.oi-name { font-size: var(--fs-body); font-weight: 500; color: var(--text-0); overflow-wrap: anywhere; }
.oi-sub { font-size: var(--fs-small); color: var(--text-2); }
.oi-error { color: var(--danger-text); font-size: var(--fs-small); margin: 0; }
.oi-preview { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 16px; font-size: var(--fs-small); color: var(--text-1);
  font-variant-numeric: tabular-nums; }
.oi-heading { grid-column: 1 / -1; font-weight: 600; color: var(--text-0); }
.oi-progress { display: flex; align-items: center; gap: 12px; }
.oi-track { flex: 1; height: 8px; border-radius: 4px; background: var(--bg-3); overflow: hidden; }
.oi-bar { height: 100%; background: var(--honey); border-radius: 4px; transition: width .15s ease; }
.oi-pct { font-size: var(--fs-small); color: var(--text-1); font-variant-numeric: tabular-nums; }
.oi-result { display: flex; flex-direction: column; gap: 8px; }
.oi-done { display: flex; gap: 12px; margin: 0; font-size: var(--fs-body); line-height: 1.5; color: var(--text-0); }
.oi-check { flex: none; margin-top: 1px; color: var(--good-text); }
.oi-btn { min-height: 40px; padding: 8px 16px; border-radius: 8px; border: 1px solid var(--line-2); background: var(--bg-3);
  color: var(--text-0); font-size: var(--fs-small); font-weight: 500; cursor: pointer; }
.oi-btn:hover:not(:disabled) { border-color: currentColor; }
.oi-btn:focus-visible { outline: 2px solid var(--honey); outline-offset: 2px; }
.oi-btn:disabled { opacity: .5; cursor: default; }
.oi-btn.primary { min-width: 112px; background: var(--honey-dim); color: var(--honey-text); border-color: var(--line-honey); }
@media (max-width: 599px) { .oi-btn { flex: 1 1 0; } }
@media (pointer:coarse) { .oi-btn { min-height: var(--tap); } }
</style>
