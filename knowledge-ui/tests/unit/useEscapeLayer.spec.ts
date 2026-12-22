import { describe, it, expect, afterEach, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import { useEscapeLayer } from '../../src/composables/useEscapeLayer'

const mounted: VueWrapper[] = []
function layer(onEscape: () => void) {
  const w = mount(defineComponent({ setup() { useEscapeLayer(onEscape); return () => h('div') } }))
  mounted.push(w)
  return w
}
function press(init: KeyboardEventInit = {}, handled = false) {
  const e = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, ...init })
  if (handled) e.preventDefault()
  document.body.dispatchEvent(e)
}
afterEach(() => { while (mounted.length) mounted.pop()!.unmount() })

describe('useEscapeLayer', () => {
  it('closes only the top layer and hides the key from window listeners', () => {
    const bottom = vi.fn(), top = vi.fn(), page = vi.fn()
    window.addEventListener('keydown', page)
    layer(bottom)
    const upper = layer(top)
    press()
    expect(top).toHaveBeenCalledTimes(1)
    expect(bottom).not.toHaveBeenCalled()
    upper.unmount()
    press()
    expect(bottom).toHaveBeenCalledTimes(1)
    expect(page).not.toHaveBeenCalled()
    window.removeEventListener('keydown', page)
  })

  it('leaves an Escape alone that something inside already handled, or that ends an IME input', () => {
    const top = vi.fn()
    layer(top)
    press({}, true)
    press({ isComposing: true })
    press({ key: 'a' })
    expect(top).not.toHaveBeenCalled()
  })

  it('does not touch the key without a layer', () => {
    const page = vi.fn()
    window.addEventListener('keydown', page)
    press()
    expect(page).toHaveBeenCalledTimes(1)
    window.removeEventListener('keydown', page)
  })
})
