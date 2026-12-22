<script setup lang="ts">
import { ref, computed, nextTick, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useCellStore } from '../../stores/cell'
import { useScansStore } from '../../stores/scans'
import { useUiStore } from '../../stores/ui'
import { useReaderStore } from '../../stores/reader'
import type { DocumentRow } from '../../api/types'
import { useApi } from '../../api/useApi'
import { docName } from '../../api/cellLabel'
import MarkdownTab from './MarkdownTab.vue'
import HmIcon from '../shell/HmIcon.vue'
import { isDocumentCell, splitPages } from './attachmentTabs'

const { t } = useI18n()
const cellStore = useCellStore()
const scans = useScansStore()
const ui = useUiStore()
const reader = useReaderStore()

const cell = computed(() => cellStore.current?.cell ?? null)

// The scan-specific metadata (correspondent, confidence, page count, pending state)
// lives on the document-list row, not on the cell. Look it up by id; absent for
// non-scan cells (e.g. a knowledge cell opened in the same reader).
// The row is kept while its cell is open: an edit reloads the list, and the document may no
// longer match the active filter. Search rows lack some fields, which must not erase known ones.
const row = shallowRef<Partial<DocumentRow> | null>(null)
watch(() => [cell.value?.id, scans.results.find(d => d.id === cell.value?.id)] as const, ([id, found]) => {
  const kept = row.value?.id === id ? row.value : null
  row.value = found ? { ...kept, ...definedFields(found) } : kept
}, { immediate: true })
function definedFields(r: object): Partial<DocumentRow> {
  return Object.fromEntries(Object.entries(r).filter(([, v]) => v !== undefined))
}
function setStatus(id: string, status: string) {
  if (row.value?.id === id) row.value = { ...row.value, status }
}

const tags = computed(() => cell.value?.tags ?? [])
const status = computed(() => row.value?.status ?? null)

const KNOWN_STATUS = ['committed', 'pending', 'rejected']
const statusLabel = computed(() =>
  status.value && KNOWN_STATUS.includes(status.value) ? t('reader.status.' + status.value) : status.value)

const isDocument = computed(() => !!cell.value && isDocumentCell(cell.value))
const pages = computed(() => (isDocument.value ? splitPages(cell.value?.content ?? '') : []))
const textOpen = ref(false)
const editingTags = ref(false)
const newTags = ref('')
const tagInput = ref<HTMLInputElement>()
const tagSection = ref<HTMLElement>()
interface Removal { id: string; tag: string; at: number }
/** The latest removal, offered for undo inside the section: the toast is hard to reach by keyboard. */
const lastRemoval = ref<Removal | null>(null)
watch(() => cell.value?.id, () => {
  textOpen.value = false
  stopTagEdit()
})

function stopTagEdit() {
  editingTags.value = false
  newTags.value = ''
  lastRemoval.value = null
}

/** For when the focused control disappears: keeps Tab and Escape working in this section. */
function focusTagSection() { tagSection.value?.focus({ preventScroll: true }) }

function onTagEscape(e: KeyboardEvent) {
  if (!editingTags.value) return
  // Without this the same key press would also close the reader.
  e.stopPropagation()
  e.preventDefault()
  stopTagEdit()
  focusTagSection()
}

async function startTagEdit() {
  editingTags.value = true
  await nextTick()
  tagInput.value?.focus()
}

const confidencePct = computed(() =>
  row.value?.confidence != null ? Math.round(row.value.confidence * 100) : null)

const dateFormatted = computed(() => {
  const d = row.value?.created_at || cell.value?.created_at || ''
  return d ? d.slice(0, 10).split('-').reverse().join('.') : '—'
})

// Only for cells that are not documents (those show plain text, see isDocument).
// OCR pipelines emit literal `[page=N]` markers to mark page breaks in the raw
// text; rewrite them into markdown thematic breaks + a caption before handing
// the content to MarkdownTab, so the reader sees a visual separator instead of
// the raw marker syntax.
const textContent = computed(() =>
  (cell.value?.content ?? '').replace(/\[page=(\d+)\]/g,
    (_, n) => `\n\n---\n\n**${t('reader.pageMarker', { n })}**\n\n`))

/**
 * Applies a change to the current tags at once and saves it; `revert` takes back only this
 * change if saving fails, since others may have happened meanwhile. Works on the cached cell,
 * which stays the same after a tab switch or when another document is open.
 */
