import { describe, expect, it, beforeEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory } from 'vue-router'
import { defineComponent, h } from 'vue'
import TopBar from '../../src/components/shell/TopBar.vue'
import { i18n } from '../../src/i18n'
import { useUiStore } from '../../src/stores/ui'

function stubMatchMedia(matches: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches, media: query, addEventListener: () => {}, removeEventListener: () => {},
    addListener: () => {}, removeListener: () => {}, onchange: null, dispatchEvent: () => false,
  }))
}

const Blank = defineComponent({ render: () => h('div') })
const router = createRouter({ history: createMemoryHistory(),
  routes: [
    { path: '/scans', name: 'scans', component: Blank, meta: { title: 'nav.scans' } },
  ] })

describe('TopBar', () => {
  beforeEach(() => { setActivePinia(createPinia()); i18n.global.locale.value = 'de'; localStorage.clear(); vi.unstubAllGlobals() })

  it('shows the route title only: theme and settings live on the settings page', async () => {
    stubMatchMedia(true)
    await router.push('/scans'); await router.isReady()
    const w = mount(TopBar, { global: { plugins: [router, i18n] } })
    await flushPromises()
    expect(w.text()).toContain('Scans')
    expect(w.findAll('button').length).toBe(0)
  })

  it('names the filter button and tells whether its panel is open', async () => {
    stubMatchMedia(true)
    await router.push('/scans'); await router.isReady()
    const w = mount(TopBar, { props: { canFilter: true }, global: { plugins: [router, i18n] } })
    await flushPromises()
    const btn = w.find('[data-test="mobile-filter"]')
    expect(btn.attributes('aria-label')).toBe('Filter')
    expect(btn.attributes('aria-expanded')).toBe('false')
    useUiStore().setDrawer(true)
    await flushPromises()
    expect(btn.attributes('aria-expanded')).toBe('true')
    await btn.trigger('click')
    expect(w.emitted('toggle-panel')).toHaveLength(1)
  })

  it('marks the breadcrumb root segment and separator so the mobile hide rule matches both', async () => {
    // The mobile media rule is `.crumbs > .root, .crumbs > .sep { display:none }`.
    // The test DOM does not evaluate media queries, so pin the selector targets:
    // both marker classes must exist as direct children of .crumbs, and the
    // page-title <b> must not carry either (it has to stay visible).
    stubMatchMedia(true)
    await router.push('/scans'); await router.isReady()
    const w = mount(TopBar, { global: { plugins: [router, i18n] } })
    await flushPromises()

    expect(w.find('.crumbs > .root').exists()).toBe(true)
    expect(w.find('.crumbs > .sep').exists()).toBe(true)
    const title = w.find('.crumbs > b')
    expect(title.exists()).toBe(true)
    expect(title.classes()).not.toContain('root')
    expect(title.classes()).not.toContain('sep')
  })
})
