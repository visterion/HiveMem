import { beforeEach, describe, it, expect, vi } from 'vitest'
import { defineComponent, h, nextTick, reactive } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRoot } from 'react-dom/client'
import GraphRoute from '../../src/pages/GraphRoute.vue'
import { useHiveGraphStore } from '../../src/stores/hiveGraph'
import { usePrefsStore } from '../../src/stores/prefs'
import type { GraphData } from '../../src/api/types'
import { i18n } from '../../src/i18n'

const loadTopLevel = vi.fn()
const loadCell = vi.fn()
const setHover = vi.fn()
const setFocus = vi.fn()
const reactRoot = {
  render: vi.fn(),
  unmount: vi.fn()
}
const resizeObserverState = {
  callback: null as ResizeObserverCallback | null,
  disconnect: vi.fn(),
  observe: vi.fn((target: Element) => {
    resizeObserverState.callback?.([
      {
        target,
        contentRect: {
          width: 640,
          height: 480
        }
      } as ResizeObserverEntry
    ], {} as ResizeObserver)
  })
}
const canvasState = reactive({
  cells: [],
  loaded: false,
  loadTopLevel,
  setFocus,
  setHover,
  tunnels: []
})

vi.mock('react-dom/client', () => ({
  createRoot: vi.fn(() => reactRoot)
}))

class ResizeObserverMock {
  constructor(callback: ResizeObserverCallback) {
    resizeObserverState.callback = callback
  }

  observe = resizeObserverState.observe
  disconnect = resizeObserverState.disconnect
}

Object.defineProperty(globalThis, 'ResizeObserver', {
  value: ResizeObserverMock,
  configurable: true,
  writable: true
})

const uiState = reactive({ stageOnly: false })
vi.mock('../../src/stores/ui', () => ({
  useUiStore: () => uiState
}))

vi.mock('../../src/stores/canvas', () => ({
  useCanvasStore: () => canvasState
}))

const cellState = reactive({ load: loadCell, currentId: null as string | null, current: null as object | null, loading: false, loadSeq: 0 })
vi.mock('../../src/stores/cell', () => ({
  useCellStore: () => cellState
}))

vi.mock('../../src/composables/keybindings', () => ({
  useKeybindings: vi.fn()
}))

