import { describe, it, expect, afterEach } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { EditorView } from '@codemirror/view'
import CellEditor from '../../src/components/knowledge/CellEditor.vue'
import { i18n } from '../../src/i18n'

let w: VueWrapper
function open(props: Record<string, unknown>) {
  w = mount(CellEditor, { props: { content: '', ...props }, global: { plugins: [i18n] }, attachTo: document.body })
}
async function type(text: string) {
  const view = EditorView.findFromDOM(w.find('.cm-editor').element as HTMLElement)!
  view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } })
  await flushPromises()
}
function escape() {
  document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
  return flushPromises()
}
const question = () => document.querySelector('[data-test="discard-draft"]')
async function answer(which: 'keep' | 'confirm') {
  (document.querySelector(`[data-test="discard-${which}"]`) as HTMLElement).click()
  await flushPromises()
}
const save = () => w.find('[data-test="cell-editor-save"]')

afterEach(() => w.unmount())

describe('CellEditor drafts', () => {
  it('cancels at once while nothing changed', async () => {
    open({ content: 'old text' })
    await w.find('[data-test="cell-editor-cancel"]').trigger('click')
    await flushPromises()
    expect(question()).toBeNull()
    expect(w.emitted('cancel')).toHaveLength(1)
  })

  it('asks before cancel drops a draft; keeping it leaves the text alone', async () => {
    open({ content: 'old text' })
    await type('new text')
    await w.find('[data-test="cell-editor-cancel"]').trigger('click')
    expect(question()).not.toBeNull()
    await answer('keep')
    expect(question()).toBeNull()
    expect(w.emitted('cancel')).toBeUndefined()
    expect(w.find('.cm-content').text()).toContain('new text')

    await w.find('[data-test="cell-editor-cancel"]').trigger('click')
    await answer('confirm')
    expect(w.emitted('cancel')).toHaveLength(1)
  })

  it('Escape asks, and a second Escape closes only the question', async () => {
    open({ content: 'old text' })
    await type('new text')
    await escape()
    expect(question()).not.toBeNull()
    await escape()
    expect(question()).toBeNull()
    expect(w.emitted('cancel')).toBeUndefined()
  })

  it('does not cancel while a save is running', async () => {
    open({ content: 'old text' })
    await type('new text')
    await w.setProps({ saving: true })
    await escape()
    expect(question()).toBeNull()
    expect(w.emitted('cancel')).toBeUndefined()
  })

  it('counts unsaved fields around the editor as part of the draft', async () => {
    open({ isNew: true, dirtyFields: true })
    await escape()
    expect(question()).not.toBeNull()
    await answer('keep')
  })
})

describe('CellEditor bar', () => {
  it('shows change counts only for a changed existing cell', async () => {
    open({ content: 'old text' })
    expect(w.find('[data-test="cell-editor-stat"]').exists()).toBe(false)
    await type('new text')
    await new Promise(r => setTimeout(r, 300))
    expect(w.find('[data-test="cell-editor-stat"]').text()).toContain('+1')
    expect(w.find('[data-test="cell-editor-toggle-diff"]').exists()).toBe(true)
  })

  it('shows no change counts for a new cell and saves only real text', async () => {
    open({ isNew: true })
    await type('  \n ')
    expect(save().attributes('disabled')).toBeDefined()
    await type('a note')
    await new Promise(r => setTimeout(r, 300))
    expect(w.find('[data-test="cell-editor-stat"]').exists()).toBe(false)
    expect(w.find('[data-test="cell-editor-toggle-diff"]').exists()).toBe(false)
    await save().trigger('click')
    expect(w.emitted('save')).toEqual([['a note']])
  })

  it('does not count Windows line endings as a change', async () => {
    open({ content: 'a\r\nb' })
    await type('a\nb!')
    await type('a\nb')
    expect(save().attributes('disabled')).toBeDefined()
  })
})
