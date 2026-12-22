import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'

// pixi's Application throws when it is destroyed before init() has resolved: its
// plugins (resize, ticker) only exist afterwards.
import { i18n } from '../../src/i18n'

const { apps } = vi.hoisted(() => ({ apps: [] as any[] }))
vi.mock('pixi.js', () => {
  class Application {
    ready = false
    destroy = vi.fn(() => { if (!this.ready) throw new TypeError('this._cancelResize is not a function') })
    finish!: () => void
    init = vi.fn(() => new Promise<void>(r => { this.finish = () => { this.ready = true; r() } }))
    constructor() { apps.push(this) }
  }
  return { Application, Container: class {}, Sprite: class {}, Graphics: class {}, Text: class {}, TextStyle: class {}, Texture: {} }
})
vi.mock('../../src/components/canvas/filters', () => ({}))

const { default: SphereCanvas } = await import('../../src/components/canvas/SphereCanvas.vue')

describe('SphereCanvas removed while pixi is still starting', () => {
  beforeEach(() => { setActivePinia(createPinia()); apps.length = 0 })
  afterEach(() => vi.restoreAllMocks())

  it('leaves the rest of the app working and frees the canvas once init is through', async () => {
    const show = ref(true)
    const Host = defineComponent({ render: () => show.value ? h(SphereCanvas) : h('p', 'load error') })
    const w = mount(Host, { global: { plugins: [i18n] } })
    show.value = false // the stream answered 503 at once: HomeRoute swaps in the error
    await nextTick()
    expect(w.text()).toBe('load error')
    expect(apps[0].destroy).not.toHaveBeenCalled()

    apps[0].finish()
    await flushPromises()
    expect(apps[0].destroy).toHaveBeenCalledTimes(1)
  })

  it('leaving the page during init throws nothing', async () => {
    const w = mount(SphereCanvas, { global: { plugins: [i18n] } })
    expect(() => w.unmount()).not.toThrow()
    apps[0].finish()
    await flushPromises()
    expect(apps[0].destroy).toHaveBeenCalledTimes(1)
  })
})
