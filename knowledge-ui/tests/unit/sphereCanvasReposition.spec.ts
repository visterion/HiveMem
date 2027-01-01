import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useCanvasStore } from '../../src/stores/canvas'
import { useCellStore } from '../../src/stores/cell'
import { usePrefsStore } from '../../src/stores/prefs'
import { i18n } from '../../src/i18n'
import { COMB_APOTHEM, OPEN_APOTHEM } from '../../src/composables/comb'
import { combNorm } from '../../src/composables/combLayout'
import type { Cell, Realm } from '../../src/api/types'

// SphereCanvas draws through pixi.js (WebGL), which doesn't run in happy-dom.
// Mock it with lightweight fakes that keep the same shape (children arrays,
// addChild/removeChild) so render()'s reconciliation logic runs for real, while
// registries let the test reach inside the otherwise-unexposed <script setup>
// closures (world/realmLayer/... are plain local variables, not defineExpose'd).
const { allApplications, allContainers } = vi.hoisted(() => ({
  allApplications: [] as any[],
  allContainers: [] as any[],
}))

vi.mock('pixi.js', () => {
  class FakeContainer {
    children: any[] = []
    // world.position / world.scale are driven by applyTransform(), which now
    // also runs once during the initial render() (zoom-to-fit) — not just
    // from interaction handlers.
    position = { x: 0, y: 0, set(x: number, y: number) { this.x = x; this.y = y } }
    scale = { x: 1, y: 1, set(v: number) { this.x = v; this.y = v } }
    addChild(c: any) { this.children.push(c); return c }
    addChildAt(c: any) { this.children.push(c); return c }
    removeChild(c: any) { this.children = this.children.filter(x => x !== c); return c }
    constructor() { allContainers.push(this) }
  }
  class FakeApplication {
    screen = { width: 800, height: 600 }
    stage = new FakeContainer()
    // A real <canvas> element: SphereCanvas does `root.value.appendChild(app.canvas)`,
    // which needs an actual DOM node under happy-dom.
    canvas: HTMLCanvasElement = document.createElement('canvas')
    ticker = { add: () => {} }
    constructor() { allApplications.push(this) }
    async init() { /* no-op: screen dims are set directly by the test */ }
    destroy() { /* no-op */ }
  }
  class FakeSprite {
    // pixi keeps the anchor in `_anchor`: a component field of that name would destroy it.
    _anchor = Object.freeze({ set: () => {} })
    get anchor() { return this._anchor }
    scale = { x: 1, y: 1, set(v: number) { this.x = v; this.y = v } }
    width = 0; height = 0; x = 0; y = 0; alpha = 1; tint = 0xffffff
    eventMode = ''; cursor = ''; filters: any[] = []
    _handlers: Record<string, () => void> = {}
    constructor(public texture: unknown) {}
    on(evt: string, fn: () => void) { this._handlers[evt] = fn }
  }
  class FakeText extends FakeSprite {
    text: string
    constructor(opts: { text: string; style: unknown }) { super(opts.style); this.text = opts.text }
  }
  class FakeGraphics {
    rect() { return this }
    fill() { return this }
    clear() { return this }
    moveTo() { return this }
    lineTo() { return this }
    strokes: any[] = []
    stroke(style: unknown) { this.strokes.push(style); return this }
  }
  class FakeTextStyle { constructor(_opts: unknown) {} }
  return {
    Application: FakeApplication,
    Container: FakeContainer,
    Sprite: FakeSprite,
    Graphics: FakeGraphics,
    Text: FakeText,
    TextStyle: FakeTextStyle,
  }
})

vi.mock('../../src/components/canvas/textures', () => ({
  createCombTextures: () => ({
    open: (hex: string, theme: string) => ({ hex, theme }),
    lit: (hex: string, theme: string) => ({ hex, theme }),
    release: () => {},
  }),
}))
vi.mock('../../src/components/canvas/filters', () => ({
  focusFilter: () => ({}),
  hoverFilter: () => ({}),
  focusRing: () => ({ ringTheme: document.documentElement.getAttribute('data-theme') }),
}))

