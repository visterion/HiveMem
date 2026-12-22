import { describe, expect, it } from 'vitest'
import { BASE_LABELS, labelBudget, placeLabels, realmCentroids, shorten } from '../../src/graph/labels'

const VIEW = { width: 400, height: 300 }
const label = (text: string, x: number, y: number) => ({ text, x, y, width: 100, height: 16 })

describe('placeLabels', () => {
  it('drops a label that would run into a more important one', () => {
    const out = placeLabels([label('hub', 200, 100), label('covered', 240, 108), label('free', 200, 140)], VIEW)
    expect(out.map(l => l.text)).toEqual(['hub', 'free'])
  })
  it('ignores labels off screen, and they block nothing', () => {
    expect(placeLabels([label('out', -80, 100), label('in', 60, 100)], VIEW).map(l => l.text)).toEqual(['in'])
  })
  it('pushes text at the side in and drops what would be cut off at the bottom', () => {
    const out = placeLabels([label('left', 5, 100), label('right', 398, 100), label('low', 200, 290)], VIEW)
    expect(out.map(l => [l.text, l.x])).toEqual([['left', 54], ['right', 346]])
  })
  it('stops at the limit', () => {
    expect(placeLabels([label('a', 60, 0), label('b', 60, 50), label('c', 60, 100)], VIEW, 2)).toHaveLength(2)
  })
})

describe('labelBudget', () => {
  it('starts at the base number and grows while zooming in', () => {
    expect(labelBudget(0.3)).toBe(BASE_LABELS)
    expect(labelBudget(2)).toBe(4 * BASE_LABELS)
  })
})

describe('shorten', () => {
  it('cuts long titles and flattens line breaks', () => {
    expect(shorten('Short\n title')).toBe('Short title')
    expect(shorten('x'.repeat(80))).toHaveLength(32)
  })
})

describe('realmCentroids', () => {
  it('finds the middle of each realm, biggest first, and skips nodes without a position', () => {
    const n = (realm: string | null, x?: number, y?: number) => ({ realm, x, y }) as any
    expect(realmCentroids([n('b', 5, 5), n('a', 0, 0), n('a', 10, 20), n('a'), n(null, 1, 1)], 'none')).toEqual([
      { realm: 'a', x: 5, y: 10, count: 2 }, { realm: 'b', x: 5, y: 5, count: 1 }, { realm: 'none', x: 1, y: 1, count: 1 },
    ])
  })
})
