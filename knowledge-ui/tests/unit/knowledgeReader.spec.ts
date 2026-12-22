import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import KnowledgeReader from '../../src/components/knowledge/KnowledgeReader.vue'
import { i18n } from '../../src/i18n'
import { resetApi } from '../../src/api/useApi'
import { MockApiClient } from '../../src/api/mockClient'
import { useCellStore } from '../../src/stores/cell'
import { useReaderStore } from '../../src/stores/reader'
import { useUiStore } from '../../src/stores/ui'
import { __resetKnowledgeSearch, useKnowledgeSearch } from '../../src/composables/useKnowledgeSearch'

enableAutoUnmount(afterEach)

function cell(id: string, more: object = {}): any {
  return { id, realm: 'work', signal: 'facts', topic: `thema-${id}`, content: `VOLLTEXT ${id}`, summary: `Zusammenfassung ${id}`,
    key_points: ['Punkt eins', 'Punkt zwei'], insight: 'Der Kern', tags: ['alt'], importance: 2, status: 'committed',
    created_at: '2026-01-02T00:00:00Z', valid_from: '2024-01-01', valid_until: null, attachments: [], ...more }
}

async function mountAt(url = '/') {
  const router = createRouter({ history: createMemoryHistory(), routes: [
    { path: '/', name: 'search', component: { template: '<i/>' } }, { path: '/graph', name: 'graph', component: { template: '<i/>' } },
  ] })
  await router.push(url)
  const w = mount(KnowledgeReader, { attachTo: document.body, global: { plugins: [router, i18n], stubs: { teleport: true } } })
  await flushPromises()
  return { w, router }
}
const press = async (key: string, on: EventTarget = document.body, init: KeyboardEventInit = {}) => {
  on.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }))
  await flushPromises()
}

