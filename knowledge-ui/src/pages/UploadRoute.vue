<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useUploadsStore } from '../stores/uploads'
import { authMode } from '../api/authMode'
import { triggerReauth } from '../api/reauth'
import HmIcon from '../components/shell/HmIcon.vue'

const uploads = useUploadsStore()
const router = useRouter()
const { t } = useI18n()

const fileInput = ref<HTMLInputElement>()
const cameraInput = ref<HTMLInputElement>()
const dragging = ref(false)
const skipped = ref<string[]>([])

function add(files: File[]) {
  const ok = files.filter(isSupported)
  skipped.value = files.filter(f => !isSupported(f)).map(f => f.name)
  if (ok.length) uploads.enqueue(ok)
}

function onPick(e: Event) {
  const input = e.target as HTMLInputElement
  add(Array.from(input.files ?? []))
  input.value = '' // allow re-picking the same file
}

// `accept` is only a hint of the file dialog, and a drop brings anything. Some browsers know no MIME
// type for HEIC photos, hence the extension.
function isSupported(f: File): boolean {
  return f.type === 'application/pdf' || f.type.startsWith('image/')
    || (!f.type && /\.(pdf|hei[cf]|jpe?g|png|webp|tiff?)$/i.test(f.name))
}

// The whole window takes the drop: next to the zone the browser would open the file instead
// and leave the app, together with the running uploads.
function hasFiles(e: DragEvent) { return !!e.dataTransfer?.types.includes('Files') }
function onDragOver(e: DragEvent) {
  if (!hasFiles(e)) return
  e.preventDefault()
  dragging.value = true
}
function onDragLeave(e: DragEvent) {
  if (!e.relatedTarget) dragging.value = false // the pointer left the window
}
function onDrop(e: DragEvent) {
  if (!hasFiles(e)) return
  e.preventDefault()
  dragging.value = false
  add(Array.from(e.dataTransfer?.files ?? []))
}
onMounted(() => {
  window.addEventListener('dragover', onDragOver)
  window.addEventListener('dragleave', onDragLeave)
  window.addEventListener('drop', onDrop)
})
onBeforeUnmount(() => {
  window.removeEventListener('dragover', onDragOver)
  window.removeEventListener('dragleave', onDragLeave)
  window.removeEventListener('drop', onDrop)
})

function openCell(cellId: string) {
  router.push({ name: 'search', query: { cell: cellId } })
}
// force: an explicit user action must never be swallowed by the re-auth guard — pressing
// the button and having nothing happen is worse than the error it is trying to escape.
function relogin() { triggerReauth(authMode(), undefined, { force: true }) }
</script>

<template>
  <div class="upload-page">
    <header>
      <h1 class="page-title">{{ t('nav.upload') }}</h1>
      <p class="page-sub">{{ t('upload.inbox') }}</p>
    </header>

    <input ref="fileInput" data-test="upload-file" type="file" hidden
           accept="image/*,application/pdf" multiple @change="onPick" />
    <input ref="cameraInput" data-test="upload-camera-input" type="file" hidden
           accept="image/*" capture="environment" @change="onPick" />

    <section :class="['up-drop', { dragging }]" data-test="upload-drop">
      <HmIcon name="upload" :size="32" />
      <p class="up-drop-hint">
        <template v-if="dragging">{{ t('upload.dropNow') }}</template>
        <template v-else>
          <span class="up-hint-mouse">{{ t('upload.dropTitle') }}</span>
          <span class="up-hint-touch">{{ t('upload.pickTitle') }}</span>
        </template>
      </p>
      <div class="up-actions">
        <button class="hm-btn primary" data-test="upload-choose" @click="fileInput?.click()">{{ t('upload.chooseFiles') }}</button>
        <button class="hm-btn up-camera" data-test="upload-camera" @click="cameraInput?.click()">{{ t('upload.takePhoto') }}</button>
      </div>
      <p class="up-note">{{ t('upload.types') }}</p>
    </section>

    <p v-if="skipped.length" class="up-skipped" data-test="upload-skipped" role="status">
      {{ t('upload.skipped', { names: skipped.join(', ') }) }}
    </p>
    <p v-if="uploads.active" class="up-note up-keep" role="status">{{ t('upload.keepOpen') }}</p>

    <div v-if="uploads.authError" class="up-banner" data-test="upload-relogin">
      <span>{{ t('common.connectError') }}</span>
      <button type="button" class="hm-btn primary" @click="relogin">{{ t('upload.reLogin') }}</button>
    </div>

    <p v-if="!uploads.jobs.length" class="up-empty" data-test="upload-empty">{{ t('upload.empty') }}</p>

    <ul v-else class="up-list">
      <li v-for="job in uploads.jobs" :key="job.id" class="up-job" data-test="upload-job">
        <div class="up-job-main">
          <span class="up-name">{{ job.fileName }}</span>
          <span class="up-status" :class="job.status">{{ t('upload.status.' + job.status) }}</span>
        </div>
        <v-progress-linear v-if="job.status === 'uploading'" :model-value="job.progress * 100" height="4" />
        <div v-if="job.status === 'done' && job.result" class="up-job-actions">
          <span v-if="job.result.deduplicated" class="up-dedupe">{{ t('upload.deduped') }}</span>
          <button type="button" class="hm-btn quiet" @click="openCell(job.result.cellId)">{{ t('upload.openCell') }}</button>
        </div>
        <div v-else-if="job.status === 'error'" class="up-job-actions">
          <span class="up-err">{{ job.errorKey ? t(job.errorKey) : job.error }}</span>
          <button v-if="job.retryable" type="button" class="hm-btn quiet" @click="uploads.retry(job.id)">{{ t('common.retry') }}</button>
        </div>
      </li>
    </ul>

    <div v-if="uploads.jobs.some(j => j.status === 'done')" class="up-foot">
      <button type="button" class="hm-btn quiet" @click="uploads.clearDone()">{{ t('upload.clearDone') }}</button>
    </div>
  </div>
