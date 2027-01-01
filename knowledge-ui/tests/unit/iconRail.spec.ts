import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory } from 'vue-router'
import { defineComponent, h } from 'vue'
import IconRail from '../../src/components/shell/IconRail.vue'
import { i18n } from '../../src/i18n'
import { useAuthStore } from '../../src/stores/auth'

function stubMatchMedia(matches: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches, media: query, addEventListener: () => {}, removeEventListener: () => {},
    addListener: () => {}, removeListener: () => {}, onchange: null, dispatchEvent: () => false,
  }))
}

const NAMES = ['search', 'scans', 'photos', 'upload', 'realms', 'graph', 'hive', 'timemachine', 'queen', 'settings']
function makeRouter() {
  const Blank = defineComponent({ render: () => h('div') })
  return createRouter({
    history: createMemoryHistory(),
    routes: NAMES.map(name => ({ path: name === 'search' ? '/' : `/${name}`, name, component: Blank })),
  })
}

let w: VueWrapper
async function mountRail(opts: { mobile: boolean; role: string; at?: string }) {
  stubMatchMedia(opts.mobile)
  setActivePinia(createPinia())
  useAuthStore().role = opts.role as any
  const router = makeRouter()
  router.push(opts.at ?? '/'); await router.isReady()
  w = mount(IconRail, { global: { plugins: [router, i18n] }, attachTo: document.body })
  await flushPromises()
  return router
}
const labels = () => w.findAll('.rail-btn').map(b => b.find('.rail-label').text())

describe('IconRail', () => {
  beforeEach(() => { i18n.global.locale.value = 'de' })
  afterEach(() => { w.unmount(); vi.unstubAllGlobals() })

  it('desktop: every entry has a visible label and an accessible name, grouped find/explore/system', async () => {
    await mountRail({ mobile: false, role: 'admin', at: '/scans' })
    expect(labels()).toEqual(['Suche', 'Scans', 'Fotos', 'Hochladen', 'Realms', 'Graph', 'Hive', 'Time Machine', 'Queen', 'Einstellungen'])
    for (const b of w.findAll('.rail-btn')) expect(b.attributes('aria-label')).toBe(b.find('.rail-label').text())
    expect(w.findAll('.rail-group').length).toBe(3)
    expect(w.find('.rail').element.tagName).toBe('NAV')
  })

  it('marks only the current route, for the eye and for assistive technology', async () => {
    await mountRail({ mobile: false, role: 'admin', at: '/scans' })
    expect(w.findAll('.rail-btn.active').map(b => b.text())).toEqual(['Scans'])
    expect(w.findAll('[aria-current="page"]').map(b => b.text())).toEqual(['Scans'])
    expect(w.findAll('.rail-btn .hm-comb.lit')).toHaveLength(1)
    expect(w.find('.rail-btn.active .hm-comb.lit').exists()).toBe(true)
  })

  it('hides admin entries from non-admins', async () => {
    await mountRail({ mobile: false, role: 'reader' })
    expect(labels()).not.toContain('Queen')
  })

  it('mobile: five entries, the fifth opens the sheet with the rest', async () => {
    const router = await mountRail({ mobile: true, role: 'admin' })
    expect(labels()).toEqual(['Suche', 'Scans', 'Fotos', 'Hochladen', 'Mehr'])
    const more = w.find('[data-test="nav-more"]')
    expect(more.attributes('aria-expanded')).toBe('false')

    await more.trigger('click')
    expect(more.attributes('aria-expanded')).toBe('true')
    const sheet = w.find('[data-test="nav-more-sheet"]')
    expect((sheet.element as HTMLDialogElement).open).toBe(true)
    expect(sheet.findAll('.more-nm').map(n => n.text())).toEqual(['Realms', 'Graph', 'Hive', 'Time Machine', 'Queen', 'Einstellungen'])

    await sheet.find('[data-test="more-timemachine"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('timemachine')
    expect(w.find('[data-test="nav-more-sheet"]').exists()).toBe(false)
    expect(w.find('[data-test="nav-more"]').classes()).toContain('active')
  })

  it('mobile: the sheet has no Queen for non-admins and closes with its button', async () => {
    await mountRail({ mobile: true, role: 'writer' })
    await w.find('[data-test="nav-more"]').trigger('click')
    expect(w.find('[data-test="more-queen"]').exists()).toBe(false)
    await w.find('[data-test="nav-more-close"]').trigger('click')
    await flushPromises()
    expect(w.find('[data-test="nav-more-sheet"]').exists()).toBe(false)
  })

  it('mobile: browser back closes the sheet and stays on the page', async () => {
    const router = await mountRail({ mobile: true, role: 'admin', at: '/scans' })
    const push = vi.spyOn(history, 'pushState')
    await w.find('[data-test="nav-more"]').trigger('click')
    expect(push).toHaveBeenCalledTimes(1)
    window.dispatchEvent(new PopStateEvent('popstate'))
    await flushPromises()
    expect(w.find('[data-test="nav-more-sheet"]').exists()).toBe(false)
    expect(router.currentRoute.value.name).toBe('scans')
    push.mockRestore()
  })

  it('mobile: the sheet closes on a query-only route change', async () => {
    const router = await mountRail({ mobile: true, role: 'admin' })
    await w.find('[data-test="nav-more"]').trigger('click')
    await router.push({ query: { realm: 'garden' } })
    await flushPromises()
    expect(w.find('[data-test="nav-more-sheet"]').exists()).toBe(false)
  })
})
