/** Shapes of the 3D hive: honeycombs, link ribbons, bees and dust. */
import {
  BufferAttribute, BufferGeometry, Color, CylinderGeometry, ExtrudeGeometry, LatheGeometry, Path, Quaternion,
  Shape, ShapeGeometry, SphereGeometry, Vector2, Vector3,
} from 'three'

const hexagon = (radius: number): Vector2[] => Array.from({ length: 6 }, (_, i) => {
  const a = Math.PI / 6 + (i * Math.PI) / 3
  return new Vector2(Math.cos(a) * radius, Math.sin(a) * radius)
})

function rim(outer: number, inner: number): Shape {
  const shape = new Shape(hexagon(outer))
  shape.holes.push(new Path(hexagon(inner)))
  return shape
}

/** Rim of a cell with rounded edges, for cells large on the screen. */
export const nearRim = (): BufferGeometry => new ExtrudeGeometry(rim(0.96, 0.8), {
  depth: 0.62, bevelEnabled: true, bevelSize: 0.035, bevelThickness: 0.05, bevelSegments: 2,
}).translate(0, 0, -0.31)

/** The same outline without rounded edges: a fraction of the vertices, no visible change when small. */
export const farRim = (): BufferGeometry =>
  new ExtrudeGeometry(rim(0.995, 0.765), { depth: 0.72, bevelEnabled: false }).translate(0, 0, -0.36)

/** The glowing lid, front and back only: its sides sit inside the rim. */
export function lid(): BufferGeometry {
  const solid = new ExtrudeGeometry(new Shape(hexagon(0.79)), { depth: 0.34, bevelEnabled: false }).translate(0, 0, -0.17)
  // The first group of an extruded shape holds the faces, the second the sides.
  const count = solid.groups[0]!.count
  const faces = new BufferGeometry()
  for (const name of ['position', 'normal']) {
    const { array, itemSize } = solid.getAttribute(name)
    faces.setAttribute(name, new BufferAttribute(array.slice(0, count * itemSize), itemSize))
  }
  solid.dispose()
  return faces
}

export interface Ribbon {
  /** Places of both ends in the position texture. */
  from: number
  to: number
  /** Direction and strength of the curve, in lengths of the link. */
  bend: Vector3
  /** Between two plates: brighter, and smoother because it is long. */
  across: boolean
  red: boolean
  /** 0 to 1, shifts the light pulses against those of the other links. */
  seed: number
}

const STEPS_INSIDE = 10
const STEPS_ACROSS = 22
const ACROSS_STRENGTH = 1.5

/** All links as one mesh of flat ribbons; the vertex shader bends them and turns them to the camera. */
export function ribbons(links: Ribbon[]): BufferGeometry {
  const steps = links.map(l => (l.across ? STEPS_ACROSS : STEPS_INSIDE))
  const vertices = steps.reduce((sum, s) => sum + (s + 1) * 2, 0)
  const along = new Float32Array(vertices * 3) // position on the link, side, seed
  const ends = new Float32Array(vertices * 2)
  const bend = new Float32Array(vertices * 3)
  const look = new Float32Array(vertices * 2) // strength, red
  const index: number[] = []
  let v = 0
  links.forEach((link, i) => {
    for (let k = 0; k <= steps[i]!; k++) {
      for (const side of [-1, 1]) {
        along.set([k / steps[i]!, side, link.seed], v * 3)
        ends.set([link.from, link.to], v * 2)
        link.bend.toArray(bend, v * 3)
        look.set([link.across ? ACROSS_STRENGTH : 1, link.red ? 1 : 0], v * 2)
        if (k < steps[i]! && side === -1) index.push(v, v + 1, v + 2, v + 1, v + 3, v + 2)
        v++
      }
    }
  })
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(along, 3))
  g.setAttribute('ends', new BufferAttribute(ends, 2))
  g.setAttribute('bend', new BufferAttribute(bend, 3))
  g.setAttribute('look', new BufferAttribute(look, 2))
  g.setIndex(index)
  return g
}

/** Pollen in a flat cloud around the plates. */
export function pollen(count: number, random: () => number): BufferGeometry {
  const at = new Float32Array(count * 3)
  for (let i = 0; i < count; i++) {
    const turn = random() * Math.PI * 2
    const up = random() * 2 - 1
    const side = Math.sqrt(1 - up * up)
    const r = 12 + random() * 75
    at.set([Math.cos(turn) * side * r, up * r * 0.6, Math.sin(turn) * side * r], i * 3)
  }
  return new BufferGeometry().setAttribute('position', new BufferAttribute(at, 3))
}

