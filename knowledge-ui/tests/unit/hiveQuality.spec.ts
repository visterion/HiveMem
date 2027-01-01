import { describe, it, expect } from 'vitest'
import { Quality, STEPS } from '../../src/graph/hive/quality'

/** Feeds frames of a steady rate for `seconds` of synthetic time. */
function clock(q: Quality) {
  let now = 0
  return {
    run(rate: number | (() => number), seconds: number) {
      const end = now + seconds * 1000
      let changes = 0
      while (now < end) {
        const fps = typeof rate === 'number' ? rate : rate()
        now += 1000 / fps
        if (q.frame(1 / fps, now)) changes++
      }
      return changes
    },
  }
}
const quality = (dpr = 3, width = 390, height = 844) => new Quality(dpr, width, height)

describe('Quality', () => {
  it('has the four steps', () => {
    expect(STEPS).toEqual([[1, 4], [1, 2], [0.85, 2], [0.75, 2]])
  })

  it('starts sharp', () => {
    const q = quality()
    expect([q.step, q.scale, q.samples]).toEqual([0, 2, 4])
  })

  it('stays at step 0 at a steady 60', () => {
    const q = quality()
    expect(clock(q).run(60, 30)).toBe(0)
    expect(q.step).toBe(0)
  })

  it('does not step in the first 6 seconds, then reaches the floor within 4 at a steady 39', () => {
    const q = quality()
    const c = clock(q)
    expect(c.run(39, 5.9)).toBe(0)
    c.run(39, 4.1)
    expect([q.step, q.scale, q.samples]).toEqual([3, 1.5, 2])
  })

  it('counts the 6 seconds from its first frame', () => {
    const q = quality()
    for (let i = 1; i <= 39 * 5; i++) q.frame(1 / 39, 100_000 + i * (1000 / 39))
    expect(q.step).toBe(0)
  })

  it('stays at the floor at a steady 17', () => {
    const q = quality()
    const c = clock(q)
    c.run(17, 12)
    expect(q.step).toBe(3)
    expect(c.run(17, 30)).toBe(0)
    expect(q.step).toBe(3)
  })

  it('gives full quality back at a steady 30 and stays there', () => {
    const q = quality()
    const c = clock(q)
    c.run(30, 20)
    expect([q.step, q.scale, q.samples]).toEqual([0, 2, 4])
    expect(c.run(30, 60)).toBe(0)
  })

  it.each([[30, 15], [30, 20], [30, 25], [50, 40]])('a GPU with %i fps at the lowest step and %i at full quality ends at the lowest step', (low, full) => {
    const q = quality()
    const c = clock(q)
    const gpu = () => q.step === 3 ? low : full
    c.run(gpu, 40)
    expect(q.step).toBe(3)
    expect(c.run(gpu, 120)).toBe(0) // the limit is not tried again
    expect([q.step, q.scale, q.samples]).toEqual([3, 1.5, 2])
  })

  it('gives full quality back on a 50 Hz display and stays there', () => {
    const q = quality()
    const c = clock(q)
    c.run(50, 20)
    expect([q.step, q.scale, q.samples]).toEqual([0, 2, 4])
    expect(c.run(50, 60)).toBe(0)
  })

  it('finds a display limit of 30 after one of 50', () => {
    const q = quality()
    const c = clock(q)
    c.run(50, 20)
    c.run(30, 20)
    expect(q.step).toBe(0)
    expect(c.run(30, 60)).toBe(0)
  })

  it('is at step 0 after 30 then 60, and watches again', () => {
    const q = quality()
    const c = clock(q)
    c.run(30, 20)
    expect(c.run(60, 20)).toBe(0)
    expect(q.step).toBe(0)
    expect(c.run(39, 1)).toBeGreaterThan(0)
  })

  it('ignores hiccups of half a second or more', () => {
    const q = quality()
    for (let i = 1; i < 100; i++) expect(q.frame(0.8, i * 1000)).toBe(false)
  })

  it('is not lowered by single hitches', () => {
    const q = quality()
    let now = 0
    for (let i = 1; i <= 60 * 120; i++) {
      const seconds = i % 600 ? 1 / 60 : i % 1200 ? 0.1 : 0.49
      now += seconds * 1000
      expect(q.frame(seconds, now)).toBe(false)
    }
    expect(q.step).toBe(0)
  })

  // Known limit: a rate that wanders between 50 and 55 crosses the threshold, and nothing steps up again.
  it('steps down on a noisy 50 to 55 fps and stays there', () => {
    const q = quality()
    const c = clock(q)
    for (let i = 0; i < 10; i++) {
      c.run(55, 1)
      c.run(50, 1)
    }
    const reached = q.step
    expect(reached).toBeGreaterThan(0)
    c.run(60, 30)
    expect(q.step).toBe(reached)
  })

  it('takes the new size into the following steps when resized between two steps', () => {
    const q = quality()
    const c = clock(q)
    c.run(39, 6.1)
    expect(q.step).toBe(1)
    q.resize(1600, 1000)
    const top = Math.sqrt(5e6 / (1600 * 1000))
    expect([q.step, q.samples]).toEqual([1, 2])
    expect(q.scale).toBeCloseTo(top)
    c.run(39, 4)
    expect(q.step).toBe(3)
    expect(q.scale).toBeCloseTo(Math.max(1.5, top * 0.75))
  })

  it('never goes below 1 on a plain screen and reports only real changes', () => {
    const q = quality(1, 1280, 720)
    expect(clock(q).run(17, 30)).toBe(1) // 4 -> 2 samples; the pixels cannot drop
    expect([q.scale, q.samples]).toEqual([1, 2])
  })

  it('draws at most five million pixels', () => {
    const q = quality(1.5, 2560, 1440)
    expect(q.scale).toBeLessThan(1.5)
    expect(q.scale * q.scale * 2560 * 1440).toBeCloseTo(5e6, -1)
  })

  it('follows a new window size and keeps its step', () => {
    const q = quality()
    clock(q).run(39, 12)
    q.resize(2000, 1250)
    expect(q.scale).toBeCloseTo(Math.sqrt(5e6 / (2000 * 1250)))
    q.resize(390, 844)
    expect([q.step, q.scale]).toEqual([3, 1.5])
  })
})
