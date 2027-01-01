/** The bees that travel along the links. */
import { BufferGeometry, InstancedMesh, type Material, Object3D, type Scene, Vector3 } from 'three'
import { beeBody, beeWing } from './geometry'
import { beeBodyMaterial, beeWingMaterial } from './shaders'

const COUNT = 18
/** So many come to the focused cell and fly between it and its ring. */
const VISITORS = 7
const SPEED = 5.5
const HEIGHT = 0.9

export interface Route { from: number; to: number; bend: Vector3 }

/** What the bees need to know about the scene; cells are named by their place. */
export interface BeeWorld {
  at(cell: number): Vector3 | null
  /** All links, each in one direction. */
  routes: readonly Route[]
  /** The links that start at a cell. */
  from(cell: number): readonly Route[]
  focus: number
  /** From the focused cell to those of its ring. */
  ring: readonly Route[]
  /** 0 to 1: how far the links of the focused cell are pulled straight. */
  nearness: number
}

interface Bee { route: Route | null; t: number; phase: number }

const back = (r: Route): Route => ({ from: r.to, to: r.from, bend: r.bend })

export class Bees {
  private readonly body: InstancedMesh<BufferGeometry, Material>
  private readonly wings: InstancedMesh<BufferGeometry, Material>
  private readonly bees: Bee[]
  private readonly random: () => number
  // One posed figure that every bee borrows for its matrices.
  private readonly figure = new Object3D()
  private readonly wing = [-1, 1].map(side => {
    const w = new Object3D()
    w.position.set(side * 0.05, 0.12, 0.07)
    w.scale.x = side
    return w
  })
  private readonly here = new Vector3()
  private readonly ahead = new Vector3()
  private readonly bow = new Vector3()

  constructor(scene: Scene, random: () => number) {
    this.random = random
    this.body = new InstancedMesh(beeBody(), beeBodyMaterial(), COUNT)
    this.wings = new InstancedMesh(beeWing(), beeWingMaterial(), COUNT * 2)
    this.body.frustumCulled = this.wings.frustumCulled = false
    this.figure.add(...this.wing)
    this.bees = Array.from({ length: COUNT }, () => ({ route: null, t: random(), phase: random() * 9 }))
    scene.add(this.body, this.wings)
  }

  set visible(on: boolean) {
    this.body.visible = this.wings.visible = on
  }

  update(dt: number, time: number, world: BeeWorld): void {
    let n = 0
    this.bees.forEach((bee, i) => {
      let ends = this.ends(bee, world)
      if (ends) {
        bee.t += (dt * SPEED) / Math.max(3, ends[0].distanceTo(ends[1]))
        if (bee.t >= 1) {
          bee.t = 0
          bee.route = this.next(bee.route!.to, i, world)
          ends = this.ends(bee, world)
        }
      }
      if (!ends) {
        // At the start, or the cell it was flying to is gone.
        bee.route = this.pick(world.routes)
        ends = this.ends(bee, world)
        if (!ends) return
      }
      this.pose(bee, ends, time, world)
      this.body.setMatrixAt(n, this.figure.matrixWorld)
      this.wing.forEach((w, side) => this.wings.setMatrixAt(n * 2 + side, w.matrixWorld))
      n++
    })
    this.body.count = n
    this.wings.count = n * 2
    this.body.instanceMatrix.needsUpdate = this.wings.instanceMatrix.needsUpdate = true
  }

  dispose(): void {
    for (const mesh of [this.body, this.wings]) {
      mesh.removeFromParent()
      mesh.geometry.dispose()
      mesh.material.dispose()
      mesh.dispose()
    }
  }

  private pick(routes: readonly Route[]): Route | null {
    return routes[Math.floor(this.random() * routes.length)] ?? null
  }

  private ends(bee: Bee, world: BeeWorld): [Vector3, Vector3] | null {
    if (!bee.route) return null
    const a = world.at(bee.route.from)
    const b = world.at(bee.route.to)
    return a && b ? [a, b] : null
  }

  private next(cell: number, i: number, world: BeeWorld): Route | null {
    const visit = i < VISITORS && world.focus >= 0 && cell !== world.focus ? this.pick(world.ring) : null
    return visit ? back(visit) : this.pick(world.from(cell))
  }

  private pose(bee: Bee, [a, b]: [Vector3, Vector3], time: number, world: BeeWorld): void {
    const { from, to, bend } = bee.route!
    const straight = from === world.focus || to === world.focus ? 1 - 0.75 * world.nearness : 1
    this.bow.copy(a).add(b).multiplyScalar(0.5).addScaledVector(bend, a.distanceTo(b) * straight)
    // Slower at both ends.
    const t = bee.t
    const eased = t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2
    const u = eased * 0.6 + t * 0.4
    const hover = HEIGHT + Math.sin(time * 5 + bee.phase) * 0.16
    this.along(a, b, u, this.here).y += hover
    this.along(a, b, Math.min(1, u + 0.03), this.ahead).y += hover

    const f = this.figure
    f.position.copy(this.here)
    if (this.here.distanceToSquared(this.ahead) > 1e-5) f.lookAt(this.ahead)
    f.scale.setScalar(world.focus >= 0 ? 0.95 : 1.35)
    const beat = Math.sin(time * 70 + bee.phase) * 0.55
    this.wing[0]!.rotation.z = -0.3 - beat
    this.wing[1]!.rotation.z = 0.3 + beat
    f.updateMatrixWorld(true)
  }

  /** The same curve as the link's in the vertex shader. */
  private along(a: Vector3, b: Vector3, t: number, out: Vector3): Vector3 {
    const s = 1 - t
    return out.set(0, 0, 0).addScaledVector(a, s * s).addScaledVector(this.bow, 2 * s * t).addScaledVector(b, t * t)
  }
}