</template>

<style scoped>
.upload-page { max-width:720px; margin:0 auto; padding:32px 24px 56px; }
.up-note { margin:0; color:var(--text-2); font-size:var(--fs-small); }
.up-keep { margin-top:16px; }

.up-drop { display:flex; flex-direction:column; align-items:center; justify-content:center; gap:16px; min-height:240px; margin-top:24px; padding:24px;
  text-align:center; color:var(--text-2); background:var(--bg-2); border:2px dashed var(--line-2); border-radius:var(--radius);
  transition:border-color .15s, background .15s; }
.up-drop.dragging { border-color:var(--honey); background:var(--honey-dim); color:var(--honey-text); }
.up-drop-hint { margin:0; font-size:var(--fs-body); font-weight:600; color:var(--text-0); }
.up-actions { display:flex; flex-wrap:wrap; justify-content:center; gap:12px; }
.hm-btn.up-camera, .up-hint-touch { display:none; }
.up-skipped { margin:12px 0 0; font-size:var(--fs-small); color:var(--danger-text); overflow-wrap:anywhere; }

.up-banner { display:flex; align-items:center; gap:12px; justify-content:space-between;
  background:var(--bg-3); border:1px solid var(--line-2); border-radius:10px; padding:10px 14px; margin:14px 0; }
.up-empty { color:var(--text-2); font-size:var(--fs-small); margin-top:24px; text-align:center; }
.up-list { list-style:none; margin:24px 0 0; padding:0; display:flex; flex-direction:column; gap:8px; }
.up-job { background:var(--bg-2); border:1px solid var(--line); border-radius:10px; padding:12px 16px; }
.up-job-main { display:flex; align-items:baseline; justify-content:space-between; gap:12px; margin-bottom:4px; }
.up-name { font-weight:600; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.up-status { flex:none; font-size:var(--fs-small); color:var(--text-2); }
.up-status.done { color:var(--good-text); }
.up-status.error { color:var(--danger-text); }
.up-job-actions { display:flex; align-items:center; justify-content:space-between; gap:10px; }
.up-job-actions .hm-btn { margin-right:-8px; }
.up-job-actions .hm-btn:first-child { margin:0 0 0 -8px; }
.up-err, .up-dedupe { font-size:var(--fs-small); color:var(--text-1); }
.up-foot { margin-top:8px; }

@media (max-width: 959px) { .upload-page { padding:16px 16px 32px; } }
@media (pointer:coarse) {
  .hm-btn.up-camera { display:inline-flex; }
  .up-hint-touch { display:inline; }
  .up-hint-mouse { display:none; }
  .up-actions { width:100%; max-width:320px; flex-direction:column; }
}
/* Phone on its side: both buttons in one row, so that neither ends up below the bar. */
@media (pointer:coarse) and (max-height: 500px) {
  .up-drop { min-height:0; gap:12px; margin-top:12px; padding:16px; }
  .up-actions { max-width:440px; flex-flow:row nowrap; }
  .up-actions .hm-btn { flex:1; }
}
</style>
