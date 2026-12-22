import type { GraphNode } from './types'

/** Labels of single nodes on the resting graph; zooming in makes room for more. */
export const BASE_LABELS = 15
const MAX_CHARS = 32
const GAP = 4

export interface LabelCandidate {
  text: string
  /** Anchor in screen pixels: middle of the text's top edge, or of the text itself when centred. */
  x: number
  y: number
  width: number
  height: number
  centred?: boolean
}

export function shorten(text: string, max = MAX_CHARS): string {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line
}

/**
 * Takes candidates in order of importance and keeps each one whose anchor is on screen and
 * that touches none of those already kept. Text at the side is pushed in, never cut off.
 */
export function placeLabels<T extends LabelCandidate>(
  candidates: T[], view: { width: number; height: number }, limit = Infinity,
): T[] {
  const kept: { left: number; right: number; top: number; bottom: number }[] = []
  const out: T[] = []
  for (const c of candidates) {
    if (out.length >= limit) break
    if (c.x < 0 || c.x > view.width) continue
    const x = Math.min(view.width - c.width / 2 - GAP, Math.max(c.width / 2 + GAP, c.x))
    const top = c.centred ? c.y - c.height / 2 : c.y
    const box = { left: x - c.width / 2, right: x + c.width / 2, top, bottom: top + c.height }
    if (box.top < 0 || box.bottom > view.height) continue
    if (kept.some(k => box.left < k.right + GAP && box.right > k.left - GAP
      && box.top < k.bottom + GAP && box.bottom > k.top - GAP)) continue
    kept.push(box)
    out.push({ ...c, x })
  }
  return out
}

/** How many node labels a zoom level may show: about the same number per screen area. */
export function labelBudget(globalScale: number): number {
  return Math.round(BASE_LABELS * Math.max(1, globalScale * globalScale))
}

/** Middle of each realm's nodes, biggest realm first; nodes without a position do not count. */
export function realmCentroids(nodes: (GraphNode & { x?: number; y?: number })[], noRealm: string) {
  const sums = new Map<string, { x: number; y: number; n: number }>()
  for (const node of nodes) {
    if (node.x === undefined || node.y === undefined) continue
    const s = sums.get(node.realm ?? noRealm) ?? { x: 0, y: 0, n: 0 }
    s.x += node.x; s.y += node.y; s.n++
    sums.set(node.realm ?? noRealm, s)
  }
  return [...sums].map(([realm, s]) => ({ realm, x: s.x / s.n, y: s.y / s.n, count: s.n }))
    .sort((a, b) => b.count - a.count)
}
