import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import SettingsRoute from '../../src/pages/SettingsRoute.vue'
import ObsidianImportDialog from '../../src/components/knowledge/ObsidianImportDialog.vue'
import { useAuthStore } from '../../src/stores/auth'
import { usePrefsStore } from '../../src/stores/prefs'
import { i18n } from '../../src/i18n'

let pinia: Pinia
const mountPage = () => mount(SettingsRoute, { global: { plugins: [i18n, pinia] } })

describe('SettingsRoute', () => {
  beforeEach(() => {
    pinia = createPinia(); setActivePinia(pinia)
    i18n.global.locale.value = 'de'
    localStorage.clear()
  })
  afterEach(() => vi.unstubAllEnvs())

  it('shows who is signed in and with which role', () => {
    const auth = useAuthStore(); auth.identity = 'tester'; auth.role = 'admin' as any
    const text = mountPage().text()
    expect(text).toContain('tester')
    expect(text).toContain('admin')
  })

  it('claims no server status it has not asked for', () => {
    const w = mountPage()
    expect(w.find('.status-badge').exists()).toBe(false)
    expect(w.text()).not.toContain('Souveränität')
    expect(w.text()).not.toMatch(/verlassen nie/)
  })

  it('sets theme, language, accent and panel width, and marks the active choice', async () => {
    const prefs = usePrefsStore(); prefs.init()
    const w = mountPage()
    const pressed = (id: string) => w.find(`[data-test="${id}"]`).attributes('aria-pressed')
    expect(pressed('theme-dark')).toBe('true')
    await w.find('[data-test="theme-light"]').trigger('click')
    expect(prefs.theme).toBe('light')
    expect(pressed('theme-dark')).toBe('false')
    expect(pressed('theme-light')).toBe('true')
    await w.find('[data-test="accent-#9BCB3C"]').trigger('click')
    expect(prefs.accent).toBe('#9BCB3C')
    await w.find('[data-test="density-compact"]').trigger('click')
    expect(prefs.density).toBe('compact')

    expect(w.text()).toContain('Darstellung')
    await w.find('[data-test="lang-en"]').trigger('click')
    await flushPromises()
    expect(w.text()).toContain('Appearance')
  })

  it('opens and closes the Obsidian import', async () => {
    const w = mountPage()
    expect(w.findComponent(ObsidianImportDialog).exists()).toBe(false)
    await w.find('[data-test="settings-import"]').trigger('click')
    const dialog = w.findComponent(ObsidianImportDialog)
    expect(dialog.exists()).toBe(true)
    dialog.vm.$emit('close')
    await flushPromises()
    expect(w.findComponent(ObsidianImportDialog).exists()).toBe(false)
  })

  it('logout button calls auth.logout', async () => {
    const spy = vi.spyOn(useAuthStore(), 'logout').mockResolvedValue(undefined)
    await mountPage().find('[data-test="logout"]').trigger('click')
    expect(spy).toHaveBeenCalled()
  })

  describe('sample data switch', () => {
    it('is offered in dev builds', () => {
      expect(mountPage().find('[data-test="mock-switch"]').attributes('aria-checked')).toBe('false')
    })
    it('is absent in production builds', () => {
      vi.stubEnv('DEV', false)
      expect(mountPage().find('[data-test="mock-section"]').exists()).toBe(false)
    })
    it('stays reachable in production while the flag is on, and says so', () => {
      vi.stubEnv('DEV', false)
      localStorage.setItem('hivemem_mock', 'true')
      const w = mountPage()
      expect(w.text()).toContain('Beispieldaten aktiv')
      expect(w.find('[data-test="mock-switch"]').attributes('aria-checked')).toBe('true')
    })
  })
})
