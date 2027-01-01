import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import ScanPanel from '../../src/components/ScanPanel.vue'
import { useCanvasStore } from '../../src/stores/canvas'
import { useCellStore } from '../../src/stores/cell'
import { useReaderStore } from '../../src/stores/reader'
import { useHiveGraphStore } from '../../src/stores/hiveGraph'
import { hiveColor } from '../../src/graph/hive/tones'
import { fetchGraphCells } from '../../src/api/graphClient'
import { i18n } from '../../src/i18n'

vi.mock('../../src/api/graphClient', () => ({ fetchGraph: vi.fn(), fetchGraphCells: vi.fn() }))
const slim = (id: string, title: string) => ({ id, realm: 'garden', signal: 'facts', topic: null, title, importance: 1, degree: 1 })

const cell = (id: string, summary: string, topic: string | null = null) => ({ id, realm: 'garden', signal: 'facts', topic, title: summary, summary,
  content: '', key_points: [], insight: null, tags: [], importance: 1, status: 'committed' }) as any

function open(summary: string, topic: string | null = null) {
  const store = useCellStore()
  store.cache.set('a', { cell: cell('a', summary, topic), facts: [], tunnels: [
    { id: 't1', from_cell: 'b', to_cell: 'a', relation: 'builds_on', note: null },
    { id: 't2', from_cell: 'a', to_cell: 'gone', relation: 'related_to', note: null },
  ] as any })
  store.currentId = 'a'
  useCanvasStore().cells = [cell('b', 'Rake and shovel')]
  return mount(ScanPanel, { global: { plugins: [i18n] } })
}

