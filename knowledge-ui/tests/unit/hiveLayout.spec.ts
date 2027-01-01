import { describe, it, expect } from 'vitest'
import { layoutHive, guestSpot, MAX_PLATES, type HiveLayout, type Vec3 } from '../../src/graph/hive/layout'
import { rng } from '../../src/graph/hive/rng'
import type { GraphData } from '../../src/api/types'

/** Invented world: one `[name, shown, total]` per realm, cells grouped in realm order. */
function world(realms: [name: string | null, shown: number, total?: number][]): GraphData {
  return {
    realms: realms.map(([name, shown, total]) => ({ name, shown, cell_count: total ?? shown })),
    cells: realms.flatMap(([name, shown]) => Array.from({ length: shown }, (_, i) => ({
      id: `${name}-${i}`, realm: name, signal: null, topic: null, title: `cell ${i}`, importance: null, degree: 0,
    }))),
    tunnels: [],
  }
}
const many = (n: number, cells: number) => world(Array.from({ length: n }, (_, i) => [`realm-${100 + i}`, cells]))

const dist = (a: ArrayLike<number>, b: ArrayLike<number>) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!)
const homeOf = (l: HiveLayout, i: number) => l.home.subarray(i * 3, i * 3 + 3)
/** Circle in the plane of the plate around all its cells: outermost centre plus half a cell. */
function radius(l: HiveLayout, p: number) {
  const plate = l.plates[p]!
  return Math.max(...plate.cells.map(i => {
    const d = [...homeOf(l, i)].map((v, k) => v - plate.centre[k]!)
    const along = (axis: Vec3) => d[0]! * axis[0] + d[1]! * axis[1] + d[2]! * axis[2]
    return Math.hypot(along(plate.x), along(plate.y))
  })) + 0.86
}

function expectFinite(l: HiveLayout) {
  expect([...l.home].every(Number.isFinite)).toBe(true)
  for (const p of l.plates) expect([p.centre, p.x, p.y, p.z, p.label].flat().every(Number.isFinite)).toBe(true)
}
function expectSpaced(l: HiveLayout) {
  let closest = Infinity
  for (const p of l.plates) {
    p.cells.forEach((a, n) => p.cells.slice(n + 1).forEach(b => {
      closest = Math.min(closest, dist(homeOf(l, a), homeOf(l, b)))
    }))
  }
  expect(closest).toBeGreaterThan(1.5)
}
function expectApart(l: HiveLayout) {
  const radii = l.plates.map((_, p) => radius(l, p))
  l.plates.forEach((a, i) => l.plates.slice(i + 1).forEach((b, n) => {
    expect(dist(a.centre, b.centre), `plates ${i} and ${i + 1 + n}`).toBeGreaterThan(radii[i]! + radii[i + 1 + n]!)
  }))
}

describe('rng', () => {
  it('repeats for the same name and differs between names', () => {
    const take = (seed: string) => { const r = rng(seed); return [r(), r(), r()] }
    expect(take('garden')).toEqual(take('garden'))
    expect(take('garden')).not.toEqual(take('kitchen'))
    expect(take('').every(v => v >= 0 && v < 1)).toBe(true)
  })
})

