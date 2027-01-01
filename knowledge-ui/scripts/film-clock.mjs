/**
 * Runs in the page before anything else: timers, dates, animation frames, CSS animations and random
 * numbers all follow one clock that only moves when `window.__clock.tick()` is called.
 */
export function installClock() {
  const real = {
    setTimeout: window.setTimeout.bind(window),
    frame: window.requestAnimationFrame.bind(window),
    now: performance.now.bind(performance),
  }
  const EPOCH = Date.parse('2026-09-20T18:05:00Z')
  /** Later than any loading takes, in ms. */
  const START = 600_000
  let now = 0
  let ids = 0
  const timers = new Map()
  let frames = new Map()

  const RealDate = Date
  window.Date = class extends RealDate {
    constructor(...args) { super(...(args.length ? args : [EPOCH + now])) }
    static now() { return EPOCH + now }
  }
  performance.now = () => now
  // The stage tells a tap from a hold by the time between two events.
  Object.defineProperty(Event.prototype, 'timeStamp', { get: () => now })

  const add = (fn, ms, args, every) => {
    timers.set(++ids, { at: now + Math.max(0, Number(ms) || 0), fn, args, every: every ? Math.max(1, Number(ms) || 0) : 0 })
    return ids
  }
  window.setTimeout = (fn, ms, ...args) => add(fn, ms, args, false)
  window.setInterval = (fn, ms, ...args) => add(fn, ms, args, true)
  window.clearTimeout = window.clearInterval = id => { timers.delete(id) }
  window.requestAnimationFrame = fn => { frames.set(++ids, fn); return ids }
  window.cancelAnimationFrame = id => { frames.delete(id) }
  window.requestIdleCallback = fn => add(() => fn({ didTimeout: false, timeRemaining: () => 10 }), 1, [], false)
  window.cancelIdleCallback = window.clearTimeout

  let random = 1
  Math.random = () => {
    random = (random + 0x6d2b79f5) | 0
    let t = Math.imul(random ^ (random >>> 15), 1 | random)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }

  /** Lets everything that waits for a promise run. */
  const channel = new MessageChannel()
  const waiting = []
  channel.port1.onmessage = () => waiting.shift()()
  const settle = () => new Promise(done => { waiting.push(done); channel.port2.postMessage(0) })

  async function runTimers() {
    for (;;) {
      let next = null
      for (const [id, timer] of timers) if (timer.at <= now && (!next || timer.at < next.timer.at)) next = { id, timer }
      if (!next) return
      const { id, timer } = next
      if (timer.every) timer.at += timer.every
      else timers.delete(id)
      if (typeof timer.fn === 'function') timer.fn(...timer.args)
      await settle()
    }
  }

  const born = new WeakMap()
  function moveAnimations() {
    for (const animation of document.getAnimations()) {
      if (!born.has(animation)) {
        born.set(animation, now)
        animation.pause()
      }
      const at = now - born.get(animation)
      if (at >= animation.effect.getComputedTiming().endTime) animation.finish()
      else animation.currentTime = at
    }
  }

  window.__clock = {
    get now() { return now },
    /** While the page loads: timers run, but nothing is drawn. The time this takes does not count. */
    async load(what, until, limit = 60_000) {
      const end = real.now() + limit
      while (!until()) {
        if (real.now() > end) throw new Error(`waited ${limit / 1000} s for ${what}`)
        now += 10
        await runTimers()
        moveAnimations()
        await new Promise(done => real.setTimeout(done, 10))
      }
    },
    /** From here on every recording is the same, however long the loading took. */
    async start() {
      for (const timer of timers.values()) timer.at = START + timer.every
      now = START
      for (const animation of document.getAnimations()) born.set(animation, now)
      random = 1
      await runTimers()
    },
    /** Waits until the browser has really put the page on the screen. */
    shown: () => new Promise(done => real.frame(() => real.frame(done))),
    async tick(ms) {
      now += ms
      await runTimers()
      const due = frames
      frames = new Map()
      for (const fn of due.values()) fn(now)
      await settle()
      moveAnimations()
    },
  }
}
