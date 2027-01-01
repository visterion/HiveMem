import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, nextTick } from 'vue'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRoot } from 'react-dom/client'
import type { GraphNode } from '../../src/graph/types'
import { ForceGraphRoot } from '../../src/components/graph/ForceGraphRoot'
import ForceGraphBridge from '../../src/components/graph/ForceGraphBridge.vue'
import ScanPanel from '../../src/components/ScanPanel.vue'
import { useKeybindings } from '../../src/composables/keybindings'
import { useCanvasStore } from '../../src/stores/canvas'
import { useCellStore } from '../../src/stores/cell'
import { useReaderStore } from '../../src/stores/reader'
import { useUiStore } from '../../src/stores/ui'
import { usePrefsStore } from '../../src/stores/prefs'
import { colorForRealm } from '../../src/graph/colors'
import { i18n } from '../../src/i18n'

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

const TestKeybindingsHost = defineComponent({
  setup() {
    useKeybindings()
    return () => null
  }
})

function makeCell(id: string, title = 'Alpha', importance = 3) {
  return {
    id,
    title,
    realm: 'ops',
    signal: null,
    topic: null,
    importance
  }
}

function makeGraphNode(id: string, overrides: Partial<GraphNode> = {}): GraphNode {
  return {
    id,
    label: id,
    realm: 'ops',
    signal: null,
    topic: null,
    importance: 3,
    val: 3,
    ...overrides
  }
}