/* ---- the bee: one body with painted vertices, one pair of wings; the head points to +z ---- */

const DARK = '#1d0f07'
const GOLD = '#ffb32e'
const THORAX = '#d98a1f'
const ABDOMEN = 0.72

type Paint = (x: number, y: number, z: number) => string

function painted(source: BufferGeometry, paint: Paint): BufferGeometry {
  const g = source.index ? source.toNonIndexed() : source
  if (g !== source) source.dispose()
  const p = g.getAttribute('position')
  const colors = new Float32Array(p.count * 3)
  const c = new Color()
  for (let i = 0; i < p.count; i++) c.set(paint(p.getX(i), p.getY(i), p.getZ(i))).toArray(colors, i * 3)
  return g.setAttribute('color', new BufferAttribute(colors, 3))
}

function merged(parts: BufferGeometry[]): BufferGeometry {
  const g = new BufferGeometry()
  for (const name of ['position', 'normal', 'color']) {
    const arrays = parts.map(p => p.getAttribute(name).array)
    const all = new Float32Array(arrays.reduce((sum, a) => sum + a.length, 0))
    let at = 0
    for (const a of arrays) {
      all.set(a, at)
      at += a.length
    }
    g.setAttribute(name, new BufferAttribute(all, 3))
  }
  for (const p of parts) p.dispose()
  return g
}

const ball = (r: number, scale: [number, number, number], y: number, z: number) =>
  new SphereGeometry(r, 10, 8).scale(...scale).translate(0, y, z)

function rod(a: Vector3, b: Vector3, r: number): BufferGeometry {
  const d = b.clone().sub(a)
  return new CylinderGeometry(r, r, d.length(), 5)
    .applyQuaternion(new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), d.normalize()))
    .translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2)
}

/** Narrow waist, widest in the first half, pointed end, striped. */
function abdomen(): BufferGeometry {
  const outline = Array.from({ length: 27 }, (_, i) => {
    const t = i / 26
    return new Vector2(0.004 + 0.145 * Math.sin(Math.PI * t ** 0.72) ** 0.8 * (1 - 0.22 * t), t * ABDOMEN)
  })
  // sin(pi) is a hair below zero on some machines, and its root would be NaN.
  for (const p of outline) if (!(p.x > 0.004)) p.x = 0.004
  const g = new LatheGeometry(outline, 12).rotateX(-Math.PI / 2).translate(0, 0, -0.1).rotateX(0.14)
  return painted(g, (_x, _y, z) => {
    const t = (-z - 0.1) / ABDOMEN
    if (t > 0.86 || t < 0.05) return DARK
    return (((t - 0.05) / 0.81) * 4.5) % 1 < 0.56 ? GOLD : DARK
  })
}

export function beeBody(): BufferGeometry {
  const parts = [
    abdomen(),
    painted(ball(0.135, [1, 0.95, 1.15], 0.01, 0.06), () => THORAX),
    painted(ball(0.095, [1.1, 0.95, 0.8], 0, 0.275), () => DARK),
  ]
  const dark = (a: Vector3, b: Vector3, r: number) => parts.push(painted(rod(a, b, r), () => DARK))
  for (const s of [-1, 1]) {
    dark(new Vector3(s * 0.035, 0.05, 0.33), new Vector3(s * 0.1, 0.1, 0.5), 0.009) // feeler
    for (const [hip, foot] of [[0.13, 0.1], [0.04, -0.02], [-0.03, -0.2]] as const) {
      const knee = new Vector3(s * 0.19, -0.15, (hip + foot) / 2)
      dark(new Vector3(s * 0.08, -0.06, hip), knee, 0.011)
      dark(knee, new Vector3(s * 0.17, -0.27, foot - 0.05), 0.008)
    }
  }
  return merged(parts)
}

/** Fore and hind wing of one side; mirrored for the other. */
export function beeWing(): BufferGeometry {
  const leaf = (length: number, width: number, sweep: number) => {
    const s = new Shape()
    s.moveTo(0, 0)
    s.bezierCurveTo(length * 0.35, width * 0.35, length * 0.8, width * 0.75, length, width * 0.1)
    s.bezierCurveTo(length * 1.04, -width * 0.45, length * 0.55, -width * 0.6, 0, 0)
    return painted(new ShapeGeometry(s, 10).rotateX(-Math.PI / 2).rotateY(-sweep), () => '#fff')
  }
  return merged([leaf(0.68, 0.24, -0.5), leaf(0.46, 0.18, -0.95)])
}
