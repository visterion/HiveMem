/** What happens in the film, and when. Recorded by film.mjs. */

/** Length of the film. */
export const SECONDS = 24.6
/** The part that also works alone: from the question to the answer. */
export const SHORT = [2, 9.6]

/** Runs in the page once it is open; `lead` is the time in seconds recorded before the film starts. */
export function installScript({ lead }) {
  const TICK = 1 / 60
  /** Time for lights, bees and camera to get going before the first picture. */
  const WARM_UP = 3
  const LINE = 'Everything you know, connected.'
  const WORD = 'migration'
  /** From cell to cell, and back to the whole. */
  const JUMP = 11.95
  const JUMP_SECONDS = 3.2
  const RETURN = 17.6
  const TITLE = 21
  const NEXT = 'Swallows migrate in short hops'

  const $ = selector => document.querySelector(selector)
  const clamp = v => Math.min(1, Math.max(0, v))
  /** 0 to 1 between two moments, soft at both ends. */
  const soft = (t, from, to) => { const x = clamp((t - from) / (to - from)); return x * x * x * (x * (6 * x - 15) + 10) }
  const clock = window.__clock
  let hive

  /* ---- on top of the app: pointer and title ---- */

  function addOverlay() {
    const style = document.createElement('style')
    style.textContent = `
      #film { position:fixed; inset:0; z-index:9999; pointer-events:none; }
      #film .end { position:absolute; inset:0; display:grid; place-content:center; justify-items:center; opacity:0;
        background:radial-gradient(62% 62% at 50% 50%, rgba(7,12,41,.84) 15%, rgba(7,12,41,.55) 60%, rgba(7,12,41,.2)); }
      #film b { font:600 128px/1.1 var(--font-display); letter-spacing:-.03em; padding-bottom:.06em;
        background:var(--grad-title); -webkit-background-clip:text; background-clip:text; color:transparent; }
      #film p { margin:6px 0 0; font:500 29px/1.3 var(--font-sans); color:var(--text-0); }
      #film svg { position:absolute; left:0; top:0; width:30px; height:30px; overflow:visible; opacity:0;
        filter:drop-shadow(0 2px 5px rgba(2,4,18,.8)); }
      #film i { position:absolute; left:-32px; top:-32px; width:64px; height:64px; border-radius:50%; opacity:0;
        border:3px solid var(--honey-bright); }
      .labels span { text-shadow:0 0 2px #070C29, 0 0 5px #070C29, 0 0 9px #070C29, 0 1px 2px #070C29 !important; }
      .tools { visibility:hidden; }
      input { caret-color:var(--honey); }
      h2:focus-visible { outline:none !important; }`
    document.head.append(style)
    const film = document.createElement('div')
    film.id = 'film'
    film.innerHTML = `<div class="end"><b>HiveMem</b><p>${LINE}</p></div><i></i>
      <svg viewBox="0 0 30 30"><path d="M3 2v22l6-5.4 3.9 9 4.1-1.8-3.9-8.8 8.1-.6z" fill="#FFF8EC" stroke="#070C29" stroke-width="1.6" stroke-linejoin="round"/></svg>`
    document.body.append(film)
  }

  /* ---- the pointer ---- */

  const pointer = { x: 760, y: 700, from: null, to: null, start: 0, end: 0, shown: 0, pressed: -9, over: null, canvas: false }

  /** Middle of an element, or of a cell in the 3D view. */
  const middle = (selector, dx = 0.5) => () => {
    const box = $(selector).getBoundingClientRect()
    return { x: box.x + box.width * dx, y: box.y + box.height / 2 }
  }
  const cell = title => () => {
    const node = hive.nodes.find(n => n?.name === title)
    return hive.view.project(node.drawn)
  }
  const go = (to, takes) => t => Object.assign(pointer, { from: { x: pointer.x, y: pointer.y }, to, start: t, end: t + takes })

  function movePointer(t) {
    if (!pointer.to) return
    const goal = pointer.to()
    const k = soft(t, pointer.start, pointer.end)
    // A slight arc, as from a wrist.
    const bow = Math.sin(Math.PI * k) * 0.06
    const [dx, dy] = [goal.x - pointer.from.x, goal.y - pointer.from.y]
    pointer.x = pointer.from.x + dx * k - dy * bow
    pointer.y = pointer.from.y + dy * k + dx * bow
    touch('pointermove')
  }
  /** Tells the app about the pointer, as a mouse would. */
  function touch(type) {
    const at = document.elementFromPoint(pointer.x, pointer.y)
    if (!at) return
    const event = (name, bubbles = true) => new PointerEvent(name, {
      bubbles, clientX: pointer.x, clientY: pointer.y, pointerType: 'mouse', pointerId: 1, isPrimary: true, button: name === 'pointermove' ? -1 : 0,
    })
    const button = at.closest('button')
    if (button !== pointer.over) {
      pointer.over?.dispatchEvent(event('pointerleave', false))
      if (pointer.over) pointer.over.style.background = ''
      button?.dispatchEvent(event('pointerenter', false))
      // :hover only follows a real mouse.
      if (button) button.style.background = 'var(--honey-dim)'
      pointer.over = button
    }
    const canvas = at.tagName === 'CANVAS'
    if (pointer.canvas && !canvas) $('canvas').dispatchEvent(event('pointerleave', false))
    pointer.canvas = canvas
    at.dispatchEvent(event(type))
  }
  const press = t => {
    pointer.pressed = t
    pointer.to = null
    touch('pointerdown')
    const at = document.elementFromPoint(pointer.x, pointer.y)
    touch('pointerup')
    const input = at.closest('.field')?.querySelector('input')
    if (input) input.focus()
    else if (at.closest('button')) at.closest('button').click()
  }
  const show = on => t => { pointer.fade = { from: pointer.shown, to: on, start: t } }

  /* ---- the camera ---- */

  /** In front of the middle plate, which catches the light from here. */
  const START = { at: [0, 3, 73], target: [3, -2, 0] }
  /** Room for the list of hits beside the hive. */
  const SEARCH = { at: [12, 12, 84], target: [9, -8, 0] }
  const WHOLE = { at: [20, 17, 104], target: [11, 1, 0] }
  /** CSS px that search field and list take from the left side; the picture moves over by half of them. */
  const FIELD = 110
  const LIST = 260

  /** Flies from where the camera is, or from `from`, with a soft start and a long way of slowing down. */
  const fly = (to, takes, from) => t => {
    const { view } = hive
    const vector = list => view.camera.position.clone().set(...list)
    const [a, c] = from ? [vector(from.at), vector(from.target)] : [view.camera.position.clone(), view.controls.target.clone()]
    const [b, d] = [vector(to.at), vector(to.target)]
    view.flight = {
      // The view adapts these two when the page changes its size; this flight does not use them.
      to: b.clone(), targetTo: d.clone(),
      film: now => {
        const k = soft(Math.pow(clamp((now - t) / takes), 0.7), 0, 1)
        view.camera.position.lerpVectors(a, b, k)
        view.controls.target.lerpVectors(c, d, k)
        // Never quite still: a slow push towards the hive.
        const near = 1 - 0.006 * (now - t)
        view.camera.position.sub(view.controls.target).multiplyScalar(near).add(view.controls.target)
        view.camera.lookAt(view.controls.target)
      },
    }
  }
  /** The picture moves over for list and panel like something with weight, not with a jerk. */
  const shift = { x: 0, speed: 0 }
  function takeOverShift() {
    const { view } = hive
    shift.x = -FIELD / 2
    Object.defineProperty(view.shift, 'x', { get: () => shift.x, set: () => {} })
  }
  function moveShift() {
    const PULL = 4.2
    shift.speed += (PULL * PULL * (hive.view.inset.right / 2 - shift.x) - 2 * PULL * shift.speed) * TICK
    shift.x += shift.speed * TICK
  }

  /**
   * Flights of the film follow its own clock, those of the app stay as they are. Only the one from realm to
   * realm takes longer and swings out, so that the hive and the link are in view on the way.
   */
  function takeOverFlights() {
    const { view } = hive
    const own = view.fly.bind(view)
    view.fly = (flight, dt) => {
      if (flight.film) { flight.film(time); return }
      if (time > JUMP && time < RETURN) {
        flight.begin ??= time
        const x = (time - flight.begin) / JUMP_SECONDS
        if (x < 1) {
          const out = flight.from.clone().add(flight.to).sub(flight.targetFrom).sub(flight.targetTo).normalize()
          const k = soft(x, 0, 1)
          view.camera.position.lerpVectors(flight.from, flight.to, k).addScaledVector(out, Math.sin(Math.PI * k) ** 2 * 62)
          view.controls.target.lerpVectors(flight.targetFrom, flight.targetTo, k)
          view.camera.lookAt(view.controls.target)
          return
        }
        flight.t = 1
      }
      own(flight, dt)
    }
  }

  /* ---- what happens ---- */

  const type = text => {
    const input = $('[data-test=hive-search]')
    input.value = text
    input.dispatchEvent(new InputEvent('input', { bubbles: true }))
  }
  const escape = () => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))

  const script = [
    [-lead, fly(SEARCH, 8, START)],
    [0.8, show(1)], [0.8, go(middle('.field', 0.4), 0.95)],
    [1.85, press],
    ...[...WORD].map((_, i) => [2.1 + i * 0.12, () => type(WORD.slice(0, i + 1))]),
    [4.9, go(middle('[data-test=hive-hit]', 0.6), 0.8)],
    [5.85, press], [6.05, show(0)],
    [10.7, show(1)], [10.7, go(cell(NEXT), 1)],
    [JUMP, press], [JUMP + 0.2, show(0)],
    [RETURN, escape], [RETURN + 0.05, escape], [RETURN + 0.1, fly(WHOLE, 4.6)],
  ].sort((a, b) => a[0] - b[0])

  function paintOverlay(t) {
    const { fade } = pointer
    if (fade) pointer.shown = fade.from + (fade.to - fade.from) * soft(t, fade.start, fade.start + 0.35)
    const since = t - pointer.pressed
    const dip = since < 0.3 ? 1 - 0.16 * Math.sin((Math.PI * since) / 0.3) : 1
    const at = `translate(${pointer.x}px,${pointer.y}px)`
    const arrow = $('#film svg')
    arrow.style.opacity = pointer.shown
    arrow.style.transform = `${at} translate(-3px,-2px) scale(${dip})`
    arrow.style.transformOrigin = '3px 2px'
    const ring = $('#film i')
    const k = clamp(since / 0.6)
    ring.style.opacity = since >= 0 && k < 1 ? (1 - k) * 0.9 : 0
    ring.style.transform = `${at} scale(${0.25 + 0.75 * (1 - (1 - k) ** 3)})`

    const title = soft(t, TITLE, TITLE + 1)
    $('#film .end').style.opacity = title
    // Names and search field make room for the title.
    $('.labels').style.opacity = $('.overlay').style.opacity = 1 - title
    const line = soft(t, TITLE + 0.5, TITLE + 1.4)
    $('#film p').style.opacity = line
    $('#film p').style.transform = `translateY(${(1 - line) * 10}px)`
  }

  /* ---- frame by frame ---- */

  let drawing = false
  /** Second of the film. */
  let time = -lead
  let tick = Math.round(-WARM_UP / TICK)
  let done = 0

  async function step(draw) {
    const t = time = tick * TICK - lead
    drawing = draw
    if (t < 5.8) hive.view.inset = { right: -FIELD - (LIST - FIELD) * soft(t, 2, 4), bottom: 0 }
    while (script[done] && script[done][0] <= t + 1e-9) script[done++][1](t)
    moveShift()
    movePointer(t)
    // The app saves power when nobody touches it; here somebody always does.
    window.dispatchEvent(new Event('touchmove'))
    await clock.tick(1000 * TICK)
    paintOverlay(t)
    tick++
  }

  window.__film = {
    async ready() {
      await clock.load('the 3D view with the demo world', () => window.__hive?.input && $('[data-test=graph-full]'))
      $('[data-test=graph-full]').click()
      addOverlay()
      const fonts = ['600 22px Figtree', '400 15px "IBM Plex Sans"', '500 15px "IBM Plex Sans"', '600 15px "IBM Plex Sans"', '700 15px "IBM Plex Sans"']
      const loaded = await Promise.all(fonts.map(f => document.fonts.load(f)))
      if (loaded.some(f => !f.length)) throw new Error('fonts are missing')
      hive = window.__hive
      hive.quality && (hive.quality.frame = () => false)
      takeOverFlights()
      takeOverShift()
      fly(START, 1, START)(-9)
      const draw = hive.picture.draw.bind(hive.picture)
      hive.picture.draw = (...a) => { if (drawing) draw(...a) }
      let settled = 0
      await clock.load('the page to settle', () => settled++ > 30)
      await clock.start()
      for (; tick < 0;) await step(false)
    },
    /** Runs up to a tick and draws it; tick 0 is the first picture. */
    async seek(to) {
      while (tick < to) await step(false)
      await step(true)
      await clock.shown()
    },
  }
}
