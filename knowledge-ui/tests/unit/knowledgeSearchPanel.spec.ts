import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import SearchPanel from '../../src/components/knowledge/SearchPanel.vue'
import { i18n } from '../../src/i18n'
import { resetApi } from '../../src/api/useApi'
import { useCellStore } from '../../src/stores/cell'
import { useUiStore } from '../../src/stores/ui'
import { __resetKnowledgeSearch, useKnowledgeSearch } from '../../src/composables/useKnowledgeSearch'

enableAutoUnmount(afterEach)

describe('knowledge SearchPanel', () => {
  beforeEach(async () => {
    i18n.global.locale.value = 'de'
    setActivePinia(createPinia())
    __resetKnowledgeSearch()
    localStorage.setItem('hivemem_mock', 'true')
    resetApi()
    await useKnowledgeSearch().run()
  })
  afterEach(() => vi.unstubAllGlobals())

  const mountPanel = () => mount(SearchPanel, { global: { plugins: [i18n] } })

  it('holds filters only: the search field and the hits are in the stage', () => {
    const w = mountPanel()
    expect(w.find('input').exists()).toBe(false)
    expect(w.text()).toContain('documents')
    expect(w.text()).toContain('Ereignisse')
  })

  it('a filter narrows the shared results and can be reset', async () => {
    const w = mountPanel()
    const s = useKnowledgeSearch()
    await w.findAll('.facet-row').find(r => r.text().includes('documents'))!.trigger('click')
    await flushPromises()
    expect(s.shown.value.length).toBeGreaterThan(0)
    expect(s.shown.value.every(c => c.realm === 'documents')).toBe(true)
    // the other realms stay on offer
    expect(w.text()).toContain('finance')
    expect(w.get('[data-test="panel-reset"]').text()).toContain('(1)')
    await w.get('[data-test="panel-reset"]').trigger('click')
    expect(w.find('[data-test="panel-reset"]').exists()).toBe(false)
  })

  it('a chosen filter without hits can still be switched off', async () => {
    const s = useKnowledgeSearch()
    s.facets.signal.add('nirgends')
    const w = mountPanel()
    expect(w.findAll('.facet-row.on').map(r => r.text())).toEqual([expect.stringContaining('nirgends')])
  })

  it('says so when there is nothing to filter, but not while it loads', async () => {
    const s = useKnowledgeSearch()
    const w = mountPanel()
    expect(w.find('[data-test="filters-empty"]').exists()).toBe(false)
    s.facetCounts.value = {}
    await flushPromises()
    expect(w.get('[data-test="filters-empty"]').text()).toBe('Ohne Treffer gibt es nichts zu filtern.')
    s.loading.value = true
    await flushPromises()
    expect(w.find('[data-test="filters-empty"]').exists()).toBe(false)
  })

  it('shows no counts while words are searched: the server counts those differently', async () => {
    const s = useKnowledgeSearch()
    const w = mountPanel()
    expect(w.find('.facet-ct').exists()).toBe(true)
    s.query.value = 'warehouse'
    await s.run()
    expect(w.find('.facet-row').exists()).toBe(true)
    expect(w.find('.facet-ct').exists()).toBe(false)
  })

  it('makes room for an opened cell and returns as a drawer with its own way out', async () => {
    const w = mountPanel()
    expect(w.get('.panel').classes()).toContain('docked')
    useCellStore().currentId = 'x'
    useUiStore().setDrawer(true)
    await w.vm.$nextTick()
    expect(w.get('.panel').classes()).toEqual(expect.arrayContaining(['open']))
    expect(w.get('[data-test="panel-show"]').text()).toBe('Schließen')
    useKnowledgeSearch().toggleFacet('realm', 'documents')
    await vi.waitFor(() => expect(w.get('[data-test="panel-show"]').text()).toMatch(/^\d+ Treffer anzeigen$/))
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(useUiStore().mobileDrawerOpen).toBe(false)
  })
})
