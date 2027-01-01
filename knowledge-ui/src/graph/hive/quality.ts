/** Chooses resolution scale and edge samples from the measured frame times. */

/** [share of the full scale, edge samples]: first fewer samples, then fewer pixels. */
export const STEPS: readonly [share: number, samples: number][] = [[1, 4], [1, 2], [0.85, 2], [0.75, 2]]

const MAX_PIXELS = 5e6
/** A longer frame counts as this much, so that a single hitch cannot lower the quality. */
const MAX_SAMPLE = 0.05
/** No step down while the page is still loading. */
const WARMUP_MS = 6000
/** Smoothed frame time above which the next lower step is taken. */
const SLOW = 0.0192
/**
 * Steadily 50 or 30 fps at the lowest step means the display itself is limited. Such a limit
 * holds until the smoothed frame time falls below `gone`.
 */
const LIMITS = [
  { min: 0.0197, max: 0.0204, gone: 0.0175 },
  { min: 0.0325, max: 0.0342, gone: 0.025 },
]
const LIMIT_FRAMES = 90
/** This much slower than the limit at full quality: it was the GPU after all. */
const TOO_SLOW = 1.1

export class Quality {
  scale = 1
  samples = STEPS[0]![1]
  step = 0

  private readonly dpr: number
  private top = 1
  private floor = 1
  private slow = 0
  private steadyFrames = 0
  private limit: (typeof LIMITS)[number] | null = null
  /** Limits that turned out to be the GPU; they are not tried again. */
  private readonly refuted = new Set<(typeof LIMITS)[number]>()
  private start: number | null = null

  constructor(dpr: number, width: number, height: number) {
    this.dpr = dpr
    this.resize(width, height)
  }

  resize(width: number, height: number): void {
    const fit = Math.sqrt(MAX_PIXELS / (width * height))
    this.top = Math.min(this.dpr, 2, fit)
    this.floor = Math.min(this.dpr, 1.5, fit)
    this.apply()
  }

  /**
   * Call once per drawn frame at full speed only (not while the pace is halved).
   * `seconds` is the time since the previous frame, `now` the clock in ms.
   * Returns true when scale or samples changed.
   */
  frame(seconds: number, now: number): boolean {
    this.start ??= now
    // Half a second or more is a pause, not a frame.
    if (seconds >= 0.5) return false
    this.slow = this.slow * 0.96 + Math.min(seconds, MAX_SAMPLE) * 0.04
    if (this.limit) {
      const refuted = this.slow > this.limit.max * TOO_SLOW
      if (!refuted && this.slow >= this.limit.gone) return false
      if (refuted) {
        this.refuted.add(this.limit)
        this.step = STEPS.length - 1
      }
      this.limit = null
      // The average still holds the frames of the limit: measure afresh.
      this.slow = 0
      return refuted && this.apply()
    }
    if (now - this.start <= WARMUP_MS) return false

    if (this.step < STEPS.length - 1) {
      if (this.slow <= SLOW) return false
      this.step++
      this.slow = 0
      return this.apply()
    }
    const near = LIMITS.find(l => this.slow > l.min && this.slow < l.max && !this.refuted.has(l))
    this.steadyFrames = near ? this.steadyFrames + 1 : 0
    if (!near || this.steadyFrames <= LIMIT_FRAMES) return false
    this.steadyFrames = 0
    this.step = 0
    this.limit = near
    return this.apply()
  }

  private apply(): boolean {
    const [share, samples] = STEPS[this.step]!
    const scale = Math.max(this.floor, this.top * share)
    const changed = scale !== this.scale || samples !== this.samples
    this.scale = scale
    this.samples = samples
    return changed
  }
}
