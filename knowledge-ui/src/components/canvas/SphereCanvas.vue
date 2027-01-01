<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Application, Container, Sprite, Graphics, Text, TextStyle } from 'pixi.js'
import { realmTexture, cellTexture } from './textures'
import { focusFilter, hoverFilter, focusRing } from './filters'
import { useCanvasStore } from '../../stores/canvas'
import { useHiveGraphStore } from '../../stores/hiveGraph'
import { useReaderStore } from '../../stores/reader'
import { usePrefsStore } from '../../stores/prefs'
import { honeycombPositions, PITCH_X, poissonDiskCells } from '../../composables/layout'
import { COMB_FILL } from '../../composables/comb'
import { cssToken } from '../../composables/cssToken'
import { colorForRealm } from '../../graph/colors'
import { cellVisibleAt } from '../../composables/lod'
import { computeFitView } from './fitView'
import { NO_REALM } from '../../composables/realmMeta'
import type { Cell } from '../../api/types'

const root = ref<HTMLDivElement>()
const canvasStore = useCanvasStore()
const prefs = usePrefsStore()
const { t, n, locale } = useI18n()
// Guard for detached rAF loops (spawn/snap animations): once the component
// unmounts they must stop touching destroyed Pixi objects.
let alive = true
let app: Application | null = null
let world: Container | null = null
let snapToRef: ((worldX: number, worldY: number, targetZoom: number, onDone: () => void) => void) | null = null
let onCellClickRef: ((c: Cell) => void) | null = null
let cleanup: (() => void) | null = null
const renderedCellIds = new Set<string>()
const renderedRealmNames = new Set<string>()
const renderedSignalKeys = new Set<string>()
const renderedRealmLabels = new Set<string>()
const renderedSignalLabels = new Set<string>()
let edgesGraphics: Graphics | null = null
let realmLayer: Container | null = null
let signalLayer: Container | null = null
let cellLayer: Container | null = null
let labelLayer: Container | null = null
let cachedRealmPos: Map<string, { x: number; y: number }> | null = null
let cachedRealmSig: string | null = null
let cachedViewportSig: string | null = null
// Camera state, hoisted out of onMounted's closure so render() (also called
// from the `watch`s below) can drive the one-time initial zoom-to-fit
// alongside the interaction handlers set up in onMounted (wheel/pan/pinch/
// snapTo). Note: in a <script setup> SFC this top level compiles into
// setup(), so these are per-component-instance — every mount naturally
// starts at zoom=1/pan 0,0 matching its brand-new world container. The
// explicit reset at the start of onMounted is a defensive guarantee of that
// contract (e.g. should these ever move to a plain <script> module scope).
let zoom = 1, panX = 0, panY = 0
let didInitialFit = false
// Zooming out stops a little beyond the view that shows everything.
let minZoom = 0.15
const SIGNAL_LABEL_ZOOM = 1.6
// True once the user changes the camera themselves (wheel/pan/pinch). The
// initial fit must never clobber a user transform — even when store data
// arrives only after the user has already started interacting.
let userInteracted = false

function applyTransform() {
  if (!world || !app) return
  world.scale.set(zoom); world.position.set(panX, panY)
  const viewLeft = -panX / zoom, viewTop = -panY / zoom
  const viewRight = viewLeft + app.screen.width / zoom
  const viewBottom = viewTop + app.screen.height / zoom
  const walk = (container: Container | null) => {
    if (!container) return
    for (const c of container.children) {
      const s = c as any
      if (s._kind === 'cell') {
        let vis = cellVisibleAt(zoom)
        if (vis) {
          const r = Math.max(s.width, s.height)
          vis = s.x + r > viewLeft && s.x - r < viewRight
             && s.y + r > viewTop  && s.y - r < viewBottom
        }
        s.visible = vis
      } else if (s._kind === 'signal') {
        s.visible = zoom >= 0.7
      } else if (s._at) {
        placeLabel(s)
      }
    }
  }
  walk(realmLayer); walk(signalLayer); walk(cellLayer); walk(labelLayer)
}

