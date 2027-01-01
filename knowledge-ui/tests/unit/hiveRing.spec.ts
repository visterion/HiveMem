import { describe, it, expect } from 'vitest'
import { pickRing, ringOffsets, MAX_RING } from '../../src/graph/hive/ring'
import type { GraphCell } from '../../src/api/types'

const cell = (id: string, importance: number | null = null, degree = 1): GraphCell =>
  ({ id, realm: 'garden', signal: null, topic: null, title: id, importance, degree })
const byId = (...cells: GraphCell[]) => new Map(cells.map(c => [c.id, c]))
const links = (...ids: string[]) => ids.map(id => ({ id, relation: 'related_to' }))
const ids = (ring: { id: string }[]) => ring.map(r => r.id)

describe('pickRing', () => {
  it('orders by importance (none counts as 2), then degree, then id', () => {
    const cells = byId(cell('low', 1, 9), cell('plain', null, 1), cell('two', 2, 5), cell('high', 3, 0), cell('a', 2, 1))
    expect(ids(pickRing('f', links('low', 'plain', 'two', 'high', 'a'), cells, new Set()))).toEqual(['high', 'two', 'a', 'plain', 'low'])
  })

  it(`takes at most ${MAX_RING}; missing cells take no place`, () => {
    const all = Array.from({ length: 20 }, (_, i) => `c${String(i).padStart(2, '0')}`)
    const ring = pickRing('f', links(...all), byId(...all.map(id => cell(id))), new Set(['c00', 'c01']))
    expect(MAX_RING).toBe(14)
    expect(ids(ring)).toEqual(all.slice(2, 16))
  })

  it('lists a neighbour once with its first relation and never the focus itself', () => {
    const ring = pickRing('f', [{ id: 'f', relation: 'x' }, { id: 'a', relation: 'builds_on' }, { id: 'a', relation: 'contradicts' }], byId(cell('a'), cell('f')), new Set())
    expect(ring).toEqual([{ id: 'a', relation: 'builds_on' }])
  })

  it('ranks a neighbour whose data could not be fetched like an unrated, unlinked cell', () => {
    const ring = pickRing('f', links('unknown', 'weak', 'plain'), byId(cell('weak', 1), cell('plain', null, 1)), new Set())
    expect(ids(ring)).toEqual(['plain', 'unknown', 'weak'])
  })

  it('is empty without links', () => {
    expect(pickRing('f', [], new Map(), new Set())).toEqual([])
  })
})

describe('ringOffsets', () => {
  it('is empty for no neighbours and finite for one', () => {
    expect(ringOffsets(0)).toEqual([])
    const [one] = ringOffsets(1)
    expect(one!.x).toBeCloseTo(Math.cos(0.5) * 5.8 * 1.12)
    expect(one!.y).toBeCloseTo(Math.sin(0.5) * 5.8 * 0.86)
    expect(one!.z).toBeCloseTo(-1.6)
    expect(one!.scale).toBe(1.15)
  })

  it('uses one circle up to 7 and alternates two circles above', () => {
    const r = (o: { x: number; y: number }) => Math.hypot(o.x / 1.12, o.y / 0.86)
    ringOffsets(7).forEach(o => expect(r(o)).toBeCloseTo(5.8))
    ringOffsets(8).forEach((o, k) => expect(r(o)).toBeCloseTo(k % 2 ? 8 : 5.8))
    expect(ringOffsets(14)).toHaveLength(14)
    expect(ringOffsets(3).map(o => o.z)).toEqual([-1.6, 0, 1.6])
  })
})
