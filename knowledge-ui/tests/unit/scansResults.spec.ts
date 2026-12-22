import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createVuetify } from 'vuetify'
import * as components from 'vuetify/components'
import * as directives from 'vuetify/directives'
import ScansResults from '../../src/components/scans/ScansResults.vue'
import { i18n } from '../../src/i18n/index'
import { resetApi } from '../../src/api/useApi'
import { MockApiClient } from '../../src/api/mockClient'
import { useScansStore } from '../../src/stores/scans'
import { useUiStore } from '../../src/stores/ui'

describe('ScansResults', () => {
  beforeEach(() => { setActivePinia(createPinia()); i18n.global.locale.value='de'
    localStorage.setItem('hivemem_mock','true'); resetApi(); vi.useFakeTimers() })
  afterEach(() => vi.useRealTimers())

  it('renders doc cards from the store and shows a bulk bar on selection', async () => {
    const vuetify = createVuetify({ components, directives })
    const w = mount(ScansResults, { global: { plugins: [i18n, vuetify] } })
    await vi.advanceTimersByTimeAsync(500); await flushPromises()  // initial reload (mock list_documents)
    const s = useScansStore()
    expect(s.results.length).toBeGreaterThan(0)
    expect(w.findAll('.doccard').length).toBeGreaterThan(0)
    // selecting shows the bulk bar
    s.toggleSelect(s.results[0].id)
    await flushPromises()
    expect(w.find('.bulkbar').exists()).toBe(true)
  })

  async function mountLoaded() {
    const vuetify = createVuetify({ components, directives })
    const w = mount(ScansResults, { global: { plugins: [i18n, vuetify] } })
    await vi.advanceTimersByTimeAsync(500); await flushPromises()
    return { w, s: useScansStore() }
  }

  it('starts on approved documents; the status buttons switch the list', async () => {
    const { w, s } = await mountLoaded()
    expect(w.find('[data-test="status-committed"]').attributes('aria-pressed')).toBe('true')
    expect(s.results.every(r => r.status === 'committed')).toBe(true)
    await w.find('[data-test="status-rejected"]').trigger('click')
    await vi.advanceTimersByTimeAsync(500); await flushPromises()
    expect(s.results.length).toBeGreaterThan(0)
    expect(s.results.every(r => r.status === 'rejected')).toBe(true)
    expect(w.find('[data-test="status-rejected"]').text()).toContain(String(s.totalDocs))
    expect(w.find('.fchip').exists()).toBe(false) // the status is no filter chip
  })

  it('offers approve and reject only for pending documents', async () => {
    const { w, s } = await mountLoaded()
    s.toggleSelect(s.results[0].id); await flushPromises()
    expect(w.find('[data-test="bulk-approve"]').exists()).toBe(false)
    expect(w.text()).not.toContain('Export')
    await w.find('[data-test="status-pending"]').trigger('click')
    await vi.advanceTimersByTimeAsync(500); await flushPromises()
    s.toggleSelect(s.results[0].id); await flushPromises()
    expect(w.find('[data-test="bulk-approve"]').exists()).toBe(true)
    expect(w.find('[data-test="bulk-reject"]').exists()).toBe(true)
  })

  it('approve asks first; cancel takes the place of the approve button; then the list reloads', async () => {
    const { w, s } = await mountLoaded()
    s.setStatusView('pending')
    const p = s.load(); await vi.advanceTimersByTimeAsync(500); await p
    const id = s.results[0].id
    s.toggleSelect(id); await flushPromises()
    const spy = vi.spyOn(MockApiClient.prototype, 'call')
    const approvals = () => spy.mock.calls.filter(c => c[0] === 'approve_pending')
    await w.find('[data-test="bulk-approve"]').trigger('click')
    expect(w.find('.bulk-count').text()).toBe('1 freigeben?')
    expect(w.findAll('.bulk-actions button').at(-1)!.attributes('data-test')).toBe('bulk-cancel')
    expect(approvals()).toHaveLength(0)
    await w.find('[data-test="bulk-cancel"]').trigger('click')
    expect(w.find('[data-test="bulk-approve"]').exists()).toBe(true)

    await w.find('[data-test="bulk-approve"]').trigger('click')
    await w.find('[data-test="bulk-confirm"]').trigger('click')
    await vi.advanceTimersByTimeAsync(1000); await flushPromises()
    expect(approvals()[0][1]).toEqual({ ids: [id], decision: 'committed' })
    expect(w.find('.bulkbar').exists()).toBe(false)
    expect(spy.mock.calls.some(c => c[0] === 'list_documents')).toBe(true)
    spy.mockRestore()
  })

  it('raises toasts above the bulk bar while it is there', async () => {
    const lift = () => document.documentElement.style.getPropertyValue('--toast-lift')
    const { w, s } = await mountLoaded()
    expect(lift()).toBe('')
    const rect = vi.spyOn(Element.prototype, 'getBoundingClientRect')
      .mockReturnValue({ top: window.innerHeight - 90, bottom: window.innerHeight - 16 } as DOMRect)
    s.toggleSelect(s.results[0].id); await flushPromises()
    expect(lift()).toBe('90px')
    s.clearSelection(); await flushPromises()
    expect(lift()).toBe('')
    rect.mockRestore()
    w.unmount()
  })

  it('reports a saved tag as saved and the list as failed when only the reload breaks', async () => {
    const { w, s } = await mountLoaded()
    s.toggleSelect(s.results[0].id); await flushPromises()
    const spy = vi.spyOn(MockApiClient.prototype, 'call').mockImplementation(async (tool: string) => {
      if (tool === 'list_documents') throw new Error('boom')
      return {}
    })
    await w.find('[data-test="bulk-tag"]').trigger('click')
    await w.find('.bulk-input').setValue('x')
    await w.find('.bulk-actions.form').trigger('submit')
    await flushPromises()
    expect(useUiStore().toast?.kind).toBe('success')
    expect(w.find('[data-test="load-retry"]').exists()).toBe(true)
    // the rows are gone, so no action on them and no count of them
    expect(w.find('.bulkbar').exists()).toBe(false)
    expect(w.find('.res-count').exists()).toBe(false)
    spy.mockRestore()
  })

  it('a failed approval keeps the selection for a retry', async () => {
    const { w, s } = await mountLoaded()
    s.setStatusView('pending')
    const p = s.load(); await vi.advanceTimersByTimeAsync(500); await p
    s.toggleSelect(s.results[0].id); await flushPromises()
    vi.spyOn(s, 'decideSelected').mockRejectedValue(new Error('boom'))
    await w.find('[data-test="bulk-approve"]').trigger('click')
    await w.find('[data-test="bulk-confirm"]').trigger('click')
    await flushPromises()
    expect(s.selection.size).toBe(1)
    expect(w.find('[data-test="bulk-confirm"]').exists()).toBe(true)
  })

  it('an armed approval is dropped when the selection changes', async () => {
    const { w, s } = await mountLoaded()
    s.setStatusView('pending')
    const p = s.load(); await vi.advanceTimersByTimeAsync(500); await p
    s.toggleSelect(s.results[0].id); await flushPromises()
    await w.find('[data-test="bulk-approve"]').trigger('click')
    s.toggleSelect(s.results[1].id); await flushPromises()
    expect(w.find('[data-test="bulk-confirm"]').exists()).toBe(false)
  })

  it('Escape leaves the armed question and keeps the selection', async () => {
    const { w, s } = await mountLoaded()
    s.setStatusView('pending')
    const p = s.load(); await vi.advanceTimersByTimeAsync(500); await p
    s.toggleSelect(s.results[0].id); await flushPromises()
    await w.find('[data-test="bulk-approve"]').trigger('click')
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }))
    await flushPromises()
    expect(w.find('[data-test="bulk-confirm"]').exists()).toBe(false)
    expect(s.selection.size).toBe(1)
    w.unmount()
  })

  /** Rows of our own, all under the "all" view. */
  async function mountRows(...status: string[]) {
    const { w, s } = await mountLoaded()
    s.setStatusView('all')
    s.results = status.map((st, i) => ({ id: `r${i}`, status: st, realm: 'documents', topic: `Doc ${i}`, tags: [], created_at: `${2024 + i}-01-01` })) as any
    for (const r of s.results) s.toggleSelect(r.id)
    await flushPromises()
    return { w, s }
  }
  const failWith = (tool: string, message: string) => {
    const orig = MockApiClient.prototype.call
    return vi.spyOn(MockApiClient.prototype, 'call').mockImplementation(function (this: MockApiClient, name: string, args?: any) {
      return name === tool ? Promise.reject(new Error(message)) : orig.call(this, name, args)
    } as any)
  }

  it('the bar counts what is on screen and disappears with it', async () => {
    const { w, s } = await mountRows('pending', 'pending')
    s.facets.year.add('2025'); await flushPromises()
    expect(w.find('.bulk-count').text()).toBe('1 ausgewählt')
    s.facets.year = new Set(['1999']); await flushPromises()
    expect(w.find('.bulkbar').exists()).toBe(false)
  })

  it('search then tag: the earlier selection is gone', async () => {
    const { w, s } = await mountLoaded()
    s.toggleSelect(s.results[0].id); await flushPromises()
    expect(w.find('.bulkbar').exists()).toBe(true)
    await w.find('.search-input').setValue('invoice')
    await vi.advanceTimersByTimeAsync(1000); await flushPromises()
    expect(w.find('.bulkbar').exists()).toBe(false)
  })

  it('counts nothing before the first documents are there', async () => {
    const { w, s } = await mountLoaded()
    expect(w.find('.res-count').exists()).toBe(true)
    s.results = []
    s.reloading = true
    await flushPromises()
    expect(w.find('[data-test="scans-loading"]').exists()).toBe(true)
    expect(w.find('.res-count').exists()).toBe(false)
  })

  it('old rows are inert while the list reloads', async () => {
    const { w, s } = await mountLoaded()
    const inert = () => w.find('.docgrid').attributes('inert') !== undefined
    expect(inert()).toBe(false)
    s.reloading = true; await flushPromises()
    expect(inert()).toBe(true)
  })

  it('no realm action when only rejected documents are selected', async () => {
    const { w } = await mountRows('rejected', 'rejected')
    expect(w.find('[data-test="bulk-realm"]').exists()).toBe(false)
    expect(w.find('[data-test="bulk-tag"]').exists()).toBe(true)
  })

  it('the realm form says how many of the selected documents move', async () => {
    const { w } = await mountRows('rejected', 'committed', 'pending')
    await w.find('[data-test="bulk-realm"]').trigger('click')
    expect(w.find('.bulk-count').text()).toBe('2 von 3 verschieben')
  })

  it("shows the server's reason when an action fails", async () => {
    const { w } = await mountRows('committed')
    const spy = failWith('reclassify', 'cannot reclassify rejected cell')
    await w.find('[data-test="bulk-realm"]').trigger('click')
    await w.find('.bulk-input').setValue('archive')
    await w.find('.bulk-actions.form').trigger('submit')
    await vi.advanceTimersByTimeAsync(500); await flushPromises()
    expect(useUiStore().toast).toMatchObject({ kind: 'error' })
    expect(useUiStore().toast!.text).toContain('cannot reclassify rejected cell')
    spy.mockRestore()
  })

  it('says "n of m" when the server changed fewer than asked', async () => {
    const { w, s } = await mountRows('pending', 'pending', 'pending')
    vi.spyOn(s, 'decideSelected').mockResolvedValue({ done: 2, asked: 3 })
    await w.find('[data-test="bulk-approve"]').trigger('click')
    await w.find('[data-test="bulk-confirm"]').trigger('click')
    await flushPromises()
    expect(useUiStore().toast?.text).toBe('2 von 3 freigegeben')
  })

  it('shows no counts when the facets fail, but the list', async () => {
    const spy = failWith('facet_count', 'boom')
    const { w, s } = await mountLoaded()
    expect(w.find('.doccard').exists()).toBe(true)
    expect(w.find('[data-test="load-retry"]').exists()).toBe(false)
    expect(w.find('.seg-ct').exists()).toBe(false)
    s.hasMore = true; await flushPromises()
    expect(w.find('.res-count').exists()).toBe(false)
    spy.mockRestore()
  })

  it('sorting is by relevance, and fixed, while searching', async () => {
    const { w, s } = await mountLoaded()
    expect(w.find('.sort-btn').attributes('disabled')).toBeUndefined()
    s.query = 'x'; await flushPromises()
    expect(w.find('.sort-btn').text()).toBe('Relevanz')
    expect(w.find('.sort-btn').attributes('disabled')).toBeDefined()
  })

  it('says that nothing is pending instead of "no results"', async () => {
    const { w, s } = await mountLoaded()
    s.setStatusView('pending'); s.results = []; await flushPromises()
    expect(w.find('[data-test="scans-empty"]').text()).toContain('Nichts offen')
  })

  it('filter chips are buttons that remove the filter', async () => {
    const { w, s } = await mountLoaded()
    s.facets.tag.add('tax_return'); await flushPromises()
    const chip = w.find('button.fchip')
    expect(chip.text()).toBe('tax return')
    await chip.trigger('click')
    expect(s.facets.tag.size).toBe(0)
  })

  it('bulk Tag button asks for the tags in place and calls store.bulkTag', async () => {
    const vuetify = createVuetify({ components, directives })
    const w = mount(ScansResults, { global: { plugins: [i18n, vuetify] } })
    await vi.advanceTimersByTimeAsync(500); await flushPromises()
    const s = useScansStore()
    s.toggleSelect(s.results[0].id)
    await flushPromises()

    const bulkTagSpy = vi.spyOn(s, 'bulkTag').mockResolvedValue({ done: 1, asked: 1 })
    await w.find('[data-test="bulk-tag"]').trigger('click')
    await w.find('.bulk-input').setValue('invoice,contract')
    await w.find('.bulk-actions.form').trigger('submit')
    await flushPromises()
    expect(bulkTagSpy).toHaveBeenCalledWith(['invoice', 'contract'])
  })

  it('bulk Realm button asks for the realm in place and calls store.bulkReclassify', async () => {
    const vuetify = createVuetify({ components, directives })
    const w = mount(ScansResults, { global: { plugins: [i18n, vuetify] } })
    await vi.advanceTimersByTimeAsync(500); await flushPromises()
    const s = useScansStore()
    s.toggleSelect(s.results[0].id)
    await flushPromises()

    const reclassSpy = vi.spyOn(s, 'bulkReclassify').mockResolvedValue({ done: 1, asked: 1 })
    await w.find('[data-test="bulk-realm"]').trigger('click')
    await w.find('.bulk-input').setValue('archive')
    await w.find('.bulk-actions.form').trigger('submit')
    await flushPromises()
    expect(reclassSpy).toHaveBeenCalledWith('archive')
  })

  it('rejected doc card shows a status badge; committed does not (Task 6)', async () => {
    const vuetify = createVuetify({ components, directives })
    const w = mount(ScansResults, { global: { plugins: [i18n, vuetify] } })
    await vi.advanceTimersByTimeAsync(500); await flushPromises()
    const s = useScansStore()
    s.setStatusView('all')
    const p = s.load(); await vi.advanceTimersByTimeAsync(500); await p; await flushPromises()
    const rejectedRow = s.results.find(r => r.status === 'rejected')
    const committedRow = s.results.find(r => r.status === 'committed')
    expect(rejectedRow).toBeTruthy()
    expect(committedRow).toBeTruthy()

    const cards = w.findAll('.doccard')
    const rejectedIdx = s.results.findIndex(r => r.id === rejectedRow!.id)
    const committedIdx = s.results.findIndex(r => r.id === committedRow!.id)

    const rejectedBadge = cards[rejectedIdx].find('[data-test="dc-status"]')
    expect(rejectedBadge.exists()).toBe(true)
    expect(rejectedBadge.text()).toBe('Abgelehnt')

    const committedBadge = cards[committedIdx].find('[data-test="dc-status"]')
    expect(committedBadge.exists()).toBe(false)
  })

  it('correspondent facet chips appear in filter chips when set', async () => {
    const vuetify = createVuetify({ components, directives })
    const w = mount(ScansResults, { global: { plugins: [i18n, vuetify] } })
    await vi.advanceTimersByTimeAsync(500); await flushPromises()
    const s = useScansStore()
    s.facets.correspondent.add('Finanzamt')
    await flushPromises()
    expect(w.text()).toContain('Finanzamt')
  })

  it('shows an error state with retry when reload fails, not a misleading "no results" (E5)', async () => {
    let calls = 0
    const spy = vi.spyOn(MockApiClient.prototype, 'call').mockImplementation(async (tool: string) => {
      if (tool === 'list_documents') { calls++; if (calls === 1) throw new Error('boom'); return [] }
      return {}
    })
    const vuetify = createVuetify({ components, directives })
    const w = mount(ScansResults, { global: { plugins: [i18n, vuetify] } })
    await vi.advanceTimersByTimeAsync(500); await flushPromises()
    expect(w.find('[data-test="load-retry"]').exists()).toBe(true)
    expect(w.find('[data-test="load-retry"]').exists()).toBe(true)
    // no "no results" text shown for the failed load
    expect(w.text()).not.toContain('Keine Dokumente gefunden')

    await w.find('[data-test="load-retry"]').trigger('click')
    await vi.advanceTimersByTimeAsync(500); await flushPromises()
    expect(w.find('[data-test="load-retry"]').exists()).toBe(false)
    spy.mockRestore()
  })

  describe('res-count "loaded of total" label', () => {
    it('shows "loaded of total" while more pages exist and no client refinement is active', async () => {
      const vuetify = createVuetify({ components, directives })
      const w = mount(ScansResults, { global: { plugins: [i18n, vuetify] } })
      await vi.advanceTimersByTimeAsync(500); await flushPromises()
      const s = useScansStore()
      s.results = Array.from({ length: 100 }, (_, i) => ({ id: `d${i}`, title: `d${i}`, realm: 'documents', created_at: '2024-01-01' } as any))
      s.hasMore = true
      s.facetCounts = { status: [{ value: 'committed', count: 121 }] } as any
      await flushPromises()
      expect(w.find('.res-count').text()).toContain('100 von 121')
    })

    it('falls back to plain count when client refinement is active', async () => {
      const vuetify = createVuetify({ components, directives })
      const w = mount(ScansResults, { global: { plugins: [i18n, vuetify] } })
      await vi.advanceTimersByTimeAsync(500); await flushPromises()
      const s = useScansStore()
      s.results = Array.from({ length: 100 }, (_, i) => ({ id: `d${i}`, title: `d${i}`, realm: 'documents', created_at: '2024-01-01' } as any))
      s.hasMore = true
      s.facetCounts = { status: [{ value: 'committed', count: 121 }] } as any
      s.facets.year.add('2023')
      await flushPromises()
      expect(w.find('.res-count').text()).not.toContain('von')
    })
  })

  describe('paging until the view is full', () => {
    // The sentinel stays in view when a filter leaves few of the loaded rows; the observer
    // reports no change then.
    function setup(failOn = -1) {
      const pages = [100, 100, 50]
      let n = 0
      const spy = vi.spyOn(MockApiClient.prototype, 'call').mockImplementation(async (tool: string) => {
        if (tool !== 'list_documents') return {}
        if (n === failOn) { n++; throw new Error('boom') }
        const page = n++
        return Array.from({ length: pages[page] ?? 0 }, (_, i) => ({ id: `${page}-${i}`, realm: 'documents', tags: [], status: 'committed', created_at: '2024-01-01' }))
      })
      const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
        return { top: 0, bottom: this.classList.contains('scan-canvas') ? 500 : 1 } as DOMRect
      })
      return () => { spy.mockRestore(); rect.mockRestore() }
    }

    it('loads every page while the end of the list stays visible', async () => {
      const restore = setup()
      const { s } = await mountLoaded()
      expect(s.results).toHaveLength(250)
      restore()
    })

    it('stops at a failed page and offers a retry instead of looping', async () => {
      const restore = setup(1)
      const { w, s } = await mountLoaded()
      expect(s.results).toHaveLength(100)
      expect(w.find('.more-error [data-test="load-retry"]').exists()).toBe(true)
      restore()
    })
  })

  describe('infinite scroll (H8)', () => {
    let observeCb: ((entries: { isIntersecting: boolean }[]) => void) | null = null
    let originalIO: any

    beforeEach(() => {
      originalIO = (globalThis as any).IntersectionObserver
      ;(globalThis as any).IntersectionObserver = class {
        constructor(cb: (entries: { isIntersecting: boolean }[]) => void) { observeCb = cb }
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    })
    afterEach(() => { (globalThis as any).IntersectionObserver = originalIO; observeCb = null })

    it('calls store.loadMore() when the sentinel intersects and hasMore is true', async () => {
      const vuetify = createVuetify({ components, directives })
      const w = mount(ScansResults, { global: { plugins: [i18n, vuetify] } })
      await vi.advanceTimersByTimeAsync(500); await flushPromises()
      const s = useScansStore()
      s.hasMore = true
      const spy = vi.spyOn(s, 'loadMore').mockResolvedValue()
      observeCb!([{ isIntersecting: true }])
      expect(spy).toHaveBeenCalled()
      w.unmount()
    })

    it('does not call store.loadMore() when hasMore is false', async () => {
      const vuetify = createVuetify({ components, directives })
      const w = mount(ScansResults, { global: { plugins: [i18n, vuetify] } })
      await vi.advanceTimersByTimeAsync(500); await flushPromises()
      const s = useScansStore()
      s.hasMore = false
      const spy = vi.spyOn(s, 'loadMore').mockResolvedValue()
      observeCb!([{ isIntersecting: true }])
      expect(spy).not.toHaveBeenCalled()
      w.unmount()
    })
  })
})
