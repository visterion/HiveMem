/**
 * Load limits: 60 to 90 fps while something happens, half of that after 5 s
 * without input, nothing after 60 s until the next input. Flights count as input,
 * so the caller touches during them.
 */
const HALF_AFTER_MS = 5000
const STOP_AFTER_MS = 60_000
/** Above this many frames per second some are left out (with room for the error of measuring 90). */
const MAX_FPS = 90.5

export class Pace {
  private lastInput: number | null = null
  private idle = 0
  /** Animation frames per second of the monitor, measured over one second. */
  private hz = 60
  private ticks = 0
  private windowStart: number | null = null
  private lastTick = 0
  private skipped = 0
  private turn = 0
  private lastDrawn = -Infinity

  /** True until 60 s without input, as of the last `touch` or `draw`. */
  get awake(): boolean {
    return this.idle <= STOP_AFTER_MS
  }

  /** True at full speed; only those frames say something about the GPU. */
  get full(): boolean {
    return this.idle < HALF_AFTER_MS
  }

  touch(now: number): void {
    // Coming out of the slow or stopped state, the next frame is drawn at once.
    if (this.lastInput !== null && now - this.lastInput >= HALF_AFTER_MS) {
      this.skipped = Infinity
      this.turn = 0
    }
    this.lastInput = now
    this.idle = 0
  }

  /** Call once per animation frame; true when this one is to be drawn. */
  draw(now: number): boolean {
    this.measure(now)
    this.lastInput ??= now
    this.idle = now - this.lastInput
    if (!this.awake) return false
    const target = this.full ? 60 : 30
    const every = Math.max(1, Math.floor(this.hz / target + 0.1))
    // From 91 to 113 Hz every frame is too much and every second too few: leave out one in four.
    const leaveOut = every === 1 && this.hz > MAX_FPS && ++this.turn % 4 === 0
    // The measured rate lags by up to a second: also draw when the picture is due by the clock.
    if ((++this.skipped < every || leaveOut) && now - this.lastDrawn < (0.97 * 1000) / target) return false
    this.skipped = 0
    this.lastDrawn = now
    return true
  }

  private measure(now: number): void {
    // After a pause (hidden tab, reader open) the window starts anew.
    if (this.windowStart === null || now - this.lastTick > 500) {
      this.windowStart = now
      this.ticks = 0
    } else if (now > this.lastTick) {
      this.ticks++
      if (now - this.windowStart >= 1000) {
        this.hz = (this.ticks * 1000) / (now - this.windowStart)
        this.windowStart = now
        this.ticks = 0
      }
    }
    this.lastTick = now
  }
}
