export interface Point { x: number; y: number }

/** Distance between neighbouring realms in world units; a realm and its label fit inside. */
export const PITCH_X = 280
export const PITCH_Y = 290

/**
 * Honeycomb rows around the origin, with as many columns as show the realms largest in the
 * given viewport: a wide screen gets few long rows, a phone held upright many short ones.
 */
export function honeycombPositions(names: string[], view: { width: number; height: number }): Map<string, Point> {
  const n = names.length
  let cols = 1
  let best = 0
  for (let c = 1; c <= n; c++) {
    const rows = Math.ceil(n / c)
    const scale = Math.min(view.width / ((c + (rows > 1 ? 0.5 : 0)) * PITCH_X), view.height / (rows * PITCH_Y))
    if (scale > best) { best = scale; cols = c }
  }
  const rows = Math.ceil(n / cols)
  const out = new Map<string, Point>()
  names.forEach((name, i) => {
    const row = Math.floor(i / cols)
    const inRow = Math.min(cols, n - row * cols)
    const shift = rows > 1 ? (row % 2 ? 0.25 : -0.25) : 0
    out.set(name, {
      x: (i % cols - (inRow - 1) / 2 + shift) * PITCH_X,
      y: (row - (rows - 1) / 2) * PITCH_Y,
    })
  })
  return out
}

export function poissonDiskCells(
  count: number,
  spec: { x: number; y: number; r: number; minDist: number; seed: string }
): Point[] {
  const rng = seededRng(spec.seed)
  const points: Point[] = []
  const attemptsMax = count * 30
  for (let tries = 0; tries < attemptsMax && points.length < count; tries++) {
    const a = rng() * Math.PI * 2
    const d = Math.sqrt(rng()) * spec.r
    const p = { x: spec.x + Math.cos(a) * d, y: spec.y + Math.sin(a) * d }
    let ok = true
    for (const q of points) { if (Math.hypot(p.x - q.x, p.y - q.y) < spec.minDist) { ok = false; break } }
    if (ok) points.push(p)
  }
  while (points.length < count) points.push({ x: spec.x, y: spec.y })
  return points
}

function seededRng(seed: string) {
  let h = 2166136261
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619)
  return () => {
    h ^= h << 13; h ^= h >>> 17; h ^= h << 5
    return ((h >>> 0) % 1e9) / 1e9
  }
}