// Imported after the mocks above so it picks them up.
const { default: SphereCanvas } = await import('../../src/components/canvas/SphereCanvas.vue')

function makeCell(id: string, realm: string): Cell {
  return {
    id, realm, signal: 'facts', topic: null, title: id, content: '', summary: null,
    key_points: [], insight: null, tags: [], importance: 2, status: 'committed',
    created_by: 'me', created_at: '2026-01-01T00:00:00Z', valid_from: '2026-01-01T00:00:00Z',
    valid_until: null,
  }
}
function makeRealm(name: string, count: number): Realm {
  return { name, cell_count: count, signals: [{ name: 'facts', cell_count: count }] }
}

function allSprites(kind: string) {
  return allContainers.flatMap(c => c.children).filter((s: any) => s._kind === kind)
}

// The `world` container is the one stage child that itself holds the layer
// containers.
function worldOf(app: any) {
  return app.stage.children.find((c: any) => Array.isArray(c.children) && c.children.length > 0)
}

describe('SphereCanvas — reposition existing sprites on layout change (E5)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    allApplications.length = 0
    allContainers.length = 0
  })

  it('moves already-created realm/signal/cell sprites to the new layout instead of leaving them at creation-time coordinates', async () => {
    const canvas = useCanvasStore()
    canvas.realms = [makeRealm('engineering', 3), makeRealm('ops', 3)]
    canvas.cells = [makeCell('c1', 'engineering'), makeCell('c2', 'engineering'), makeCell('c3', 'ops')]
    canvas.tunnels = []

    const w = mount(SphereCanvas, { global: { plugins: [i18n] } })
    await flushPromises()
    canvas.loaded = true // triggers the initial render()
    await flushPromises()

    const realmSprite = allSprites('realm').find((s: any) => s._name === 'engineering')
    const cellSprite = allSprites('cell').find((s: any) => s._cellId === 'c1')
    expect(realmSprite).toBeTruthy()
    expect(cellSprite).toBeTruthy()
    const initialRealmX = realmSprite.x, initialRealmY = realmSprite.y
    const initialCellX = cellSprite.x, initialCellY = cellSprite.y

    // Simulate turning the device: another screen shape gives another realm layout.
    const app = allApplications[0]
    app.screen = { width: 500, height: 1200 }
    // Any cells/tunnels array replacement re-triggers render() (watched by
    // reference, not `.length`).
    canvas.cells = [...canvas.cells]
    await flushPromises()

    const realmSpriteAfter = allSprites('realm').find((s: any) => s._name === 'engineering')
    const cellSpriteAfter = allSprites('cell').find((s: any) => s._cellId === 'c1')
    // Same sprite instances (reconciled, not recreated) …
    expect(realmSpriteAfter).toBe(realmSprite)
    expect(cellSpriteAfter).toBe(cellSprite)
    // … but repositioned to match the new layout.
    expect(realmSpriteAfter.x !== initialRealmX || realmSpriteAfter.y !== initialRealmY).toBe(true)
    expect(cellSpriteAfter.x !== initialCellX || cellSpriteAfter.y !== initialCellY).toBe(true)

    w.unmount()
  })
})

