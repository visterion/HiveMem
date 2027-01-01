import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import type { GraphCell, GraphData } from '../../src/api/types'
import { fetchGraphCells } from '../../src/api/graphClient'
import type { HiveLabel } from '../../src/graph/hive/scene'
import { useCanvasStore } from '../../src/stores/canvas'
import { useCellStore } from '../../src/stores/cell'
import { useHiveGraphStore } from '../../src/stores/hiveGraph'
import { useReaderStore } from '../../src/stores/reader'
import { i18n } from '../../src/i18n'

vi.mock('../../src/api/graphClient', () => ({ fetchGraph: vi.fn(), fetchGraphCells: vi.fn() }))

const { scenes, create } = vi.hoisted(() => {
  const scenes: any[] = []
  return { scenes, create: vi.fn() }
})
vi.mock('../../src/graph/hive/scene', () => ({ createHiveScene: create }))

function fakeScene(canvas: HTMLCanvasElement, names: any) {
  const scene: any = { canvas, names, calls: [] as string[], stats: { scale: 1, width: 800, height: 600 }, hit: null }
  for (const name of ['setData', 'setGuests', 'focus', 'light', 'setHover', 'setMotion', 'start', 'stop', 'dispose']) {
    scene[name] = vi.fn(() => { scene.calls.push(name) })
  }
  scene.pick = vi.fn(() => scene.hit)
  scene.onLabels = vi.fn((cb: unknown) => { scene.emitLabels = cb })
  scenes.push(scene)
  return scene
}

const slim = (id: string, realm: string | null = 'garden', importance: number | null = 1): GraphCell =>
  ({ id, realm, signal: null, topic: null, title: `Title ${id}`, importance, degree: 1 })
const graph = (): GraphData => ({
  realms: [{ name: 'garden', cell_count: 1350, shown: 2 }, { name: 'kitchen', cell_count: 1, shown: 1 }],
  cells: [slim('a'), slim('b'), slim('k', 'kitchen')],
  tunnels: [[0, 1, 'related_to']],
})
const tunnel = (to: string, relation = 'related_to', from = 'a') =>
  ({ id: `${from}-${to}`, from_cell: from, to_cell: to, relation, note: null, status: 'committed', created_at: '', valid_until: null }) as any

function show(id: string, tunnels: any[], realm = 'garden') {
  const cell = useCellStore()
  cell.cache.set(id, { cell: { id, realm, topic: null, summary: `Summary ${id}`, importance: 3 } as any, facts: [], tunnels })
  cell.currentId = id
}

const { default: HiveStage } = await import('../../src/components/graph/HiveStage.vue')
let wrapper: VueWrapper | null = null
async function mountStage() {
  wrapper = mount(HiveStage, { global: { plugins: [i18n] }, attachTo: document.body })
  await flushPromises()
  return wrapper
}
const last = <T extends any[]>(f: { mock: { calls: T[] } }) => f.mock.calls.at(-1)!
const pointer = (type: string, x: number, y: number, more: PointerEventInit = {}) =>
  new PointerEvent(type, { pointerId: 1, pointerType: 'touch', clientX: x, clientY: y, button: 0, bubbles: true, ...more })

