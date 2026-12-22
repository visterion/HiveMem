<script setup lang="ts">
import { ref, shallowRef, onMounted, onBeforeUnmount, computed, inject } from 'vue'
import { useI18n } from 'vue-i18n'
import { EditorView, keymap, placeholder } from '@codemirror/view'
import { EditorState } from '@codemirror/state'
import { markdown } from '@codemirror/lang-markdown'
import { basicSetup } from 'codemirror'
import { computeLineDiff } from '../../composables/diffPreview'
import { useDraftGuard } from '../../composables/useDraftGuard'
import { useEscapeLayer } from '../../composables/useEscapeLayer'
import { keyboardHandledKey, useKeyboardArea } from '../../composables/useKeyboardArea'
import DiscardDraftDialog from './DiscardDraftDialog.vue'

// isNew: no earlier version to compare with. dirtyFields: the host has unsaved fields of its
// own around the editor, which count as part of the draft.
const props = defineProps<{ content: string; saving?: boolean; isNew?: boolean; dirtyFields?: boolean }>()
const emit = defineEmits<{
  (e: 'save', content: string): void
  (e: 'cancel'): void
}>()

const { t } = useI18n()
const host = ref<HTMLElement | null>(null)
const bar = ref<HTMLElement | null>(null)
const view = shallowRef<EditorView | null>(null)
// CodeMirror joins lines with \n, so compare with the same line endings.
const original = computed(() => (props.content ?? '').replace(/\r\n?/g, '\n'))
const draft = ref(original.value)
const showDiff = ref(false)

const blank = computed(() => !draft.value.trim())
const changed = computed(() => props.isNew ? !blank.value : draft.value !== original.value)
const canSave = computed(() => changed.value && !blank.value && !props.saving)

// The full LCS line diff is too expensive to recompute per keystroke, so it runs
// against a debounced snapshot of the draft.
const diffSource = ref(draft.value)
let diffTimer: ReturnType<typeof setTimeout> | null = null
function scheduleDiff() {
  if (diffTimer) clearTimeout(diffTimer)
  diffTimer = setTimeout(() => { diffTimer = null; diffSource.value = draft.value }, 250)
}
const diff = computed(() => props.isNew ? null : computeLineDiff(original.value, diffSource.value))

const { asking, confirmDiscard, answer } = useDraftGuard(
  () => changed.value || !!props.dirtyFields,
  () => !!props.saving && !props.isNew, // KnowledgeReader waits for the save instead of asking
)

/** Leave the editor: emits `cancel` once there is nothing to lose or the user agreed. */
async function requestCancel() {
  if (props.saving) return
  if (await confirmDiscard()) emit('cancel')
}
useEscapeLayer(requestCancel)
// confirmDiscard: for exits the host performs itself (close button, opening another cell).
defineExpose({ confirmDiscard, requestCancel })

// Inline in a page the action bar has to rise above the on-screen keyboard by itself.
const keyboard = useKeyboardArea()
const keyboardHandled = inject(keyboardHandledKey, false)
const covered = computed(() => keyboardHandled ? 0 : keyboard.value?.covered ?? 0)

function doSave() {
  // Pull the freshest doc straight from the editor in case the update listener
  // hasn't flushed yet (e.g. save fired from a keybinding mid-composition).
  if (view.value) draft.value = view.value.state.doc.toString()
  if (canSave.value) emit('save', draft.value)
  else if (!props.isNew && !changed.value && !props.saving) emit('cancel')
}

