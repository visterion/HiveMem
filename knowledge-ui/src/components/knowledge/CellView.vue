<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useCellStore } from '../../stores/cell'
import { useReaderStore } from '../../stores/reader'
import { useUiStore } from '../../stores/ui'
import { useLayout } from '../../composables/useLayout'
import { useWideStage } from '../../composables/useWideStage'
import { useEscapeLayer } from '../../composables/useEscapeLayer'
import { useKnowledgeSearch } from '../../composables/useKnowledgeSearch'
import { useSignalLabel } from '../../composables/useSignalLabel'
import { cellTitle, formatDay, plainText } from '../../composables/cellText'
import { realmColorFor } from '../../composables/realmMeta'
import { cellToMarkdown, cellMarkdownFilename } from '../../composables/cellMarkdown'
import { isDocumentCell, splitPages } from '../readers/attachmentTabs'
import HmIcon from '../shell/HmIcon.vue'
import CellEditor from './CellEditor.vue'
import CellDetails from './CellDetails.vue'
import TunnelEditor from './TunnelEditor.vue'

// The opened cell: a page of its own on a phone, the stage or a part of it otherwise.
defineProps<{ position?: { index: number; count: number } | null }>()
const emit = defineEmits<{ (e: 'close'): void; (e: 'step', by: 1 | -1): void; (e: 'open-link', id: string): void }>()

const cellStore = useCellStore()
const reader = useReaderStore()
const ui = useUiStore()
const search = useKnowledgeSearch()
const { isMobile } = useLayout()
const wide = useWideStage()
const { t, locale } = useI18n()
const signalLabel = useSignalLabel()

const cell = computed(() => cellStore.current?.cell ?? null)
const root = ref<HTMLElement | null>(null)

// ── Text ─────────────────────────────────────────────────────────────────────
const title = computed(() => (cell.value ? cellTitle(cell.value) : ''))
const summary = computed(() => {
  const s = cell.value?.summary?.trim() ?? ''
  return plainText(s) === title.value ? '' : s
})
const isDocument = computed(() => !!cell.value && isDocumentCell(cell.value))
const pages = computed(() => (isDocument.value ? splitPages(cell.value?.content ?? '') : []))
// Extracted text of a scan is long and rough: the layers above it come first.
const collapsible = computed(() => isDocument.value && !!(summary.value || cell.value?.key_points?.length))
const textOpen = ref(false)
// Loaded on demand, because markdown brings KaTeX and highlight.js with it. Plain text until then.
const Markdown = shallowRef<typeof import('../readers/MarkdownTab.vue').default>()
watch(() => !!cell.value && !isDocument.value, (needed) => {
  if (needed && !Markdown.value) import('../readers/MarkdownTab.vue').then(m => { Markdown.value = m.default }).catch(() => {})
}, { immediate: true })

const hasDocument = computed(() => !!cell.value?.attachments?.length)
// Search rows carry no attachments, and any row may be partial.
const incomplete = ref(false)
async function complete(id: string) {
  incomplete.value = false
  await cellStore.ensureAttachments(id)
  if (cellStore.currentId === id) incomplete.value = cell.value?.content === undefined
}
function openDocument() {
  if (cell.value) reader.openReader(cell.value.id, cell.value.attachments?.[0]?.id)
}

// ── Editing ──────────────────────────────────────────────────────────────────
// Kept in the store, so that no load can take the cell away from under the editor.
const editing = computed({
  get: () => !!cell.value && cellStore.editingId === cell.value.id,
  set: (on) => {
    cellStore.editingId = on && cell.value ? cell.value.id : null
    saveError.value = null
  },
})
onBeforeUnmount(() => { cellStore.editingId = null })
// The server revises only a version without an end date.
const ended = computed(() => cell.value?.valid_until ?? null)
const replaced = computed(() => !!ended.value && Date.parse(ended.value) <= Date.now())
const canEdit = computed(() => cell.value?.content !== undefined && !ended.value && !cellStore.loading && !cellStore.refreshing)

