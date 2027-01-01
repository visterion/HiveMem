import { describe, expect, it } from 'vitest'
import { combNorm, fillComb, packCombs } from '../../src/composables/combLayout'

describe('packCombs', () => {
  it.each([[[7]], [[5, 5]], [[76, 76, 76, 76, 76]], [[320, 15, 15, 15, 15]], [[1, 0, 400, 3, 0, 9]], [[2, 2, 1]]])('places %j side by side inside', (counts) => {
    const combs = packCombs(counts, 100)
    expect(combs).toHaveLength(counts.length)
    combs.forEach((a, i) => {
      expect(combNorm(a.x, a.y) + a.apothem).toBeLessThanOrEqual(100.001)
      combs.slice(i + 1).forEach(b => expect(combNorm(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(a.apothem + b.apothem - 0.001))
    })
  })

  it('gives room by number: most of it to the group with most cells, a third of the width to equal ones', () => {
    const [big, ...small] = packCombs([320, 15, 15, 15, 15], 100)
    expect(big.apothem).toBeGreaterThan(70)
    for (const s of small) expect(s.apothem).toBeGreaterThan(14)
    for (const c of packCombs([76, 76, 76, 76, 76], 100)) expect(c.apothem).toBeGreaterThan(32)
  })
})

describe('fillComb', () => {
  it.each([1, 2, 5, 15, 76, 320, 3000])('places %i combs without overlap inside', (count) => {
    const { points, pitch } = fillComb(count, 60, 15)
    expect(points).toHaveLength(count)
    expect(pitch).toBeLessThanOrEqual(15)
    for (const p of points) expect(combNorm(p.x, p.y) + pitch / 2).toBeLessThanOrEqual(60.001)
    let nearest = Infinity
    points.forEach((a, i) => { for (let k = i + 1; k < points.length; k++) nearest = Math.min(nearest, combNorm(a.x - points[k].x, a.y - points[k].y)) })
    expect(nearest).toBeGreaterThanOrEqual(pitch - 0.001)
  })

  it('makes use of the room', () => {
    const { pitch } = fillComb(320, 60, 15)
    expect(320 * pitch ** 2 / 4 / 60 ** 2).toBeGreaterThan(0.75)
  })
})