async function saveTags(
  id: string, change: { add?: string[]; remove?: string[] },
  apply: (list: string[]) => string[], revert: (list: string[]) => string[],
): Promise<boolean> {
  const update = (f: (list: string[]) => string[]) => {
    const target = cellStore.cache.get(id)?.cell
    if (target) target.tags = f(target.tags ?? [])
  }
  update(apply)
  try {
    await useApi().call('manage_tags', { cell_ids: [id], ...change })
  } catch {
    update(revert)
    ui.pushToast('error', t('common.actionFailed'))
    return false
  }
  void scans.reload().catch(() => {}) // the change is saved, whatever happens to the list
  return true
}

const without = (list: string[], gone: string[]) => list.filter(x => !gone.includes(x))
const withTagAt = (list: string[], tag: string, at: number) => {
  const rest = without(list, [tag])
  rest.splice(at, 0, tag)
  return rest
}

async function addTag() {
  if (!cell.value) return
  const { id } = cell.value
  const typed = newTags.value
  const add = typed.split(',').map(s => s.trim()).filter(Boolean)
  if (!add.length) return
  const fresh = without([...new Set(add)], tags.value)
  newTags.value = ''
  const ok = await saveTags(id, { add },
    list => [...new Set([...list, ...add])],
    list => without(list, fresh))
  if (!ok && cell.value?.id === id && !newTags.value) newTags.value = typed
}

async function removeTag(tag: string) {
  if (!cell.value) return
  const removal: Removal = { id: cell.value.id, tag, at: tags.value.indexOf(tag) }
  const saved = saveTags(removal.id, { remove: [tag] },
    list => without(list, [tag]),
    list => withTagAt(list, tag, removal.at))
  focusTagSection()
  if (!await saved) return
  if (cell.value?.id === removal.id && editingTags.value) lastRemoval.value = removal
  ui.pushToast('info', t('reader.tagRemoved', { tag }), { label: t('reader.undo'), run: () => undo(removal) })
  removalToast = ui.toast?.id ?? null
}

let removalToast: number | null = null
function undo(removal: Removal) {
  if (lastRemoval.value === removal) lastRemoval.value = null
  void saveTags(removal.id, { add: [removal.tag] },
    list => withTagAt(list, removal.tag, removal.at),
    list => without(list, [removal.tag]))
}
function undoInline() {
  if (!lastRemoval.value) return
  if (ui.toast?.id === removalToast) ui.toast = null // it offers the same undo
  undo(lastRemoval.value)
  focusTagSection()
}

async function approve() {
  if (!cell.value) return
  const { id } = cell.value
  const prev = status.value
  setStatus(id, 'committed')
  try {
    await useApi().call('approve_pending', { ids: [id], decision: 'committed' })
  } catch {
    // Roll back so the approve button reappears and the user can retry.
    if (prev) setStatus(id, prev)
    ui.pushToast('error', t('common.actionFailed'))
    return
  }
  await scans.reload().catch(() => {})
}
</script>

