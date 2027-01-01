/** The 3D hive: one three.js scene. Knows nothing of Vue; HiveStage.vue feeds it. */
import {
  type BufferGeometry, Color, DataTexture, DirectionalLight, Fog, FloatType, InstancedBufferAttribute, InstancedMesh,
  type Material, MathUtils, Matrix4, Mesh, PMREMGenerator, Points, Quaternion, RGBAFormat, Scene,
  Vector3, WebGLRenderer, type WebGLRenderTarget,
} from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { titleOrName } from '../../api/cellLabel'
import type { GraphCell, GraphData } from '../../api/types'
import { shorten } from '../labels'
import { type BeeWorld, Bees, type Route } from './bees'
import { farRim, lid, nearRim, pollen, type Ribbon, ribbons } from './geometry'
import type { HiveLayout, Plate, Vec3 } from './layout'
import { Pace } from './pace'
import { Picture } from './picture'
import { Quality } from './quality'
import { ringOffsets } from './ring'
import { rng } from './rng'
import {
  guestRimMaterial, lidMaterial, linkMaterial, NIGHT, pollenMaterial, rimMaterial, sky, TEXTURE_WIDTH,
} from './shaders'
import { type Aim, View } from './view'

export interface SceneInput {
  data: GraphData
  layout: HiveLayout
  /** CSS colours, and which of them a realm has. */
  tones: readonly string[]
  toneOf: (realm: string | null) => number
}

export interface HiveLabel {
  id: string
  text: string
  sub?: string
  kind: 'realm' | 'main' | 'near'
  /** Middle of the top edge of the text, in CSS px on the canvas. */
  x: number
  y: number
}

export interface HiveStats {
  fps: number; scale: number; samples: number; calls: number; vertices: number; width: number; height: number
}

export interface SceneLabels {
  noRealm: string
  others: string
  /** Line below the name of a realm that is larger than its plate. */
  shownOf: (shown: number, total: number) => string
}

export interface HiveScene {
  setData(input: SceneInput): void
  /** Cells from outside the selection, docked at a plate; drawn with a dashed rim. */
  setGuests(guests: { cell: GraphCell; at: Vec3; plate: number }[]): void
  /**
   * Flies to a cell and lays the ring around it; null returns to the overview. The same cell again
   * only changes the ring, and a cell that the scene does not have changes nothing.
   */
  focus(id: string | null, ring: { id: string; relation: string }[]): void
  /** Lights these cells and dims the rest, while no cell has the focus. */
  light(ids: string[] | null): void
  setHover(id: string | null): void
  /** The cell at a point of the canvas, in CSS px. */
  pick(x: number, y: number): string | null
  setMotion(reduced: boolean): void
  /** CSS px of the canvas that the panel covers. */
  setInset(right: number, bottom: number): void
  zoom(factor: number): void
  /** Turns the camera back to the whole hive; the focus stays. */
  home(): void
  onLabels(callback: (labels: HiveLabel[]) => void): void
  start(): void
  stop(): void
  /** Moves the clock ahead and draws one picture, also while stopped: for tests and recordings. */
  step(seconds: number): void
  dispose(): void
  readonly stats: HiveStats
}

/** Places for guests on top of the selection: 14 in the ring, 30 hits, the focused one, and those leaving. */
const GUEST_PLACES = 64
const HIT_LABELS = 12
/** A cell wider than this on the screen gets the rim with rounded edges. */
const NEAR_PX = 20
const TAP_RADIUS = { overview: 20, overviewTouch: 30, focus: 46, focusTouch: 54 }

/** Whatever the user does on the page keeps the picture moving. */
const INPUTS = ['pointermove', 'pointerdown', 'wheel', 'keydown', 'touchmove'] as const