// Colours come from the tokens, so the editor follows the theme without a rebuild.
const theme = EditorView.theme({
  '&': { color: 'var(--text-0)', backgroundColor: 'transparent' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: '1.6' },
  '.cm-content': { caretColor: 'var(--honey)', padding: '12px 0' },
  '.cm-line': { padding: '0 16px 0 12px' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--honey)', borderLeftWidth: '2px' },
  '.cm-placeholder': { color: 'var(--text-2)' },
  '.cm-gutters': { backgroundColor: 'var(--bg-1)', color: 'var(--text-2)', borderRight: '1px solid var(--line)' },
  '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'var(--honey-dim)' },
  '.cm-activeLineGutter': { color: 'var(--text-0)' },
  '.cm-selectionBackground, &.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground':
    { backgroundColor: 'var(--honey-glow)' },
  '.cm-selectionMatch': { backgroundColor: 'var(--honey-dim)' },
  '.cm-panels': { backgroundColor: 'var(--bg-1)', color: 'var(--text-1)', borderColor: 'var(--line)' },
  '.cm-textfield': { backgroundColor: 'var(--bg-0)', color: 'var(--text-0)', borderColor: 'var(--line-2)' },
  '.cm-button': { backgroundImage: 'none', backgroundColor: 'var(--bg-3)', color: 'var(--text-0)', borderColor: 'var(--line-2)' },
})

onMounted(() => {
  if (!host.value) return
  const saveKeymap = keymap.of([{ key: 'Mod-s', preventDefault: true, run: () => { doSave(); return true } }])
  const updateListener = EditorView.updateListener.of((u) => {
    if (!u.docChanged) return
    draft.value = u.state.doc.toString()
    scheduleDiff()
  })
  view.value = new EditorView({
    parent: host.value,
    state: EditorState.create({
      doc: original.value,
      extensions: [
        basicSetup, markdown({ completeHTMLTags: false }), theme, saveKeymap, updateListener, EditorView.lineWrapping,
        EditorView.contentAttributes.of({ 'aria-label': t('editor.contentLabel') }),
        // Keep the caret clear of the sticky action bar.
        EditorView.scrollMargins.of(() => ({ bottom: (bar.value?.offsetHeight ?? 0) + 8 + covered.value })),
        ...(props.isNew ? [placeholder(t('editor.contentPlaceholder'))] : []),
      ],
    }),
  })
  // On touch, focusing a new note would open the keyboard over the fields above it.
  if (!props.isNew || !window.matchMedia?.('(pointer:coarse)').matches) view.value.focus()
})

onBeforeUnmount(() => {
  if (diffTimer) { clearTimeout(diffTimer); diffTimer = null }
  view.value?.destroy(); view.value = null
})
</script>

<template>
  <div class="ce" data-test="cell-editor" :style="{ '--ce-covered': `${covered}px` }">
    <div ref="host" class="ce-cm" data-test="cell-editor-cm" />
    <div v-if="showDiff && diff?.changed" class="ce-diff" data-test="cell-editor-diff">
      <pre v-for="(p, i) in diff.parts" :key="i" :class="['ce-line', p.type]">{{ p.value.replace(/\n$/, '') }}</pre>
    </div>
    <div ref="bar" class="ce-bar">
      <slot />
      <div v-if="diff?.changed" class="ce-changes">
        <span class="ce-stat" data-test="cell-editor-stat">
          <span class="add">+{{ diff.added }}</span>
          <span class="del">−{{ diff.removed }}</span>
        </span>
        <button type="button" class="ce-btn quiet" data-test="cell-editor-toggle-diff" :aria-expanded="showDiff" @click="showDiff = !showDiff">
          {{ showDiff ? t('editor.hideDiff') : t('editor.showDiff') }}
        </button>
      </div>
      <div class="ce-actions">
        <button type="button" class="ce-btn" data-test="cell-editor-cancel" :disabled="saving" @click="requestCancel">{{ t('editor.cancel') }}</button>
        <button type="button" class="ce-btn primary" data-test="cell-editor-save" :disabled="!canSave" @click="doSave">
          {{ saving ? t('editor.saving') : isNew ? t('editor.create') : t('editor.save') }}
        </button>
      </div>
    </div>
    <DiscardDraftDialog v-if="asking" @answer="answer" />
  </div>
