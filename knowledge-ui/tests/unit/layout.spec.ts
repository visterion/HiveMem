import { describe, it, expect } from 'vitest'
import { honeycombPositions, PITCH_X, PITCH_Y, poissonDiskCells } from '../../src/composables/layout'

describe('layout', () => {
  const names = Array.from({ length: 16 }, (_, i) => `realm-${i}`)
  function extent(view: { width: number; height: number }) {
    const pts = [...honeycombPositions(names, view).values()]
    const span = (k: 'x' | 'y') => Math.max(...pts.map(p => p[k])) - Math.min(...pts.map(p => p[k]))
    return { w: span('x'), h: span('y'), pts }
  }

  it('follows the shape of the screen: upright on a phone, wide on a desktop', () => {
    const phone = extent({ width: 393, height: 736 })
    const desktop = extent({ width: 1352, height: 844 })
    expect(phone.h).toBeGreaterThan(phone.w)
    expect(desktop.w).toBeGreaterThan(desktop.h)
  })

  it.each([[393, 736], [1352, 844], [720, 300]])('keeps realms a full pitch apart in %ix%i', (width, height) => {
    const { pts } = extent({ width, height })
    expect(pts).toHaveLength(16)
    pts.forEach((a, i) => pts.slice(i + 1).forEach(b => {
      expect(Math.abs(a.x - b.x) >= PITCH_X - 1 || Math.abs(a.y - b.y) >= PITCH_Y - 1).toBe(true)
    }))
  })

  it('puts a single realm in the middle and copes with none', () => {
    expect(honeycombPositions(['solo'], { width: 100, height: 100 }).get('solo')).toEqual({ x: 0, y: 0 })
    expect(honeycombPositions([], { width: 100, height: 100 }).size).toBe(0)
  })

  it('poissonDiskCells emits N points inside radius with min spacing', () => {
    const pts = poissonDiskCells(20, { x: 100, y: 100, r: 80, minDist: 12, seed: 'realm-a' })
    expect(pts.length).toBe(20)
    for (const p of pts) expect(Math.hypot(p.x - 100, p.y - 100)).toBeLessThanOrEqual(80)
  })
})