interface Node {
  id: string
  name: string
  short: string
  plate: number
  guest: boolean
  /** On its way out: gone once it has shrunk. */
  leaving: boolean
  fill: number
  tone: Color
  rim: Color
  home: Vector3
  /** Now, and where it is heading. */
  pos: Vector3
  to: Vector3
  turn: Quaternion
  facesCamera: boolean
  scale: number
  scaleTo: number
  level: number
  levelTo: number
  hot: number
  hotTo: number
  /** With the slow swaying of its plate. */
  drawn: Vector3
}

/** One kind of instanced cell part, filled anew for every frame. */
class CellLayer {
  readonly mesh: InstancedMesh<BufferGeometry, Material>
  private readonly level: InstancedBufferAttribute
  private readonly hot: InstancedBufferAttribute
  private readonly fill: InstancedBufferAttribute
  private readonly colour: InstancedBufferAttribute
  private n = 0

  constructor(geometry: BufferGeometry, material: Material, capacity: number) {
    const attribute = (size: number) => new InstancedBufferAttribute(new Float32Array(capacity * size), size)
    geometry.setAttribute('aLevel', (this.level = attribute(1)))
    geometry.setAttribute('aHot', (this.hot = attribute(1)))
    geometry.setAttribute('aFill', (this.fill = attribute(1)))
    this.mesh = new InstancedMesh(geometry, material, capacity)
    this.mesh.instanceColor = this.colour = attribute(3)
    this.mesh.frustumCulled = false
  }

  begin(): void { this.n = 0 }

  add(matrix: Matrix4, node: Node, colour: Color): void {
    const i = this.n++
    this.mesh.setMatrixAt(i, matrix)
    this.level.array[i] = node.level
    this.hot.array[i] = node.hot
    this.fill.array[i] = node.fill
    colour.toArray(this.colour.array, i * 3)
  }

  end(): void {
    this.mesh.count = this.n
    this.mesh.visible = this.n > 0
    if (!this.n) return
    for (const a of [this.mesh.instanceMatrix, this.level, this.hot, this.fill, this.colour]) a.needsUpdate = true
  }

  dispose(): void {
    this.mesh.removeFromParent()
    this.mesh.geometry.dispose()
    this.mesh.dispose()
  }
}

class Hive implements HiveScene {
  readonly stats: HiveStats = { fps: 0, scale: 1, samples: 4, calls: 0, vertices: 0, width: 0, height: 0 }

  private readonly canvas: HTMLCanvasElement
  private readonly names: SceneLabels
  private readonly renderer: WebGLRenderer
  private readonly scene = new Scene()
  private readonly view: View
  private readonly fog = new Fog(NIGHT.mid, 50, 200)
  private readonly environment: WebGLRenderTarget
  private readonly sky = sky()
  private readonly clock = { value: 0 }
  private readonly picture: Picture
  private readonly resizeObserver: ResizeObserver

  private readonly rimMaterial = rimMaterial(this.clock)
  private readonly guestMaterial = guestRimMaterial(this.clock)
  private readonly lidMaterial = lidMaterial(this.clock)
  private readonly dustMaterial = pollenMaterial()
  private readonly dust: Points
  private readonly bees: Bees

  // Built with the data.
  private layers: { near: CellLayer; far: CellLayer; guest: CellLayer; lids: CellLayer } | null = null
  private places = new DataTexture(new Float32Array(TEXTURE_WIDTH * 4), TEXTURE_WIDTH, 1, RGBAFormat, FloatType)
  private readonly links = linkMaterial(this.clock, this.places)
  private linkMesh: Mesh | null = null
  /** Links of the ring that the data does not have: those to guests. */
  private ringMesh: Mesh | null = null
  private input: SceneInput | null = null
  private plates: (Plate & { turn: Quaternion; normal: Vector3; short: string | null })[] = []
  /** The selection, then GUEST_PLACES for guests. */
  private nodes: (Node | null)[] = []
  private index = new Map<string, number>()
  private routesFrom = new Map<number, Route[]>()
  private readonly world: BeeWorld