// Labels keep their size on screen at every zoom: they undo the scale of the world. `_at`
// is the point in the world they belong to, `_dy` the distance below it in screen pixels.
function placeLabel(label: any) {
  label.scale.set(1 / zoom)
  label.x = label._at.x
  label.y = label._at.y + label._dy / zoom
  if (label._kind === 'signal-label') label.visible = zoom >= SIGNAL_LABEL_ZOOM
  if (label._kind === 'realm-label') {
    // No name may reach into the neighbour's column.
    const room = Math.max(3, Math.floor(PITCH_X * zoom / LABEL_CHAR_PX))
    const text = label._name.length > room ? label._name.slice(0, room - 1) + '…' : label._name
    if (label.text !== text) label.text = text
  }
}

onMounted(async () => {
  if (!root.value) return
  // Fresh camera per mount — must match the brand-new world container below.
  zoom = 1; panX = 0; panY = 0
  didInitialFit = false
  userInteracted = false
  const starting = new Application()
  await starting.init({ backgroundAlpha: 0, resizeTo: root.value, antialias: true, resolution: devicePixelRatio, autoDensity: true })
  // Pixi can only be destroyed once init is through (its plugins do not exist before that),
  // so when the component went away meanwhile, the clean-up happens here.
  if (!alive) { destroyApp(starting); return }
  app = starting
  root.value.appendChild(app.canvas)
  world = new Container(); app.stage.addChild(world)
  realmLayer = new Container(); world.addChild(realmLayer)
  signalLayer = new Container(); world.addChild(signalLayer)
  edgesGraphics = new Graphics(); (edgesGraphics as any)._kind = 'edges'; world.addChild(edgesGraphics)
  cellLayer = new Container(); world.addChild(cellLayer)
  labelLayer = new Container(); world.addChild(labelLayer)

  // Turning a phone changes the shape of the screen: lay out and frame again.
  app.renderer?.on?.('resize', () => {
    if (!userInteracted) didInitialFit = false
    render()
  })

  app.canvas.addEventListener('wheel', e => {
    e.preventDefault()
    const factor = Math.exp(-e.deltaY * 0.0015)
    const next = Math.min(6, Math.max(minZoom, zoom * factor))
    const mouseX = e.offsetX, mouseY = e.offsetY
    panX = mouseX - (mouseX - panX) * (next / zoom)
    panY = mouseY - (mouseY - panY) * (next / zoom)
    zoom = next
    userInteracted = true
    applyTransform()
  }, { passive: false })

  const pointers = new Map<number, { x: number; y: number }>()
  let panStartX = 0, panStartY = 0, panStartPanX = 0, panStartPanY = 0
  let pinchStartDist = 0, pinchStartZoom = 1, pinchStartMidX = 0, pinchStartMidY = 0
  let pinchStartPanX = 0, pinchStartPanY = 0

  function canvasPos(e: PointerEvent) {
    const r = app!.canvas.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }
  function resetGesture() {
    if (pointers.size === 1) {
      const [p] = pointers.values()
      panStartX = p.x; panStartY = p.y
      panStartPanX = panX; panStartPanY = panY
    } else if (pointers.size === 2) {
      const [a, b] = [...pointers.values()]
      pinchStartDist = Math.hypot(a.x - b.x, a.y - b.y) || 1
      pinchStartZoom = zoom
      pinchStartMidX = (a.x + b.x) / 2
      pinchStartMidY = (a.y + b.y) / 2
      pinchStartPanX = panX; pinchStartPanY = panY
    }
  }

  app.canvas.addEventListener('pointerdown', e => {
    try { app!.canvas.setPointerCapture(e.pointerId) } catch { /* synthetic events */ }
    pointers.set(e.pointerId, canvasPos(e))
    resetGesture()
  })
  const onPointerMove = (e: PointerEvent) => {
    if (!pointers.has(e.pointerId)) return
    pointers.set(e.pointerId, canvasPos(e))
    if (pointers.size === 1) {
      const [p] = pointers.values()
      panX = panStartPanX + (p.x - panStartX)
      panY = panStartPanY + (p.y - panStartY)
      userInteracted = true
      applyTransform()
    } else if (pointers.size === 2) {
      const [a, b] = [...pointers.values()]
      const dist = Math.hypot(a.x - b.x, a.y - b.y) || 1
      const next = Math.min(6, Math.max(minZoom, pinchStartZoom * (dist / pinchStartDist)))
      const worldX = (pinchStartMidX - pinchStartPanX) / pinchStartZoom
      const worldY = (pinchStartMidY - pinchStartPanY) / pinchStartZoom
      const midX = (a.x + b.x) / 2, midY = (a.y + b.y) / 2
      panX = midX - worldX * next
      panY = midY - worldY * next
      zoom = next
      userInteracted = true
      applyTransform()
    }
  }
  const onPointerUp = (e: PointerEvent) => {
    pointers.delete(e.pointerId)
    resetGesture()
  }
  app.canvas.addEventListener('pointermove', onPointerMove)
  app.canvas.addEventListener('pointerup', onPointerUp)
  app.canvas.addEventListener('pointercancel', onPointerUp)
  cleanup = () => {
    app?.canvas.removeEventListener('pointermove', onPointerMove)
    app?.canvas.removeEventListener('pointerup', onPointerUp)
    app?.canvas.removeEventListener('pointercancel', onPointerUp)
  }

  function snapTo(worldX: number, worldY: number, targetZoom: number, onDone: () => void) {
    if (!app) return
    const startZoom = zoom, startPanX = panX, startPanY = panY
    const targetPanX = app.screen.width / 2 - worldX * targetZoom
    const targetPanY = app.screen.height / 2 - worldY * targetZoom
    const startT = performance.now()
    function tick(t: number) {
      if (!alive) return
      const k = Math.min(1, (t - startT) / 280)
      const e = k * k * (3 - 2 * k)
      zoom = startZoom + (targetZoom - startZoom) * e
      panX = startPanX + (targetPanX - startPanX) * e
      panY = startPanY + (targetPanY - startPanY) * e
      applyTransform()
      if (k < 1) requestAnimationFrame(tick); else onDone()
    }
    requestAnimationFrame(tick)
  }

  // The focus moves only once the cell has loaded and no newer tap came first.
  function onCellClick(c: Cell) {
    void useHiveGraphStore().open(c.id)
  }

  snapToRef = snapTo
  onCellClickRef = onCellClick
  render()
  // Text drawn before its web font has arrived keeps the fallback font.
  const fonts = [`600 ${LABEL_PX}px "IBM Plex Sans"`, `500 ${COUNT_PX}px "IBM Plex Sans"`]
  Promise.all(fonts.map(f => document.fonts?.load(f))).then(redraw, () => {})
})