describe('ScanPanel (graph detail)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    i18n.global.locale.value = 'de'
    vi.mocked(fetchGraphCells).mockReset().mockRejectedValue(new Error('offline'))
  })

  it('prints a short summary once, a cut one in full below the title', () => {
    expect(open('Garden tools').text().match(/Garden tools/g)).toHaveLength(1)
    setActivePinia(createPinia())
    const long = 'Garden tools and where each of them hangs in the shed, with the date of the last sharpening'
    expect(open(long).find('.lead').text()).toBe(long)
  })

  it('uses the topic as title when there is one, with the summary below', () => {
    const w = open('Garden tools', 'Shed inventory')
    expect(w.find('h2').text()).toBe('Shed inventory')
    expect(w.find('.lead').text()).toBe('Garden tools')
  })

  it('names linked cells and relations in words, as buttons', () => {
    const rows = open('Garden tools').findAll('button.tunnel')
    expect(rows[0].text()).toContain('baut auf')
    expect(rows[0].text()).toContain('Rake and shovel')
    expect(rows[1].text()).toContain('verwandt mit')
    expect(rows[1].text()).toContain('Zelle außerhalb des Graphen')
  })

  it('asks for unknown neighbours only and shows the title that arrives', async () => {
    vi.mocked(fetchGraphCells).mockResolvedValue([slim('gone', 'Watering can')])
    const w = open('Garden tools')
    await flushPromises()
    expect(fetchGraphCells).toHaveBeenCalledWith(['gone'])
    expect(w.findAll('button.tunnel')[1].text()).toContain('Watering can')
  })

  it('takes the title of the hive before the one of the 2D graph', () => {
    useHiveGraphStore().guests = [slim('b', 'From the hive')]
    expect(open('Garden tools').findAll('button.tunnel')[0].text()).toContain('From the hive')
  })

  it('does not list a neighbour the server no longer has', async () => {
    vi.mocked(fetchGraphCells).mockResolvedValue([])
    const w = open('Garden tools')
    await flushPromises()
    expect(w.findAll('button.tunnel')).toHaveLength(1)
  })

  it('also fetches a neighbour that only the 2D graph knows, once the hive is loaded', async () => {
    vi.mocked(fetchGraphCells).mockImplementation(async ids => ids.includes('b') ? [slim('b', 'Rake from the server')] : [slim('gone', 'Watering can')])
    const w = open('Garden tools')
    await flushPromises()
    expect(vi.mocked(fetchGraphCells).mock.calls).toEqual([[['gone']]])
    useHiveGraphStore().data = { realms: [], cells: [], tunnels: [] }
    expect(w.findAll('button.tunnel')[0].text()).toContain('Rake and shovel')
    await flushPromises()
    expect(fetchGraphCells).toHaveBeenLastCalledWith(['b'])
    expect(w.findAll('button.tunnel')[0].text()).toContain('Rake from the server')
  })

  it('heads the panel with the title of the hive, unless that says there is none', async () => {
    const hive = useHiveGraphStore()
    hive.guests = [slim('a', 'Name on the plate'), slim('b', '(untitled)')]
    const w = open('Garden tools', 'Shed inventory')
    expect(w.find('h2').text()).toBe('Name on the plate')
    expect(w.findAll('button.tunnel')[0].text()).not.toContain('(untitled)')
    hive.guests = [slim('a', '(untitled)')]
    await flushPromises()
    expect(w.find('h2').text()).toBe('Shed inventory')
  })

  it('keeps the row without title when the request failed', async () => {
    const w = open('Garden tools')
    await flushPromises()
    expect(w.findAll('button.tunnel')[1].text()).toContain('Zelle außerhalb des Graphen')
  })

  it('walks back and forward only where there is a trail', async () => {
    expect(open('Garden tools').find('[data-test="trail-back"]').exists()).toBe(false)
    const trail = { canBack: true, canForward: false, back: vi.fn(), forward: vi.fn(), visit: vi.fn(), reset: vi.fn() }
    const w = mount(ScanPanel, { props: { trail }, global: { plugins: [i18n] } })
    expect(w.find('[data-test="trail-forward"]').attributes('disabled')).toBeDefined()
    await w.find('[data-test="trail-back"]').trigger('click')
    expect(trail.back).toHaveBeenCalledTimes(1)
    // The next cell loads in the same panel: its buttons stay, its text does not.
    useCellStore().loading = true
    await flushPromises()
    expect(w.find('h2').exists()).toBe(false)
    expect(w.find('[data-testid="scan-panel-close"]').exists()).toBe(true)
  })

  it('takes the focus that what opened the cell left behind, and no other', async () => {
    const field = document.body.appendChild(document.createElement('input'))
    field.focus()
    const first = open('Garden tools')
    first.unmount()
    const w = mount(ScanPanel, { attachTo: document.body, global: { plugins: [i18n] } })
    await flushPromises()
    expect(document.activeElement).toBe(field)
    field.remove()
    const store = useCellStore()
    store.cache.set('b', { cell: cell('b', 'Rake and shovel'), facts: [], tunnels: [] })
    store.currentId = 'b'
    await flushPromises()
    expect(document.activeElement).toBe(w.find('h2').element)
    w.unmount()
  })

  it('shows the realm in the colour of the stage when over it', () => {
    open('Garden tools').unmount()
    const mark = (onStage: boolean) => mount(ScanPanel, { props: { onStage }, global: { plugins: [i18n] } }).find('.meta .dot').attributes('style')
    expect(mark(false)).toContain('var(--r-')
    expect(mark(true)).toContain(hiveColor('garden'))
  })

  it('has a named close button and opens the reader', async () => {
    const w = open('Garden tools')
    expect(w.find('[data-testid="scan-panel-close"]').attributes('aria-label')).toBe('Schließen')
    await w.find('[data-test="scan-panel-open"]').trigger('click')
    expect(useReaderStore().cellId).toBe('a')
  })

  it('takes all surfaces and text colours from the tokens', () => {
    const src = readFileSync(resolve(__dirname, '../../src/components/ScanPanel.vue'), 'utf8')
    const hex = [...src.matchAll(/#[0-9a-f]{3,8}\b/gi)].map(m => m[0])
    expect(hex).toEqual([])
  })
})