</template>

<style scoped>
.ce { display: flex; flex-direction: column; gap: 12px; padding-bottom: var(--ce-covered); }
.ce-cm { flex: 1 0 auto; display: flex; flex-direction: column; border: 1px solid var(--line-2); border-radius: 10px;
  overflow: hidden; background: var(--bg-0); }
.ce-cm:focus-within { border-color: var(--honey); box-shadow: 0 0 0 1px var(--honey); }
.ce-cm :deep(.cm-editor) { flex: 1 0 auto; max-height: 52vh; font-size: 14px; }
/* On the content, so the whole area takes a click and the gutter reaches the bottom. */
.ce-cm :deep(:is(.cm-content, .cm-gutter)) { min-height: 240px; }
/* CodeMirror's own highlight colours are made for white paper; keep weight and slant only. */
.ce-cm :deep(.cm-line span) { color: inherit; text-decoration: none; }
.ce-cm :deep(.cm-line .cm-placeholder) { color: var(--text-2); }
.ce-diff { border: 1px solid var(--line); border-radius: 10px; padding: 8px 0; background: var(--bg-0); max-height: 30vh; overflow: auto; }
.ce-line { margin: 0; font-family: var(--font-mono); font-size: var(--fs-label); line-height: 1.5; white-space: pre-wrap;
  overflow-wrap: anywhere; padding: 0 12px; }
.ce-line.add { background: rgba(80, 200, 120, .10); color: var(--good-text); }
.ce-line.del { background: rgba(230, 90, 90, .10); color: var(--danger-text); }
.ce-line.context { color: var(--text-2); }
/* Reaches over the dialog's bottom padding (--ds-pad) and the editor's focus ring, so no text
   shows below or beside it. */
.ce-bar { position: sticky; bottom: calc(var(--ce-covered) - var(--ds-pad, 0px)); z-index: 1; display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px;
  margin: 0 -2px calc(-1 * var(--ds-pad, 0px)); padding: 8px 2px max(8px, var(--ds-pad, 0px)); background: var(--bg-1); }
.ce-changes { display: flex; align-items: center; gap: 8px; }
.ce-stat { display: inline-flex; gap: 8px; font-size: var(--fs-small); font-variant-numeric: tabular-nums; }
.ce-stat .add { color: var(--good-text); }
.ce-stat .del { color: var(--danger-text); }
.ce-actions { display: flex; gap: 8px; margin-left: auto; }
.ce-btn { min-height: 40px; padding: 8px 16px; border-radius: 8px; border: 1px solid var(--line-2); background: var(--bg-3);
  color: var(--text-0); font-size: var(--fs-small); font-weight: 500; cursor: pointer; }
.ce-btn:hover:not(:disabled) { border-color: currentColor; }
.ce-btn:focus-visible { outline: 2px solid var(--honey); outline-offset: 2px; }
.ce-btn:disabled { opacity: .5; cursor: default; }
.ce-btn.quiet { background: none; border-color: transparent; color: var(--text-1); padding-inline: 8px; }
.ce-btn.primary { min-width: 112px; background: var(--honey-dim); color: var(--honey-text); border-color: var(--line-honey); }
@media (max-width: 599px), (max-height: 500px) {
  /* The page scrolls, not a box inside it. */
  .ce-cm :deep(.cm-editor) { max-height: none; }
  .ce-cm :deep(.cm-content) { min-height: 40dvh; }
  .ce-cm :deep(.cm-gutters) { display: none; }
}
@media (max-width: 599px) {
  .ce-actions { flex: 1 0 100%; }
  .ce-actions .ce-btn { flex: 1 1 0; }
  .ce-changes { flex: 1 0 100%; justify-content: space-between; }
}
@media (pointer:coarse) {
  .ce-btn { min-height: var(--tap); }
  .ce-cm :deep(.cm-editor) { font-size: 16px; }
}
</style>