onBeforeUnmount(() => {
  alive = false
  cleanup?.(); cleanup = null
  if (app) destroyApp(app)
  app = null; world = null
})

function destroyApp(a: Application) {
  a.destroy(true, { children: true, texture: false })
}

function animateSpawn(sprite: any) {
  const targetScale = sprite.scale.x
  sprite.scale.set(0.01)
  sprite.alpha = 0
  const startT = performance.now()
  const tick = (t: number) => {
    if (!alive || sprite.destroyed) return
    const k = Math.min(1, (t - startT) / 520)
    const e = 1 - Math.pow(1 - k, 3)
    sprite.scale.set(targetScale * e * (1 + 0.25 * Math.sin(k * Math.PI)))
    sprite.alpha = e
    if (k < 1) requestAnimationFrame(tick)
    else { sprite.scale.set(targetScale); sprite.alpha = 1 }
  }
  requestAnimationFrame(tick)
}

const LABEL_PX = 14
const COUNT_PX = 13
const LABEL_BLOCK_PX = 36
const LABEL_CHAR_PX = 8.2 // generous mean width of a character at LABEL_PX, 600
function labelStyle(kind: string): TextStyle {
  const name = kind === 'realm-label'
  return new TextStyle({
    fontFamily: 'IBM Plex Sans, system-ui, sans-serif', fontSize: name ? LABEL_PX : COUNT_PX, fontWeight: name ? '600' : '500',
    fill: cssToken(kind === 'realm-count' ? '--text-1' : '--text-0') || '#808080', align: 'center',
    // The name of a signal stands on combs of any brightness: a wider outline carries it there.
    stroke: { color: cssToken('--bg-0') || '#ffffff', width: kind === 'signal-label' ? 6 : 3, join: 'round' },
  })
}
function addLabel(kind: string, text: string, anchor: { x: number; y: number }, dy: number, props: Record<string, unknown>) {
  const label: any = new Text({ text, style: labelStyle(kind) })
  label.anchor.set(0.5, 0)
  Object.assign(label, { _kind: kind, _at: anchor, _dy: dy, ...props })
  placeLabel(label)
  labelLayer!.addChild(label)
}
function countText(count: number): string { return t('realms.cells', { n: n(count) }, count) }

