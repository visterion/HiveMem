import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import TunnelEditor from '../../src/components/knowledge/TunnelEditor.vue'
import { MockApiClient } from '../../src/api/mockClient'
import { resetApi } from '../../src/api/useApi'
import { i18n } from '../../src/i18n'
import { useCellStore } from '../../src/stores/cell'

const CELL = { id: 'c1', realm: 'work', summary: 'Synthetic cell' } as any
const EDGE = { id: 't1', from_cell: 'c1', to_cell: 'c2', relation: 'related_to', note: null }

describe('links that could not be loaded', () => {
  let traverse: () => Promise<unknown>

  beforeEach(() => {
    setActivePinia(createPinia())
    i18n.global.locale.value = 'de'
    localStorage.setItem('hivemem_mock', 'true')
    resetApi()
    vi.spyOn(MockApiClient.prototype, 'call').mockImplementation(async (tool: string) =>
      tool === 'traverse' ? traverse() : tool === 'get_cell' ? CELL : { facts: [] })
  })
  afterEach(() => vi.restoreAllMocks())

  it.each(['open', 'load'] as const)('%s: says so instead of "no links", and a retry brings them', async (how) => {
    const store = useCellStore()
    traverse = () => Promise.reject(new Error('down'))
    const w = mount(TunnelEditor, { global: { plugins: [i18n] } })
    await (how === 'open' ? store.open(CELL) : store.load(CELL.id))
    await flushPromises()
    expect(w.text()).not.toContain('Noch keine Verknüpfungen')
    expect(w.get('[data-test="tunnels-failed"]').text()).toContain('Verknüpfungen konnten nicht geladen werden.')

    traverse = () => Promise.resolve({ edges: [EDGE] })
    await w.get('[data-test="load-retry"]').trigger('click')
    await flushPromises()
    expect(w.find('[data-test="tunnels-failed"]').exists()).toBe(false)
    expect(w.findAll('[data-test="tunnel-row"]')).toHaveLength(1)
  })

  it('claims nothing while the links are on their way', async () => {
    const store = useCellStore()
    let answer!: (v: unknown) => void
    traverse = () => new Promise(r => { answer = r })
    const w = mount(TunnelEditor, { global: { plugins: [i18n] } })
    void store.open(CELL)
    await flushPromises()
    expect(w.text()).not.toContain('Noch keine Verknüpfungen')
    answer({ edges: [] })
    await flushPromises()
    expect(w.text()).toContain('Noch keine Verknüpfungen')
  })
})
