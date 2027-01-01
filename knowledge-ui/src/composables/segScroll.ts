import type { Directive } from 'vue'

// For a .hm-seg whose options may not all fit: marks the sides where more of them wait (the style
// fades those edges), and keeps the chosen and the focused option clear of the fade.

/** A little wider than the fade in controls.css. */
const CLEAR = 32
const CHOSEN = '[aria-pressed="true"], [aria-selected="true"], [aria-checked="true"]'

interface State { chosen: Element | null; stop: () => void }
const states = new WeakMap<HTMLElement, State>()

function mark(el: HTMLElement) {
  const rest = el.scrollWidth - el.clientWidth - el.scrollLeft
  const more = [el.scrollLeft > 1 && 'start', rest > 1 && 'end'].filter(Boolean).join(' ')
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

export const vSegScroll: Directive<HTMLElement> = {
  mounted(el) {
    const state: State = { chosen: el.querySelector(CHOSEN), stop: () => {} }
    const onScroll = () => mark(el)
    // Keyboard only: moving the option under a pressed mouse button would lose the click.
    const onFocus = (e: FocusEvent) => {
      if ((e.target as Element).matches(':focus-visible')) reveal(el, e.target as Element)
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    el.addEventListener('focusin', onFocus)
    // The options too: their width changes with the language, a count or a late web font.
    const sizes = typeof ResizeObserver === 'undefined' ? null
      : new ResizeObserver(() => { reveal(el, state.chosen); mark(el) })
    for (const box of [el, ...el.children]) sizes?.observe(box)
    state.stop = () => {
      sizes?.disconnect()
      el.removeEventListener('scroll', onScroll)
      el.removeEventListener('focusin', onFocus)
    }
    states.set(el, state)
    reveal(el, state.chosen)
    mark(el)
  },
  updated(el) {
    const state = states.get(el)
    const chosen = el.querySelector(CHOSEN)
    // Only a new choice: a background refresh must not take back what the user scrolled to.
    if (state && chosen !== state.chosen) reveal(el, state.chosen = chosen)
    mark(el)
  },
  beforeUnmount(el) {
    states.get(el)?.stop()
  },
}
