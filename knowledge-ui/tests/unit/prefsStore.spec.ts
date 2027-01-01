import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { usePrefsStore } from '../../src/stores/prefs'

describe('prefs store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    document.documentElement.removeAttribute('data-theme')
    document.documentElement.removeAttribute('data-density')
    document.documentElement.removeAttribute('data-hive')
    document.documentElement.style.cssText = ''
  })

  it('applies defaults to <html> on init', () => {
    const p = usePrefsStore()
    p.init()
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark')
    expect(document.documentElement.getAttribute('data-density')).toBe('regular')
    expect(document.documentElement.getAttribute('data-hive')).toBe('spürbar')
  })

  it('setTheme updates data-theme and persists', () => {
    const p = usePrefsStore()
    p.init()
    p.setTheme('light')
    expect(document.documentElement.getAttribute('data-theme')).toBe('light')
    expect(JSON.parse(localStorage.getItem('hivemem_prefs')!).theme).toBe('light')
  })

  it('setDensity and setHive update data-attrs', () => {
    const p = usePrefsStore()
    p.init()
    p.setDensity('compact')
    p.setHive('stark')
    expect(document.documentElement.getAttribute('data-density')).toBe('compact')
    expect(document.documentElement.getAttribute('data-hive')).toBe('stark')
  })

  it('ignores a stored accent and keeps the other preferences', () => {
    localStorage.setItem('hivemem_prefs', JSON.stringify({ theme: 'light', accent: '#46D6E0', density: 'comfy', hive: 'subtil' }))
    const p = usePrefsStore()
    p.init()
    expect(document.documentElement.getAttribute('data-theme')).toBe('light')
    expect(document.documentElement.getAttribute('data-density')).toBe('comfy')
    expect([p.theme, p.density, p.hive]).toEqual(['light', 'comfy', 'subtil'])
    expect(p.$state).not.toHaveProperty('accent')
    for (const v of ['--honey', '--honey-bright', '--honey-deep', '--honey-text']) {
      expect(document.documentElement.style.getPropertyValue(v)).toBe('')
    }
    p.setDensity('compact')
    expect(JSON.parse(localStorage.getItem('hivemem_prefs')!)).toEqual({ theme: 'light', density: 'compact', hive: 'subtil', graphView: '3d' })
  })

  it('remembers the graph view, 3D unless the calm one was chosen', () => {
    const p = usePrefsStore()
    p.init()
    expect(p.graphView).toBe('3d')
    p.setGraphView('2d')
    expect(JSON.parse(localStorage.getItem('hivemem_prefs')!).graphView).toBe('2d')
    setActivePinia(createPinia())
    usePrefsStore().init()
    expect(usePrefsStore().graphView).toBe('2d')
    localStorage.setItem('hivemem_prefs', JSON.stringify({ theme: 'light', graphView: '4d' }))
    usePrefsStore().init()
    expect([usePrefsStore().graphView, usePrefsStore().theme]).toEqual(['3d', 'light'])
  })
})
