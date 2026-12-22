import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { EditorView } from '@codemirror/view'
import NewCellDialog from '../../src/components/knowledge/NewCellDialog.vue'
import { i18n } from '../../src/i18n'
import { resetApi } from '../../src/api/useApi'
import { MockApiClient } from '../../src/api/mockClient'
import { useCellStore } from '../../src/stores/cell'

let w: VueWrapper
const realm = () => w.find('[data-test="new-cell-realm"]')
const question = () => document.querySelector('[data-test="discard-draft"]')
async function open() {
  w = mount(NewCellDialog, { global: { plugins: [i18n] }, attachTo: document.body })
  await flushPromises(); await new Promise(r => setTimeout(r, 5)); await flushPromises()
}
async function type(text: string) {
  EditorView.findFromDOM(w.find('.cm-editor').element as HTMLElement)!.dispatch({ changes: { from: 0, insert: text } })
  await flushPromises()
}
async function pressBackdrop() {
  await w.find('[data-test="new-cell-dialog"]').trigger('pointerdown')
  await w.find('[data-test="new-cell-dialog"]').trigger('click')
  await flushPromises()
}

beforeEach(() => {
  setActivePinia(createPinia())
  localStorage.setItem('hivemem_mock', 'true')
  resetApi()
})
afterEach(() => { w.unmount(); vi.restoreAllMocks() })

describe('NewCellDialog', () => {
  it('suggests the realms from `list` and preselects none', async () => {
    vi.spyOn(MockApiClient.prototype, 'call').mockResolvedValue([
      { value: 'garden', label: 'garden', cell_count: 3 },
      { name: 'legacy', cell_count: 1 },
    ])
    await open()
    expect(w.findAll('datalist option').map(o => o.attributes('value'))).toEqual(['garden', 'legacy'])
    expect((realm().element as HTMLInputElement).value).toBe('')
  })

  it('does not save without a realm: it names the field and focuses it', async () => {
    await open()
    const add = vi.spyOn(useCellStore(), 'addCell').mockResolvedValue({ id: 'new-1' })
    await type('a note')
    await w.find('[data-test="cell-editor-save"]').trigger('click')
    await flushPromises()
    expect(add).not.toHaveBeenCalled()
    expect(w.find('[data-test="new-cell-realm-error"]').exists()).toBe(true)
    expect(realm().attributes('aria-invalid')).toBe('true')
    expect(document.activeElement).toBe(realm().element)

    await realm().setValue(' garden ')
    expect(w.find('[data-test="new-cell-realm-error"]').exists()).toBe(false)
    await w.find('[data-test="cell-editor-save"]').trigger('click')
    await flushPromises()
    expect(add).toHaveBeenCalledWith(expect.objectContaining({ content: 'a note', realm: 'garden' }))
    expect(w.emitted('created')).toEqual([['new-1']])
  })

  it('says when the typed realm does not exist yet', async () => {
    await open()
    await realm().setValue('brand-new-realm')
    expect(w.find('[data-test="new-cell-realm-new"]').exists()).toBe(true)
  })

  it('closes on the backdrop when empty, asks when there is a draft', async () => {
    await open()
    await pressBackdrop()
    expect(w.emitted('close')).toHaveLength(1)
    await type('a note')
    await pressBackdrop()
    expect(w.emitted('close')).toHaveLength(1)
    expect(question()).not.toBeNull();
    (document.querySelector('[data-test="discard-confirm"]') as HTMLElement).click()
    await flushPromises()
    expect(w.emitted('close')).toHaveLength(2)
  })

  it('stays open when a text selection ends on the backdrop', async () => {
    await open()
    await w.find('.cm-content').trigger('pointerdown')
    await w.find('[data-test="new-cell-dialog"]').trigger('click')
    await flushPromises()
    expect(w.emitted('close')).toBeUndefined()
  })

  it('asks on the close button when only the topic is filled in', async () => {
    await open()
    await w.find('[data-test="new-cell-topic"]').setValue('roses')
    await w.find('[data-test="new-cell-close"]').trigger('click')
    await flushPromises()
    expect(question()).not.toBeNull()
  })

  it('keeps the draft when creating fails', async () => {
    await open()
    vi.spyOn(useCellStore(), 'addCell').mockRejectedValue(new Error('down'))
    await type('a note')
    await realm().setValue('garden')
    await w.find('[data-test="cell-editor-save"]').trigger('click')
    await flushPromises()
    expect(w.find('[data-test="new-cell-error"]').exists()).toBe(true)
    expect(w.find('.cm-content').text()).toContain('a note')
  })

  it.each([['new-cell-signal', 'facts'], ['new-cell-importance', '5']])('asks when only %s was changed', async (id, value) => {
    await open()
    await w.find(`[data-test="${id}"]`).setValue(value)
    await w.find('[data-test="new-cell-close"]').trigger('click')
    await flushPromises()
    expect(question()).not.toBeNull()
    expect(w.emitted('close')).toBeUndefined()
  })
})
