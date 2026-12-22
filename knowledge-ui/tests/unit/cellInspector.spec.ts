import { describe, expect, it, afterEach, beforeEach, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory } from 'vue-router'
import { defineComponent, h } from 'vue'
import CellInspector from '../../src/components/knowledge/CellInspector.vue'
import { i18n } from '../../src/i18n'
import { useCellStore } from '../../src/stores/cell'

const Blank = defineComponent({ render: () => h('div') })
const router = createRouter({ history: createMemoryHistory(),
  routes: [{ path: '/', name: 'search', component: Blank }, { path: '/graph', name: 'graph', component: Blank }] })

function seed() {
  const s = useCellStore()
  const cell: any = { id: 'c1', realm: 'docs', signal: 'facts', topic: null, title: '', content: 'x',
    summary: 'Zusammenfassung', key_points: [], insight: null, tags: [], importance: 2, status: 'committed',
    created_by: 'u', created_at: '', valid_from: '2024-01-01', valid_until: null }
  s.store('c1', { cell, facts: [], tunnels: [] })
  s.currentId = 'c1'
  s.selectedScores = { ...cell, score_total: 0.7, score_semantic: 0.8, score_keyword: 0.4, score_recency: 0.3, score_importance: 0.6, score_popularity: 0.2, score_graph_proximity: 0.5 }
  return s
}

describe('CellInspector', () => {
  const screen = (wide: boolean) => vi.stubGlobal('matchMedia', () => ({ matches: wide, addEventListener() {}, removeEventListener() {} }))
  afterEach(() => vi.unstubAllGlobals())
  beforeEach(() => { screen(true); setActivePinia(createPinia()); i18n.global.locale.value = 'de' })

  it('renders nothing when no cell is selected', () => {
    const w = mount(CellInspector, { global: { plugins: [router, i18n] } })
    expect(w.find('.inspector').exists()).toBe(false)
  })

  it('shows six filled bars behind a closed question', () => {
    seed()
    const w = mount(CellInspector, { global: { plugins: [router, i18n] } })
    expect(w.get('[data-test="why-hit"]').attributes('open')).toBeUndefined()
    const bars = w.findAll('.sig')
    expect(bars).toHaveLength(6)
    expect(bars[0].get('.fill').attributes('style')).toContain('width: 80%')
  })

  it('tells a missing date from an open end and never claims today', async () => {
    const s = seed()
    const w = mount(CellInspector, { global: { plugins: [router, i18n] } })
    const value = (key: string) => w.get(`[data-test="detail-${key}"] dd`).text()
    expect(value('from')).toBe('01.01.2024')
    expect(value('until')).toBe('unbegrenzt')
    Object.assign(s.cache.get('c1')!.cell, { valid_from: null, valid_until: undefined })
    await w.vm.$nextTick()
    expect(value('from')).toBe('unbekannt')
    expect(value('until')).toBe('—')
  })

  it('stays away on smaller screens, where it covered the text', () => {
    seed()
    screen(false)
    const w = mount(CellInspector, { global: { plugins: [router, i18n] } })
    expect(w.find('.inspector').exists()).toBe(false)
  })

  it('"Im Graph zeigen" keeps the selection, and forgets that wish if the page is not left', async () => {
    const s = seed()
    const w = mount(CellInspector, { global: { plugins: [router, i18n] } })
    const stay = router.beforeEach(() => { expect(s.preserveOnce).toBe(true); return false })
    await w.get('[data-test="show-graph"]').trigger('click')
    await flushPromises()
    stay()
    expect(s.preserveOnce).toBe(false)
  })

  it('hides the score section when no scores are present', () => {
    const s = seed()
    s.selectedScores = null
    const w = mount(CellInspector, { global: { plugins: [router, i18n] } })
    expect(w.find('[data-test="signal-bars"]').exists()).toBe(false)
  })

  it('shows skeleton while loading instead of previous cell', () => {
    const s = seed()
    s.loading = true
    const w = mount(CellInspector, { global: { plugins: [router, i18n] } })
    expect(w.find('[data-test="inspector-skeleton"]').exists()).toBe(true)
    expect(w.text()).not.toContain('Zusammenfassung')
  })
})