  private focusedId: string | null = null
  /** Left from before the last setData: the cells, until the guests are placed again, and the focus. */
  private former = new Map<string, Node>()
  private resume: { id: string; home: Vector3; aim: Aim } | null = null
  /** Its place. */
  private focused = -1
  private ring: { id: string; relation: string }[] = []
  private lit: string[] | null = null
  private hover = -1

  private calm = false
  private dpr = 1

  private readonly pace = new Pace()
  private quality: Quality | null = null
  private request = 0
  private last = 0
  private counted = { frames: 0, seconds: 0 }
  private touching = false
  private emit: (labels: HiveLabel[]) => void = () => {}

  private readonly matrix = new Matrix4()
  private readonly size = new Vector3()
  private readonly at = new Vector3()

  constructor(canvas: HTMLCanvasElement, names: SceneLabels) {
    this.canvas = canvas
    this.names = names
    // The picture is put together in targets of its own: the canvas needs neither depth nor smoothing.
    this.renderer = new WebGLRenderer({ canvas, antialias: false, depth: false, powerPreference: 'high-performance' })
    this.renderer.info.autoReset = false
    this.picture = new Picture(this.renderer, this.clock)

    const room = new RoomEnvironment()
    const generator = new PMREMGenerator(this.renderer)
    this.environment = generator.fromScene(room, 0.04)
    generator.dispose()
    room.dispose()
    this.scene.environment = this.environment.texture
    this.scene.environmentIntensity = 0.35
    this.scene.background = this.sky
    this.scene.fog = this.fog
    const sun = new DirectionalLight(NIGHT.sun, 1.1)
    sun.position.set(20, 40, 30)
    this.scene.add(sun)

    this.dust = new Points(pollen(900, rng('pollen')), this.dustMaterial)
    this.scene.add(this.dust)
    this.bees = new Bees(this.scene, rng('bees'))
    this.world = {
      at: i => this.nodes[i]?.pos ?? null,
      routes: [],
      from: i => this.routesFrom.get(i) ?? [],
      focus: -1,
      ring: [],
      nearness: 0,
    }

    this.view = new View(canvas)
    for (const type of INPUTS) window.addEventListener(type, this.onInput, { passive: true, capture: true })
    // Only wakes a resting picture; the size itself is compared on every drawn frame.
    this.resizeObserver = new ResizeObserver(() => this.wake())
    this.resizeObserver.observe(canvas)
  }

  /* ---- what the stage asks for ---- */

  setData(input: SceneInput): void {
    const first = !this.input
    // Newer data: what was there goes on from where it is, and so does the camera.
    this.former = new Map(this.nodes.flatMap(node => (node ? [[node.id, node] as const] : [])))
    const held = this.focusedId === null ? undefined : this.former.get(this.focusedId)
    this.resume = held && this.view.aim ? { id: held.id, home: held.home, aim: this.view.aim } : null
    this.clearData()
    this.input = input
    const { data, layout } = input
    this.plates = layout.plates.map(p => ({
      ...p,
      normal: new Vector3(...p.z),
      short: p.name === null ? null : shorten(p.name),
      turn: new Quaternion().setFromRotationMatrix(
        new Matrix4().makeBasis(new Vector3(...p.x), new Vector3(...p.y), new Vector3(...p.z))),
    }))
    this.nodes = data.cells.map((cell, i) => this.goOn(
      this.node(cell, layout.plateOf[i]!, new Vector3().fromArray(layout.home, i * 3), false), this.former.get(cell.id)))
    for (let i = 0; i < GUEST_PLACES; i++) this.nodes.push(null)
    this.index = new Map(data.cells.map((c, i) => [c.id, i]))

    const capacity = this.nodes.length
    this.layers = {
      near: new CellLayer(nearRim(), this.rimMaterial, capacity),
      far: new CellLayer(farRim(), this.rimMaterial, capacity),
      guest: new CellLayer(nearRim(), this.guestMaterial, GUEST_PLACES),
      lids: new CellLayer(lid(), this.lidMaterial, capacity),
    }
    for (const layer of Object.values(this.layers)) this.scene.add(layer.mesh)

    const rows = Math.ceil(capacity / TEXTURE_WIDTH)
    this.places = new DataTexture(
      new Float32Array(TEXTURE_WIDTH * rows * 4), TEXTURE_WIDTH, rows, RGBAFormat, FloatType)
    this.links.uniforms.uPlaces.value = this.places

    const all = this.dataLinks(data)
    this.linkMesh = this.linkMeshOf(all)
    this.world.routes = all
    for (const link of all) {
      for (const route of [link, { from: link.to, to: link.from, bend: link.bend }]) {
        const routes = this.routesFrom.get(route.from)
        if (routes) routes.push(route)
        else this.routesFrom.set(route.from, [route])
      }
    }

    this.view.setPlates(layout.plates, first)
    this.retarget()
    // All shaders at once, also those of guests, so that the first guest does not stop the picture.
    this.picture.compile(this.scene, this.view.camera)
    this.wake()
  }