function render() {
  if (!world || !app || !realmLayer || !signalLayer || !cellLayer || !labelLayer || !edgesGraphics) return
  const width = app.screen.width, height = app.screen.height

  // 1. Group cells by (realm, signal). Deterministic layout → stable positions.
  const cellsByRealmSignal = new Map<string, Map<string, Cell[]>>()
  for (const c of canvasStore.cells) {
    const realm = c.realm ?? NO_REALM
    if (!cellsByRealmSignal.has(realm)) cellsByRealmSignal.set(realm, new Map())
    const sm = cellsByRealmSignal.get(realm)!
    const sig = c.signal ?? '(none)'
    if (!sm.has(sig)) sm.set(sig, [])
    sm.get(sig)!.push(c)
  }

  // 2. Realm positions, biggest realm first — cached; recompute only when the realms or
  // the shape of the viewport change.
  const realms = [...canvasStore.realms].sort((a, b) => b.cell_count - a.cell_count || a.name.localeCompare(b.name))
  const realmSig = realms.map(r => r.name).join('|')
  const viewportSig = `${width}x${height}`
  let realmPos: Map<string, { x: number; y: number }>
  if (cachedRealmPos && cachedRealmSig === realmSig && cachedViewportSig === viewportSig) {
    realmPos = cachedRealmPos
  } else {
    realmPos = honeycombPositions(realms.map(r => r.name), { width, height })
    cachedRealmPos = realmPos; cachedRealmSig = realmSig; cachedViewportSig = viewportSig
  }
  const maxCount = Math.max(1, ...realms.map(r => r.cell_count))
  const realmSize = new Map(realms.map(r => [r.name, 110 + 150 * Math.sqrt(r.cell_count / maxCount)]))
  // The label starts at the lower tip of the comb.
  const labelAnchor = (name: string, p: { x: number; y: number }) =>
    ({ x: p.x, y: p.y + (realmSize.get(name) ?? 110) * 0.48 })

  // 2b. One-time zoom-to-fit: frame the realm cluster bounds on the very first
  // layout, so mobile viewports don't open cut off. Never runs again once set,
  // and never after the user has touched the camera (data can stream in after
  // the user already panned/zoomed — their transform must not be overridden).
  if (!didInitialFit && !userInteracted && realmPos.size > 0) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
    for (const r of canvasStore.realms) {
      const p = realmPos.get(r.name); if (!p) continue
      const radius = (realmSize.get(r.name) ?? 120) / 2
      // Sideways the name needs its column.
      minX = Math.min(minX, p.x - PITCH_X / 2); maxX = Math.max(maxX, p.x + PITCH_X / 2)
      minY = Math.min(minY, p.y - radius); maxY = Math.max(maxY, p.y + radius)
    }
    if (minX < maxX && minY < maxY) {
      // The lowest row's label has a fixed height on screen, whatever the zoom.
      const usable = height - LABEL_BLOCK_PX
      const fit = computeFitView({ minX, minY, maxX, maxY }, { w: width, h: usable }, Math.min(40, width * 0.05))
      zoom = Math.min(fit.zoom, 1.5)
      // Few realms on a big screen: no point in blowing them up.
      panX = width / 2 - (minX + maxX) / 2 * zoom; panY = usable / 2 - (minY + maxY) / 2 * zoom
      minZoom = zoom * 0.7
      applyTransform()
      didInitialFit = true
    }
  }

  // 3. Signal sub-centers + deterministic cell positions. Poisson with a fixed
  // seed gives the same first-N points regardless of how large N grows, so
  // earlier cells stay put as the signal's group fills up.
  const signalPos = new Map<string, { x: number; y: number; realm: string; name: string; room: number }>()
  const cellPos = new Map<string, { x: number; y: number }>()
  for (const r0 of canvasStore.realms) {
    const p = realmPos.get(r0.name); if (!p) continue
    const sm = cellsByRealmSignal.get(r0.name)
    // Use full signal set from realm metadata so positions exist even before the
    // first cell of a signal arrives (stable layout as streams fill in). Fall
    // back to signals derived from loaded cells when metadata is flat.
    const signalsFromMetadata = (r0.signals ?? []).map(s => s.name)
    const signalsFromCells = sm ? Array.from(sm.keys()) : []
    const allSignals = Array.from(new Set([...signalsFromMetadata, ...signalsFromCells]))
        .sort((a, b) => a.localeCompare(b))
    const ringR = allSignals.length > 1 ? Math.max(36, (realmSize.get(r0.name) ?? 120) * 0.22) : 0
    // Size at which the combs of the ring touch each other without covering one another.
    const between = ringR ? 2 * ringR * Math.sin(Math.PI / allSignals.length) : Infinity
    const room = Math.min((realmSize.get(r0.name) ?? 110) * 0.4, between / (COMB_FILL * 0.866))
    allSignals.forEach((sigName, i) => {
      const angle = (i / allSignals.length) * Math.PI * 2 - Math.PI / 2
      const sx = p.x + Math.cos(angle) * ringR
      const sy = p.y + Math.sin(angle) * ringR
      const key = r0.name + '|' + sigName
      signalPos.set(key, { x: sx, y: sy, realm: r0.name, name: sigName, room })
      const group = sm?.get(sigName) ?? []
      if (!group.length) return
      // Spread over the comb by number: a fixed small radius piles hundreds of cells into one blob.
      const size = realmSize.get(r0.name) ?? 110
      const r = Math.min(size * (ringR ? 0.24 : 0.4), Math.max(18, 7 * Math.sqrt(group.length)))
      const pts = poissonDiskCells(group.length, { x: sx, y: sy, r, minDist: r * 1.2 / Math.sqrt(group.length), seed: key })
      group.forEach((c, idx) => cellPos.set(c.id, pts[idx]))
    })
  }

  // 3b. Reposition already-created sprites/labels/halos to the positions just
  // computed. Edges are rebuilt from these same maps on every render() call (step
  // 6), but sprites/labels were previously only ever positioned once, at creation
  // (steps 4/5/7b are creation-guarded by the `rendered*` sets). On a resize
  // (viewportSig change invalidates the realmPos cache) or as new cells stream in
  // and shift the deterministic layout, existing nodes stayed frozen at their old
  // coordinates while the edges snapped to the new ones — visually detaching them.
  for (const child of realmLayer.children) {
    const s = child as any
    if (s._kind !== 'realm') continue
    const p = realmPos.get(s._name)
    if (p) { s.x = p.x; s.y = p.y }
  }
  for (const child of labelLayer.children) {
    const s = child as any
    if (s._kind === 'realm-label') {
      const p = realmPos.get(s._name)
      if (p) s._at = labelAnchor(s._name, p)
    } else if (s._kind === 'realm-count') {
      const p = realmPos.get(s._name)
      if (p) s._at = labelAnchor(s._name, p)
      s.text = countText(realms.find(r => r.name === s._name)?.cell_count ?? 0)
    } else if (s._kind === 'signal-label') {
      const sp = signalPos.get(s._key)
      if (sp) s._at = sp
    }
    placeLabel(s)
  }
  for (const child of signalLayer.children) {
    const s = child as any
    if (s._kind !== 'signal') continue
    const sp = signalPos.get(s._key)
    if (sp) { s.x = sp.x; s.y = sp.y }
  }
  for (const child of cellLayer.children) {
    const s = child as any
    if (s._kind !== 'cell') continue
    const pt = cellPos.get(s._cellId)
    if (pt) { s.x = pt.x; s.y = pt.y }
  }

  // 4. Add realm sprites + labels once.
  canvasStore.realms.forEach(r => {
    const p = realmPos.get(r.name); if (!p) return
    if (!renderedRealmNames.has(r.name)) {
      const s: any = new Sprite(realmTexture(colorForRealm(r.name, prefs.theme), prefs.theme))
      s.anchor.set(0.5)
      s.width = s.height = realmSize.get(r.name) ?? 140
      s.x = p.x; s.y = p.y
      s._kind = 'realm'; s._name = r.name
      realmLayer!.addChild(s)
      renderedRealmNames.add(r.name)
    }
    if (!renderedRealmLabels.has(r.name)) {
      const anchor = labelAnchor(r.name, p)
      addLabel('realm-label', r.name, anchor, 0, { _name: r.name })
      addLabel('realm-count', countText(r.cell_count), anchor, LABEL_PX * 1.3, { _name: r.name })
      renderedRealmLabels.add(r.name)
    }
  })

  // 5. Signal halos + labels — added once per signal.
  signalPos.forEach((sp, key) => {
    if (!renderedSignalKeys.has(key)) {
      const halo: any = new Sprite(realmTexture(colorForRealm(sp.realm, prefs.theme), prefs.theme))
      halo.anchor.set(0.5)
      halo.width = halo.height = 60
      halo.x = sp.x; halo.y = sp.y
      halo._kind = 'signal'; halo._name = sp.name; halo._key = key
      signalLayer!.addChild(halo)
      renderedSignalKeys.add(key)
    }
    if (!renderedSignalLabels.has(key)) {
      addLabel('signal-label', sp.name, sp, 18, { _key: key })
      renderedSignalLabels.add(key)
    }
  })
  // Grow signal combs with the number of cells in them, up to the next comb (cheap). Each
  // carries its own realm|signal key, so the count always comes from the right realm.
  for (const halo of signalLayer.children) {
    const s = halo as any
    if (s._kind !== 'signal' || typeof s._key !== 'string') continue
    const sep = s._key.lastIndexOf('|')
    const realm = s._key.slice(0, sep)
    const sig = s._key.slice(sep + 1)
    const count = cellsByRealmSignal.get(realm)?.get(sig)?.length ?? 0
    s.width = s.height = Math.min(50 + 10 * Math.sqrt(count), signalPos.get(s._key)?.room ?? Infinity)
  }

  // 6. Rebuild edges (single Graphics object — cheap enough to redraw fully).
  const amber = cssToken('--honey') || '#FF9E0D'
  edgesGraphics.clear()
  for (const tu of canvasStore.tunnels) {
    const a = cellPos.get(tu.from_cell)
    const b = cellPos.get(tu.to_cell)
    if (!a || !b) continue
    edgesGraphics.moveTo(a.x, a.y).lineTo(b.x, b.y).stroke({ width: 1, color: amber, alpha: 0.34 })
  }

  // 7a. Remove sprites for cells that no longer exist in the store (reset,
  // deletion, replacement) so no ghost/clickable dead sprites linger.
  const liveIds = new Set(canvasStore.cells.map(c => c.id))
  for (const child of [...cellLayer.children]) {
    const s = child as any
    if (s._kind !== 'cell' || liveIds.has(s._cellId)) continue
    cellLayer.removeChild(s)
    s.destroy()
    renderedCellIds.delete(s._cellId)
  }

  // 7b. Add new cell sprites only (existing cells keep their sprite instances).
  for (const c of canvasStore.cells) {
    if (renderedCellIds.has(c.id)) continue
    const pt = cellPos.get(c.id); if (!pt) continue
    const ds: any = new Sprite(cellTexture(colorForRealm(c.realm, prefs.theme), prefs.theme))
    ds.anchor.set(0.5)
    ds.width = ds.height = 9 + c.importance * 2
    ds.x = pt.x; ds.y = pt.y
    ds._kind = 'cell'; ds._cellId = c.id
    ds.eventMode = 'static'
    ds.cursor = 'pointer'
    animateSpawn(ds)
    let lastClick = 0
    ds.on('pointertap', () => {
      const now = performance.now()
      if (now - lastClick < 320) {
        useReaderStore().openReader(c.id)
      } else {
        snapToRef?.(pt.x, pt.y, 2.2, () => onCellClickRef?.(c))
      }
      lastClick = now
    })
    ds.on('pointerover', () => { ds.filters = [hoverFilter()] })
    ds.on('pointerout', () => {
      ds.filters = canvasStore.focusedId === c.id ? [focusFilter(), focusRing()] : []
    })
    cellLayer!.addChild(ds)
    renderedCellIds.add(c.id)
  }
}