describe('layoutHive', () => {
  const reference = [169, 169, 169, 169, 169, 73, 61, 53, 39, 33, 19, 16, 9, 8, 7, 6, 3]
  const refWorld = () => world(reference.map((n, i) => [`realm-${100 + i}`, n, n === 169 ? 2417 - 300 * i : n]))

  it('gives identical results for the same data', () => {
    const a = layoutHive(refWorld())
    const b = layoutHive(refWorld())
    expect(b.home).toEqual(a.home)
    expect(b.plateOf).toEqual(a.plateOf)
    expect(b.plates).toEqual(a.plates)
  })

  it('copes with no cells at all', () => {
    const l = layoutHive(world([]))
    expect(l.plates).toEqual([])
    expect(l.home).toHaveLength(0)
    expect(l.plateOf).toHaveLength(0)
  })

  it('puts a single realm with a single cell in the middle', () => {
    const l = layoutHive(world([[null, 1]]))
    expect(l.plates).toHaveLength(1)
    expect(l.plates[0]).toMatchObject({ name: null, others: false, total: 1, shown: 1, centre: [0, 0, 0], cells: [0] })
    expect(dist(homeOf(l, 0), [0, 0, 0])).toBeLessThan(0.5)
    expectFinite(l)
  })

  it('keeps the plate places of the reference for its 17 realms', () => {
    const l = layoutHive(refWorld())
    const near = (a: number) => [Math.cos(a) * 44, -Math.sin(a) * 21, Math.sin(a) * 32]
    const far = (i: number) => {
      const a = ((i - 7) / 10) * Math.PI * 2 + 0.02
      return [Math.cos(a) * 66, -Math.sin(a) * 26 + (i % 2 ? 9 : -9), Math.sin(a) * 50]
    }
    expect(l.plates).toHaveLength(17)
    l.plates.forEach((p, i) => {
      const want = i === 0 ? [0, 0, 0] : i < 7 ? near(((i - 1) / 6) * Math.PI * 2) : far(i)
      want.forEach((v, k) => expect(p.centre[k]).toBeCloseTo(v, 6))
    })
    expectFinite(l)
    expectSpaced(l)
    expectApart(l)
  })

  it('puts the realm with the most cells in the middle, ties by name, no realm last', () => {
    const l = layoutHive(world([['small', 2], [null, 3, 50], ['beta', 3, 50], ['alpha', 3, 50]]))
    expect(l.plates.map(p => p.name)).toEqual(['alpha', 'beta', null, 'small'])
    expect(l.plates[0]!.centre).toEqual([0, 0, 0])
    expect([...l.plateOf]).toEqual([3, 3, 2, 2, 2, 1, 1, 1, 0, 0, 0])
    expect(l.plates[0]!.cells).toEqual([8, 9, 10])
  })

  it('fills a plate from the centre in the order of the cells', () => {
    const l = layoutHive(world([['garden', 169]]))
    const p = l.plates[0]!
    const flat = (i: number) => {
      const d = [...homeOf(l, i)].map((v, k) => v - p.centre[k]!)
      const along = (axis: Vec3) => d[0]! * axis[0] + d[1]! * axis[1] + d[2]! * axis[2]
      return Math.hypot(along(p.x), along(p.y))
    }
    expect(flat(0)).toBeCloseTo(0, 4)
    for (let i = 1; i <= 6; i++) expect(flat(i)).toBeCloseTo(1.06 * Math.sqrt(3), 4)
    // outer cells of the seventh ring are curved away from the front
    const depth = [...homeOf(l, 168)].reduce((s, v, k) => s + v * p.z[k]!, 0)
    expect(depth).toBeLessThan(-1)
  })

  it('lets 24 realms each have a plate, none overlapping even when all are full', () => {
    const l = layoutHive(many(24, 169))
    expect(l.plates).toHaveLength(MAX_PLATES)
    expect(l.plates.some(p => p.others)).toBe(false)
    expectFinite(l)
    expectApart(l)
  })

  it('lets the realms beyond 23 share the last plate', () => {
    const l = layoutHive(many(30, 20))
    expect(l.plates).toHaveLength(24)
    expect(l.plates[23]).toMatchObject({ name: null, others: true, total: 140, shown: 140 })
    expect(l.plates[23]!.cells).toHaveLength(140)
    expect([...l.plateOf].every(p => p >= 0 && p < 24)).toBe(true)
    expectFinite(l)
    expectSpaced(l)
    expectApart(l)
  })

  it('finds room when the shared plate holds far more than seven rings', () => {
    const l = layoutHive(many(30, 169))
    expect(l.plates[23]!.cells).toHaveLength(7 * 169)
    expectFinite(l)
    expectSpaced(l)
    expectApart(l)
  })

  it('sends a cell of an unlisted realm to the last plate', () => {
    const data = world([['garden', 3], ['kitchen', 2]])
    data.cells[1]!.realm = 'unlisted'
    const l = layoutHive(data)
    expect([...l.plateOf]).toEqual([0, 1, 0, 1, 1])
    expect(l.plates[1]!.cells).toEqual([1, 3, 4])
    expectFinite(l)
    expectSpaced(l)
  })

  it('gives cells a plate even when no realm is listed', () => {
    const l = layoutHive({ ...world([['garden', 2]]), realms: [] })
    expect(l.plates).toHaveLength(1)
    expect([...l.plateOf]).toEqual([0, 0])
    expectFinite(l)
  })

  it('places the name above the plate', () => {
    const p = layoutHive(world([['garden', 25]])).plates[0]!
    const up = p.label.reduce((s, v, k) => s + (v - p.centre[k]!) * p.y[k]!, 0)
    expect(up).toBeCloseTo(5 * 1.02 + 2.4, 6)
  })
})

describe('guestSpot', () => {
  it.each([1, 30, 169])('gives free places at the edge of a plate with %i cells', count => {
    const l = layoutHive(world([['garden', count]]))
    const spots = Array.from({ length: 40 }, (_, n) => guestSpot(l, 0, n))
    const taken = [...l.plates[0]!.cells.map(i => homeOf(l, i))]
    spots.forEach((s, n) => {
      for (const other of [...taken, ...spots.slice(n + 1)]) expect(dist(s, other)).toBeGreaterThan(1.5)
    })
    expect(guestSpot(l, 0, 0)).toEqual(spots[0])
  })

  it('does not move the cells of a realm that grows', () => {
    const a = layoutHive(world([['garden', 20]]))
    const b = layoutHive(world([['garden', 21]]))
    expect(b.home.subarray(0, 60)).toEqual(a.home)
  })
})