<template>
  <div v-if="cell" class="dinfo">
    <header class="di-head">
      <h1 class="di-title">{{ docName(cell) }}</h1>
      <div class="di-chips">
        <span v-if="cell.realm" class="chip">{{ cell.realm }}</span>
        <span v-if="status" :class="['chip', status]" data-test="di-status">{{ statusLabel }}</span>
      </div>
    </header>

    <button v-if="status === 'pending'" class="btn primary" data-test="di-approve" @click="approve">
      <HmIcon name="check" :size="18" /> {{ t('scans.approve') }}
    </button>

    <!-- Layers -->
    <section v-if="cell.summary" class="di-section" data-test="di-summary">
      <h2 class="di-h">{{ t('reader.summary') }}</h2>
      <p class="di-prose">{{ cell.summary }}</p>
    </section>

    <section v-if="cell.key_points && cell.key_points.length" class="di-section" data-test="di-keypoints">
      <h2 class="di-h">{{ t('reader.keyPoints') }}</h2>
      <ul class="di-kps">
        <li v-for="(k, i) in cell.key_points" :key="i">
          <span class="di-kx"><HmIcon name="check" :size="16" /></span><span>{{ k }}</span>
        </li>
      </ul>
    </section>

    <section v-if="cell.insight" class="di-section" data-test="di-insight">
      <h2 class="di-h">{{ t('reader.insight') }}</h2>
      <div class="di-insight">{{ cell.insight }}</div>
    </section>

    <!-- Scan metadata (only when a matching document row exists) -->
    <section v-if="row" class="di-section" data-test="di-meta">
      <h2 class="di-h">{{ t('reader.details') }}</h2>
      <dl class="meta-grid">
        <dt>{{ t('reader.capturedAt') }}</dt>
        <dd>{{ dateFormatted }}</dd>
        <dt>{{ t('scans.pages') }}</dt>
        <dd>{{ row.page_count ?? reader.pageCount ?? '—' }}</dd>
        <dt>{{ t('scans.correspondent') }}</dt>
        <dd>{{ row.correspondent && row.correspondent !== cell.topic ? row.correspondent : '—' }}</dd>
        <template v-if="confidencePct !== null">
          <dt>{{ t('scans.confidence') }}</dt>
          <dd class="conf" data-test="di-confidence">
            <span class="conf-track"><span class="conf-fill" :style="{ width: confidencePct + '%' }" /></span>
            {{ confidencePct }}%
          </dd>
        </template>
      </dl>
    </section>

    <section ref="tagSection" class="di-section di-tag-section" data-test="di-tags" tabindex="-1" @keydown.esc="onTagEscape">
      <div class="di-h-row">
        <h2 class="di-h">{{ t('reader.tags') }}</h2>
        <button v-if="!editingTags && cell.tags" class="btn text" data-test="di-tags-edit" :aria-label="t('reader.editTags')" @click="startTagEdit">
          {{ t('reader.edit') }}
        </button>
        <button v-else-if="editingTags" class="btn text" data-test="di-tags-done" @click="stopTagEdit(); focusTagSection()">{{ t('reader.done') }}</button>
      </div>
      <div v-if="lastRemoval" class="di-undo">
        <span>{{ t('reader.tagRemoved', { tag: lastRemoval.tag }) }}</span>
        <button class="btn" data-test="di-tag-undo" @click="undoInline">{{ t('reader.undo') }}</button>
      </div>
      <div v-if="tags.length" class="di-tags">
        <span v-for="tag in tags" :key="tag" data-test="di-tag" :class="['chip', { editing: editingTags }]">
          {{ tag }}
          <button
            v-if="editingTags"
            class="di-tag-del" data-test="di-tag-del"
            :title="t('scans.removeTag', { tag })" :aria-label="t('scans.removeTag', { tag })"
            @click="removeTag(tag)"
          >
            <HmIcon name="close" :size="16" />
          </button>
        </span>
      </div>
      <p v-else class="di-none">{{ t('reader.noTags') }}</p>
      <form v-if="editingTags" class="di-tag-form" data-test="di-tag-form" @submit.prevent="addTag">
        <input
          ref="tagInput" v-model="newTags" type="text" data-test="di-tag-input"
          :placeholder="t('reader.newTag')" :aria-label="t('reader.newTag')"
          autocapitalize="off" autocomplete="off"
        >
        <button type="submit" class="btn" :disabled="!newTags.trim()">{{ t('reader.addTag') }}</button>
      </form>
    </section>

    <section v-if="cell.content" class="di-section" data-test="di-text">
      <template v-if="isDocument">
        <button class="btn di-text-toggle" data-test="di-text-toggle" :aria-expanded="textOpen" @click="textOpen = !textOpen">
          <HmIcon name="chevdown" :size="18" :class="{ flip: textOpen }" />
          {{ t(textOpen ? 'reader.hideFullText' : 'reader.showFullText') }}
        </button>
        <div v-if="textOpen" class="di-pages">
          <template v-for="(p, i) in pages" :key="i">
            <h3 v-if="p.page !== null" class="di-page" data-test="page-sep">{{ t('reader.pageMarker', { n: p.page }) }}</h3>
            <div class="di-plain" data-test="di-plain">{{ p.text }}</div>
          </template>
        </div>
      </template>
      <template v-else>
        <h2 class="di-h">{{ t('reader.text') }}</h2>
        <MarkdownTab :content="textContent" />
      </template>
    </section>
  </div>
</template>

<style scoped>
.dinfo { max-width:720px; margin:0 auto; padding:32px 0 64px; display:flex; flex-direction:column; gap:28px; color:var(--text-0); }
.di-head { display:flex; flex-direction:column; gap:10px; }
.di-title { font-family:var(--font-display); font-size:var(--fs-h2); line-height:1.25; margin:0; overflow-wrap:anywhere; }
.di-chips, .di-tags { display:flex; flex-wrap:wrap; gap:8px; }
.chip { display:inline-flex; align-items:center; max-width:100%; font-size:var(--fs-small); line-height:1.4; padding:3px 10px; border-radius:7px;
  background:var(--bg-3); color:var(--text-1); border:1px solid var(--line-2); overflow-wrap:anywhere; }