describe('SphereCanvas — labels', () => {
  beforeEach(() => { setActivePinia(createPinia()); allApplications.length = 0; allContainers.length = 0; i18n.global.locale.value = 'de' })

  it('keeps them the same size on screen at every zoom, with the count below the name', async () => {
    const canvas = useCanvasStore()
    canvas.realms = [makeRealm('engineering', 3), makeRealm('a-realm-with-a-really-long-name-that-goes-on', 1)]
    canvas.cells = [makeCell('c1', 'engineering')]
    canvas.loaded = true
    const w = mount(SphereCanvas, { global: { plugins: [i18n] } })
    await flushPromises()
    const world = worldOf(allApplications[0])
    const onScreen = () => ['realm-label', 'realm-count'].flatMap(k => allSprites(k)).map((l: any) => l.scale.x * world.scale.x)
    expect(onScreen()).toHaveLength(4)
    for (const deltaY of [0, -400, 5000]) {
      allApplications[0].canvas.dispatchEvent(new WheelEvent('wheel', { deltaY, cancelable: true }))
      for (const s of onScreen()) expect(s).toBeCloseTo(1, 5)
    }
    const [name] = allSprites('realm-label'), [count] = allSprites('realm-count')
    expect(name.anchor.set).toBeTypeOf('function')
    expect(count.text).toBe('3 Zellen')
    expect(count.y).toBeGreaterThan(name.y)
    // zoomed out, a long name stays inside its column
    expect(allSprites('realm-label')[1].text).toMatch(/^a-realm.*…$/)
    w.unmount()
  })

  it('shows every label completely on a phone with many realms', async () => {
    const canvas = useCanvasStore()
    canvas.realms = Array.from({ length: 16 }, (_, i) => makeRealm(`realm-${i}`, 100 - i))
    canvas.loaded = true
    const w = mount(SphereCanvas, { global: { plugins: [i18n] } })
    allApplications[0].screen = { width: 393, height: 660 }
    await flushPromises()
    const world = worldOf(allApplications[0])
    const bottoms = allSprites('realm-count').map((l: any) => l.y * world.scale.y + world.position.y + 13 * 1.3)
    expect(bottoms).toHaveLength(16)
    expect(Math.max(...bottoms)).toBeLessThanOrEqual(660)
    w.unmount()
  })
})

describe('SphereCanvas — theme', () => {
  beforeEach(() => { setActivePinia(createPinia()); allApplications.length = 0; allContainers.length = 0 })
  afterEach(() => usePrefsStore().setTheme('dark'))

  it('recolours the existing realm, signal and cell sprites', async () => {
    const canvas = useCanvasStore()
    canvas.realms = [makeRealm('legal', 1)]
    canvas.cells = [makeCell('c1', 'legal')]
    canvas.loaded = true
    const w = mount(SphereCanvas, { global: { plugins: [i18n] } })
    await flushPromises()
    const sprites = () => ['realm', 'signal', 'cell'].map(kind => allSprites(kind)[0] as any)
    const colours = () => { const [realm, signal, cell] = sprites(); return [realm, signal, cell].map(s => `${s.texture.hex} ${s.texture.theme}`) }
    const before = sprites()
    expect(colours()).toEqual(Array(3).fill('#FF9E0D dark'))

    usePrefsStore().setTheme('light')
    await flushPromises()

    expect(colours()).toEqual(Array(3).fill('#B86A00 light'))
    sprites().forEach((s, i) => expect(s).toBe(before[i]))
    w.unmount()
  })
})

