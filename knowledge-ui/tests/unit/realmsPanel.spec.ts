import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory } from 'vue-router'
import RealmsPanel from '../../src/components/realms/RealmsPanel.vue'
import { i18n } from '../../src/i18n'
import { useRealmsStore } from '../../src/stores/realms'

function makeRouter() {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'search', component: { template: '<div/>' } },
      { path: '/realms', name: 'realms', component: { template: '<div/>' } },
    ],
  })
}

describe('RealmsPanel', () => {
  beforeEach(() => { setActivePinia(createPinia()); i18n.global.locale.value = 'de'; vi.useFakeTimers() })
  afterEach(() => vi.useRealTimers())

  it('renders one button per realm and claims nothing about local or cloud storage', async () => {
    const s = useRealmsStore()
    // seed directly so onMounted's loadRealms skips (loaded guard)
    s.realms = [
      { id: 'private', count: 61, color: 'var(--r-private)' },
      { id: 'work', count: 1112, color: 'var(--r-work)' },
    ]
    s.loaded = true

    const router = makeRouter()
    router.push('/realms'); await router.isReady()
    const w = mount(RealmsPanel, { global: { plugins: [router, i18n] } })
    await flushPromises()

    expect(w.findAll('button.realm-li').length).toBe(2)
    expect(w.text()).toContain('1.112 Zellen')
    expect(w.find('.panel-sub').text()).toBe('2 Bereiche, 1.173 Zellen')
    expect(w.text()).not.toMatch(/lokal|cloud/i)
    expect(w.findAll('.realm-li svg').length).toBe(0)
  })

  it('renders a realm without an id as "Ohne Realm" instead of throwing', async () => {
    const s = useRealmsStore()
    s.realms = [{ id: null as unknown as string, count: 3, color: 'var(--text-2)' }]
    s.loaded = true
    const router = makeRouter()
    const spy = vi.spyOn(router, 'push')
    router.push('/realms'); await router.isReady()
    const w = mount(RealmsPanel, { global: { plugins: [router, i18n] } })
    await flushPromises()

    expect(w.find('.realm-li').text()).toContain('Ohne Realm')
    await w.find('.realm-li').trigger('click')
    expect(spy).toHaveBeenLastCalledWith({ path: '/', query: { realm: 'none' } })
  })

  it('drills into /?realm=<id> on click', async () => {
    const s = useRealmsStore()
    s.realms = [{ id: 'work', count: 112, color: 'var(--r-work)' }]
    s.loaded = true
    const router = makeRouter()
    const spy = vi.spyOn(router, 'push')
    router.push('/realms'); await router.isReady()
    const w = mount(RealmsPanel, { global: { plugins: [router, i18n] } })
    await flushPromises()

    await w.find('.realm-li').trigger('click')
    expect(spy).toHaveBeenCalledWith({ path: '/', query: { realm: 'work' } })
  })
})
