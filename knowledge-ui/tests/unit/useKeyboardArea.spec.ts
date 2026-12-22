import { describe, it, expect, afterEach } from 'vitest'
import { defineComponent, h } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import { useKeyboardArea, type KeyboardArea } from '../../src/composables/useKeyboardArea'

const original = Object.getOwnPropertyDescriptor(window, 'visualViewport')
let w: VueWrapper
function setup() {
  const vv = Object.assign(new EventTarget(), { height: window.innerHeight, offsetTop: 0, scale: 1 })
  Object.defineProperty(window, 'visualViewport', { value: vv, configurable: true })
  let area!: KeyboardArea
  w = mount(defineComponent({ setup() { area = useKeyboardArea(); return () => h('div') } }))
  const change = (props: Partial<typeof vv>) => { Object.assign(vv, props); vv.dispatchEvent(new Event('resize')) }
  return { area, change }
}
afterEach(() => {
  w.unmount()
  if (original) Object.defineProperty(window, 'visualViewport', original)
  else delete (window as unknown as Record<string, unknown>).visualViewport
})

describe('useKeyboardArea', () => {
  it('reports the visible area and what the keyboard covers at the bottom', () => {
    const { area, change } = setup()
    expect(area.value).toBeNull()
    change({ height: window.innerHeight - 340, offsetTop: 40 })
    expect(area.value).toEqual({ top: 40, height: window.innerHeight - 340, covered: 300 })
    change({ height: window.innerHeight, offsetTop: 0 })
    expect(area.value).toBeNull()
  })

  it('ignores a browser bar and pinch zoom', () => {
    const { area, change } = setup()
    change({ height: window.innerHeight - 50 })
    expect(area.value).toBeNull()
    change({ height: window.innerHeight / 2, scale: 2 })
    expect(area.value).toBeNull()
  })
})
