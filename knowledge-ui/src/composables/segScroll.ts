import type { Directive } from 'vue'

// For a .hm-seg whose options may not all fit: marks the sides where more of them wait (the style
// fades those edges), and keeps the chosen and the focused option clear of the fade.
// Where a box inside scrolls and not the control itself (Vuetify's tabs), pass its selector.

/** A little wider than the fade in controls.css. */
const CLEAR = 32
const CHOSEN = '[aria-pressed="true"], [aria-selected="true"], [aria-checked="true"]'

interface State { chosen: Element | null; scroller: HTMLElement; stop: () => void }
const states = new WeakMap<HTMLElement, State>()

function mark(el: HTMLElement, scroller: HTMLElement) {
  const rest = scroller.scrollWidth - scroller.clientWidth - scroller.scrollLeft
  const more = [scroller.scrollLeft > 1 && 'start', rest > 1 && 'end'].filter(Boolean).join(' ')
  if (more) el.dataset.more = more
  else delete el.dataset.more
}

function reveal(el: HTMLElement, option: Element | null) {
  if (!option) return
  const box = el.getBoundingClientRect()
  const { left, right } = option.getBoundingClientRect()
  if (left < box.left + CLEAR) el.scrollLeft -= box.left + CLEAR - left
  else if (right > box.right - CLEAR) el.scrollLeft += right - box.right + CLEAR
}

export const vSegScroll: Directive<HTMLElement, string | undefined> = {
  mounted(el, { value }) {
    const scroller = (value && el.querySelector<HTMLElement>(value)) || el
    const state: State = { chosen: el.querySelector(CHOSEN), scroller, stop: () => {} }
    const onScroll = () => mark(el, scroller)
    // Keyboard only: moving the option under a pressed mouse button would lose the click.
    const onFocus = (e: FocusEvent) => {
      if ((e.target as Element).matches(':focus-visible')) reveal(scroller, e.target as Element)
    }
    scroller.addEventListener('scroll', onScroll, { passive: true })
    el.addEventListener('focusin', onFocus)
    // The options too: their width changes with the language, a count or a late web font.
    const sizes = typeof ResizeObserver === 'undefined' ? null
      : new ResizeObserver(() => { reveal(scroller, state.chosen); mark(el, scroller) })
    for (const box of [scroller, ...scroller.children]) sizes?.observe(box)
    state.stop = () => {
      sizes?.disconnect()
      scroller.removeEventListener('scroll', onScroll)
      el.removeEventListener('focusin', onFocus)
    }
    states.set(el, state)
    reveal(scroller, state.chosen)
    mark(el, scroller)
  },
  updated(el) {
    const state = states.get(el)
    if (!state) return
    const chosen = el.querySelector(CHOSEN)
    // Only a new choice: a background refresh must not take back what the user scrolled to.
    if (chosen !== state.chosen) reveal(state.scroller, state.chosen = chosen)
    mark(el, state.scroller)
  },
  beforeUnmount(el) {
    states.get(el)?.stop()
  },
}