  setGuests(guests: { cell: GraphCell; at: Vec3; plate: number }[]): void {
    if (!this.input) return
    const wanted = new Set(guests.map(g => g.cell.id))
    for (const node of this.nodes) if (node?.guest) node.leaving = !wanted.has(node.id)
    for (const { cell, at, plate } of guests) {
      const known = this.index.get(cell.id)
      const old = known === undefined ? null : this.nodes[known]!
      if (old && !old.guest) continue // part of the selection
      const node = this.node(cell, plate, new Vector3(...at), true)
      if (old) {
        // Its title or realm may have arrived: everything new but its present state.
        this.nodes[known!] = this.goOn(node, old)
        continue
      }
      const place = this.guestPlace()
      if (place < 0) continue
      const gone = this.nodes[place]
      if (gone) this.index.delete(gone.id)
      this.nodes[place] = this.goOn(node, this.former.get(cell.id))
      this.index.set(cell.id, place)
    }
    this.former.clear()
    this.layRing()
    this.retarget()
    this.wake()
  }

  focus(id: string | null, ring: { id: string; relation: string }[]): void {
    const place = id === null ? -1 : this.index.get(id)
    if (place === undefined || (id === null && this.focusedId === null && !this.resume)) return
    const { resume } = this
    this.resume = null
    const same = id === this.focusedId
    this.focusedId = id
    this.focused = place
    this.ring = id === null ? [] : ring
    this.hover = -1
    if (id === null) {
      this.view.aim = null
      this.view.flyHome()
    } else if (!same) {
      const node = this.nodes[place]!
      // Newer data arrived, and the cell is where it was: the camera stays, or its flight goes on.
      if (resume?.id === id && resume.home.distanceTo(node.home) < 0.01) this.view.aim = resume.aim
      else this.view.flyToCell(node.home, this.plates[node.plate]!.normal)
    }
    this.layRing()
    this.retarget()
    this.wake()
  }

  light(ids: string[] | null): void {
    this.lit = ids?.length ? ids : null
    this.retarget()
    this.wake()
  }

  setHover(id: string | null): void {
    this.hover = id === null ? -1 : this.index.get(id) ?? -1
    this.wake()
  }

  pick(x: number, y: number): string | null {
    const near = this.focused >= 0
    const radius = this.touching
      ? (near ? TAP_RADIUS.focusTouch : TAP_RADIUS.overviewTouch)
      : (near ? TAP_RADIUS.focus : TAP_RADIUS.overview)
    let best: string | null = null
    let bestScore = Infinity
    for (const node of this.nodes) {
      if (!node || node.leaving || (near && node.levelTo < 0.5)) continue
      const at = this.view.project(node.drawn)
      if (!at) continue
      const distance = Math.hypot(at.x - x, at.y - y)
      // Of two under the finger, the one in front.
      const score = distance + this.view.camera.position.distanceTo(node.drawn) * 0.35
      if (distance < radius && score < bestScore) {
        best = node.id
        bestScore = score
      }
    }
    return best
  }

