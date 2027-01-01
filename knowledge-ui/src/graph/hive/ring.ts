/** The ring of neighbours around a focused cell. */
import type { GraphCell } from '../../api/types'

export const MAX_RING = 14

/** On tall screens the ring gets narrower: multiply the x offsets by this. */
export const RING_TALL_X = 0.62 / 1.12

interface Link { id: string; relation: string }

/** Neighbours to show: by importance (none counts as 2), then degree, then id. */
export function pickRing(
  focus: string,
  links: Link[],
  byId: Map<string, GraphCell>,
  missing: Set<string>,
): Link[] {
  const found = new Map<string, Link>()
  for (const link of links) {
    if (link.id !== focus && !missing.has(link.id) && !found.has(link.id)) found.set(link.id, link)
  }
  const importance = (id: string) => byId.get(id)?.importance ?? 2
  const degree = (id: string) => byId.get(id)?.degree ?? 0
  return [...found.values()]
    .sort((a, b) => importance(b.id) - importance(a.id) || degree(b.id) - degree(a.id) || (a.id < b.id ? -1 : 1))
    .slice(0, MAX_RING)
}

/**
 * Places of `n` neighbours around the focused cell: x to the camera's right, y up,
 * z towards the camera. More than 7 alternate between two radii.
 */
export function ringOffsets(n: number): { x: number; y: number; z: number; scale: number }[] {
  return Array.from({ length: n }, (_, k) => {
    const a = (k / n) * Math.PI * 2 + 0.5
    const r = n > 7 && k % 2 ? 8 : 5.8
    return { x: Math.cos(a) * r * 1.12, y: Math.sin(a) * r * 0.86, z: ((k % 3) - 1) * 1.6, scale: 1.15 }
  })
}
