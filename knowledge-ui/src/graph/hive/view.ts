/** The camera of the 3D hive: where it stands, how it flies, and how it follows the canvas. */
import { MathUtils, PerspectiveCamera, Vector3 } from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import type { Plate } from './layout'
import { RING_TALL_X } from './ring'

const FOV = 42
const TAN = Math.tan((FOV * Math.PI) / 360)
/** Camera place for the 17 plates of the reference picture, whose half width is WIDE. */
const OVERVIEW = new Vector3(14, 34, 124)
const WIDE = 72
/** Half of what has to be visible around a focused cell: the widest ring, and a cell beside it. */
const RING_X = 8.96
const RING_MARGIN = 1.04
const RING_Y = 8.06
/** The focused cell floats this far in front of its plate. */
const IN_FRONT = 7
const HOME_SECONDS = 2.8
const FOCUS_SECONDS = 2.4
const ZOOM_SECONDS = 0.45
/** Turns per minute, in the overview and at a cell. */
const TURN = { overview: 0.45, focus: 0.12 }

const ease = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2)
const UP = new Vector3(0, 1, 0)

/** Point of view on a focused cell, kept while its ring changes. */
export interface Aim { centre: Vector3; towards: Vector3; right: Vector3; up: Vector3 }

interface Flight { from: Vector3; to: Vector3; targetFrom: Vector3; targetTo: Vector3; t: number; seconds: number; lift: number }

/** How far the overview has to be for these plates, as a share of the reference picture's distance. */
function overviewScale(plates: Plate[]): number {
  const size = (p: Plate) => Math.sqrt(p.cells.length)
  const wide = plates.map(p => (Math.abs(p.centre[0]) + size(p) + 2) / WIDE)
  // The plates around the middle fit in height; those further out may leave the picture, as in the reference.
  const towards = OVERVIEW.clone().normalize()
  const up = UP.clone().addScaledVector(towards, -towards.y).normalize()
  const high = plates.slice(0, 7).map(p => {
    const centre = new Vector3(...p.centre)
    const reach = Math.abs(centre.dot(up)) + size(p) * 0.9
    return (centre.dot(towards) + reach / (0.95 * TAN)) / OVERVIEW.length()
  })
  return MathUtils.clamp(Math.max(...wide, ...high), 0.35, 1.5)
}

export class View {
  readonly camera = new PerspectiveCamera(FOV, 1, 0.5, 600)
  /** Set while a cell has the focus. */
  aim: Aim | null = null
  /** Jumps instead of flying, no turning. */
  calm = false
  width = 0
  height = 0

  private readonly controls: OrbitControls
  private flight: Flight | null = null
  private overviewScale = 1
  /** CSS px that the panel of the page covers. */
  private inset = { right: 0, bottom: 0 }
  /** Shift of the picture's middle in CSS px, on its way to the middle of the free part. */
  private readonly shift = { x: 0, y: 0 }
  private readonly seen = new Vector3()

  constructor(canvas: HTMLCanvasElement) {
    this.controls = new OrbitControls(this.camera, canvas)
    this.controls.enableDamping = true
    this.controls.dampingFactor = 0.06
    this.controls.enablePan = false
    this.controls.minDistance = 9
  }

  dispose(): void {
    this.controls.dispose()
  }

  get flying(): boolean {
    return this.flight !== null
  }

  /** Between the camera and what it looks at. */
  get distance(): number {
    return this.camera.position.distanceTo(this.controls.target)
  }

  /** Screen pixels of one world unit at distance 1. */
  get lens(): number {
    return (this.height * this.camera.zoom) / (2 * TAN)
  }

  /** Share of its full width the ring has: the narrower the free part, the narrower the ring. */
  get ringWidth(): number {
    return MathUtils.clamp((this.aspect * RING_Y) / (RING_X + RING_MARGIN), RING_TALL_X, 1)
  }

  /** Far enough to see the whole ring beside or above the panel. */
  get focusDistance(): number {
    return (Math.max(RING_Y, (RING_X * this.ringWidth + RING_MARGIN) / this.aspect) / TAN) * (this.height / this.free.height || 1)
  }

  setPlates(plates: Plate[], first: boolean): void {
    this.overviewScale = overviewScale(plates)
    this.controls.maxDistance = OVERVIEW.length() * this.overviewScale * 2.4
    if (first) this.camera.position.copy(this.overview())
  }

  /** Flies to a cell: half from the front of its plate, half from where the camera is now. */
  flyToCell(home: Vector3, normal: Vector3): void {
    const towards = normal.clone().multiplyScalar(0.75).add(this.camera.position.clone().sub(home).normalize()).normalize()
    towards.y = Math.min(towards.y, 0.55)
    towards.normalize()
    const right = UP.clone().cross(towards).normalize()
    this.aim = { centre: home.clone().addScaledVector(normal, IN_FRONT), towards, right, up: towards.clone().cross(right) }
    this.flyTo(this.aimed(), this.aim.centre.clone(), FOCUS_SECONDS)
  }