watch(() => canvasStore.loaded, v => { if (v) render() })
// Watch the array references (the store replaces them immutably), not `.length`:
// same-length replacements must reconcile too.
watch(() => canvasStore.cells, () => render())
watch(() => canvasStore.tunnels, () => render())

// Sprites keep the colour they were created with, the focus ring included.
function recolourSprites() {
  const theme = prefs.theme
  for (const s of (realmLayer?.children ?? []) as any[]) {
    if (s._kind === 'realm') s.texture = realmTexture(colorForRealm(s._name, theme), theme)
  }
  for (const s of (signalLayer?.children ?? []) as any[]) {
    if (s._kind === 'signal') s.texture = realmTexture(colorForRealm(s._key.slice(0, s._key.lastIndexOf('|')), theme), theme)
  }
  const realmOfCell = new Map(canvasStore.cells.map(c => [c.id, c.realm]))
  for (const s of (cellLayer?.children ?? []) as any[]) {
    if (s._kind === 'cell') s.texture = cellTexture(colorForRealm(realmOfCell.get(s._cellId), theme), theme)
  }
  markFocus(canvasStore.focusedId)
}

// Texts and sprite colours are set once: a new theme or language needs new styles and counts.
function redraw() {
  if (!alive || !labelLayer) return
  for (const label of labelLayer.children as any[]) label.style = labelStyle(label._kind)
  recolourSprites()
  render()
}
watch([() => prefs.theme, locale], redraw)

function markFocus(id: string | null) {
  if (!cellLayer) return
  for (const c of cellLayer.children) {
    const s = c as any
    if (s._kind !== 'cell') continue
    s.filters = s._cellId === id ? [focusFilter(), focusRing()] : []
  }
}
watch(() => canvasStore.focusedId, markFocus)
</script>

<template><div ref="root" class="canvas-root" /></template>
<style scoped>.canvas-root { position:absolute; inset:0; }</style>