const saving = ref(false)
const saveError = ref<string | null>(null)
let save: Promise<boolean> | null = null
const waiting = ref(false) // the user wants to leave, the save is still running
const editor = ref<InstanceType<typeof CellEditor> | null>(null)
function onSave(content: string) {
  if (cell.value) save = revise(cell.value.id, content)
}
async function revise(oldId: string, content: string): Promise<boolean> {
  saving.value = true
  saveError.value = null
  try {
    const { new_id } = await cellStore.revise(oldId, { content })
    if (cellStore.editingId === oldId) cellStore.editingId = null
    const revised = cellStore.cache.get(new_id)?.cell
    if (revised) search.replaceResult(oldId, revised)
    return true
  } catch (e) {
    saveError.value = /already revised/i.test(e instanceof Error ? e.message : '')
      ? t('knowledge.revisedElsewhere') : t('editor.saveError')
    return false
  } finally {
    saving.value = false
  }
}
/** To call before this cell is left: waits for a save, asks if there is an unsaved draft. */
async function confirmLeave(): Promise<boolean> {
  if (saving.value) {
    waiting.value = true
    return save!.finally(() => { waiting.value = false })
  }
  if (!editing.value || !editor.value) return true
  const leave = await editor.value.confirmDiscard()
  if (leave) editing.value = false
  return leave
}
defineExpose({ confirmLeave, isEditing: () => editing.value, isSaving: () => saving.value })

watch(() => cell.value?.id, (id) => {
  saveError.value = null
  textOpen.value = false
  menuOpen.value = false
  if (!id) return
  void complete(id)
  void nextTick(() => root.value?.scrollTo?.({ top: 0 }))
})

// ── Tags ─────────────────────────────────────────────────────────────────────
const newTag = ref('')
async function changeTag(id: string, change: 'addTags' | 'removeTags', tag: string): Promise<boolean> {
  try {
    await cellStore[change](id, [tag])
    return true
  } catch {
    ui.pushToast('error', t('common.actionFailed'))
    return false
  }
}
async function addTag() {
  const tag = newTag.value.trim()
  if (!tag || !cell.value) return
  newTag.value = ''
  if ((cell.value.tags ?? []).includes(tag)) return
  if (!await changeTag(cell.value.id, 'addTags', tag)) newTag.value = tag // to try again
}
async function removeTag(tag: string) {
  const id = cell.value?.id
  if (!id || !await changeTag(id, 'removeTags', tag)) return
  ui.pushToast('info', t('knowledge.tagRemoved', { tag }), { label: t('knowledge.undo'), run: () => void changeTag(id, 'addTags', tag) })
}

