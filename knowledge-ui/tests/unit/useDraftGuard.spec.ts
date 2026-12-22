import { describe, it, expect, afterEach } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { useDraftGuard, type DraftGuard } from '../../src/composables/useDraftGuard'

const dirty = ref(false)
let guard: DraftGuard
let w: VueWrapper | null = null
const Host = defineComponent({
  setup() { guard = useDraftGuard(() => dirty.value); return () => h('div') },
})

function setup(plugins: unknown[] = []) {
  dirty.value = false
  w = mount(Host, { global: { plugins: plugins as never[] } })
}
async function setupWithRouter() {
  const page = { template: '<div/>' }
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/', component: page }, { path: '/other', component: page }],
  })
  await router.push('/')
  setup([router])
  return router
}

afterEach(() => { w?.unmount(); w = null })

describe('useDraftGuard', () => {
  it('lets a clean draft go without a question', async () => {
    setup()
    await expect(guard.confirmDiscard()).resolves.toBe(true)
    expect(guard.asking.value).toBe(false)
  })

  it('asks for a dirty draft and passes the answer on', async () => {
    setup()
    dirty.value = true
    const kept = guard.confirmDiscard()
    expect(guard.asking.value).toBe(true)
    guard.answer(false)
    await expect(kept).resolves.toBe(false)
    expect(guard.asking.value).toBe(false)

    const dropped = guard.confirmDiscard()
    guard.answer(true)
    await expect(dropped).resolves.toBe(true)
  })

  it('keeps the draft for an exit that a newer one replaces', async () => {
    setup()
    dirty.value = true
    const first = guard.confirmDiscard()
    const second = guard.confirmDiscard()
    await expect(first).resolves.toBe(false)
    guard.answer(true)
    await expect(second).resolves.toBe(true)
  })

  it('releases a waiting exit when the editor goes away (saved meanwhile)', async () => {
    setup()
    dirty.value = true
    const waiting = guard.confirmDiscard()
    w!.unmount(); w = null
    await expect(waiting).resolves.toBe(true)
  })

  it('holds a route change until answered, but ignores query-only changes', async () => {
    const router = await setupWithRouter()
    dirty.value = true

    await router.push('/?cell=x')
    expect(router.currentRoute.value.fullPath).toBe('/?cell=x')

    const nav = router.push('/other')
    await flushPromises()
    expect(guard.asking.value).toBe(true)
    guard.answer(false)
    await nav
    expect(router.currentRoute.value.path).toBe('/')

    const again = router.push('/other')
    await flushPromises()
    guard.answer(true)
    await again
    expect(router.currentRoute.value.path).toBe('/other')
  })

  it('stops guarding once unmounted', async () => {
    const router = await setupWithRouter()
    dirty.value = true
    w!.unmount(); w = null
    await router.push('/other')
    expect(router.currentRoute.value.path).toBe('/other')
  })

  it('warns before the tab closes only while dirty', () => {
    setup()
    const fire = () => {
      const e = new Event('beforeunload', { cancelable: true })
      window.dispatchEvent(e)
      return e.defaultPrevented
    }
    expect(fire()).toBe(false)
    dirty.value = true
    expect(fire()).toBe(true)
  })
})
