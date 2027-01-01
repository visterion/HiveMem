import { describe, it, expect } from 'vitest'
import { Pace } from '../../src/graph/hive/pace'
import { Quality } from '../../src/graph/hive/quality'

/** Animation frames of a monitor with `hz`; returns the pictures drawn in each second. */
function screen(pace: Pace, hz: number) {
  let tick = 0
  const at = () => (tick * 1000) / hz
  return {
    get now() { return at() },
    seconds(n: number) {
      return Array.from({ length: n }, () => {
        let drawn = 0
        for (let i = 0; i < hz; i++, tick++) if (pace.draw(at())) drawn++
        return drawn
      })
    },
  }
}

describe.each([[60, 60, 30], [90, 90, 30], [92, 69, 31], [100, 75, 33], [113, 85, 38], [120, 60, 30], [144, 72, 36], [165, 82, 33]])('Pace at %i Hz', (hz, full, half) => {
  it(`draws ${full}, after 5 s ${half}, after 60 s nothing`, () => {
    const pace = new Pace()
    pace.touch(0)
    const s = screen(pace, hz).seconds(65)
    // the first second still measures the monitor
    for (const n of s.slice(1, 5)) expect(Math.abs(n - full)).toBeLessThanOrEqual(1)
    for (const n of s.slice(6, 60)) expect(Math.abs(n - half)).toBeLessThanOrEqual(1)
    for (const n of s.slice(61)) expect(n).toBe(0)
    expect(pace.awake).toBe(false)
    expect(pace.full).toBe(false)
  })

  it('wakes at once on input', () => {
    const pace = new Pace()
    pace.touch(0)
    const s = screen(pace, hz)
    s.seconds(65)
    pace.touch(s.now)
    expect(pace.awake).toBe(true)
    expect(pace.full).toBe(true)
    expect(pace.draw(s.now)).toBe(true)
    expect(Math.abs(s.seconds(2)[1]! - full)).toBeLessThanOrEqual(1)
  })
})

describe('Pace', () => {
  it('counts the idle time from the first frame when nothing was touched', () => {
    const pace = new Pace()
    expect(pace.draw(500_000)).toBe(true)
    expect(pace.full).toBe(true)
  })

  it('keeps drawing when a 120 Hz display drops to 60 callbacks', () => {
    const pace = new Pace()
    const quality = new Quality(3, 390, 844)
    let now = 0
    let last = 0
    const run = (hz: number, seconds: number) => Array.from({ length: seconds }, () => {
      let drawn = 0
      for (let i = 0; i < hz; i++) {
        now += 1000 / hz
        pace.touch(now)
        if (!pace.draw(now)) continue
        quality.frame((now - last) / 1000, now)
        last = now
        drawn++
      }
      return drawn
    })
    run(120, 10)
    for (const n of run(60, 10)) expect(n).toBeGreaterThanOrEqual(58)
    expect(quality.step).toBe(0)
  })

  it.each([20, 30, 40])('does not halve a device that only manages %i callbacks when idle', hz => {
    const pace = new Pace()
    pace.touch(0)
    for (const n of screen(pace, hz).seconds(30).slice(6)) expect(Math.abs(n - hz)).toBeLessThanOrEqual(1)
  })

  it('does not speed up through continuous input', () => {
    const pace = new Pace()
    let drawn = 0
    for (let i = 0; i < 144 * 3; i++) {
      const now = (i * 1000) / 144
      pace.touch(now)
      if (pace.draw(now) && i >= 144 * 2) drawn++
    }
    expect(drawn).toBe(72)
  })

  it('keeps the measured monitor rate over a pause such as a hidden tab', () => {
    const pace = new Pace()
    let drawn = 0
    for (let i = 0; i < 144 * 2; i++) pace.draw((i * 1000) / 144)
    pace.touch(30_000)
    for (let i = 0; i < 72; i++) if (pace.draw(30_000 + (i * 1000) / 144)) drawn++
    expect(drawn).toBeLessThanOrEqual(37)
  })
})