// ── Menu, keyboard ───────────────────────────────────────────────────────────
const menuOpen = ref(false)
const menu = ref<HTMLElement | null>(null)
useEscapeLayer(() => {
  const field = document.activeElement
  if (field instanceof HTMLElement && field.matches('input, select, textarea')) return field.blur()
  emit('close')
})
useEscapeLayer(() => { menuOpen.value = false }, menuOpen)
function onMenuBlur(e: FocusEvent) {
  if (!menu.value?.contains(e.relatedTarget as Node | null)) menuOpen.value = false
}
function exportMarkdown() {
  menuOpen.value = false
  if (!cell.value) return
  const url = URL.createObjectURL(new Blob([cellToMarkdown(cell.value)], { type: 'text/markdown;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = cellMarkdownFilename(cell.value)
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

onMounted(() => {
  if (cell.value) void complete(cell.value.id)
})
const focus = () => root.value?.focus({ preventScroll: true })
onMounted(focus)
</script>

<template>
  <article class="cell-overlay" :aria-label="title" :aria-busy="cellStore.loading">
    <header class="cv-head">
      <button v-if="isMobile" type="button" class="cv-icon" data-test="reader-close" :aria-label="t('knowledge.backToList')" @click="emit('close')">
        <HmIcon name="back" :size="22" />
      </button>
      <div v-else-if="position && !editing" class="cv-step">
        <button type="button" class="cv-icon prev" data-test="reader-prev" :disabled="position.index === 0"
          :aria-label="t('knowledge.prev')" :title="t('knowledge.prev')" @click="emit('step', -1)"><HmIcon name="chevron" :size="18" /></button>
        <span>{{ t('knowledge.position', { i: position.index + 1, n: position.count }) }}</span>
        <button type="button" class="cv-icon" data-test="reader-next" :disabled="position.index === position.count - 1"
          :aria-label="t('knowledge.next')" :title="t('knowledge.next')" @click="emit('step', 1)"><HmIcon name="chevron" :size="18" /></button>
      </div>
      <span class="cv-gap" />
      <span v-if="waiting" class="cv-wait" data-test="leave-waits" role="status">{{ t('knowledge.saving') }}</span>
      <template v-if="cell && !editing">
        <button type="button" class="cv-btn" data-test="reader-edit" :disabled="!canEdit" @click="editing = true">
          {{ t('editor.edit') }}
        </button>
        <div ref="menu" class="cv-menu" @focusout="onMenuBlur">
          <button type="button" class="cv-icon" data-test="reader-more" aria-haspopup="menu" :aria-expanded="menuOpen"
            :aria-label="t('knowledge.more')" :title="t('knowledge.more')" @click="menuOpen = !menuOpen"><HmIcon name="more" :size="20" /></button>
          <div v-if="menuOpen" class="cv-pop" role="menu">
            <button type="button" role="menuitem" data-test="reader-export" @click="exportMarkdown">
              <HmIcon name="download" :size="18" />{{ t('knowledge.exportMd') }}
            </button>
          </div>
        </div>
      </template>
      <button v-if="!isMobile" type="button" class="cv-icon" data-test="reader-close" :aria-label="t('knowledge.close')"
        :title="t('knowledge.close')" @click="emit('close')"><HmIcon name="close" :size="20" /></button>
    </header>

    <div ref="root" class="reader" tabindex="-1">
      <div v-if="!cell" class="cv-inner cv-skeleton" data-test="reader-skeleton" aria-hidden="true"><div /><div /><div /></div>
      <div v-else :key="cell.id" :class="['cv-inner', { stale: cellStore.loading }]">
        <p v-if="ended" class="cv-ended" data-test="cell-replaced">
          {{ replaced ? t('knowledge.replaced') : t('knowledge.limited', { day: formatDay(ended, locale) ?? ended }) }}
        </p>
        <p class="cv-meta">
          <span class="cv-realm"><span class="dot" :style="{ background: realmColorFor(cell.realm) }" />{{ cell.realm ?? t('knowledge.noRealm') }}</span>
          <span v-if="cell.signal">{{ signalLabel(cell.signal) }}</span>
          <span v-if="formatDay(cell.created_at, locale)">{{ formatDay(cell.created_at, locale) }}</span>
        </p>
        <h1 :class="['title', { long: title.length > 90 }]">{{ title }}</h1>

        <div v-if="editing" class="cv-edit" data-test="reader-editing">
          <p v-if="saveError" class="cv-error" data-test="reader-save-error" role="alert">{{ saveError }}</p>
          <CellEditor ref="editor" :content="cell.content" :saving="saving" @save="onSave" @cancel="editing = false" />
        </div>

        <template v-else>
          <button v-if="hasDocument" type="button" class="cv-doc" data-test="open-document" @click="openDocument">
            <HmIcon name="document" :size="20" /> {{ t('knowledge.openDocument') }}
          </button>

          <p v-if="summary" class="cv-lead" data-test="cell-summary">{{ summary }}</p>
          <section v-if="cell.key_points?.length">
            <h2>{{ t('knowledge.keyPoints') }}</h2>
            <ul class="cv-points"><li v-for="(k, i) in cell.key_points" :key="i">{{ k }}</li></ul>
          </section>
          <section v-if="cell.insight" class="cv-insight">
            <h2>{{ t('knowledge.insight') }}</h2>
            <p>{{ cell.insight }}</p>
          </section>

          <section v-if="incomplete" class="cv-missing" data-test="cell-text-missing" role="alert">
            <p>{{ t('knowledge.textMissing') }}</p>
            <button type="button" class="cv-btn" @click="complete(cell.id)">{{ t('common.retry') }}</button>
          </section>
          <section v-else-if="cell.content" data-test="cell-text">
            <h2 v-if="summary || cell.key_points?.length || cell.insight">{{ t('knowledge.text') }}</h2>
            <template v-if="!collapsible || textOpen">
              <template v-if="isDocument">
                <div v-for="(p, i) in pages" :key="i" class="cv-page">
                  <span v-if="p.page !== null">{{ t('search.page', { n: p.page }) }}</span>{{ p.text }}
                </div>
              </template>
              <component :is="Markdown" v-else-if="Markdown" :content="cell.content" />
              <div v-else class="cv-page">{{ cell.content }}</div>
            </template>
            <button v-if="collapsible" type="button" class="cv-btn" data-test="toggle-text" :aria-expanded="textOpen" @click="textOpen = !textOpen">
              {{ t(textOpen ? 'knowledge.hideText' : 'knowledge.showText') }}
            </button>
          </section>

          <section data-test="cell-tags">
            <h2>{{ t('knowledge.tags') }}</h2>
            <div class="cv-tags">
              <span v-for="tg in cell.tags" :key="tg" class="tagchip" data-test="cell-tag-chip">{{ tg }}<button
                type="button" class="tagx" data-test="cell-tag-remove" :aria-label="t('knowledge.removeTag', { tag: tg })"
                :title="t('knowledge.removeTag', { tag: tg })" @click="removeTag(tg)"><HmIcon name="close" :size="14" /></button></span>
              <span class="tag-new">
                <input v-model="newTag" data-test="cell-tag-input" enterkeyhint="done" autocapitalize="off" :placeholder="t('knowledge.addTag')"
                  :aria-label="t('knowledge.addTag')" @keydown.enter.prevent="addTag" />
                <button v-if="newTag.trim()" type="button" class="tagx" :aria-label="t('knowledge.addTag')" @click="addTag"><HmIcon name="plus" :size="16" /></button>
              </span>
            </div>
          </section>

          <TunnelEditor @open="emit('open-link', $event)" />

          <details v-if="!wide" class="cv-details" data-test="cell-details">
            <summary>{{ t('inspector.details') }}<HmIcon name="chevdown" :size="18" /></summary>
            <CellDetails />
          </details>
        </template>
      </div>
    </div>
  </article>
</template>

<style scoped>
.cell-overlay { display:flex; flex-direction:column; min-width:0; min-height:0; background:var(--bg-1); }
.cv-head { flex:none; display:flex; align-items:center; gap:8px; min-height:56px; padding:0 16px; border-bottom:1px solid var(--line); }
.cv-gap { flex:1; }
.cv-wait { padding:0 8px; font-size:var(--fs-small); color:var(--text-1); }
.cv-step { display:flex; align-items:center; gap:4px; margin-left:-8px; font-size:var(--fs-small); color:var(--text-1); font-variant-numeric:tabular-nums; }
.cv-icon { flex:none; width:36px; height:36px; display:grid; place-items:center; border:none; border-radius:9px; background:none; color:var(--text-1); cursor:pointer; }
.cv-icon.prev svg { transform:scaleX(-1); }
.cv-icon:hover:not(:disabled), .cv-icon[aria-expanded="true"] { background:var(--bg-3); color:var(--text-0); }
.cv-icon:disabled { opacity:.35; cursor:default; }
.cv-btn { min-height:36px; padding:0 16px; border:1px solid var(--line-2); border-radius:var(--radius-sm); background:var(--bg-3); color:var(--text-0);
  font-size:var(--fs-small); font-weight:500; cursor:pointer; }
.cv-btn:hover:not(:disabled) { border-color:currentColor; }
.cv-btn:disabled { opacity:.5; cursor:default; }
.cv-menu { position:relative; }
.cv-pop { position:absolute; top:calc(100% + 6px); right:0; z-index:10; min-width:220px; padding:6px; border:1px solid var(--line-2); border-radius:12px;
  background:var(--bg-2); box-shadow:var(--shadow-2); }
.cv-pop button { display:flex; align-items:center; gap:10px; width:100%; min-height:40px; padding:0 12px; border:none; border-radius:8px; background:none;
  color:var(--text-0); font-size:var(--fs-body); text-align:left; cursor:pointer; }
.cv-pop button:hover { background:var(--bg-3); }

.reader { flex:1; min-height:0; overflow:hidden auto; outline:none; }
.cv-inner { max-width:760px; margin:0 auto; padding:28px 32px 56px; transition:opacity .15s; }
.cv-inner.stale { opacity:.6; }
.cv-ended { margin:0 0 20px; padding:12px 16px; border:1px solid var(--line-2); border-radius:var(--radius-sm); background:var(--bg-3); font-size:var(--fs-small); color:var(--text-0); }
.cv-meta { display:flex; flex-wrap:wrap; align-items:center; gap:4px 16px; margin:0 0 8px; font-size:var(--fs-small); color:var(--text-1); }
.cv-realm { display:inline-flex; align-items:center; gap:8px; }
.dot { flex:none; width:8px; height:8px; border-radius:2px; transform:rotate(45deg); }
.title { margin:0; font-family:var(--font-display); font-size:var(--fs-h1); font-weight:600; line-height:1.2; letter-spacing:-.015em; color:var(--text-0); overflow-wrap:anywhere; }
.title.long { font-size:var(--fs-h2); line-height:1.3; }
.cv-doc { display:inline-flex; align-items:center; gap:10px; min-height:44px; margin-top:20px; padding:0 20px 0 16px; border:none; border-radius:var(--radius-sm);
  background:var(--honey); color:#1a1206; font-size:var(--fs-body); font-weight:600; cursor:pointer; }
.cv-doc:hover { background:var(--honey-bright); }
.cv-lead { margin:20px 0 0; font-size:16px; line-height:1.6; color:var(--text-0); white-space:pre-line; overflow-wrap:anywhere; }
section { margin-top:32px; }
section h2, .cv-details summary { font-family:var(--font-display); font-size:var(--fs-h3); font-weight:600; line-height:1.3; color:var(--text-0); }
section h2 { margin:0 0 12px; }
.cv-points { margin:0; padding:0; list-style:none; display:flex; flex-direction:column; gap:10px; }
.cv-points li { position:relative; padding-left:20px; line-height:1.55; color:var(--text-0); overflow-wrap:anywhere; }
.cv-points li::before { content:''; position:absolute; left:2px; top:.58em; width:7px; height:7px; border-radius:2px; transform:rotate(45deg); background:var(--honey); }
.cv-insight { padding:16px 20px 18px; border:1px solid var(--line-honey); border-radius:var(--radius); background:var(--honey-dim); }
.cv-insight h2 { margin-bottom:6px; font-size:var(--fs-body); }
.cv-insight p { margin:0; line-height:1.6; color:var(--text-0); overflow-wrap:anywhere; }
.cv-page { line-height:1.6; color:var(--text-0); white-space:pre-wrap; overflow-wrap:anywhere; }
.cv-page span { display:block; margin:20px 0 6px; padding-top:12px; border-top:1px solid var(--line); font-size:var(--fs-label); color:var(--text-2); }
.cv-page:first-of-type span { margin-top:0; padding-top:0; border:none; }
.cv-page + .cv-btn { margin-top:20px; }
.cv-missing p { margin:0 0 12px; color:var(--text-1); }
.cv-edit { margin-top:20px; }
.cv-error { margin:0 0 8px; color:var(--danger-text); }

.cv-tags { display:flex; flex-wrap:wrap; gap:8px; }
.tagchip, .tag-new { display:inline-flex; align-items:center; max-width:100%; min-height:32px; border:1px solid var(--line-2); border-radius:22px; font-size:var(--fs-small); color:var(--text-0); }
.tagchip { padding-left:12px; overflow-wrap:anywhere; background:var(--bg-3); }
.tagx { flex:none; width:30px; height:30px; display:grid; place-items:center; border:none; border-radius:50%; background:none; color:var(--text-2); cursor:pointer; }
.tagx:hover { color:var(--text-0); background:var(--bg-4); }
.tag-new { border-style:dashed; }
.tag-new:focus-within { border-style:solid; border-color:var(--honey); }
.tag-new input { width:140px; min-width:0; height:30px; padding:0 0 0 14px; border:none; outline:none; background:none; color:var(--text-0); }

.cv-details { margin-top:32px; border-top:1px solid var(--line); }
.cv-details summary { display:flex; align-items:center; justify-content:space-between; min-height:56px; list-style:none; cursor:pointer; }
.cv-details summary::-webkit-details-marker { display:none; }
.cv-details[open] summary svg { transform:rotate(180deg); }
.cv-skeleton div { height:32px; margin-bottom:16px; border-radius:8px; background:var(--bg-3); animation:cv-pulse 1.4s ease-in-out infinite; }
.cv-skeleton div:last-child { height:160px; }
@keyframes cv-pulse { 50% { opacity:.45; } }
:is(.cv-icon, .cv-btn, .cv-doc, .tagx, .cv-pop button, .cv-details summary):focus-visible { outline:2px solid var(--honey); outline-offset:2px; }
.cv-pop button:focus-visible { outline-offset:-2px; }

@media (max-width: 959px) {
  .cell-overlay { padding:env(safe-area-inset-top) env(safe-area-inset-right) 0 env(safe-area-inset-left); }
  .cv-head { padding:0 8px 0 4px; }
  .cv-inner { padding:20px 24px calc(48px + env(safe-area-inset-bottom)); }
}
@media (max-width: 599px) {
  .cv-inner { padding-inline:16px; }
  .title { font-size:var(--fs-h2); }
  .title.long { font-size:var(--fs-h3); }
}
@media (pointer:coarse) {
  .cv-icon, .tagx { width:var(--tap); height:var(--tap); }
  .cv-btn, .cv-pop button { min-height:var(--tap); }
  .tagchip, .tag-new { min-height:46px; border-radius:23px; }
  .tag-new input { height:44px; width:170px; }
}
@media (prefers-reduced-motion:reduce) { .cv-skeleton div { animation:none; } }
</style>
