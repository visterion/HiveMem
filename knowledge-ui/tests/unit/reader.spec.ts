import { describe, it, expect, vi, beforeEach } from 'vitest'
import { defineComponent } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import Reader from '../../src/components/Reader.vue'
import { i18n } from '../../src/i18n'
import { useReaderStore } from '../../src/stores/reader'
import { useCellStore } from '../../src/stores/cell'
import { useEscapeLayer } from '../../src/composables/useEscapeLayer'

vi.mock('pdfjs-dist', () => ({
  GlobalWorkerOptions: { workerSrc: '' },
  getDocument: vi.fn(() => ({ promise: Promise.resolve({ numPages: 1, getPage: vi.fn() }) })),
}))

describe('Reader', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    i18n.global.locale.value = 'de'
    localStorage.setItem('hivemem_mock', 'true')
  })

  it('arms history-close when opened and closes on popstate', async () => {
    const push = vi.spyOn(history, 'pushState')
    const cell = useCellStore()
    cell.cache.set('c1', {
      cell: { id: 'c1', content: '# hi', attachments: [] } as any,
      facts: [], tunnels: [],
    })
    cell.currentId = 'c1'
    const reader = useReaderStore()
    reader.openReader('c1')

    mount(Reader, { global: { plugins: [i18n], stubs: { teleport: true } } })
    await flushPromises()
    expect(push).toHaveBeenCalled()

    window.dispatchEvent(new PopStateEvent('popstate'))
    await flushPromises()
    expect(reader.open).toBe(false)
  })

  it('pops the history sentinel when the reader is closed out-of-band', async () => {
    const back = vi.spyOn(history, 'back').mockImplementation(() => {})
    const cell = useCellStore()
    cell.cache.set('c1', {
      cell: { id: 'c1', content: '# hi', attachments: [] } as any,
      facts: [], tunnels: [],
    })
    cell.currentId = 'c1'
    const reader = useReaderStore()
    reader.openReader('c1')

    mount(Reader, { global: { plugins: [i18n], stubs: { teleport: true } } })
    await flushPromises()

    // Close NOT via requestClose (e.g. a route guard calling the store action).
    reader.close()
    await flushPromises()
    // disarm() consumed the pushed sentinel so it can't linger in the back-stack.
    expect(back).toHaveBeenCalledTimes(1)
  })

  it('has short tab labels, the document name in the header and no dead edit button', async () => {
    const cell = useCellStore()
    cell.cache.set('c1', {
      cell: {
        id: 'c1', topic: 'A very long synthetic document title', content: 'x',
        attachments: [
          { id: 'a1', mime_type: 'application/pdf', original_filename: 'scan_000.pdf' },
          { id: 'a2', mime_type: 'image/png', original_filename: 'photo.png' },
        ],
      } as any,
      facts: [], tunnels: [],
    })
    cell.currentId = 'c1'
    useReaderStore().openReader('c1')
    const w = mount(Reader, { global: { plugins: [i18n], stubs: { VDialog: { template: '<div><slot /></div>' }, VTab: { template: '<button class="tab"><slot /></button>' }, VTabs: { template: '<div><slot /></div>' }, VBtn: true, DocInfoTab: true } } })
    await flushPromises()
    expect(w.findAll('.tab').map((t) => t.text())).toEqual(['Übersicht', 'Dokument', 'photo.png'])
    expect(w.get('[data-test="reader-title"]').text()).toBe('A very long synthetic document title')
    expect(w.html()).not.toContain('mdi-pencil')
    w.unmount()
  })

  it('Escape closes the reader through history, not the layer below it', async () => {
    const back = vi.spyOn(history, 'back').mockImplementation(() => {})
    back.mockClear()
    const cell = useCellStore()
    cell.cache.set('c1', { cell: { id: 'c1', content: 'x', attachments: [] } as any, facts: [], tunnels: [] })
    cell.currentId = 'c1'
    const w = mount(Reader, { global: { plugins: [i18n], stubs: { teleport: true } } })
    const below = vi.fn()
    const lower = mount(defineComponent({ setup() { useEscapeLayer(below); return () => null } }))
    const escape = () => document.body.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))

    useReaderStore().openReader('c1')
    await flushPromises()
    escape()
    expect(back).toHaveBeenCalledTimes(1)
    expect(below).not.toHaveBeenCalled()

    window.dispatchEvent(new PopStateEvent('popstate'))
    await flushPromises()
    escape()
    expect(below).toHaveBeenCalledTimes(1)
    lower.unmount(); w.unmount(); back.mockRestore()
  })
})