  setMotion(reduced: boolean): void {
    this.calm = this.view.calm = reduced
    this.bees.visible = !reduced
    this.links.uniforms.uPulse.value = reduced ? 0 : 1
    this.wake()
  }

  setInset(right: number, bottom: number): void {
    const { ringWidth } = this.view
    this.view.setInset(right, bottom)
    if (ringWidth !== this.view.ringWidth) {
      this.layRing()
      this.retarget()
    }
    this.wake()
  }

  zoom(factor: number): void {
    this.view.zoomBy(factor)
    this.wake()
  }

  home(): void {
    this.view.flyHome()
    this.wake()
  }

  onLabels(callback: (labels: HiveLabel[]) => void): void {
    this.emit = callback
  }

  start(): void {
    if (this.request) return
    this.last = 0
    this.wake()
    this.request = requestAnimationFrame(this.frame)
  }

  stop(): void {
    cancelAnimationFrame(this.request)
    this.request = 0
  }

  step(seconds: number): void {
    if (!this.fit()) return
    for (let left = seconds; left > 1e-6; left -= 1 / 30) this.advance(Math.min(left, 1 / 30))
    this.draw()
  }

  dispose(): void {
    this.stop()
    for (const type of INPUTS) window.removeEventListener(type, this.onInput, { capture: true })
    this.resizeObserver.disconnect()
    this.view.dispose()
    this.emit = () => {}
    this.clearData()
    this.places.dispose()
    this.bees.dispose()
    this.dust.geometry.dispose()
    this.dustMaterial.map?.dispose()
    for (const m of [this.dustMaterial, this.rimMaterial, this.guestMaterial, this.lidMaterial, this.links.material]) m.dispose()
    this.sky.dispose()
    this.environment.dispose()
    this.picture.dispose()
    this.renderer.dispose()
    // Gives the memory back now instead of whenever the canvas is collected.
    if (!this.renderer.getContext().isContextLost()) this.renderer.forceContextLoss()
  }

  /* ---- cells and links ---- */

  private node(cell: GraphCell, plate: number, home: Vector3, guest: boolean): Node {
    const { tones, toneOf } = this.input!
    const tone = new Color(tones[toneOf(cell.realm)])
    const name = cell.title || cell.topic ? titleOrName(cell) : ''
    return {
      id: cell.id,
      name: shorten(name, 44),
      short: shorten(name),
      plate,
      guest,
      leaving: false,
      fill: 0.2 + ((MathUtils.clamp(cell.importance ?? 2, 1, 5) - 1) / 4) * 0.75,
      tone,
      rim: tone.clone().lerp(new Color(NIGHT.rim), 0.7),
      home,
      pos: home.clone(),
      to: home.clone(),
      drawn: home.clone(),
      turn: this.plates[plate]!.turn.clone(),
      facesCamera: false,
      scale: guest ? 0 : 1,
      scaleTo: 1,
      level: guest ? 0 : 0.82,
      levelTo: 0.82,
      hot: 0,
      hotTo: 0,
    }
  }

  /** The node in the present state of the one it replaces. */
  private goOn(node: Node, old: Node | undefined): Node {
    if (!old) return node
    const { pos, drawn, turn, scale, level, hot } = old
    return { ...node, pos, drawn, turn, scale, level, hot }
  }

  /** A free place for a guest, or that of one on its way out; -1 if there is none. */
  private guestPlace(): number {
    const first = this.nodes.length - GUEST_PLACES
    const free = this.nodes.indexOf(null, first)
    return free >= 0 ? free : this.nodes.findIndex(n => n?.guest && n.leaving)
  }