.chip.committed { color:var(--good-text); border-color:var(--good); }
.chip.pending { color:var(--honey-text); border-color:var(--honey); }
.chip.rejected { color:var(--danger-text); border-color:var(--danger); }
.chip.editing { padding:0 0 0 12px; color:var(--text-0); }

.btn { display:inline-flex; align-items:center; justify-content:center; gap:8px; align-self:flex-start; min-height:40px; padding:0 16px; cursor:pointer;
  font:600 var(--fs-small)/1 var(--font-sans); color:var(--text-0); background:var(--bg-2); border:1px solid var(--line-2); border-radius:var(--radius-sm); }
.btn:hover:not(:disabled) { background:var(--bg-3); }
.btn:disabled { color:var(--text-2); cursor:default; }
.btn.primary { background:var(--honey); border-color:transparent; color:#1a1206; }
.btn.primary:hover { background:var(--honey-bright); }
.btn.text { background:none; border-color:transparent; color:var(--honey-text); padding:0 12px; margin-right:-12px; }
.btn.text:hover { background:var(--honey-dim); }
:is(.btn, .di-tag-del, .di-tag-form input):focus-visible { outline:2px solid var(--honey-text); outline-offset:2px; }

.di-section { display:flex; flex-direction:column; gap:10px; min-width:0; }
.di-h { font-size:var(--fs-label); letter-spacing:.08em; text-transform:uppercase; color:var(--text-2); margin:0; font-weight:600; }
.di-h-row { display:flex; align-items:center; justify-content:space-between; }
.di-prose { font-size:var(--fs-body); line-height:1.6; margin:0; }
.di-kps { list-style:none; margin:0; padding:0; display:flex; flex-direction:column; gap:8px; }
.di-kps li { display:flex; gap:10px; font-size:var(--fs-body); line-height:1.5; }
.di-kx { color:var(--honey-text); flex:none; margin-top:3px; line-height:1; }
.di-insight { background:var(--honey-dim); border:1px solid var(--line-honey); border-radius:var(--radius-sm); padding:14px 16px; line-height:1.6; }

.meta-grid { display:grid; grid-template-columns:auto minmax(0,1fr); gap:8px 24px; margin:0; font-size:var(--fs-small); }
.meta-grid dt { color:var(--text-2); }
.meta-grid dd { margin:0; overflow-wrap:anywhere; }
.conf { display:flex; align-items:center; gap:10px; font-variant-numeric:tabular-nums; }
.conf-track { width:96px; height:5px; border-radius:3px; background:var(--line-2); overflow:hidden; }
.conf-fill { display:block; height:100%; background:var(--honey); }

.di-tag-section:focus { outline:none; }
.di-tag-section:focus-visible { outline:2px solid var(--honey-text); outline-offset:8px; border-radius:var(--radius-sm); }
.di-undo { display:flex; align-items:center; justify-content:space-between; gap:12px; font-size:var(--fs-small); color:var(--text-1); overflow-wrap:anywhere; }
.di-undo .btn { flex:none; align-self:center; }
.di-tag-del { display:grid; place-items:center; width:32px; height:32px; background:none; border:none; border-radius:7px; cursor:pointer; color:var(--text-2); }
.di-tag-del:hover { color:var(--danger-text); }
.di-tag-form { display:flex; gap:8px; }
.di-tag-form input { flex:1; min-width:0; height:40px; padding:0 12px; font:var(--fs-body) var(--font-sans); color:var(--text-0);
  background:var(--bg-2); border:1px solid var(--line-2); border-radius:var(--radius-sm); }
.di-none { margin:0; font-size:var(--fs-small); color:var(--text-2); }

.di-text-toggle svg { transition:transform .15s; }
.di-text-toggle svg.flip { transform:rotate(180deg); }
.di-pages { background:var(--bg-2); border:1px solid var(--line); border-radius:var(--radius-sm); padding:16px; }
.di-page { margin:24px 0 8px; padding-top:16px; border-top:1px solid var(--line-2); font-size:var(--fs-small); font-weight:600; color:var(--text-2); }
.di-page:first-child { margin-top:0; padding-top:0; border-top:none; }
.di-plain { white-space:pre-wrap; overflow-wrap:anywhere; font-size:var(--fs-body); line-height:1.6; }

@media (max-width: 959px) { .dinfo { padding:20px 0 40px; gap:24px; } }
@media (pointer:coarse) {
  .btn, .di-tag-form input { min-height:var(--tap); }
  .di-tag-del { width:var(--tap); height:var(--tap); }
}
</style>
