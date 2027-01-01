import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import { useCanvasStore } from '../../src/stores/canvas'
import CinemaRoute from '../../src/pages/CinemaRoute.vue'

vi.mock('vue-router', () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock('@tresjs/core', () => ({ __esModule: true, TresCanvas: { name: 'TresCanvas', template: '<div class="scene"><slot /></div>' } }))
// Stubs do not stop the loaders of async components, and these two bring three.js.
vi.mock('../../src/components/hive/CyberBees.vue', () => ({ __esModule: true, default: { template: '<i />' } }))
vi.mock('../../src/components/hive/HiveFloor.vue', () => ({ __esModule: true, default: { template: '<i />' } }))

describe('CinemaRoute', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('shows the scene with the sphere in it', async () => {
    useCanvasStore().loaded = true
    const w = mount(CinemaRoute, {
      global: { stubs: { HiveSphere: { template: '<i class="sphere" />' }, CyberBees: true, HiveFloor: true, VBtn: true, LoadError: true, TresPerspectiveCamera: true, TresAmbientLight: true } },
    })
    await vi.waitFor(async () => {
      await flushPromises()
      expect(w.find('.scene .sphere').exists()).toBe(true)
    })
  })
})