  /** One line per pair of cells; a contradiction among several relations wins. */
  private dataLinks(data: GraphData): Ribbon[] {
    const random = rng('links')
    const pairs = new Map<string, Ribbon>()
    for (const [a, b, relation] of data.tunnels) {
      if (a === b) continue
      const key = a < b ? `${a}-${b}` : `${b}-${a}`
      const known = pairs.get(key)
      if (known) known.red ||= relation === 'contradicts'
      else pairs.set(key, this.ribbon(a, b, relation, random()))
    }
    return [...pairs.values()]
  }

  private ribbon(from: number, to: number, relation: string, seed: number): Ribbon {
    const a = this.nodes[from]!
    const b = this.nodes[to]!
    const across = a.plate !== b.plate
    // Away from the plate, or from plate to plate through the middle of the hive.
    const bend = across
      ? a.home.clone().add(b.home).multiplyScalar(-0.5).normalize().multiplyScalar(0.22)
      : this.plates[a.plate]!.normal.clone().multiplyScalar(0.55)
    return { from, to, bend, across, red: relation === 'contradicts', seed }
  }

  private linkMeshOf(links: Ribbon[]): Mesh | null {
    if (!links.length) return null
    const mesh = new Mesh(ribbons(links), this.links.material)
    mesh.frustumCulled = false
    this.scene.add(mesh)
    return mesh
  }

  private drop(mesh: Mesh | null): null {
    mesh?.removeFromParent()
    mesh?.geometry.dispose()
    return null
  }

  private clearData(): void {
    for (const layer of Object.values(this.layers ?? {})) layer.dispose()
    this.layers = null
    this.linkMesh = this.drop(this.linkMesh)
    this.ringMesh = this.drop(this.ringMesh)
    this.places.dispose()
    this.nodes = []
    this.index.clear()
    this.routesFrom.clear()
    this.world.routes = this.world.ring = []
    this.focusedId = null
    this.focused = this.hover = -1
    this.view.aim = null
    this.ring = []
  }

  /* ---- focus ---- */

  /** Puts the focused cell and its ring in front of their plates. */
  private layRing(): void {
    this.ringMesh = this.drop(this.ringMesh)
    this.world.ring = []
    for (const node of this.nodes) {
      if (!node) continue
      node.to.copy(node.home)
      node.facesCamera = false
    }
    const focus = this.nodes[this.focused]
    if (!focus || !this.view.aim) return
    const { centre, towards, right, up } = this.view.aim
    focus.to.copy(centre)
    focus.facesCamera = true

    const ring = this.ring.flatMap(r => {
      const place = this.index.get(r.id)
      return place === undefined ? [] : [{ place, relation: r.relation }]
    })
    const width = this.view.ringWidth
    const known = new Map(this.world.from(this.focused).map(r => [r.to, r]))
    const extra: Ribbon[] = []
    ringOffsets(ring.length).forEach((offset, k) => {
      const { place, relation } = ring[k]!
      const node = this.nodes[place]!
      node.to.copy(centre).addScaledVector(right, offset.x * width).addScaledVector(up, offset.y).addScaledVector(towards, offset.z)
      node.facesCamera = true
      if (!known.has(place)) extra.push(this.ribbon(this.focused, place, relation, (k * 0.37) % 1))
    })
    this.ringMesh = this.linkMeshOf(extra)
    this.world.ring = [...ring.flatMap(r => known.get(r.place) ?? []), ...extra]
  }

  /** Brightness and size every cell is heading for. */
  private retarget(): void {
    const focus = this.focused >= 0
    const lit = new Set(this.lit)
    this.nodes.forEach((node, i) => {
      if (!node) return
      if (node.leaving) {
        node.levelTo = node.scaleTo = node.hotTo = 0
        return
      }
      const middle = i === this.focused
      const inRing = focus && node.facesCamera && !middle
      const hit = !focus && lit.has(node.id)
      node.levelTo = focus ? (middle || inRing ? 1 : 0.1) : lit.size ? (hit ? 1 : 0.1) : 0.82
      node.hotTo = middle ? 0.22 : hit ? 0.5 : 0
      node.scaleTo = middle ? 1.75 : inRing ? 1.15 : hit ? 1.35 : 1
    })
  }

