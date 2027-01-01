/**
 * Places every realm on a slightly curved honeycomb plate. Computed, not simulated:
 * the same data gives the same picture on every visit.
 */
import type { GraphData, GraphRealm } from '../../api/types'
import { rng } from './rng'

export type Vec3 = [number, number, number]

export interface Plate {
  name: string | null
  /** The shared plate of all realms that got none of their own. */
  others: boolean
  total: number
  shown: number
  centre: Vec3
  /** Axes of the plate: right, up and the normal towards the front. */
  x: Vec3
  y: Vec3
  z: Vec3
  /** Where the name goes, above the plate. */
  label: Vec3
  cells: number[]
}

export interface HiveLayout {
  plates: Plate[]
  /** xyz per cell index */
  home: Float32Array
  plateOf: Int16Array
}

export const MAX_PLATES = 24

const SPACING = 1.06
const PITCH = SPACING * Math.sqrt(3)
const CURVE = 0.018
const NEAR_PLATES = 6
const FAR_PLATES = 10
/** Half the width of a cell, around the outermost cell centre. */
const CELL_MARGIN = 0.86

const add = (a: Vec3, b: Vec3, s = 1): Vec3 => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s]
const unit = (a: Vec3): Vec3 => {
  const l = Math.hypot(...a)
  return [a[0] / l, a[1] / l, a[2] / l]
}
const cross = (a: Vec3, b: Vec3): Vec3 =>
  [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]

interface Spot { x: number; y: number; ring: number }

/** The first `count` places of a hexagonal lattice, ring by ring from the centre, shuffled within a ring. */
function spots(count: number, random: () => number): Spot[] {
  const out: Spot[] = []
  for (let ring = 0; out.length < count; ring++) {
    const found: (Spot & { key: number })[] = []
    for (let q = -ring; q <= ring; q++) {
      for (let s = -ring; s <= ring; s++) {
        if (Math.max(Math.abs(q), Math.abs(s), Math.abs(q + s)) !== ring) continue
        found.push({ x: PITCH * (q + s / 2), y: SPACING * 1.5 * s, ring, key: random() })
      }
    }
    out.push(...found.sort((a, b) => a.key - b.key))
  }
  return out.slice(0, count)
}

const seedOf = (name: string | null, others: boolean) => (others ? 'others' : name === null ? 'no-realm' : `realm:${name}`)

function onPlate(plate: Pick<Plate, 'centre' | 'x' | 'y' | 'z'>, spot: Spot, jitter = 0): Vec3 {
  const depth = -(spot.x * spot.x + spot.y * spot.y) * CURVE + jitter
  return add(add(add(plate.centre, plate.x, spot.x), plate.y, spot.y), plate.z, depth)
}

/** Radius of a sphere around the plate centre that holds all its cells. */
function reach(count: number): number {
  let ring = 0
  while (1 + 3 * ring * (ring + 1) < count) ring++
  const r = ring * PITCH
  return Math.hypot(r, r * r * CURVE) + CELL_MARGIN
}

/** Plate places of the prototype: one in the middle, six near, the rest far; a third shell beyond its 17. */
function place(index: number): Vec3 {
  if (index === 0) return [0, 0, 0]
  if (index <= NEAR_PLATES) {
    const a = ((index - 1) / NEAR_PLATES) * Math.PI * 2
    return [Math.cos(a) * 44, -Math.sin(a) * 21, Math.sin(a) * 32]
  }
  const first = 1 + NEAR_PLATES
  const side = index % 2 ? 9 : -9
  if (index < first + FAR_PLATES) {
    const a = ((index - first) / FAR_PLATES) * Math.PI * 2 + 0.02
    return [Math.cos(a) * 66, -Math.sin(a) * 26 + side, Math.sin(a) * 50]
  }
  const rest = MAX_PLATES - first - FAR_PLATES
  const a = ((index - first - FAR_PLATES) / rest) * Math.PI * 2 + 0.3
  return [Math.cos(a) * 92, -Math.sin(a) * 40 + side, Math.sin(a) * 70]
}

/** Biggest realm first, ties by name, cells without a realm last among equals. */
function bySize(a: GraphRealm, b: GraphRealm): number {
  if (a.cell_count !== b.cell_count) return b.cell_count - a.cell_count
  if (a.name === null || b.name === null) return a.name === null ? 1 : -1
  return a.name < b.name ? -1 : a.name > b.name ? 1 : 0
}

export function layoutHive(data: GraphData): HiveLayout {
  const realms = [...data.realms].sort(bySize)
  const own = realms.length > MAX_PLATES ? MAX_PLATES - 1 : realms.length
  const heads = realms.slice(0, own).map(r => ({ name: r.name, others: false, total: r.cell_count }))
  if (own < realms.length) {
    heads.push({ name: null, others: true, total: realms.slice(own).reduce((sum, r) => sum + r.cell_count, 0) })
  }

  if (!heads.length && data.cells.length) heads.push({ name: null, others: false, total: data.cells.length })

  const plateByName = new Map(realms.map((r, i) => [r.name, Math.min(i, own)]))
  const members: number[][] = heads.map(() => [])
  const plateOf = new Int16Array(data.cells.length)
  data.cells.forEach((cell, i) => {
    const p = plateByName.get(cell.realm) ?? heads.length - 1
    plateOf[i] = p
    members[p]!.push(i)
  })

  const home = new Float32Array(data.cells.length * 3)
  const placed: { centre: Vec3; radius: number }[] = []
  const plates = heads.map((head, index): Plate => {
    const cells = members[index]!
    const radius = reach(cells.length)
    let centre = place(index)
    const z = index === 0 ? unit([0.1, 0.12, 1]) : unit(add(unit(centre), [0, 0.3, 0.55]))
    // Big plates move outwards until they touch no earlier one.
    const touches = () => placed.some(o => Math.hypot(...add(centre, o.centre, -1)) < radius + o.radius)
    while (index > 0 && touches()) centre = [centre[0] * 1.05, centre[1] * 1.05, centre[2] * 1.05]
    placed.push({ centre, radius })

    const x = unit(cross([0, 1, 0], z))
    const y = cross(z, x)
    const label = add(centre, y, Math.sqrt(cells.length) * 1.02 + 2.4)
    const plate = { ...head, shown: cells.length, centre, x, y, z, label, cells }

    const seed = seedOf(head.name, head.others)
    const jitter = rng(`${seed}/depth`)
    spots(cells.length, rng(seed)).forEach((spot, n) => {
      home.set(onPlate(plate, spot, (jitter() - 0.5) * 0.4), cells[n]! * 3)
    })
    return plate
  })

  return { plates, home, plateOf }
}

/** The n-th free place after the cells of a plate, for cells docked from outside the selection. */
export function guestSpot(layout: HiveLayout, plate: number, n: number): Vec3 {
  const p = layout.plates[plate]!
  const taken = p.cells.length
  return onPlate(p, spots(taken + n + 1, rng(seedOf(p.name, p.others)))[taken + n]!)
}