describe('graph route', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    usePrefsStore().graphView = '2d'
    Object.assign(cellState, { currentId: null, current: null, loading: false })
    uiState.stageOnly = false
    i18n.global.locale.value = 'de'
    canvasState.loaded = false
    canvasState.cells = []
    canvasState.tunnels = []
    vi.clearAllMocks()
  })

  it('registers a /graph route', async () => {
    const { router } = await import('../../src/router')
    const match = router.resolve('/graph')
    expect(match.name).toBe('graph')
  })

  it('renders the graph skeleton and triggers the initial load', async () => {
    const wrapper = mount(GraphRoute, {
      global: {
        plugins: [i18n],
        stubs: {
          IconRail: true,
          SearchPanel: true,
          SettingsPanel: true,
          ScanPanel: true,
          Reader: true,
          'v-btn': true
        }
      }
    })
    await nextTick()

    // Rail/side-panels are owned by AppShell now (SP-A); this route is just the
    // graph stage. While the canvas store is not loaded it shows the loading splash.
    expect(wrapper.find('.graph-stage').exists()).toBe(true)
    expect(wrapper.find('.splash').text()).toBe('Lädt…')
    expect(createRoot).not.toHaveBeenCalled()
    expect(loadTopLevel).toHaveBeenCalledTimes(1)
  })

  it('lets the hive data go when the page is left', () => {
    const leave = vi.spyOn(useHiveGraphStore(), 'leave')
    const wrapper = mount(GraphRoute, { global: { plugins: [i18n], stubs: { ScanPanel: true, ForceGraphBridge: true } } })
    expect(leave).not.toHaveBeenCalled()
    wrapper.unmount()
    expect(leave).toHaveBeenCalledTimes(1)
  })

  it('keeps shared detail surfaces on the graph route', async () => {
    canvasState.loaded = true
    const wrapper = mount(GraphRoute, {
      global: {
        plugins: [i18n],
        stubs: {
          IconRail: true,
          SearchPanel: true,
          SettingsPanel: true,
          ScanPanel: true,
          Reader: true,
          ForceGraphBridge: true,
          'v-btn': true
        }
      }
    })

    await vi.dynamicImportSettled()
    expect(wrapper.html()).toContain('force-graph-bridge')
  })

  it('mounts the real graph bridge and wires React root props', async () => {
    canvasState.loaded = true
    canvasState.cells = [
      {
        id: 'cell-1',
        title: 'Alpha',
        realm: 'ops',
        signal: null,
        topic: null,
        importance: 3
      },
      {
        id: 'cell-2',
        title: 'Beta',
        realm: 'ops',
        signal: null,
        topic: null,
        importance: 1
      }
    ] as any
    canvasState.tunnels = [
      {
        id: 'tunnel-1',
        from_cell: 'cell-1',
        to_cell: 'cell-2',
        relation: 'related_to'
      }
    ] as any

    const wrapper = mount(GraphRoute, {
      global: {
        plugins: [i18n],
        stubs: {
          IconRail: true,
          SearchPanel: true,
          SettingsPanel: true,
          ScanPanel: true,
          Reader: true,
          'v-btn': true
        }
      }
    })
    await vi.dynamicImportSettled()
    await flushPromises()

    expect(wrapper.find('[data-testid="force-graph-bridge"]').exists()).toBe(true)
    expect(createRoot).toHaveBeenCalled()

    const reactElement = reactRoot.render.mock.calls.at(-1)?.[0]
    expect(reactElement?.props.graph.nodes).toHaveLength(2)
    expect(reactElement?.props.graph.links).toHaveLength(1)
    expect(reactElement?.props.width).toBe(640)
    expect(reactElement?.props.height).toBe(480)
    expect(reactElement?.props.colors.realm(reactElement.props.graph.nodes[0]?.realm)).toMatch(/^#/)

    const forceGraphElement = reactElement?.type(reactElement.props)
    expect(forceGraphElement?.props.nodeColor(reactElement.props.graph.nodes[0])).toMatch(/^#/)
    expect(forceGraphElement?.props.nodeAutoColorBy).toBeUndefined()

    reactElement.props.onNodeHover('cell-1')
    loadCell.mockResolvedValue(true)
    reactElement.props.onNodeClick('cell-2')
    await new Promise(resolve => setTimeout(resolve))

    expect(setHover).toHaveBeenCalledWith('cell-1')
    expect(setFocus).toHaveBeenCalledWith('cell-2')
    expect(loadCell).toHaveBeenCalledWith('cell-2')

    reactRoot.render.mockClear()
    canvasState.cells = [
      ...canvasState.cells,
      {
        id: 'cell-3',
        title: 'Gamma',
        realm: 'research',
        signal: null,
        topic: null,
        importance: 2
      }
    ] as any
    await nextTick()

    const rerenderedElement = reactRoot.render.mock.calls.at(-1)?.[0]
    expect(rerenderedElement?.props.graph.nodes).toHaveLength(3)

    wrapper.unmount()
    expect(reactRoot.unmount).toHaveBeenCalledTimes(1)
    expect(resizeObserverState.disconnect).toHaveBeenCalled() // the page measures itself too
  })
})

