import type { Point } from './layout'

/**
 * Places honeycombs inside a honeycomb. All of them stand on a corner, and a comb is measured by
 * its apothem, the distance from the middle to a side.
 */
export interface PlacedComb extends Point { apothem: number }

/** How far a comb around the origin reaches when its edge runs through this point. */
export function combNorm(x: number, y: number): number {
  return Math.max(Math.abs(x), Math.abs(x) / 2 + Math.abs(y) * Math.sqrt(3) / 2)
}

/** Points of a hexagonal grid with the given pitch, moved by `shift` pitches, that fit `within`. */
function grid(pitch: number, within: number, shift: Point = { x: 0, y: 0 }): Point[] {
  const out: Point[] = []
  const rowHeight = pitch * Math.sqrt(3) / 2
  const rows = Math.ceil(within * 1.155 / rowHeight) + 1, cols = Math.ceil(within / pitch) + 1
  for (let row = -rows; row <= rows; row++) for (let col = -cols; col <= cols; col++) {
    const p = { x: (col + (row % 2 ? 0.5 : 0) + shift.x) * pitch, y: row * rowHeight + shift.y * pitch }
    if (combNorm(p.x, p.y) <= within + 1e-9) out.push(p)
  }
  return out
}

const packed = new Map<string, PlacedComb[]>()
const SPOTS = grid(1 / 12, 1)

/** The biggest combs with an area according to `counts` that fit side by side into a comb of apothem 1. */
function packUnit(counts: readonly number[]): PlacedComb[] {
  const key = counts.join()
  const known = packed.get(key)
  if (known) return known
  // A small group keeps a comb that can still be seen and hit.
  const biggest = Math.sqrt(Math.max(1, ...counts))
  const weight = counts.map(n => Math.max(Math.sqrt(n) / biggest, 0.24))
  const order = counts.map((_, i) => i).sort((a, b) => weight[b] - weight[a] || a - b)
  const out: PlacedComb[] = []
  // Each in turn takes the free spot nearest to the edge. Smaller until all have found one.
  for (let scale = 1; out.length < counts.length; scale *= 0.985) {
    out.length = 0
    const taken: PlacedComb[] = []
    for (const i of order) {
      const apothem = weight[i] * scale
      let best: PlacedComb | null = null, outermost = -1
      // The spots end where this comb would reach over the edge.
      for (const spot of SPOTS) {
        const p = { x: spot.x * (1 - apothem), y: spot.y * (1 - apothem), apothem }
        const far = combNorm(p.x, p.y)
        if (far <= outermost + 1e-9) continue
        if (taken.every(t => combNorm(p.x - t.x, p.y - t.y) >= apothem + t.apothem - 1e-9)) { best = p; outermost = far }
      }
      if (!best) break
      taken.push(best)
    }
    if (taken.length === counts.length) order.forEach((i, k) => { out[i] = taken[k] })
  }
  packed.set(key, out)
  return out
}

/** One comb per count, its area following the count, side by side in a comb of this apothem. */
export function packCombs(counts: readonly number[], apothem: number): PlacedComb[] {
  return packUnit(counts).map(c => ({ x: c.x * apothem, y: c.y * apothem, apothem: c.apothem * apothem }))
}

const SHIFTS: Point[] = [{ x: 0, y: 0 }, { x: 0.5, y: 0 }, { x: 0, y: 1 / Math.sqrt(3) }]

/**
 * The centres of `count` equal combs that fill a comb of this apothem like a real honeycomb, from
 * the middle outwards. pitch: their width, at most `maxPitch`.
 */
export function fillComb(count: number, apothem: number, maxPitch: number): { points: Point[]; pitch: number } {
  if (!count) return { points: [], pitch: maxPitch }
  // No more than the area allows: 2 sqrt(3) a^2 for the comb, sqrt(3)/2 p^2 for each one in it.
  for (let pitch = Math.min(maxPitch, 2 * apothem / Math.sqrt(count)); ; pitch *= 0.985) {
    for (const shift of SHIFTS) {
      const points = grid(pitch, apothem - pitch / 2, shift)
      if (points.length < count) continue
      const reach = (p: Point) => Math.round(combNorm(p.x, p.y) * 1e6)
      points.sort((a, b) => reach(a) - reach(b) || a.y - b.y || a.x - b.x)
      return { points: points.slice(0, count), pitch }
    }
  }
}