  /* ---- size ---- */

  /**
   * Follows the real size of the canvas. Read once per drawn frame, before anything is written to
   * the page, because iPadOS can report the old size in the resize event. False without a size.
   */
  private fit(): boolean {
    const width = this.canvas.clientWidth
    const height = this.canvas.clientHeight
    if (!width || !height) return false
    const dpr = window.devicePixelRatio || 1
    if (width === this.view.width && height === this.view.height && dpr === this.dpr) return true
    const { ringWidth } = this.view
    this.view.resize(width, height)
    if (this.quality && dpr === this.dpr) this.quality.resize(width, height)
    else this.quality = new Quality(dpr, width, height)
    this.dpr = dpr
    this.resizeBuffers()
    if (ringWidth !== this.view.ringWidth) {
      this.layRing()
      this.retarget()
    }
    return true
  }

  /** Setting the size of a canvas clears it: only when it changes, and always before drawing. */
  private resizeBuffers(): void {
    const { scale, samples } = this.quality!
    const { stats, view } = this
    if (scale !== stats.scale || Math.floor(view.width * scale) !== stats.width || Math.floor(view.height * scale) !== stats.height) {
      this.renderer.setDrawingBufferSize(view.width, view.height, scale)
    }
    const { width, height } = this.canvas
    this.picture.resize(width, height, samples)
    Object.assign(stats, { scale, samples, width, height })
  }

  /* ---- frames ---- */

  private readonly onInput = (e: Event): void => {
    if ('pointerType' in e) this.touching = e.pointerType !== 'mouse'
    this.wake()
  }

  private wake(): void {
    this.pace.touch(performance.now())
  }

  private readonly frame = (now: number): void => {
    this.request = requestAnimationFrame(this.frame)
    if (!this.pace.draw(now) || !this.fit()) return
    const seconds = this.last ? (now - this.last) / 1000 : 1 / 60
    this.last = now
    if (this.pace.full && this.quality!.frame(seconds, now)) this.resizeBuffers()
    this.advance(Math.min(Math.max(seconds, 0), 0.05))
    this.draw()
    this.count(seconds)
  }

  private count(seconds: number): void {
    if (seconds >= 0.5) return // a pause, not a frame
    this.counted.frames++
    this.counted.seconds += seconds
    if (this.counted.seconds < 1) return
    this.stats.fps = Math.round(this.counted.frames / this.counted.seconds)
    this.counted = { frames: 0, seconds: 0 }
  }

  private draw(): void {
    if (!this.input) return
    const { info } = this.renderer
    info.reset()
    this.picture.draw(this.scene, this.view.camera)
    this.stats.calls = info.render.calls
    this.stats.vertices = info.render.triangles * 3 + info.render.points
    this.emit(this.labels())
  }

  private advance(dt: number): void {
    if (!this.input) return
    if (!this.calm) this.clock.value += dt
    const k = this.calm ? 1 : 1 - Math.exp(-dt * 3.2)
    this.view.move(dt, k, this.hover < 0)
    if (this.view.flying) this.wake()
    this.moveCells(k)

    const { uniforms } = this.links
    const { distance } = this.view
    uniforms.uNear.value = this.fog.near = distance * 0.8
    uniforms.uFar.value = this.fog.far = distance * 2.1 + 22
    const focus = this.focused >= 0
    uniforms.uNearness.value += ((focus ? 1 : 0) - uniforms.uNearness.value) * k
    // Kept while the links of the last focused cell fade.
    if (focus) uniforms.uFocus.value = this.focused
    uniforms.uPixel.value = 1 / (2 * this.view.lens)
    this.world.focus = this.focused
    this.world.nearness = uniforms.uNearness.value
    if (!this.calm) this.bees.update(dt, this.clock.value, this.world)
    this.dust.rotation.y = this.clock.value * 0.012
  }