describe('HiveStage', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    scenes.length = 0
    create.mockReset().mockImplementation(fakeScene)
    vi.mocked(fetchGraphCells).mockReset().mockResolvedValue([])
    useHiveGraphStore().data = graph()
  })
  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
  })

  it('gives the scene its data and starts it', async () => {
    await mountStage()
    const scene = scenes[0]
    const input = last(scene.setData)[0] as any
    expect(input.data.cells).toHaveLength(3)
    expect(input.layout.plates.map((p: any) => p.name)).toEqual(['garden', 'kitchen'])
    expect(input.tones[input.toneOf(null)]).toBe('#A3A8C8')
    expect(input.tones.slice(0, 8)).toEqual(['#ff9e0d', '#ffb84a', '#ff7f11', '#efe0c4', '#ffc977', '#5470ee', '#3f5bdc', '#2c44b8'])
    expect(scene.start).toHaveBeenCalledTimes(1)
  })

  it('waits for data that arrives after the scene', async () => {
    const hive = useHiveGraphStore()
    hive.data = null
    await mountStage()
    expect(scenes[0].setData).not.toHaveBeenCalled()
    hive.data = graph()
    await flushPromises()
    expect(scenes[0].setData).toHaveBeenCalledTimes(1)
  })

  it('flies to a cell that had the focus before the scene was there', async () => {
    show('a', [tunnel('b')])
    useCanvasStore().setFocus('a')
    await mountStage()
    const { calls, focus } = scenes[0]
    expect(last(focus)).toEqual(['a', [{ id: 'b', relation: 'related_to' }]])
    expect(calls.indexOf('setData')).toBeLessThan(calls.indexOf('focus'))
  })

  it('fetches unknown neighbours and docks them at the plate of their realm', async () => {
    vi.mocked(fetchGraphCells).mockResolvedValue([slim('x', 'kitchen'), slim('y')])
    await mountStage()
    show('a', [tunnel('b'), tunnel('x'), tunnel('a', 'contradicts', 'y'), tunnel('gone')])
    await flushPromises()
    expect(vi.mocked(fetchGraphCells).mock.calls[0]![0]).toEqual(['x', 'y', 'gone'])
    const guests = last(scenes[0].setGuests)[0] as any[]
    expect(guests.map(g => [g.cell.id, g.plate])).toEqual([['x', 1], ['y', 0]].sort())
    expect((last(scenes[0].focus)[1] as any[]).map(r => r.id).sort()).toEqual(['b', 'x', 'y'])
    expect(last(scenes[0].focus)[1]).toContainEqual({ id: 'y', relation: 'contradicts' })
  })

  it('shows a neighbour whose data cannot be fetched, without a title', async () => {
    vi.mocked(fetchGraphCells).mockRejectedValue(new Error('offline'))
    await mountStage()
    show('a', [tunnel('x')])
    await flushPromises()
    expect(last(scenes[0].focus)).toEqual(['a', [{ id: 'x', relation: 'related_to' }]])
    expect((last(scenes[0].setGuests)[0] as any[])[0]).toMatchObject({ plate: 0, cell: { id: 'x', title: '' } })
  })

  it('stays where it is until the data of a cell outside the selection is there', async () => {
    vi.mocked(fetchGraphCells).mockResolvedValueOnce([slim('x')])
    show('a', [tunnel('x')])
    await mountStage()
    let answer!: (c: GraphCell[]) => void
    vi.mocked(fetchGraphCells).mockReturnValue(new Promise(r => { answer = r }))
    show('z', [], 'kitchen')
    await flushPromises()
    expect(last(scenes[0].focus)[0]).toBe('a')
    // Also its ring, with the guest in it.
    expect((last(scenes[0].focus)[1] as any[]).map(r => r.id)).toEqual(['x'])
    expect((last(scenes[0].setGuests)[0] as any[]).map(g => g.cell.id)).toEqual(['x'])
    answer([slim('z', 'kitchen')])
    await flushPromises()
    expect(last(scenes[0].setGuests)[0]).toMatchObject([{ cell: { id: 'z' }, plate: 1 }])
    expect(last(scenes[0].focus)).toEqual(['z', []])
  })

  it('lets guests go that nobody needs any more, but not the hits', async () => {
    const hive = useHiveGraphStore()
    vi.mocked(fetchGraphCells).mockResolvedValueOnce([slim('x'), slim('h')])
    hive.hits = ['h']
    show('a', [tunnel('x')])
    await mountStage()
    expect(hive.guests.map(g => g.id)).toEqual(['x', 'h'])
    useCellStore().clear()
    await flushPromises()
    expect(hive.guests.map(g => g.id)).toEqual(['h'])
    expect(last(scenes[0].focus)).toEqual([null, []])
    expect(last(scenes[0].light)[0]).toEqual(['h'])
  })

  it('a tap opens the cell, a drag and a pinch do not', async () => {
    const open = vi.spyOn(useHiveGraphStore(), 'open').mockResolvedValue(true)
    const w = await mountStage()
    const canvas = w.get('canvas').element
    scenes[0].hit = 'b'
    canvas.dispatchEvent(pointer('pointerdown', 10, 10))
    canvas.dispatchEvent(pointer('pointerup', 40, 10))
    canvas.dispatchEvent(pointer('pointerdown', 10, 10))
    canvas.dispatchEvent(pointer('pointermove', 60, 10)) // there and back again
    canvas.dispatchEvent(pointer('pointerup', 11, 10))
    canvas.dispatchEvent(pointer('pointerdown', 10, 10))
    canvas.dispatchEvent(pointer('pointerdown', 90, 10, { pointerId: 2 }))
    canvas.dispatchEvent(pointer('pointerup', 10, 10))
    canvas.dispatchEvent(pointer('pointerup', 90, 10, { pointerId: 2 }))
    expect(open).not.toHaveBeenCalled()
    canvas.dispatchEvent(pointer('pointerdown', 10, 10))
    canvas.dispatchEvent(pointer('pointerup', 13, 12))
    expect(open.mock.calls).toEqual([['b']])
  })

  it('a tap on the open cell wins over one that is still loading', async () => {
    const open = vi.spyOn(useHiveGraphStore(), 'open').mockResolvedValue(true)
    show('a', [])
    const canvas = (await mountStage()).get('canvas').element
    scenes[0].hit = 'a'
    const tap = () => {
      canvas.dispatchEvent(pointer('pointerdown', 10, 10))
      canvas.dispatchEvent(pointer('pointerup', 10, 10))
    }
    tap()
    expect(open).not.toHaveBeenCalled()
    useCellStore().loading = true
    tap()
    expect(open.mock.calls).toEqual([['a']])
  })

  it('a long hold is no tap', async () => {
    const open = vi.spyOn(useHiveGraphStore(), 'open').mockResolvedValue(true)
    const canvas = (await mountStage()).get('canvas').element
    scenes[0].hit = 'b'
    const clock = vi.spyOn(performance, 'now').mockReturnValue(1000)
    canvas.dispatchEvent(pointer('pointerdown', 10, 10))
    clock.mockReturnValue(1601)
    canvas.dispatchEvent(pointer('pointerup', 10, 10))
    clock.mockRestore()
    expect(open).not.toHaveBeenCalled()
  })

  it('a finger on the canvas when the context is lost does not block later taps', async () => {
    const open = vi.spyOn(useHiveGraphStore(), 'open').mockResolvedValue(true)
    const w = await mountStage()
    const old = w.get('canvas').element
    old.dispatchEvent(pointer('pointerdown', 10, 10, { pointerId: 7 }))
    old.dispatchEvent(new Event('webglcontextlost'))
    await flushPromises()
    scenes[1].hit = 'b'
    w.get('canvas').element.dispatchEvent(pointer('pointerdown', 10, 10, { pointerId: 8 }))
    w.get('canvas').element.dispatchEvent(pointer('pointerup', 10, 10, { pointerId: 8 }))
    expect(open.mock.calls).toEqual([['b']])
  })

  it('a tap on empty space returns to the overview', async () => {
    show('a', [])
    useCanvasStore().setFocus('a')
    const w = await mountStage()
    w.get('canvas').element.dispatchEvent(pointer('pointerdown', 10, 10))
    w.get('canvas').element.dispatchEvent(pointer('pointerup', 10, 10))
    await flushPromises()
    expect(useCellStore().currentId).toBeNull()
    expect(useCanvasStore().focusedId).toBeNull()
    expect(last(scenes[0].focus)).toEqual([null, []])
  })

  it('rests while the reader covers it', async () => {
    await mountStage()
    const reader = useReaderStore()
    reader.openReader('a')
    await flushPromises()
    expect(scenes[0].stop).toHaveBeenCalledTimes(1)
    reader.close()
    await flushPromises()
    expect(scenes[0].start).toHaveBeenCalledTimes(2)
  })

  it('rebuilds a lost context once on a new canvas, then gives up', async () => {
    show('a', [])
    const w = await mountStage()
    const first = w.get('canvas').element
    first.dispatchEvent(new Event('webglcontextlost'))
    await flushPromises()
    expect(scenes).toHaveLength(2)
    expect(scenes[0].dispose).toHaveBeenCalledTimes(1)
    expect(scenes[1].canvas).not.toBe(first)
    expect(last(scenes[1].focus)[0]).toBe('a')
    expect(w.emitted('failed')).toBeUndefined()
    w.get('canvas').element.dispatchEvent(new Event('webglcontextlost'))
    await flushPromises()
    expect(scenes).toHaveLength(2)
    expect(scenes[1].dispose).toHaveBeenCalledTimes(1)
    expect(w.emitted('failed')).toHaveLength(1)
  })

  it('rebuilds again when the next loss comes after minutes of good drawing', async () => {
    const clock = vi.spyOn(performance, 'now')
    const w = await mountStage()
    const loseAt = async (ms: number) => {
      clock.mockReturnValue(ms)
      w.get('canvas').element.dispatchEvent(new Event('webglcontextlost'))
      await flushPromises()
    }
    await loseAt(1000)
    await loseAt(1000 + 6 * 60_000)
    expect(scenes).toHaveLength(3)
    expect(w.emitted('failed')).toBeUndefined()
    await loseAt(1000 + 7 * 60_000)
    expect(scenes).toHaveLength(3)
    expect(w.emitted('failed')).toHaveLength(1)
    clock.mockRestore()
  })

  it('reports a browser without WebGL 2', async () => {
    create.mockImplementation(() => { throw new Error('Error creating WebGL context.') })
    const w = await mountStage()
    expect(w.emitted('failed')).toHaveLength(1)
  })

  it('leaving before the scene is loaded builds nothing, leaving later frees it', async () => {
    const early = mount(HiveStage, { global: { plugins: [i18n] } })
    early.unmount()
    await flushPromises()
    expect(create).not.toHaveBeenCalled()
    const w = await mountStage()
    expect(window.__hive).toBe(scenes[0])
    w.unmount()
    wrapper = null
    expect(scenes[0].dispose).toHaveBeenCalledTimes(1)
    expect(window.__hive).toBeUndefined()
  })

  it('writes the labels with the true number in the language of the user', async () => {
    const w = await mountStage()
    const names = scenes[0].names
    i18n.global.locale.value = 'de'
    expect(names.shownOf(169, 2417)).toBe('169 von 2.417')
    expect(names.others).toBe('Weitere')
    i18n.global.locale.value = 'en'
    expect(names.shownOf(169, 2417)).toBe('169 of 2,417')
    i18n.global.locale.value = 'de'
    const label: HiveLabel = { id: 'plate-0', kind: 'realm', text: 'garden', sub: '2 von 1.350', x: 400, y: 100 }
    scenes[0].emitLabels([label, { id: 'off', kind: 'near', text: 'Outside', x: -5, y: 100 }])
    const spans = w.findAll('.labels span')
    expect(spans.map(s => (s.element as HTMLElement).style.opacity)).toEqual(['1', '0'])
    expect(spans[0]!.get('small').text()).toBe('2 von 1.350')
    scenes[0].emitLabels([label])
    expect(w.findAll('.labels span')[0]!.element).toBe(spans[0]!.element)
  })
})