describe('graph route in 3D', () => {
  const zoom = vi.fn(), home = vi.fn()
  const HiveStage = defineComponent({
    name: 'HiveStage', props: ['inset'], emits: ['failed', 'unloaded'],
    setup: (_, { expose }) => { expose({ zoom, home }); return () => h('div', { class: 'hive-stage' }) },
  })
  const world = (cells: number): GraphData => ({
    realms: [{ name: 'garden', cell_count: cells, shown: cells }], tunnels: [],
    cells: Array.from({ length: cells }, (_, i) => ({ id: `c${i}`, realm: 'garden', signal: null, topic: null, title: `Bed ${i}`, importance: 1, degree: 0 })),
  })
  const button = (w: ReturnType<typeof open>, name: string) => w.find(`[data-test="graph-${name}"]`)
  const open = () => mount(GraphRoute, { global: { plugins: [i18n], stubs: { ScanPanel: true, ForceGraphBridge: true, HiveStage } } })
  let load: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    setActivePinia(createPinia())
    i18n.global.locale.value = 'de'
    Object.assign(cellState, { currentId: null, current: null, loading: false })
    uiState.stageOnly = false
    canvasState.loaded = false
    vi.clearAllMocks()
    load = vi.spyOn(useHiveGraphStore(), 'load').mockResolvedValue()
  })

  it('loads the hive, not the 2D graph, and says so until it is there', async () => {
    const w = open()
    expect(load).toHaveBeenCalledTimes(1)
    expect(loadTopLevel).not.toHaveBeenCalled()
    expect(w.text()).toContain('Der Hive wird aufgebaut')
    useHiveGraphStore().data = world(3)
    await nextTick()
    expect(w.text()).not.toContain('Der Hive wird aufgebaut')
    expect(w.find('.hive-stage').exists()).toBe(true)
    expect(w.find('[role="search"]').exists()).toBe(true)
    await button(w, 'zoom-in').trigger('click')
    await button(w, 'fit').trigger('click')
    expect([zoom.mock.calls, home.mock.calls.length]).toEqual([[[1.5]], 1])
  })

  it('an error offers a retry, no cells say so; neither shows a stage', async () => {
    const hive = useHiveGraphStore()
    hive.loadError = true
    const w = open()
    expect(w.find('[role="alert"]').text()).toContain('Daten konnten nicht geladen werden')
    await w.find('[data-test="load-retry"]').trigger('click')
    expect(load).toHaveBeenCalledTimes(2)
    hive.data = world(0)
    await nextTick()
    expect(w.text()).toContain('Noch keine Zellen')
    expect(w.find('.hive-stage').exists()).toBe(false)
  })

  it('switches to the calm view and remembers it', async () => {
    useHiveGraphStore().data = world(3)
    const w = open()
    expect(button(w, 'view').text()).toBe('Ruhige Ansicht')
    await button(w, 'view').trigger('click')
    expect(usePrefsStore().graphView).toBe('2d')
    expect(loadTopLevel).toHaveBeenCalledTimes(1)
    expect(w.find('.hive-stage').exists()).toBe(false)
    expect(button(w, 'view').text()).toBe('3D-Ansicht')
  })

  it('a 3D view that fails leads to the calm one for this visit, with a note', async () => {
    useHiveGraphStore().data = world(3)
    const w = open()
    w.findComponent(HiveStage).vm.$emit('failed')
    await nextTick()
    expect(w.get('[data-test="graph-no3d"]').text()).toContain('ist gerade nicht verfügbar')
    expect(w.find('.hive-stage').exists()).toBe(false)
    expect(usePrefsStore().graphView).toBe('3d')
    await button(w, 'view').trigger('click') // one more try
    expect(w.find('.hive-stage').exists()).toBe(true)
    expect(w.find('[data-test="graph-no3d"]').exists()).toBe(false)
  })

  it('the note can be closed, or the calm view kept for good', async () => {
    useHiveGraphStore().data = world(3)
    const w = open()
    const note = () => w.find('[data-test="graph-no3d"]').exists()
    const fail = async () => { w.findComponent(HiveStage).vm.$emit('failed'); await nextTick() }
    canvasState.cells = [{ id: 'c0', realm: null }] as any
    Object.assign(canvasState, { loaded: true, loading: true })
    await fail()
    expect(w.text()).toContain('Lädt… 1 Zellen')
    await w.get('[data-test="graph-note-close"]').trigger('click')
    expect([note(), w.find('.hive-stage').exists()]).toEqual([false, false])
    await button(w, 'view').trigger('click')
    await fail()
    await w.get('[data-test="graph-keep-calm"]').trigger('click')
    expect([note(), usePrefsStore().graphView]).toEqual([false, '2d'])
    Object.assign(canvasState, { cells: [], loaded: false, loading: false })
  })

  it('3D code that could not be fetched is a load error with a retry, not a missing feature', async () => {
    useHiveGraphStore().data = world(3)
    const w = open()
    w.findComponent(HiveStage).vm.$emit('unloaded')
    await nextTick()
    expect(w.find('[role="alert"]').text()).toContain('3D-Ansicht konnte nicht geladen werden')
    expect([w.find('.hive-stage').exists(), w.find('[data-test="graph-no3d"]').exists()]).toEqual([false, false])
    await w.find('[data-test="load-retry"]').trigger('click')
    expect(w.find('.hive-stage').exists()).toBe(true)
  })

  it('the legend is folded at first and makes way for the search', async () => {
    useHiveGraphStore().data = world(3)
    const w = open()
    const legend = () => w.find('#graph-legend').exists()
    expect(legend()).toBe(false)
    await button(w, 'legend').trigger('click')
    expect(legend()).toBe(true)
    await w.find('[data-test="hive-search"]').trigger('focus')
    expect(legend()).toBe(false)
  })

  it('full screen hides the legend and has a way back', async () => {
    useHiveGraphStore().data = world(3)
    const w = open()
    await button(w, 'legend').trigger('click')
    await button(w, 'full').trigger('click')
    expect(uiState.stageOnly).toBe(true)
    expect(button(w, 'full').text()).toBe('Vollbild verlassen')
    expect([w.find('#graph-legend').exists(), button(w, 'legend').exists()]).toEqual([false, false])
    await button(w, 'full').trigger('click')
    expect(uiState.stageOnly).toBe(false)
  })

  it('keeps a trail of the cells in the panel until the overview', async () => {
    useHiveGraphStore().data = world(3)
    const w = open()
    const trail = () => w.findComponent({ name: 'ScanPanel' }).props('trail')
    for (const id of ['c0', 'c1']) { cellState.currentId = id; await nextTick() }
    expect(trail().canBack).toBe(true)
    cellState.currentId = null
    await nextTick()
    expect(trail().canBack).toBe(false)
  })
})