describe('KnowledgeReader', () => {
  let hits: any[]
  let failSearch: boolean
  beforeEach(() => {
    setActivePinia(createPinia())
    i18n.global.locale.value = 'de'
    localStorage.setItem('hivemem_mock', 'true')
    resetApi()
    __resetKnowledgeSearch()
    failSearch = false
    hits = [cell('a'), cell('b'), cell('c')]
    vi.spyOn(MockApiClient.prototype, 'call').mockImplementation(async (tool: string, args?: any) => {
      if (tool === 'list') return [{ value: 'work' }]
      if (tool === 'search') { if (failSearch) throw new Error('boom'); return hits }
      if (tool === 'facet_count') return { realm: [{ value: 'work', count: 3 }, { value: null, count: 1 }] }
      if (tool === 'get_cell') return cell(args.cell_id)
      if (tool === 'traverse') return { edges: [{ id: 't', from_cell: 'z', to_cell: 'a', relation: 'builds_on', note: null }] }
      if (tool === 'entity_overview') return { facts: [] }
      if (tool === 'manage_tags') return { updated: 1 }
      return {}
    })
  })
  afterEach(() => vi.restoreAllMocks())

  describe('start page and list', () => {
    it('shows the newest cells without a query', async () => {
      const { w } = await mountAt()
      expect(w.text()).toContain('Zuletzt hinzugefügt')
      const rows = w.findAll('.row')
      expect(rows).toHaveLength(3)
      expect(rows[0].element.tagName).toBe('BUTTON')
      expect(rows[0].get('.row-title').text()).toBe('Thema a')
      expect(rows[0].get('.row-meta').text()).toContain('02.01.2026')
    })

    it('typing searches and marks the words', async () => {
      vi.useFakeTimers()
      const { w } = await mountAt()
      await w.get('[data-test="search-field"]').setValue('zusammen')
      await vi.advanceTimersByTimeAsync(300)
      vi.useRealTimers()
      expect(useKnowledgeSearch().shownQuery.value).toBe('zusammen')
      expect(w.text()).toContain('3 Treffer')
      expect(w.get('.row mark').text()).toBe('Zusammen')
    })

    it('says what was not found and offers to take the filters away', async () => {
      const { w } = await mountAt()
      hits = []
      const s = useKnowledgeSearch()
      s.query.value = 'qzx'
      await s.run(); await flushPromises()
      expect(w.get('[data-test="no-hits"]').text()).toContain('Keine Treffer für „qzx“')
      s.toggleFacet('realm', 'work'); await flushPromises()
      expect(w.get('[data-test="no-hits"]').text()).toContain('Filter zurücksetzen')
      await w.get('[data-test="no-hits"] button').trigger('click')
      expect(s.activeFilters.value).toBe(0)
    })

    it('shows a failed search with a retry', async () => {
      failSearch = true
      const { w } = await mountAt()
      expect(w.get('[data-test="search-error"]').text()).toContain('Suche fehlgeschlagen')
      failSearch = false
      await w.get('[data-test="search-error"] button').trigger('click')
      await flushPromises()
      expect(w.findAll('.row')).toHaveLength(3)
    })

    it('?realm= starts with exactly that realm', async () => {
      const s = useKnowledgeSearch()
      s.facets.tag.add('left over')
      await mountAt('/?realm=work')
      expect([...s.facets.realm]).toEqual(['work'])
      expect(s.facets.tag.size).toBe(0)
    })

    it('Ctrl+K puts the cursor into the search field', async () => {
      const { w } = await mountAt()
      await press('k', document.body, { ctrlKey: true })
      expect(document.activeElement).toBe(w.get('[data-test="search-field"]').element)
    })
  })

  describe('opened cell', () => {
    const open = async (w: any, i = 0) => { await w.findAll('.row')[i].trigger('click'); await flushPromises() }

    it('shows everything on one page: title, summary, points, insight, text', async () => {
      const { w } = await mountAt()
      await open(w)
      expect(w.get('.title').text()).toBe('Thema a')
      for (const text of ['Zusammenfassung a', 'Punkt eins', 'Der Kern', 'VOLLTEXT a']) expect(w.get('.reader').text()).toContain(text)
      expect(w.get('[data-test="tunnel-row"]').text()).toMatch(/Grundlage für\s*Thema z/)
    })

    it('offers the document when there is one', async () => {
      hits = [cell('a', { attachments: [{ id: 'att', mime_type: 'application/pdf', original_filename: 'x.pdf', size_bytes: 1 }] })]
      const { w } = await mountAt()
      await open(w)
      await w.get('[data-test="open-document"]').trigger('click')
      expect(useReaderStore()).toMatchObject({ open: true, cellId: 'a', activeTab: 'att' })
      expect(w.text()).not.toContain('VOLLTEXT a') // collapsed, the document is one tap away
      await w.get('[data-test="toggle-text"]').trigger('click')
      expect(w.text()).toContain('VOLLTEXT a')
    })

    it('offers no document without an attachment', async () => {
      const { w } = await mountAt()
      await open(w)
      expect(w.find('[data-test="open-document"]').exists()).toBe(false)
    })

    it('arrow keys step through the hits, but not while typing', async () => {
      const { w } = await mountAt()
      await open(w)
      await press('ArrowRight')
      expect(useCellStore().currentId).toBe('b')
      await press('ArrowRight', w.get('[data-test="cell-tag-input"]').element)
      expect(useCellStore().currentId).toBe('b')
      await press('ArrowLeft')
      expect(useCellStore().currentId).toBe('a')
    })

    it('Escape closes one layer after the other: menu, document, cell', async () => {
      const { w } = await mountAt()
      await open(w)
      await w.get('[data-test="reader-more"]').trigger('click')
      expect(w.find('[role="menu"]').exists()).toBe(true)
      await press('Escape')
      expect(w.find('[role="menu"]').exists()).toBe(false)
      expect(useCellStore().currentId).toBe('a')
      useReaderStore().openReader('a')
      await press('Escape')
      expect(useReaderStore().open).toBe(false)
      expect(useCellStore().currentId).toBe('a')
      await press('Escape')
      expect(useCellStore().currentId).toBeNull()
    })

    it('removing a tag can be undone', async () => {
      const { w } = await mountAt()
      await open(w)
      await w.get('[data-test="cell-tag-remove"]').trigger('click'); await flushPromises()
      expect(useCellStore().current?.cell.tags).toEqual([])
      expect(useUiStore().toast?.text).toContain('alt')
      useUiStore().toast?.action?.run(); await flushPromises()
      expect(useCellStore().current?.cell.tags).toEqual(['alt'])
    })

    it('says so when the text could not be loaded', async () => {
      hits = [{ id: 'p', realm: 'work', signal: null, topic: 'teil', summary: 'S' }]
      const { w } = await mountAt()
      vi.mocked(MockApiClient.prototype.call).mockRejectedValue(new Error('offline'))
      await open(w)
      expect(w.find('[data-test="cell-text-missing"]').exists()).toBe(true)
      expect(w.get('[data-test="reader-edit"]').attributes('disabled')).toBeDefined()
    })
  })

  describe('unsaved draft', () => {
    /** The editor with a changed text; CodeMirror itself is covered by e2e. */
    async function edit() {
      const r = await mountAt()
      await r.w.findAll('.row')[0].trigger('click'); await flushPromises()
      await r.w.get('[data-test="reader-edit"]').trigger('click')
      const view = (await import('@codemirror/view')).EditorView.findFromDOM(r.w.get('.cm-editor').element as HTMLElement)!
      view.dispatch({ changes: { from: 0, insert: 'Entwurf ' } })
      await flushPromises()
      return r
    }
    const asked = (w: any) => w.find('[data-test="discard-confirm"]').exists()

    const exits: [string, (r: Awaited<ReturnType<typeof edit>>) => Promise<unknown>][] = [
      ['the close button', ({ w }) => w.get('[data-test="reader-close"]').trigger('click')],
      ['another hit', ({ w }) => w.findAll('.row')[1].trigger('click')],
      ['Back', async ({ router }) => { router.back() }],
      ['Escape', () => press('Escape')],
    ]
    it.each(exits)('%s asks first', async (_name, leave) => {
      const r = await edit()
      await leave(r); await flushPromises()
      expect(asked(r.w)).toBe(true)
      expect(useCellStore().currentId).toBe('a')
      await r.w.get('[data-test="discard-keep"]').trigger('click'); await flushPromises()
      expect(r.w.find('[data-test="reader-editing"]').exists()).toBe(true)
      expect(r.router.currentRoute.value.query.cell).toBe('a')
      await leave(r); await flushPromises()
      await r.w.get('[data-test="discard-confirm"]').trigger('click'); await flushPromises()
      expect(r.w.find('[data-test="reader-editing"]').exists()).toBe(false)
    })

    it('arrow keys do nothing while editing', async () => {
      const { w } = await edit()
      await press('ArrowRight')
      expect(asked(w)).toBe(false)
      expect(useCellStore().currentId).toBe('a')
    })
  })
})