describe('SphereCanvas — combs', () => {
  beforeEach(() => { setActivePinia(createPinia()); allApplications.length = 0; allContainers.length = 0 })

  const SIGNALS = ['facts', 'events', 'discoveries', 'preferences', 'advice']
  // 500 cells in 10 realms, 380 of them in one; `skewed`: 84 % of a realm's cells in one signal.
  function fill(skewed: boolean) {
    const canvas = useCanvasStore()
    const counts = [380, 30, 25, 20, 15, 10, 8, 6, 4, 2]
    canvas.realms = counts.map((n, i) => ({ name: `realm-${i}`, cell_count: n, signals: [] }))
    canvas.cells = counts.flatMap((n, r) => Array.from({ length: n }, (_, i) => ({
      ...makeCell(`r${r}c${i}`, `realm-${r}`), importance: 1 + i % 5,
      signal: SIGNALS[skewed && i < n * 0.84 ? 0 : i % 5] as Cell['signal'],
    })))
    canvas.loaded = true
  }

  it.each([['evenly spread', false], ['84 % in one signal', true]])('keeps every cell inside the rims and uncovered: %s', async (_name, skewed) => {
    fill(skewed)
    const w = mount(SphereCanvas, { global: { plugins: [i18n] } })
    await flushPromises()
    const realms = new Map((allSprites('realm') as any[]).map(s => [s._name, s]))
    const signals = allSprites('signal') as any[]
    const cells = allSprites('cell') as any[]
    expect(cells).toHaveLength(500)
    const inside = (s: any, size: number, outer: any) =>
      combNorm(s.x - outer.x, s.y - outer.y) + size * COMB_APOTHEM <= outer.width * OPEN_APOTHEM + 0.01
    for (const s of signals) expect(inside(s, s.width, realms.get(s._key.split('|')[0])), s._key).toBe(true)
    for (const c of cells) expect(signals.some(s => inside(c, c._size, s)), c._cellId).toBe(true)
    // Nothing overlaps, so every cell can be seen and hit on its whole face.
    for (const group of [signals.map(s => ({ x: s.x, y: s.y, size: s.width })), cells.map(c => ({ x: c.x, y: c.y, size: c._size }))]) {
      group.forEach((a, i) => { for (const b of group.slice(i + 1)) {
        if (combNorm(a.x - b.x, a.y - b.y) < (a.size + b.size) * COMB_APOTHEM - 0.01) throw new Error(`${JSON.stringify(a)} overlaps ${JSON.stringify(b)}`)
      } })
    }
    // A tap in the corner of a cell's square picture belongs to the neighbour.
    expect(cells[0].hitArea.contains(0, 0)).toBe(true)
    expect(cells[0].hitArea.contains(60, 0)).toBe(false)
    w.unmount()
  })

  it('shows the signal combs on a phone from the first frame on, and still after a touch', async () => {
    const w = mount(SphereCanvas, { global: { plugins: [i18n] } })
    allApplications[0].screen = { width: 393, height: 736 }
    fill(false)
    await flushPromises()
    expect(worldOf(allApplications[0]).scale.x).toBeLessThan(0.6)
    const visible = () => (allSprites('signal') as any[]).map(s => s.visible)
    expect(new Set(visible())).toEqual(new Set([true]))
    allApplications[0].canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: 1, cancelable: true }))
    expect(new Set(visible())).toEqual(new Set([true]))
    w.unmount()
  })

  it('leaves signals and cells out together, also from the first frame on, where they would be specks', async () => {
    const w = mount(SphereCanvas, { global: { plugins: [i18n] } })
    allApplications[0].screen = { width: 200, height: 240 }
    fill(false)
    await flushPromises()
    expect(worldOf(allApplications[0]).scale.x).toBeLessThan(0.3)
    expect(new Set([...allSprites('signal'), ...allSprites('cell')].map((s: any) => s.visible))).toEqual(new Set([false]))
    w.unmount()
  })

  it('draws the links in amber', async () => {
    const canvas = useCanvasStore()
    canvas.realms = [makeRealm('legal', 2)]
    canvas.cells = [makeCell('c1', 'legal'), makeCell('c2', 'legal')]
    canvas.tunnels = [{ id: 't1', from_cell: 'c1', to_cell: 'c2', relation: 'contradicts' } as any]
    canvas.loaded = true
    document.documentElement.style.setProperty('--honey', '#E07F00')
    const w = mount(SphereCanvas, { global: { plugins: [i18n] } })
    await flushPromises()
    document.documentElement.style.removeProperty('--honey')
    expect((allSprites('edges')[0] as any).strokes[0].color).toBe('#E07F00')
    w.unmount()
  })
})

describe('SphereCanvas — focus ring', () => {
  beforeEach(() => { setActivePinia(createPinia()); allApplications.length = 0; allContainers.length = 0 })
  afterEach(() => usePrefsStore().setTheme('dark'))

  it('is rebuilt for the focused cell when the theme changes', async () => {
    const canvas = useCanvasStore()
    canvas.realms = [makeRealm('legal', 2)]
    canvas.cells = [makeCell('c1', 'legal'), makeCell('c2', 'legal')]
    canvas.loaded = true
    usePrefsStore().setTheme('dark')
    const w = mount(SphereCanvas, { global: { plugins: [i18n] } })
    await flushPromises()
    canvas.setFocus('c1')
    await flushPromises()
    const ringOf = (id: string) => (allSprites('cell') as any[]).find(s => s._cellId === id).filters.map((f: any) => f.ringTheme)
    expect(ringOf('c1')).toContain('dark')

    usePrefsStore().setTheme('light')
    await flushPromises()

    expect(ringOf('c1')).toContain('light')
    expect(ringOf('c2')).toEqual([])
    w.unmount()
  })
})