async function flushPromises() {
  await new Promise(resolve => setTimeout(resolve))
}

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('graph interactions', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()

    const canvas = useCanvasStore()
    const cell = useCellStore()
    const reader = useReaderStore()
    const ui = useUiStore()

    canvas.cells = []
    canvas.tunnels = []
    canvas.setFocus(null)
    canvas.setHover(null)
    cell.cache.clear()
    cell.currentId = null
    cell.loading = false
    reader.$reset()
    ui.$reset()
  })

  afterEach(() => usePrefsStore().setTheme('dark'))

  it('translates ForceGraph2D hover and click events and preserves base node size', () => {
    const onNodeHover = vi.fn()
    const onNodeClick = vi.fn()
    const node = makeGraphNode('cell-1', { val: 5, x: 10, y: 20 })

    const hoveredGraphElement = ForceGraphRoot({
      graph: { nodes: [node], links: [] },
      width: 640,
      height: 480,
      focusedId: null,
      hoveredId: 'cell-1',
      colors: { text: '#111111', muted: '#222222', background: '#ffffff', realm: () => '#333333' },
      noRealmLabel: '',
      onNodeHover,
      onNodeClick
    })

    const forceGraphProps = hoveredGraphElement.props as any
    expect(forceGraphProps.graphData.nodes).toEqual([node])

    forceGraphProps.onNodeHover(node)
    forceGraphProps.onNodeHover(null)
    forceGraphProps.onNodeClick(node)
    forceGraphProps.onNodeClick({ id: 42 })

    expect(onNodeHover).toHaveBeenNthCalledWith(1, 'cell-1')
    expect(onNodeHover).toHaveBeenNthCalledWith(2, null)
    expect(onNodeClick).toHaveBeenCalledTimes(1)
    expect(onNodeClick).toHaveBeenCalledWith('cell-1')

    const hoveredCtx = {
      beginPath: vi.fn(),
      arc: vi.fn(),
      fill: vi.fn(),
      fillText: vi.fn(),
      measureText: vi.fn(() => ({ width: 10 })),
      save: vi.fn(),
      restore: vi.fn(),
      fillStyle: '',
      font: '',
      textAlign: '',
      textBaseline: '',
      globalAlpha: 1,
      shadowColor: '',
      shadowBlur: 0
    }

    forceGraphProps.nodeCanvasObject(node, hoveredCtx, 1)
    expect(hoveredCtx.arc).toHaveBeenCalledWith(10, 20, 7, 0, 2 * Math.PI)

    const focusedGraphElement = ForceGraphRoot({
      graph: { nodes: [node], links: [] },
      width: 640,
      height: 480,
      focusedId: 'cell-1',
      hoveredId: null,
      colors: { text: '#111111', muted: '#222222', background: '#ffffff', realm: () => '#333333' },
      noRealmLabel: '',
      onNodeHover,
      onNodeClick
    })

    const focusedProps = focusedGraphElement.props as any
    const focusedCtx = {
      beginPath: vi.fn(),
      arc: vi.fn(),
      fill: vi.fn(),
      fillText: vi.fn(),
      measureText: vi.fn(() => ({ width: 10 })),
      save: vi.fn(),
      restore: vi.fn(),
      fillStyle: '',
      font: '',
      textAlign: '',
      textBaseline: '',
      globalAlpha: 1,
      shadowColor: '',
      shadowBlur: 0
    }

    focusedProps.nodeCanvasObject(node, focusedCtx, 1)
    expect(focusedCtx.arc).toHaveBeenCalledWith(10, 20, 9, 0, 2 * Math.PI)
  })

  function drawnLabels(nodes: GraphNode[], links: unknown[], opts: { focusedId?: string; scale?: number } = {}) {
    const element = ForceGraphRoot({
      graph: { nodes, links: links as any }, width: 640, height: 480, focusedId: opts.focusedId ?? null, hoveredId: null,
      colors: { text: '#111111', muted: '#222222', background: '#ffffff', realm: () => '#333333' }, noRealmLabel: 'Ohne Realm',
      onNodeHover: vi.fn(), onNodeClick: vi.fn()
    })
    const drawn: { text: string; color: string; font: string }[] = []
    const ctx: any = {
      save: vi.fn(), restore: vi.fn(), strokeText: vi.fn(),
      measureText: (text: string) => ({ width: text.length * 7 }),
      fillText: (text: string) => drawn.push({ text, color: ctx.fillStyle, font: ctx.font })
    }
    ;(element.props as any).onRenderFramePost(ctx, opts.scale ?? 1)
    return drawn
  }

  it('labels realms and the best-connected nodes, without overlaps and in the theme colours', () => {
    const drawn = drawnLabels([
      makeGraphNode('hub', { val: 9, x: 0, y: 60 }),
      makeGraphNode('minor', { val: 2, x: 4, y: 64 }), // would cover the hub's label
      makeGraphNode('apart', { val: 2, x: 0, y: -124 }),
    ], [])
    expect(drawn.map(d => d.text)).toEqual(['ops', 'hub', 'apart'])
    expect(drawn[0].color).toBe('#111111')
    expect(drawn[1].color).toBe('#222222')
  })

  it('with a selection, labels only the node and its neighbours, the node first', () => {
    const drawn = drawnLabels([
      makeGraphNode('big', { val: 20, x: 150, y: -150 }),
      makeGraphNode('chosen', { val: 2, x: 0, y: 60 }),
      makeGraphNode('neighbour', { val: 2, x: -150, y: 100 }),
    ], [{ id: 'l', source: 'chosen', target: 'neighbour' }], { focusedId: 'chosen' })
    expect(drawn.map(d => d.text)).toEqual(['chosen', 'neighbour', 'ops'])
  })

  it('keeps text the same size on screen at every zoom and labels nothing off screen', () => {
    const drawn = drawnLabels([makeGraphNode('in', { x: 0, y: 1 }), makeGraphNode('out', { x: 50, y: 0 })], [], { scale: 20 })
    expect(drawn.map(d => d.text)).toEqual(['in'])
    expect(drawn[0].font).toContain(`${12 / 20}px`)
  })

  it('draws the realm colour of the theme in use and keeps the graph data', () => {
    const graph = { nodes: [makeGraphNode('cell-1', { realm: 'legal', x: 0, y: 0 } as Partial<GraphNode>)], links: [] }
    const draw = (theme: 'dark' | 'light') => {
      const element = ForceGraphRoot({
        graph, width: 640, height: 480, focusedId: null, hoveredId: 'cell-1',
        colors: { text: '', muted: '', background: '', realm: name => colorForRealm(name, theme) },
        noRealmLabel: '', onNodeHover: vi.fn(), onNodeClick: vi.fn()
      })
      const props = element.props as any
      const ctx: any = { save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), arc: vi.fn(), fill: vi.fn() }
      props.nodeCanvasObject(graph.nodes[0], ctx, 1)
      return { props, fill: ctx.fillStyle, glow: ctx.shadowColor }
    }
    const dark = draw('dark')
    const light = draw('light')
    expect([dark.fill, dark.glow]).toEqual(['#FF9E0D', '#FF9E0D'])
    expect([light.fill, light.glow]).toEqual(['#B86A00', '#B86A00'])
    expect(light.props.nodeColor(graph.nodes[0])).toBe('#B86A00')
    expect(dark.props.graphData).toBe(graph)
    expect(light.props.graphData).toBe(graph)
  })

  it('the bridge switches realm colours with the theme without new graph data', async () => {
    useCanvasStore().cells = [{ ...makeCell('cell-1'), realm: 'legal' }] as any
    const wrapper = mount(ForceGraphBridge, { global: { plugins: [i18n] } })
    await nextTick()
    const dark = reactRoot.render.mock.calls.at(-1)![0].props
    usePrefsStore().setTheme('light')
    await nextTick()
    const light = reactRoot.render.mock.calls.at(-1)![0].props
    expect(dark.colors.realm('legal')).toBe('#FF9E0D')
    expect(light.colors.realm('legal')).toBe('#B86A00')
    expect(light.graph).toBe(dark.graph)
    wrapper.unmount()
  })

  it('never hands a cell title to the library as tooltip HTML', () => {
    const element = ForceGraphRoot({
      graph: { nodes: [], links: [] }, width: 1, height: 1, focusedId: null, hoveredId: null,
      colors: { text: '', muted: '', background: '', realm: () => '' }, noRealmLabel: '', onNodeHover: vi.fn(), onNodeClick: vi.fn()
    })
    expect((element.props as any).nodeLabel(makeGraphNode('x', { label: '<img src=x onerror=alert(1)>' }))).toBe('')
  })

  it('wires bridge hover and click through shared interaction state', async () => {
    const canvas = useCanvasStore()
    const cell = useCellStore()
    cell.load = vi.fn().mockResolvedValue(true)

    canvas.cells = [makeCell('cell-1', 'Alpha', 5), makeCell('cell-2', 'Beta', 2)] as any
    canvas.tunnels = [
      {
        id: 'tunnel-1',
        from_cell: 'cell-1',
        to_cell: 'cell-2',
        relation: 'related_to'
      }
    ] as any

    const wrapper = mount(ForceGraphBridge, { global: { plugins: [i18n] } })
    await nextTick()

    expect(createRoot).toHaveBeenCalledTimes(1)

    const initialReactElement = reactRoot.render.mock.calls.at(-1)?.[0]
    expect(initialReactElement?.props.focusedId).toBe(null)
    expect(initialReactElement?.props.hoveredId).toBe(null)

    initialReactElement.props.onNodeHover('cell-1')
    await nextTick()
    expect(canvas.hoveredId).toBe('cell-1')

    const hoveredReactElement = reactRoot.render.mock.calls.at(-1)?.[0]
    expect(hoveredReactElement.props.hoveredId).toBe('cell-1')
    expect(hoveredReactElement.props.graph).toBe(initialReactElement.props.graph)

    hoveredReactElement.props.onNodeHover(null)
    await nextTick()
    expect(canvas.hoveredId).toBe(null)

    const clearedReactElement = reactRoot.render.mock.calls.at(-1)?.[0]
    expect(clearedReactElement.props.hoveredId).toBe(null)

    clearedReactElement.props.onNodeClick('cell-1')
    await flushPromises()
    await nextTick()

    expect(canvas.focusedId).toBe('cell-1')
    expect(cell.load).toHaveBeenCalledWith('cell-1')

    const focusedReactElement = reactRoot.render.mock.calls.at(-1)?.[0]
    expect(focusedReactElement.props.focusedId).toBe('cell-1')

    wrapper.unmount()
    expect(reactRoot.unmount).toHaveBeenCalledTimes(1)
    expect(resizeObserverState.disconnect).toHaveBeenCalledTimes(1)
  })

  it('keeps existing detail and focus in sync during slow bridge navigation until load resolves', async () => {
    const canvas = useCanvasStore()
    const cell = useCellStore()
    const pending = deferred<boolean>()
    cell.load = vi.fn().mockReturnValue(pending.promise)

    cell.cache.set('cell-1', {
      cell: makeCell('cell-1'),
      facts: [],
      tunnels: []
    } as any)
    cell.currentId = 'cell-1'
    canvas.setFocus('cell-1')
    canvas.setHover('cell-2')
    canvas.cells = [makeCell('cell-1', 'Alpha', 5), makeCell('cell-2', 'Beta', 2)] as any
    canvas.tunnels = [] as any

    const wrapper = mount(ForceGraphBridge, { global: { plugins: [i18n] } })
    await nextTick()

    const reactElement = reactRoot.render.mock.calls.at(-1)?.[0]
    reactElement.props.onNodeClick('cell-2')
    await nextTick()

    expect(cell.load).toHaveBeenCalledWith('cell-2')
    expect(cell.currentId).toBe('cell-1')
    expect(canvas.focusedId).toBe('cell-1')
    expect(canvas.hoveredId).toBe(null)

    const pendingReactElement = reactRoot.render.mock.calls.at(-1)?.[0]
    expect(pendingReactElement.props.focusedId).toBe('cell-1')
    expect(pendingReactElement.props.hoveredId).toBe(null)

    cell.currentId = 'cell-2'
    pending.resolve(true)
    await flushPromises()
    await nextTick()

    expect(canvas.focusedId).toBe('cell-2')

    const resolvedReactElement = reactRoot.render.mock.calls.at(-1)?.[0]
    expect(resolvedReactElement.props.focusedId).toBe('cell-2')

    wrapper.unmount()
  })

  it('an overtaken tap in the bridge moves no focus', async () => {
    const canvas = useCanvasStore()
    useCellStore().load = vi.fn().mockResolvedValue(false)
    canvas.setFocus('cell-1')
    const wrapper = mount(ForceGraphBridge, { global: { plugins: [i18n] } })
    await nextTick()
    reactRoot.render.mock.calls.at(-1)![0].props.onNodeClick('cell-2')
    await flushPromises()
    await nextTick()
    expect(canvas.focusedId).toBe('cell-1')
    wrapper.unmount()
  })

  it('resets shared interaction state when bridge detail loading fails', async () => {
    const canvas = useCanvasStore()
    const cell = useCellStore()
    cell.load = vi.fn().mockRejectedValue(new Error('load failed'))

    cell.cache.set('cell-0', {
      cell: makeCell('cell-0', 'Current'),
      facts: [],
      tunnels: []
    } as any)
    cell.currentId = 'cell-0'
    canvas.setFocus('cell-0')
    canvas.cells = [makeCell('cell-1', 'Alpha', 5)] as any
    canvas.tunnels = [] as any

    const wrapper = mount(ForceGraphBridge, { global: { plugins: [i18n] } })
    await nextTick()

    const reactElement = reactRoot.render.mock.calls.at(-1)?.[0]
    reactElement.props.onNodeHover('cell-1')
    await nextTick()
    reactElement.props.onNodeClick('cell-1')
    await flushPromises()
    await nextTick()

    expect(cell.load).toHaveBeenCalledWith('cell-1')
    expect(canvas.focusedId).toBe('cell-0')
    expect(canvas.hoveredId).toBe(null)

    const rerenderedReactElement = reactRoot.render.mock.calls.at(-1)?.[0]
    expect(rerenderedReactElement.props.focusedId).toBe('cell-0')
    expect(rerenderedReactElement.props.hoveredId).toBe(null)

    wrapper.unmount()
  })

  it('scan panel close clears cell detail and shared hover/focus state', async () => {
    const canvas = useCanvasStore()
    const cell = useCellStore()

    cell.cache.set('cell-1', {
      cell: makeCell('cell-1'),
      facts: [],
      tunnels: []
    } as any)
    cell.currentId = 'cell-1'
    canvas.setFocus('cell-1')
    canvas.setHover('cell-2')

    const wrapper = mount(ScanPanel, {
      global: {
        plugins: [i18n],
        stubs: {
          'v-btn': defineComponent({
            emits: ['click'],
            template: '<button v-bind="$attrs" @click="$emit(\'click\')" />'
          }),
          'v-chip': true
        }
      }
    })
    await nextTick()

    expect(wrapper.find('aside.scan').exists()).toBe(true)

    await wrapper.get('[data-testid="scan-panel-close"]').trigger('click')

    expect(cell.currentId).toBe(null)
    expect(canvas.focusedId).toBe(null)
    expect(canvas.hoveredId).toBe(null)
  })

  it('scan panel tunnel navigation clears stale hover while moving focus', async () => {
    const canvas = useCanvasStore()
    const cell = useCellStore()
    cell.load = vi.fn().mockResolvedValue(true)

    cell.cache.set('cell-1', {
      cell: makeCell('cell-1'),
      facts: [],
      tunnels: [
        {
          id: 'tunnel-1',
          from_cell: 'cell-1',
          to_cell: 'cell-2',
          relation: 'related_to',
          note: null
        }
      ]
    } as any)
    cell.currentId = 'cell-1'
    canvas.setFocus('cell-1')
    canvas.setHover('cell-1')

    const wrapper = mount(ScanPanel, {
      global: {
        plugins: [i18n],
        stubs: {
          'v-btn': defineComponent({
            emits: ['click'],
            template: '<button v-bind="$attrs" @click="$emit(\'click\')" />'
          }),
          'v-chip': true
        }
      }
    })
    await nextTick()

    await wrapper.get('.tunnel').trigger('click')
    await flushPromises()
    await nextTick()

    expect(cell.load).toHaveBeenCalledWith('cell-2')
    expect(canvas.focusedId).toBe('cell-2')
    expect(canvas.hoveredId).toBe(null)
  })

  it('keeps existing detail and focus in sync during slow scan navigation until load resolves', async () => {
    const canvas = useCanvasStore()
    const cell = useCellStore()
    const pending = deferred<boolean>()
    cell.load = vi.fn().mockReturnValue(pending.promise)

    cell.cache.set('cell-1', {
      cell: makeCell('cell-1'),
      facts: [],
      tunnels: [
        {
          id: 'tunnel-1',
          from_cell: 'cell-1',
          to_cell: 'cell-2',
          relation: 'related_to',
          note: null
        }
      ]
    } as any)
    cell.currentId = 'cell-1'
    canvas.setFocus('cell-1')
    canvas.setHover('cell-1')

    const wrapper = mount(ScanPanel, {
      global: {
        plugins: [i18n],
        stubs: {
          'v-btn': defineComponent({
            emits: ['click'],
            template: '<button v-bind="$attrs" @click="$emit(\'click\')" />'
          }),
          'v-chip': true
        }
      }
    })
    await nextTick()

    await wrapper.get('.tunnel').trigger('click')
    await nextTick()

    expect(cell.load).toHaveBeenCalledWith('cell-2')
    expect(cell.currentId).toBe('cell-1')
    expect(canvas.focusedId).toBe('cell-1')
    expect(canvas.hoveredId).toBe(null)

    cell.currentId = 'cell-2'
    pending.resolve(true)
    await flushPromises()
    await nextTick()

    expect(canvas.focusedId).toBe('cell-2')
  })

  it('resets shared interaction state when scan panel navigation loading fails', async () => {
    const canvas = useCanvasStore()
    const cell = useCellStore()
    cell.load = vi.fn().mockRejectedValue(new Error('load failed'))

    cell.cache.set('cell-1', {
      cell: makeCell('cell-1'),
      facts: [],
      tunnels: [
        {
          id: 'tunnel-1',
          from_cell: 'cell-1',
          to_cell: 'cell-2',
          relation: 'related_to',
          note: null
        }
      ]
    } as any)
    cell.currentId = 'cell-1'
    canvas.setFocus('cell-1')
    canvas.setHover('cell-1')

    const wrapper = mount(ScanPanel, {
      global: {
        plugins: [i18n],
        stubs: {
          'v-btn': defineComponent({
            emits: ['click'],
            template: '<button v-bind="$attrs" @click="$emit(\'click\')" />'
          }),
          'v-chip': true
        }
      }
    })
    await nextTick()

    await wrapper.get('.tunnel').trigger('click')
    await flushPromises()
    await nextTick()

    expect(cell.load).toHaveBeenCalledWith('cell-2')
    expect(canvas.focusedId).toBe('cell-1')
    expect(canvas.hoveredId).toBe(null)
  })

  it('centres the graph on a newly selected node, which the detail panel might otherwise push out of view', async () => {
    const canvas = useCanvasStore()
    canvas.cells = [makeCell('cell-1'), makeCell('cell-2')] as any
    const wrapper = mount(ForceGraphBridge, { global: { plugins: [i18n] } })
    await nextTick()
    const props = reactRoot.render.mock.calls.at(-1)![0].props
    const centerAt = vi.fn()
    props.forceGraphRef.current = { centerAt }
    Object.assign(props.graph.nodes[1], { x: 30, y: -40 }) // positions come from the running simulation

    canvas.setFocus('cell-2')
    await nextTick()
    expect(centerAt).toHaveBeenCalledWith(30, -40, 400)
    canvas.setFocus(null)
    await nextTick()
    expect(centerAt).toHaveBeenCalledTimes(1)
    props.forceGraphRef.current = undefined
    wrapper.unmount()
  })

  it('the zoom of the page moves the camera and ends the automatic framing; its "show all" fits the graph', async () => {
    vi.useFakeTimers()
    try {
      useCanvasStore().cells = [makeCell('cell-1')] as any
      const wrapper = mount(ForceGraphBridge, { global: { plugins: [i18n] } })
      const props = reactRoot.render.mock.calls.at(-1)![0].props
      const fg = { zoom: vi.fn((v?: number) => v ?? 2), zoomToFit: vi.fn(), d3Force: vi.fn(), d3ReheatSimulation: vi.fn() }
      await nextTick()
      props.forceGraphRef.current = fg // React mounts the graph only some time after render()
      vi.advanceTimersByTime(60)
      expect(fg.d3Force).toHaveBeenCalledWith('x', expect.anything())
      vi.advanceTimersByTime(1000)
      expect(fg.zoomToFit).toHaveBeenCalledTimes(1) // framed on its own

      const exposed = wrapper.vm as unknown as { zoom: (factor: number) => void; home: () => void }
      exposed.zoom(1.5)
      expect(fg.zoom).toHaveBeenLastCalledWith(3, 200)
      props.onSettled()
      expect(fg.zoomToFit).toHaveBeenCalledTimes(1) // the user's view stays
      exposed.home()
      expect(fg.zoomToFit).toHaveBeenCalledTimes(2)
      props.forceGraphRef.current = undefined
      wrapper.unmount()
    } finally { vi.useRealTimers() }
  })

  it('a tap on the background of the 2D graph closes the cell', () => {
    const cell = useCellStore()
    cell.currentId = 'cell-1'
    useCanvasStore().setFocus('cell-1')
    const wrapper = mount(ForceGraphBridge, { global: { plugins: [i18n] } })
    const element = reactRoot.render.mock.calls.at(-1)![0]
    element.type(element.props).props.onBackgroundClick()
    expect([cell.currentId, useCanvasStore().focusedId]).toEqual([null, null])
    wrapper.unmount()
  })

  it('Escape clears cell detail and shared graph interaction state', async () => {
    const canvas = useCanvasStore()
    const cell = useCellStore()

    cell.cache.set('cell-1', {
      cell: makeCell('cell-1'),
      facts: [],
      tunnels: []
    } as any)
    cell.currentId = 'cell-1'
    canvas.setFocus('cell-1')
    canvas.setHover('cell-2')

    const wrapper = mount(TestKeybindingsHost)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await nextTick()

    expect(cell.currentId).toBe(null)
    expect(canvas.focusedId).toBe(null)
    expect(canvas.hoveredId).toBe(null)

    wrapper.unmount()
  })
})
