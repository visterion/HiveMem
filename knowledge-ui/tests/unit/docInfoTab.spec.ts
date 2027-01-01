import { afterEach, describe, it, expect, beforeEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import DocInfoTab from '../../src/components/readers/DocInfoTab.vue'
import { i18n } from '../../src/i18n'
import { useCellStore } from '../../src/stores/cell'
import { useScansStore } from '../../src/stores/scans'
import { useUiStore } from '../../src/stores/ui'
import { resetApi } from '../../src/api/useApi'
import { MockApiClient } from '../../src/api/mockClient'
import { useReaderStore } from '../../src/stores/reader'

const cell: any = {
  id: 'd1', realm: 'documents', signal: 'facts', topic: 'rent', title: '',
  content: 'RAW OCR LINE ONE\nRAW OCR LINE TWO',
  summary: 'Mietvertrag 2025 zwischen A und B.',
  key_points: ['Kaltmiete 800 EUR', 'Kaution 2400 EUR'],
  insight: 'Befristet auf 2 Jahre.',
  tags: ['contract'], importance: 2, status: 'committed',
  created_at: '2025-03-01T00:00:00Z', attachments: [],
}

const row: any = {
  id: 'd1', realm: 'documents', summary: cell.summary, tags: ['contract'],
  status: 'pending', created_at: '2025-03-01T00:00:00Z', attachment_id: 'att-d1',
  mime_type: 'application/pdf', page_count: 3, has_thumbnail: true,
  confidence: 0.75, correspondent: 'Finanzamt Berlin',
}

function seed() {
  const cells = useCellStore()
  cells.cache.set('d1', { cell: { ...cell }, facts: [], tunnels: [] })
  cells.currentId = 'd1'
  const scans = useScansStore()
  scans.results = [row]
}

function mountTab() {
  return mount(DocInfoTab, { global: { plugins: [i18n], stubs: { teleport: true } } })
}

/** Replaces the API; `write` decides about each manage_tags call. */
function stubApi(write: (args: any) => Promise<unknown> = async () => ({}), others: () => Promise<unknown> = async () => []) {
  const writes: any[] = []
  vi.spyOn(MockApiClient.prototype, 'call').mockImplementation(async (tool: string, args?: any) => {
    if (tool !== 'manage_tags') return others() as any
    writes.push(args)
    return write(args) as any
  })
  return writes
}

describe('DocInfoTab', () => {
  afterEach(() => { vi.restoreAllMocks() })
  beforeEach(() => {
    resetApi()
    setActivePinia(createPinia())
    i18n.global.locale.value = 'de'
    localStorage.setItem('hivemem_mock', 'true')
  })

  it('renders all four layers: summary, key points, insight and raw text', async () => {
    seed()
    const w = mountTab()
    await w.get('[data-test="di-text-toggle"]').trigger('click')
    expect(w.find('[data-test="di-summary"]').text()).toContain('Mietvertrag 2025')
    const kp = w.find('[data-test="di-keypoints"]').text()
    expect(kp).toContain('Kaltmiete 800 EUR')
    expect(kp).toContain('Kaution 2400 EUR')
    expect(w.find('[data-test="di-insight"]').text()).toContain('Befristet auf 2 Jahre')
    expect(w.find('[data-test="di-text"]').text()).toContain('RAW OCR LINE ONE')
  })

  it('shows scan metadata (correspondent, confidence, pages) from the matching document row', () => {
    seed()
    const w = mountTab()
    expect(w.text()).toContain('Finanzamt Berlin')
    expect(w.find('[data-test="di-confidence"]').text()).toContain('75%')
    expect(w.text()).toContain('3') // page count
  })

  it('removing a tag writes exactly that tag', async () => {
    seed()
    const writes = stubApi()
    const w = mountTab()
    await w.get('[data-test="di-tags-edit"]').trigger('click')
    await w.get('[data-test="di-tag-del"]').trigger('click')
    expect(writes).toEqual([{ cell_ids: ['d1'], remove: ['contract'] }])
  })

  it('shows an approve button for a pending scan and calls approve_pending', async () => {
    seed()
    const w = mountTab()
    const btn = w.find('[data-test="di-approve"]')
    expect(btn.exists()).toBe(true)
    await btn.trigger('click')
    await flushPromises()
    // status flips locally so the button disappears after approval
    expect(w.find('[data-test="di-approve"]').exists()).toBe(false)
  })

  it('an outdated proposal stays pending and says why', async () => {
    seed()
    vi.spyOn(MockApiClient.prototype, 'call').mockImplementation(async (tool: string) =>
      (tool === 'approve_pending' ? { decision: 'committed', count: 0, outdated: ['d1'] } : []) as any)
    const push = vi.spyOn(useUiStore(), 'pushToast')
    const w = mountTab()
    await w.get('[data-test="di-approve"]').trigger('click')
    await flushPromises()
    expect(w.find('[data-test="di-approve"]').exists()).toBe(true)
    expect(push).toHaveBeenCalledWith('info', expect.stringContaining('veraltet'))
  })

  it('omits the scan metadata block when no matching document row exists (e.g. a knowledge cell)', () => {
    const cells = useCellStore()
    cells.cache.set('k1', {
      cell: { ...cell, id: 'k1', realm: 'engineering', status: 'committed' },
      facts: [], tunnels: [],
    })
    cells.currentId = 'k1'
    useScansStore().results = []
    const w = mountTab()
    expect(w.find('[data-test="di-meta"]').exists()).toBe(false)
    // layers still render
    expect(w.find('[data-test="di-summary"]').exists()).toBe(true)
  })

  it('correspondent falls back to — when equal to the title/topic', () => {
    const cells = useCellStore()
    cells.cache.set('d1', { cell: { ...cell, topic: 'Finanzamt Berlin' }, facts: [], tunnels: [] })
    cells.currentId = 'd1'
    useScansStore().results = [{ ...row, correspondent: 'Finanzamt Berlin' }]
    const w = mountTab()
    const grid = w.get('.meta-grid').text()
    expect(grid).toContain('—')
    expect(grid.match(/Finanzamt Berlin/g)?.length ?? 0).toBe(0)
  })

  it('page count falls back to readerStore.pageCount when the row lacks page_count', () => {
    seed()
    useScansStore().results = [{ ...row, page_count: null }]
    const reader = useReaderStore()
    reader.pageCount = 4
    const w = mountTab()
    expect(w.get('.meta-grid').text()).toContain('4')
  })

  it('renders [page=N] as a page heading, not literal text', async () => {
    const cells = useCellStore()
    cells.cache.set('d1', { cell: { ...cell, content: '[page=1] foo [page=2] bar' }, facts: [], tunnels: [] })
    cells.currentId = 'd1'
    useScansStore().results = [row]
    const w = mountTab()
    await w.get('[data-test="di-text-toggle"]').trigger('click')
    expect(w.text()).not.toContain('[page=')
    expect(w.findAll('[data-test="page-sep"]').map((p) => p.text())).toEqual(['Seite 1', 'Seite 2'])
  })

  it('per-tag remove button is labeled with the tag name', async () => {
    const cells = useCellStore()
    cells.cache.set('d1', { cell: { ...cell, tags: ['vattenfall'] }, facts: [], tunnels: [] })
    cells.currentId = 'd1'
    useScansStore().results = [row]
    const w = mountTab()
    await w.get('[data-test="di-tags-edit"]').trigger('click')
    expect(w.find('[data-test="di-tag-del"]').attributes('title')).toContain('vattenfall')
  })

  function open(overrides: Record<string, unknown>, rows: any[] = []) {
    const cells = useCellStore()
    cells.cache.set('x1', { cell: { ...cell, id: 'x1', ...overrides }, facts: [], tunnels: [] })
    cells.currentId = 'x1'
    useScansStore().results = rows
    return mountTab()
  }

  describe('full text (M14, A6)', () => {
    const NOISE = 'Total $12.00 $x_{1}^{2 broken $ noise\nnext *line*'

    it.each([
      ['a cell in the documents realm', { realm: 'documents' }],
      ['a cell with a PDF', { realm: 'work', attachments: [{ id: 'a', mime_type: 'application/pdf' }] }],
      ['a cell with an image', { realm: 'work', attachments: [{ id: 'a', mime_type: 'image/png' }] }],
    ])('is collapsed plain text without KaTeX or markdown for %s', async (_name, overrides) => {
      const w = open({ content: NOISE, ...overrides })
      const toggle = w.get('[data-test="di-text-toggle"]')
      expect(toggle.attributes('aria-expanded')).toBe('false')
      expect(w.text()).not.toContain('Total $12.00')

      await toggle.trigger('click')
      expect(toggle.attributes('aria-expanded')).toBe('true')
      expect(w.get('[data-test="di-plain"]').text()).toBe(NOISE)
      expect(w.find('.katex').exists()).toBe(false)
      expect(w.find('.md').exists()).toBe(false)
    })

    it.each([
      ['no attachment', { attachments: [] }],
      ['a mail attachment', { attachments: [{ id: 'a', mime_type: 'message/rfc822' }] }],
    ])('keeps rendered markdown and math for other cells with %s', (_name, overrides) => {
      const w = open({ realm: 'work', content: '## Note\n\n$x^2$', ...overrides })
      expect(w.find('[data-test="di-text-toggle"]').exists()).toBe(false)
      expect(w.get('.md h2').text()).toBe('Note')
      expect(w.find('.md .katex').exists()).toBe(true)
    })

    it('collapses again when another document opens', async () => {
      seed()
      const w = mountTab()
      await w.get('[data-test="di-text-toggle"]').trigger('click')
      const cells = useCellStore()
      cells.cache.set('d2', { cell: { ...cell, id: 'd2' }, facts: [], tunnels: [] })
      cells.currentId = 'd2'
      await w.vm.$nextTick()
      expect(w.get('[data-test="di-text-toggle"]').attributes('aria-expanded')).toBe('false')
    })
  })

  it('shows the summary before the metadata, tags and text', () => {
    seed()
    const html = mountTab().html()
    const at = ['di-summary', 'di-keypoints', 'di-meta', 'di-tags', 'di-text'].map((k) => html.indexOf(`data-test="${k}"`))
    expect(at).toEqual([...at].sort((a, b) => a - b))
    expect(at[0]).toBeGreaterThan(0)
  })

  it('names every status in words', () => {
    for (const [status, label] of [['rejected', 'Abgelehnt'], ['pending', 'Offen'], ['committed', 'Freigegeben']]) {
      const w = open({}, [{ ...row, id: 'x1', status }])
      expect(w.get('[data-test="di-status"]').text()).toBe(label)
    }
  })

  it('labels the date as the ingest date', () => {
    seed()
    expect(mountTab().get('.meta-grid').text()).toContain('Erfasst am')
  })

  describe('tags', () => {
    it('are read-only until "Bearbeiten"', async () => {
      seed()
      const w = mountTab()
      expect(w.find('[data-test="di-tag-del"]').exists()).toBe(false)
      expect(w.find('[data-test="di-tag-input"]').exists()).toBe(false)
      await w.get('[data-test="di-tags-edit"]').trigger('click')
      expect(w.find('[data-test="di-tag-del"]').exists()).toBe(true)
    })

    it('offers to undo a removal, also after another document was opened', async () => {
      seed()
      const ui = useUiStore() // before any await: a late action of an earlier test's store switches the active pinia
      const cells = useCellStore()
      cells.cache.get('d1')!.cell = { ...cell, tags: ['one', 'two', 'three'] }
      const writes = stubApi()
      const w = mountTab()
      await w.get('[data-test="di-tags-edit"]').trigger('click')
      await w.findAll('[data-test="di-tag-del"]')[1].trigger('click')
      await flushPromises()
      const toast = ui.toast!
      expect(toast.text).toContain('two')
      expect(toast.action!.label).toBe('Rückgängig')

      cells.cache.set('d2', { cell: { ...cell, id: 'd2', tags: ['other'] }, facts: [], tunnels: [] })
      cells.currentId = 'd2'
      await flushPromises()
      toast.action!.run()
      await flushPromises()
      expect(writes.at(-1)).toEqual({ cell_ids: ['d1'], add: ['two'] })
      expect(cells.cache.get('d1')!.cell.tags).toEqual(['one', 'two', 'three'])
      expect(w.get('[data-test="di-tags"]').text()).toContain('other')
      expect(w.get('[data-test="di-tags"]').text()).not.toContain('two')
    })

    it('keeps the tag and offers no undo when the removal fails', async () => {
      seed()
      const ui = useUiStore()
      stubApi(async () => { throw new Error('x') })
      const w = mountTab()
      await w.get('[data-test="di-tags-edit"]').trigger('click')
      await w.get('[data-test="di-tag-del"]').trigger('click')
      await flushPromises()
      expect(w.get('[data-test="di-tags"]').text()).toContain('contract')
      expect(ui.toast).toMatchObject({ kind: 'error' })
      expect(ui.toast!.action).toBeUndefined()
    })

    async function editing(list = ['one', 'two', 'three']) {
      seed()
      const ui = useUiStore()
      const cells = useCellStore()
      cells.cache.get('d1')!.cell = { ...cell, tags: list }
      const w = mount(DocInfoTab, { attachTo: document.body, global: { plugins: [i18n] } })
      await w.get('[data-test="di-tags-edit"]').trigger('click')
      const remove = (tag: string) => w.get(`[data-test="di-tag-del"][title*="${tag}"]`).trigger('click')
      const shown = () => w.findAll('[data-test="di-tag"]').map((c) => c.text())
      return { w, ui, cells, remove, shown }
    }

    it('counts a removal as done when only the list reload after it fails', async () => {
      stubApi(async () => ({}), async () => { throw new Error('reload') })
      const { w, ui, remove, shown } = await editing()
      await remove('two')
      await flushPromises()
      expect(shown()).toEqual(['one', 'three'])
      expect(ui.toast!.text).toContain('two')
      w.unmount()
    })

    it('takes back only the failed one of two overlapping removals', async () => {
      const settle: Record<string, { ok: (v?: unknown) => void; no: (e: Error) => void }> = {}
      stubApi((a) => new Promise((ok, no) => { settle[a.remove[0]] = { ok, no } }))
      const { w, remove, shown } = await editing()
      await remove('one')
      await remove('two')
      expect(shown()).toEqual(['three'])
      settle.two.ok()
      await flushPromises()
      settle.one.no(new Error('x'))
      await flushPromises()
      expect(shown()).toEqual(['one', 'three'])
      w.unmount()
    })

    it('takes back only the failed addition', async () => {
      const settle: Record<string, (e: Error) => void> = {}
      stubApi((a) => (a.add ? new Promise((_, no) => { settle.add = no }) : Promise.resolve({})))
      const { w, remove, shown } = await editing()
      await w.get('[data-test="di-tag-input"]').setValue('one, new')
      await w.get('[data-test="di-tag-form"]').trigger('submit')
      await remove('three')
      await flushPromises()
      settle.add(new Error('x'))
      await flushPromises()
      expect(shown()).toEqual(['one', 'two']) // "one" was there before
      w.unmount()
    })

    it('offers the undo inside the tag section too', async () => {
      const writes = stubApi()
      const { w, ui, remove, shown } = await editing()
      await remove('two')
      await flushPromises()
      // the pressed button is gone, but the keyboard stays in the section
      expect(document.activeElement).toBe(w.get('[data-test="di-tags"]').element)
      await w.get('[data-test="di-tag-undo"]').trigger('click')
      await flushPromises()
      expect(shown()).toEqual(['one', 'two', 'three'])
      expect(writes.at(-1)).toEqual({ cell_ids: ['d1'], add: ['two'] })
      expect(w.find('[data-test="di-tag-undo"]').exists()).toBe(false)
      expect(ui.toast).toBeNull() // otherwise its button would add the tag again
      expect(document.activeElement).toBe(w.get('[data-test="di-tags"]').element)
      w.unmount()
    })

    it('Escape anywhere in the section ends editing only', async () => {
      stubApi()
      const onWindow = vi.fn()
      window.addEventListener('keydown', onWindow)
      const { w } = await editing()
      for (const target of ['di-tags', 'di-tags-done', 'di-tag-del', 'di-tag-input']) {
        if (!w.find('[data-test="di-tags-done"]').exists()) await w.get('[data-test="di-tags-edit"]').trigger('click')
        await w.get(`[data-test="${target}"]`).trigger('keydown', { key: 'Escape' })
        expect(w.find('[data-test="di-tag-input"]').exists(), target).toBe(false)
      }
      expect(onWindow).not.toHaveBeenCalled()
      await w.get('[data-test="di-tags"]').trigger('keydown', { key: 'Escape' })
      expect(onWindow).toHaveBeenCalledTimes(1) // not editing: the reader may close
      window.removeEventListener('keydown', onWindow)
      w.unmount()
    })

    it('adds the typed tags without a browser prompt', async () => {
      seed()
      const prompt = vi.fn()
      vi.stubGlobal('prompt', prompt)
      const writes = stubApi()
      const w = mountTab()
      await w.get('[data-test="di-tags-edit"]').trigger('click')
      await w.get('[data-test="di-tag-input"]').setValue(' one, two ,')
      await w.get('[data-test="di-tag-form"]').trigger('submit')
      expect(writes).toEqual([{ cell_ids: ['d1'], add: ['one', 'two'] }])
      expect(prompt).not.toHaveBeenCalled()
      vi.unstubAllGlobals()
      expect(w.get('[data-test="di-tags"]').text()).toContain('two')
      expect((w.get('[data-test="di-tag-input"]').element as HTMLInputElement).value).toBe('')
    })

    it('Escape in the tag field ends editing and does not reach the reader', async () => {
      seed()
      const onWindow = vi.fn()
      window.addEventListener('keydown', onWindow)
      const w = mount(DocInfoTab, { attachTo: document.body, global: { plugins: [i18n] } })
      await w.get('[data-test="di-tags-edit"]').trigger('click')
      await w.get('[data-test="di-tag-input"]').trigger('keydown', { key: 'Escape' })
      expect(w.find('[data-test="di-tag-input"]').exists()).toBe(false)
      expect(onWindow).not.toHaveBeenCalled()
      window.removeEventListener('keydown', onWindow)
      w.unmount()
    })
  })

  describe('document row', () => {
    it('keeps status and details when a reload drops the row from the list', async () => {
      seed()
      const scans = useScansStore()
      const w = mountTab()
      scans.results = [{ ...row, status: 'committed', confidence: 0.9 }]
      await w.vm.$nextTick()
      expect(w.get('[data-test="di-confidence"]').text()).toContain('90%')
      scans.results = []
      await w.vm.$nextTick()
      expect(w.get('[data-test="di-status"]').text()).toBe('Freigegeben')
      expect(w.get('[data-test="di-confidence"]').text()).toContain('90%')
    })

    it('keeps known fields when a search row without them replaces the row', async () => {
      seed()
      const w = mountTab()
      const { status: _s, confidence: _c, ...searchRow } = row
      useScansStore().results = [searchRow]
      await w.vm.$nextTick()
      expect(w.get('[data-test="di-status"]').text()).toBe('Offen')
      expect(w.find('[data-test="di-confidence"]').exists()).toBe(true)
    })

    it('does not carry over to another document', async () => {
      seed()
      const w = mountTab()
      const cells = useCellStore()
      cells.cache.set('d2', { cell: { ...cell, id: 'd2' }, facts: [], tunnels: [] })
      cells.currentId = 'd2'
      await w.vm.$nextTick()
      expect(w.find('[data-test="di-meta"]').exists()).toBe(false)
      expect(w.find('[data-test="di-status"]').exists()).toBe(false)
    })
  })
})