describe('SphereCanvas — initial zoom-to-fit guards', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    allApplications.length = 0
    allContainers.length = 0
  })

  it('does not override a user transform when data arrives only after the user interacted', async () => {
    const canvas = useCanvasStore()
    canvas.realms = []
    canvas.cells = []
    canvas.tunnels = []

    const w = mount(SphereCanvas, { global: { plugins: [i18n] } })
    await flushPromises()

    const app = allApplications[0]
    const world = worldOf(app) ?? app.stage.children.find((c: any) => Array.isArray(c.children))
    expect(world).toBeTruthy()

    // User zooms via wheel while the store is still empty (no fit possible yet).
    app.canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: -200, cancelable: true }))
    const userZoom = Math.exp(0.3) // zoom = 1 * exp(-(-200) * 0.0015)
    expect(world.scale.x).toBeCloseTo(userZoom, 5)

    // Data streams in afterwards → render() runs, but the fit must be skipped:
    // the user's zoom stays exactly as they left it.
    canvas.realms = [makeRealm('engineering', 3), makeRealm('ops', 3)]
    canvas.cells = [makeCell('c1', 'engineering'), makeCell('c2', 'ops')]
    canvas.loaded = true
    await flushPromises()

    expect(world.scale.x).toBeCloseTo(userZoom, 5)

    w.unmount()
  })

  it('resets camera state on remount so the fit runs once per mount', async () => {
    const canvas = useCanvasStore()
    canvas.realms = [makeRealm('engineering', 3), makeRealm('ops', 3)]
    canvas.cells = [makeCell('c1', 'engineering'), makeCell('c2', 'ops')]
    canvas.tunnels = []
    canvas.loaded = true

    const w1 = mount(SphereCanvas, { global: { plugins: [i18n] } })
    await flushPromises()
    const world1 = worldOf(allApplications[0])
    expect(world1).toBeTruthy()
    const fittedZoom = world1.scale.x
    // The fit actually ran on the first mount (default scale is 1).
    expect(fittedZoom).not.toBe(1)
    // User interacts, dirtying zoom/pan/userInteracted for this mount.
    allApplications[0].canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: -200, cancelable: true }))
    w1.unmount()

    // Remount: camera state must start fresh (zoom=1, pan 0/0,
    // didInitialFit=false, userInteracted=false) so the fit legitimately runs
    // again for the brand-new world container — regression guard for the
    // per-mount reset contract.
    const w2 = mount(SphereCanvas, { global: { plugins: [i18n] } })
    await flushPromises()
    const world2 = worldOf(allApplications[1])
    expect(world2).toBeTruthy()
    expect(world2).not.toBe(world1)
    expect(world2.scale.x).toBeCloseTo(fittedZoom, 5)

    w2.unmount()
  })
})

describe('SphereCanvas — tap on a cell', () => {
  beforeEach(() => { setActivePinia(createPinia()); allApplications.length = 0; allContainers.length = 0 })

  it('moves no focus when a newer tap overtook this one', async () => {
    const canvas = useCanvasStore()
    canvas.realms = [makeRealm('legal', 1)]
    canvas.cells = [makeCell('c1', 'legal')]
    canvas.loaded = true
    const w = mount(SphereCanvas, { global: { plugins: [i18n] } })
    await flushPromises()
    const load = vi.fn().mockResolvedValue(false)
    useCellStore().load = load
    ;(allSprites('cell')[0] as any)._handlers.pointertap()
    await vi.waitFor(() => expect(load).toHaveBeenCalledWith('c1'))
    await flushPromises()
    expect(canvas.focusedId).toBeNull()
    w.unmount()
  })
})
