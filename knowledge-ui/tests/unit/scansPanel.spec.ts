import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import ScansPanel from '../../src/components/scans/ScansPanel.vue'
import { i18n } from '../../src/i18n'
import { useScansStore } from '../../src/stores/scans'
import { useUiStore } from '../../src/stores/ui'
import { useAuthStore } from '../../src/stores/auth'

describe('ScansPanel', () => {
  beforeEach(() => { setActivePinia(createPinia()); i18n.global.locale.value = 'de' })

  it('renders saved-views row + facet groups with counts; clicking a facet calls toggleFacet', async () => {
    const s = useScansStore()
    s.facetCounts = {
      tag: [{value:'contract',count:5},{value:'invoice',count:2}],
      status: [{value:'committed',count:6},{value:'pending',count:1}],
      realm: [{value:'documents',count:7}], year: [{value:'2025',count:5}], signal: [],
    } as any
    s.savedViews = [{ id:'v-steuer', name:'Steuer 2025', filter:{ tag:['contract'] } }] as any
    const w = mount(ScansPanel, { global: { plugins: [i18n] } })
    // saved views: "all docs" + the one saved view
    expect(w.findAll('.sv-row').length).toBeGreaterThanOrEqual(2)
    expect(w.text()).toContain('Steuer 2025')
    // facet groups rendered with a count
    expect(w.text()).toContain('contract'); expect(w.text()).toContain('5')
    // click first facet row → toggleFacet called (facet set changes)
    await w.findAll('.facet-row')[0].trigger('click')
    expect(s.activeCount).toBeGreaterThan(0)
  })

  it('renders correspondent facet group from facetCounts.correspondent', async () => {
    const s = useScansStore()
    s.facetCounts = {
      correspondent: [{value:'Finanzamt Berlin',count:3},{value:'Stadtwerke',count:1}],
    } as any
    const w = mount(ScansPanel, { global: { plugins: [i18n] } })
    expect(w.text()).toContain('Finanzamt Berlin')
    expect(w.text()).toContain('3')
  })

  it('clicking correspondent facet toggles store.facets.correspondent', async () => {
    const s = useScansStore()
    s.facetCounts = {
      correspondent: [{value:'Finanzamt',count:2},{value:'Stadtwerke',count:1}],
    } as any
    const w = mount(ScansPanel, { global: { plugins: [i18n] } })
    await w.findAll('.facet-row').at(-1)!.trigger('click')
    expect(s.facets.correspondent.size).toBeGreaterThan(0)
  })

  it('a reader, who may not use saved views, is not offered to save one', async () => {
    const s = useScansStore()
    useAuthStore().role = 'reader'
    const load = vi.spyOn(s, 'loadSavedViews').mockResolvedValue()
    s.facets.tag.add('contract')
    const w = mount(ScansPanel, { global: { plugins: [i18n] } })
    await flushPromises()
    expect(load).not.toHaveBeenCalled()
    expect(w.find('[data-test="save-view"]').exists()).toBe(false)
  })

  it('survives saved views that cannot be loaded', async () => {
    vi.spyOn(useScansStore(), 'loadSavedViews').mockRejectedValue(new Error('down'))
    const w = mount(ScansPanel, { global: { plugins: [i18n] } })
    await flushPromises() // Vitest fails the run on an unhandled rejection
    expect(w.text()).toContain('Alle Dokumente')
  })

  it('saves a view under the name typed into its dialog', async () => {
    const s = useScansStore()
    const saveSpy = vi.spyOn(s, 'saveView').mockResolvedValue()
    const w = mount(ScansPanel, { global: { plugins: [i18n] } })
    expect(w.find('.sv-save-btn').exists()).toBe(false) // nothing to save yet
    s.facets.tag.add('contract')
    await flushPromises()
    await w.find('.sv-save-btn').trigger('click')
    const inDialog = (test: string) => document.querySelector<HTMLElement>(`[data-test="save-view-dialog"] [data-test="${test}"]`)!
    expect((inDialog('view-save') as HTMLButtonElement).disabled).toBe(true)
    const name = inDialog('view-name') as HTMLInputElement
    name.value = ' Meine Ansicht '
    name.dispatchEvent(new Event('input'))
    await flushPromises()
    expect((inDialog('view-save') as HTMLButtonElement).disabled).toBe(false)
    name.form!.dispatchEvent(new Event('submit', { cancelable: true }))
    await flushPromises()
    expect(saveSpy).toHaveBeenCalledWith('Meine Ansicht', { status: ['committed'], tag: ['contract'] })
    expect(document.querySelector('[data-test="save-view-dialog"]')).toBeNull()
    w.unmount()
  })

  it('deleteView button calls store.deleteView with the view id', async () => {
    const s = useScansStore()
    s.savedViews = [{ id:'v-del', name:'Del Me', filter:{} }] as any
    const delSpy = vi.spyOn(s, 'deleteView').mockResolvedValue()
    const w = mount(ScansPanel, { global: { plugins: [i18n] } })
    await w.find('.sv-del').trigger('click')
    await flushPromises()
    expect(delSpy).toHaveBeenCalledWith('v-del')
  })

  it('offers no facet that cannot narrow anything: single values and tags on every document', () => {
    const s = useScansStore()
    s.facetCounts = {
      status: [{ value: 'committed', count: 100 }],
      tag: [{ value: 'all_scans', count: 99 }, { value: 'tax_return', count: 40 }, { value: 'invoice', count: 30 }],
      realm: [{ value: 'documents', count: 100 }], year: [{ value: '2025', count: 100 }], signal: [],
    } as any
    s.ubiquitousByView = { committed: new Set(['all_scans']) }
    const w = mount(ScansPanel, { global: { plugins: [i18n] } })
    expect(w.findAll('.facet-title').map(x => x.text())).toEqual(['Tags'])
    expect(w.findAll('.facet-lbl').map(x => x.text())).toEqual(['tax return', 'invoice'])
  })

  it('keeps a selected facet visible even when it is the only value left', () => {
    const s = useScansStore()
    s.facetCounts = { year: [{ value: '2025', count: 3 }] } as any
    s.facets.year.add('2025')
    const w = mount(ScansPanel, { global: { plugins: [i18n] } })
    expect(w.find('.facet-row.on').text()).toContain('2025')
  })

  it('deleting a view does not open it, and both are real buttons', async () => {
    const s = useScansStore()
    s.savedViews = [{ id: 'v1', name: 'View', filter: {} }] as any
    vi.spyOn(s, 'deleteView').mockResolvedValue()
    const w = mount(ScansPanel, { global: { plugins: [i18n] } })
    expect(w.find('.sv-del').element.tagName).toBe('BUTTON')
    expect(w.find('button button').exists()).toBe(false)
    await w.find('.sv-del').trigger('click')
    expect(s.savedView).toBe('all')
  })

  it('the drawer footer shows how many documents are left and closes the drawer', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }))
    const s = useScansStore(); const ui = useUiStore()
    s.facetCounts = { status: [{ value: 'committed', count: 42 }] } as any
    ui.setDrawer(true)
    const w = mount(ScansPanel, { global: { plugins: [i18n] } })
    expect(w.find('[data-test="panel-show"]').text()).toBe('42 Dokumente anzeigen')
    await w.find('[data-test="panel-show"]').trigger('click')
    expect(ui.mobileDrawerOpen).toBe(false)
    vi.unstubAllGlobals()
  })
})