  flyHome(): void {
    this.flyTo(this.overview(), new Vector3(), HOME_SECONDS)
  }

  zoomBy(factor: number): void {
    const target = (this.flight?.targetTo ?? this.controls.target).clone()
    const offset = (this.flight?.to ?? this.camera.position).clone().sub(target)
    const { minDistance, maxDistance } = this.controls
    offset.setLength(MathUtils.clamp(offset.length() / factor, minDistance, maxDistance))
    this.flyTo(offset.add(target), target, ZOOM_SECONDS, 0)
  }

  /** Shows the same view in the new shape: closer or further, as the user has turned it. */
  resize(width: number, height: number): void {
    const before = this.width ? { width: this.width, height: this.height, distance: this.restDistance() } : null
    this.width = width
    this.height = height
    this.camera.aspect = width / height
    if (!before) {
      if (this.flight) this.flight.to.copy(this.aim ? this.aimed() : this.overview())
      else this.camera.position.copy(this.overview())
      return
    }
    const ratio = this.restDistance() / before.distance
    const scaleFrom = (at: Vector3, target: Vector3) => at.sub(target).multiplyScalar(ratio).add(target)
    if (this.flight) scaleFrom(this.flight.to, this.flight.targetTo)
    else scaleFrom(this.camera.position, this.controls.target)
    // A panel that opens beside the canvas must not make the picture jump: start from where it was.
    if (this.calm) return
    this.shift.x += (width - before.width) / 2
    this.shift.y += (height - before.height) / 2
    this.camera.zoom *= (before.height / height) * (this.flight ? 1 : ratio)
  }

  setInset(right: number, bottom: number): void {
    const before = this.restDistance()
    this.inset = { right, bottom }
    const ratio = this.restDistance() / before
    if (this.flight) this.flight.to.sub(this.flight.targetTo).multiplyScalar(ratio).add(this.flight.targetTo)
    else if (this.aim) {
      this.camera.position.sub(this.controls.target).multiplyScalar(ratio).add(this.controls.target)
      if (!this.calm) this.camera.zoom *= ratio
    }
    // The overview stays as it is: when a panel opens there, a flight follows anyway.
  }

  /** One step in time; `k` is the share by which everything nears its goal. */
  move(dt: number, k: number, turning: boolean): void {
    if (this.flight) this.fly(this.flight, dt)
    else {
      this.controls.autoRotate = turning && !this.calm
      this.controls.autoRotateSpeed = this.aim ? TURN.focus : TURN.overview
      this.controls.update(dt)
    }
    this.shift.x += (this.inset.right / 2 - this.shift.x) * k
    this.shift.y += (this.inset.bottom / 2 - this.shift.y) * k
    this.camera.zoom += (1 - this.camera.zoom) * k
    this.camera.setViewOffset(this.width, this.height, this.shift.x, this.shift.y, this.width, this.height)
    this.camera.updateMatrixWorld()
  }

  /** Where a point is on the canvas in CSS px; null behind the camera. */
  project(at: Vector3): { x: number; y: number } | null {
    const p = this.seen.copy(at).project(this.camera)
    return p.z > 1 ? null : { x: ((p.x + 1) / 2) * this.width, y: ((1 - p.y) / 2) * this.height }
  }

  /** Size of the part that nothing covers. */
  private get free() {
    return {
      width: Math.max(1, this.width - this.inset.right),
      height: Math.max(1, this.height - this.inset.bottom),
    }
  }

  /** Of the free part. */
  private get aspect(): number {
    return this.height ? this.free.width / this.free.height : 1
  }

  private overview(): Vector3 {
    return OVERVIEW.clone().multiplyScalar(this.overviewScale * MathUtils.clamp(1.02 / this.aspect, 1, 2.2))
  }

  private aimed(): Vector3 {
    return this.aim!.centre.clone().addScaledVector(this.aim!.towards, this.focusDistance)
  }

  /** Distance in the present state, before the user changes it. */
  private restDistance(): number {
    return this.aim ? this.focusDistance : this.overview().length()
  }

  private flyTo(to: Vector3, target: Vector3, seconds: number, lift = 12): void {
    const from = this.camera.position.clone()
    this.flight = {
      from, to, targetFrom: this.controls.target.clone(), targetTo: target, t: 0, seconds,
      lift: Math.min(lift, from.distanceTo(to) * 0.16),
    }
    this.controls.enabled = false
  }

  private fly(f: Flight, dt: number): void {
    f.t = this.calm ? 1 : Math.min(1, f.t + dt / f.seconds)
    const t = ease(f.t)
    this.camera.position.lerpVectors(f.from, f.to, t)
    this.camera.position.y += Math.sin(Math.PI * t) * f.lift
    this.controls.target.lerpVectors(f.targetFrom, f.targetTo, t)
    this.camera.lookAt(this.controls.target)
    if (f.t < 1) return
    this.flight = null
    this.controls.enabled = true
  }
}
