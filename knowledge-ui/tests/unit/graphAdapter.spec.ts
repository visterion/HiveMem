import { describe, it, expect } from 'vitest'
import type { Cell, Tunnel } from '../../src/api/types'
import { colorForRelation } from '../../src/graph/colors'
import { mapCanvasToForceGraph } from '../../src/graph/mapCanvasToForceGraph'

describe('mapCanvasToForceGraph', () => {
  it('maps cells and tunnels into node/link structures', () => {
    const cells: Cell[] = [
      {
        id: 'a',
        realm: 'Systems',
        signal: 'Consensus',
        topic: 'Architecture',
        title: 'A',
        content: '',
        summary: null,
        key_points: [],
        insight: null,
        tags: [],
        importance: 3,
        status: 'committed',
        created_by: 'tester',
        created_at: '2026-04-22T00:00:00Z',
        valid_from: '2026-04-22T00:00:00Z',
        valid_until: null
      },
      {
        id: 'b',
        realm: 'Systems',
        signal: null,
        topic: null,
        title: 'B',
        content: '',
        summary: null,
        key_points: [],
        insight: null,
        tags: [],
        importance: 1,
        status: 'committed',
        created_by: 'tester',
        created_at: '2026-04-22T00:00:00Z',
        valid_from: '2026-04-22T00:00:00Z',
        valid_until: null
      },
      {
        id: 'c',
        realm: 'Systems',
        signal: null,
        topic: null,
        title: 'C',
        content: '',
        summary: null,
        key_points: [],
        insight: null,
        tags: [],
        importance: 2,
        status: 'committed',
        created_by: 'tester',
        created_at: '2026-04-22T00:00:00Z',
        valid_from: '2026-04-22T00:00:00Z',
        valid_until: null
      }
    ]

    const tunnels: Tunnel[] = [
      {
        id: 't1',
        from_cell: 'a',
        to_cell: 'b',
        relation: 'builds_on',
        note: null,
        status: 'committed',
        created_at: '2026-04-22T00:00:00Z',
        valid_until: null
      },
      {
        id: 't2',
        from_cell: 'a',
        to_cell: 'missing',
        relation: 'contradicts',
        note: null,
        status: 'committed',
        created_at: '2026-04-22T00:00:00Z',
        valid_until: null
      }
    ]

    const result = mapCanvasToForceGraph({
      cells,
      tunnels
    })

    expect(result.nodes).toHaveLength(3)
    // val = max(2, sqrt(degree)*3 + importance*0.5). Only the a–b link survives
    // (t2's 'missing' endpoint is filtered), so degree a=1,b=1,c=0 → 4.5 / 3.5 / 2.
    expect(result.nodes).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: 'a',
        signal: 'Consensus',
        topic: 'Architecture',
        realm: 'Systems',
        val: 4.5
      }),
      expect.objectContaining({
        id: 'b',
        signal: null,
        topic: null,
        realm: 'Systems',
        val: 3.5
      }),
      expect.objectContaining({
        id: 'c',
        signal: null,
        topic: null,
        realm: 'Systems',
        val: 2
      })
    ]))
    // Realm colours depend on the theme, so they are resolved when drawing, not stored.
    for (const node of result.nodes) expect(node).not.toHaveProperty('color')
    expect(result.links).toEqual([
      expect.objectContaining({
        source: 'a',
        target: 'b',
        relation: 'builds_on',
        color: colorForRelation('builds_on')
      })
    ])
  })

  it('defensively normalizes malformed low importance values', () => {
    const result = mapCanvasToForceGraph({
      cells: [
        { id: 'a', title: 'A', realm: 'Systems', signal: null, topic: null, importance: 0 }
      ] as any,
      tunnels: []
    })

    expect(result.nodes).toEqual([
      expect.objectContaining({ id: 'a', importance: 0, val: 2 })
    ])
  })

  it('falls back to the general relation colour for unknown relations', () => {
    expect(colorForRelation('unknown_relation')).toBe(colorForRelation('related_to'))
  })
})