  private moveCells(k: number): void {
    const { near, far, guest, lids } = this.layers!
    for (const layer of [near, far, guest, lids]) layer.begin()
    const { view } = this
    const { camera } = view
    const nearDistance = view.lens / NEAR_PX
    // While a cell has the focus, nothing that is dimmed may stand between it and the camera.
    // Not further than that, or whole realms would vanish when the user zooms out.
    const clear = view.aim ? Math.min(view.distance, view.focusDistance) * 0.8 : 0
    const places = this.places.image.data as Float32Array
    this.nodes.forEach((node, i) => {
      if (!node) return
      node.pos.lerp(node.to, k)
      node.turn.slerp(node.facesCamera ? camera.quaternion : this.plates[node.plate]!.turn, k)
      const inTheWay = !node.facesCamera && node.pos.distanceTo(camera.position) < clear
      node.scale += ((inTheWay ? 0 : node.scaleTo) - node.scale) * k
      node.level += (node.levelTo - node.level) * k
      node.hot += (node.hotTo + (i === this.hover ? 0.5 : 0) - node.hot) * Math.min(1, k * 1.6)
      if (node.leaving && node.scale < 0.03) {
        this.nodes[i] = null
        this.index.delete(node.id)
        return
      }
      node.drawn.copy(node.pos)
      node.drawn.y += Math.sin(this.clock.value * 0.5 + node.plate * 1.9) * 0.35
      this.matrix.compose(node.drawn, node.turn, this.size.setScalar(node.scale))
      lids.add(this.matrix, node, node.tone)
      const large = node.drawn.distanceTo(camera.position) < nearDistance * node.scale
      const rim = node.guest ? guest : large ? near : far
      rim.add(this.matrix, node, node.rim)
      node.drawn.toArray(places, i * 4)
      places[i * 4 + 3] = node.level
    })
    for (const layer of [near, far, guest, lids]) layer.end()
    this.places.needsUpdate = true
  }

  /* ---- labels ---- */

  private labels(): HiveLabel[] {
    const { view } = this
    const out: HiveLabel[] = []
    const cell = (place: number | undefined, kind: 'main' | 'near') => {
      const node = place === undefined ? null : this.nodes[place]
      if (!node?.name || node.leaving) return
      const at = view.project(node.drawn)
      if (!at) return
      const below = ((node.scale * view.lens) / view.camera.position.distanceTo(node.drawn)) * 1.02 + 6
      out.push({ id: node.id, text: kind === 'main' ? node.name : node.short, kind, x: at.x, y: at.y + below })
    }
    if (this.focused >= 0) {
      cell(this.focused, 'main')
      for (const r of this.ring) cell(this.index.get(r.id), 'near')
      return out
    }
    if (this.hover >= 0) cell(this.hover, 'main')
    if (this.lit) {
      for (const id of this.lit.slice(0, HIT_LABELS)) if (this.index.get(id) !== this.hover) cell(this.index.get(id), 'near')
      return out
    }
    this.plates.forEach((plate, i) => {
      const at = view.project(this.at.set(...plate.label))
      if (!at) return
      const { shownOf, others, noRealm } = this.names
      const label: HiveLabel = {
        id: `plate-${i}`, kind: 'realm', x: at.x, y: at.y - 20,
        text: plate.others ? others : plate.short ?? noRealm,
      }
      if (plate.total > plate.shown) label.sub = shownOf(plate.shown, plate.total)
      out.push(label)
    })
    return out
  }
}

/** Throws when WebGL 2 is missing. */
export function createHiveScene(canvas: HTMLCanvasElement, labels: SceneLabels): HiveScene {
  return new Hive(canvas, labels)
}
