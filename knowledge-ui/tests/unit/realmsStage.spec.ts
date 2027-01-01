import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory } from 'vue-router'
import RealmsStage from '../../src/components/realms/RealmsStage.vue'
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

function seed() {
  const s = useRealmsStore()
  s.realms = [
    { id: 'work', count: 80, color: 'var(--r-7)' },
    { id: 'private', count: 40, color: 'var(--r-2)' },
  ]
  s.loaded = true
  return s
}

describe('RealmsStage', () => {
  beforeEach(() => { setActivePinia(createPinia()); i18n.global.locale.value = 'de'; vi.useFakeTimers() })
  afterEach(() => vi.useRealTimers())

  it('renders one card per realm with proportional spark widths', async () => {
    seed()
    const router = makeRouter(); router.push('/realms'); await router.isReady()
    const w = mount(RealmsStage, { global: { plugins: [router, i18n] } })
    await flushPromises()

    const cards = w.findAll('.realm-card')
    expect(cards.length).toBe(2)
    // footer shows the count once, not duplicated ("80 Zellen", never "80 80")
    expect(cards[0].find('.rc-foot').text()).toContain('80 Zellen')
    expect(cards[0].find('.rc-foot').text()).not.toMatch(/80\s+80/)
    const sparks = w.findAll('.rc-spark span')
    expect(sparks[0].attributes('style')).toContain('width: 100%') // max count → full
    expect(sparks[1].attributes('style')).toContain('width: 50%')  // 40/80
  })

  it('marks every realm with a comb in its own tone and its initial', async () => {
    const s = seed()
    s.realms = [...s.realms, { id: 'none', count: 1, color: 'var(--text-2)' }]
    const router = makeRouter(); router.push('/realms'); await router.isReady()
    const w = mount(RealmsStage, { global: { plugins: [router, i18n] } })
    await flushPromises()

    const combs = w.findAll('.realm-comb')
    expect(combs.map((c) => c.text())).toEqual(['W', 'P', 'O'])
    expect(combs.map((c) => c.attributes('style')!.match(/--c: (#\w{6})/)?.[1])).toEqual(['#5B78F0', '#FFCF7A', '#AEB3D1'])
    // Every shape finds its own gradient: ids may not repeat on the page.
    const ids = w.findAll('linearGradient').map((g) => g.attributes('id'))
    expect(new Set(ids).size).toBe(12)
    expect(w.findAll('polygon').map((p) => p.attributes('fill'))).toEqual(ids.map((id) => `url(#${id})`))
  })

  it('drills into /?realm=<id> on card click', async () => {
    seed()
    const router = makeRouter(); const spy = vi.spyOn(router, 'push')
    router.push('/realms'); await router.isReady()
    const w = mount(RealmsStage, { global: { plugins: [router, i18n] } })
    await flushPromises()

    await w.findAll('.realm-card')[0].trigger('click')
    expect(spy).toHaveBeenCalledWith({ path: '/', query: { realm: 'work' } })
  })

  it('states the size of the store and no privacy promise', async () => {
    seed()
    const router = makeRouter(); router.push('/realms'); await router.isReady()
    const w = mount(RealmsStage, { global: { plugins: [router, i18n] } })
    await flushPromises()

    expect(w.find('h1').text()).toBe('Realms')
    expect(w.find('.realms-sub').text()).toBe('2 Bereiche, 120 Zellen')
    expect(w.text()).not.toMatch(/lokal|cloud|maschine|routing/i)
  })

  it('shows the description in the UI language, and none for an unknown realm', async () => {
    const s = seed()
    s.realms = [...s.realms, { id: 'gardening', count: 1, color: '#123456' }]
    i18n.global.locale.value = 'en'
    const router = makeRouter(); router.push('/realms'); await router.isReady()
    const w = mount(RealmsStage, { global: { plugins: [router, i18n] } })
    await flushPromises()

    const cards = w.findAll('.realm-card')
    expect(cards[0].find('.rc-desc').text()).toBe('Projects, meetings, tasks')
    expect(cards[2].find('.rc-desc').exists()).toBe(false)
  })

  it('shows the cells without a realm as "Ohne Realm"', async () => {
    const s = seed()
    s.realms = [{ id: 'none', count: 1, color: 'var(--text-2)' }]
    const router = makeRouter(); router.push('/realms'); await router.isReady()
    const w = mount(RealmsStage, { global: { plugins: [router, i18n] } })
    await flushPromises()
    expect(w.find('.rc-name').text()).toBe('Ohne Realm')
  })

  it('offers a retry when the realms could not be loaded', async () => {
    const s = useRealmsStore()
    const load = vi.spyOn(s, 'loadRealms').mockResolvedValue(undefined)
    s.failed = true
    const router = makeRouter(); router.push('/realms'); await router.isReady()
    const w = mount(RealmsStage, { global: { plugins: [router, i18n] } })
    await flushPromises()

    expect(w.find('[role="alert"]').text()).toContain('Daten konnten nicht geladen werden.')
    load.mockClear()
    await w.find('[role="alert"] button').trigger('click')
    expect(load).toHaveBeenCalledTimes(1)
  })
})
