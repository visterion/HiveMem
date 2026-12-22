import { describe, expect, it, beforeEach, vi } from 'vitest'
import { router } from '../../src/router'
import { createPinia, setActivePinia } from 'pinia'
import { adminGuard } from '../../src/router'
import { useAuthStore } from '../../src/stores/auth'
import { resetApi } from '../../src/api/useApi'
import { MockApiClient } from '../../src/api/mockClient'
import type { RouteLocationNormalized } from 'vue-router'

const asRoute = (meta: Record<string, unknown>) => ({ meta } as RouteLocationNormalized)

describe('router', () => {
  it('has the SP-A route table with meta', () => {
    const byName = Object.fromEntries(router.getRoutes().map(r => [r.name, r]))
    expect(byName.search.path).toBe('/')
    expect(byName.search.meta.title).toBe('nav.search')
    expect(byName.hive.path).toBe('/hive')
    for (const n of ['search','hive','graph','realms','photos','scans','timemachine','queen','settings']) {
      expect(byName[n], `route ${n}`).toBeTruthy()
      expect(byName[n].meta.title, `meta.title ${n}`).toBeTruthy()
    }
    expect(byName.graph.meta.full).toBe(true)
    expect(byName.search.meta.full).toBeFalsy()
    expect(byName.cinema.path).toBe('/cinema') // kept, not in rail
  })

  it('search route maps default + panel + inspector components', () => {
    const byName = Object.fromEntries(router.getRoutes().map(r => [r.name, r]))
    expect(byName.search.components).toBeTruthy()
    expect(byName.search.components).toHaveProperty('default')
    expect(byName.search.components).toHaveProperty('panel')
    expect(byName.search.components).toHaveProperty('inspector')
  })

  it('scans route maps default + panel components and is not full', () => {
    const byName = Object.fromEntries(router.getRoutes().map(r => [r.name, r]))
    expect(byName.scans.components).toHaveProperty('default')
    expect(byName.scans.components).toHaveProperty('panel')
    expect(byName.scans.meta.full).toBeFalsy()
  })

  it('realms has no side panel, which only repeated the cards of the stage', () => {
    const byName = Object.fromEntries(router.getRoutes().map(r => [r.name, r]))
    expect(byName.realms.components).toBeTruthy()
    expect(byName.realms.components).toHaveProperty('default')
    expect(byName.realms.components).not.toHaveProperty('panel')
    expect(byName.realms.components).not.toHaveProperty('inspector')
    expect(byName.realms.meta.full).toBe(true)
  })
})

describe('adminGuard', () => {
  it('redirects a known non-admin away from admin routes', () => {
    setActivePinia(createPinia())
    useAuthStore().role = 'writer' as never
    expect(adminGuard(asRoute({ role: 'admin' }))).toEqual({ name: 'search' })
  })

  it('lets admins and unknown roles through, and ignores non-admin routes', () => {
    setActivePinia(createPinia())
    const auth = useAuthStore()
    expect(adminGuard(asRoute({ role: 'admin' }))).toBe(true) // role unknown yet
    auth.role = 'admin' as never
    expect(adminGuard(asRoute({ role: 'admin' }))).toBe(true)
    auth.role = 'writer' as never
    expect(adminGuard(asRoute({}))).toBe(true)
  })
})

describe('auth.init() re-checks the current route once the role resolves (E5)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.setItem('hivemem_mock', 'true')
    resetApi()
  })

  it('redirects away from /queen when wake_up resolves a non-admin role (deep-link before role was known)', async () => {
    vi.spyOn(MockApiClient.prototype, 'call').mockImplementation(async (tool: string) => {
      if (tool === 'wake_up') return { role: 'writer', identity: 'me' }
      return {}
    })
    await router.push('/queen')
    await router.isReady()
    expect(router.currentRoute.value.name).toBe('queen') // adminGuard lets it through: role unknown yet

    await useAuthStore().init()
    expect(router.currentRoute.value.name).toBe('search')
    vi.restoreAllMocks()
  })

  it('redirects even when wake_up answers before the first navigation is done', async () => {
    vi.resetModules() // a router that has not navigated yet, as after a page load
    const fresh = {
      ...await import('../../src/router'), ...await import('../../src/stores/auth'), ...await import('pinia'),
      ...await import('../../src/api/mockClient'),
    }
    fresh.setActivePinia(fresh.createPinia())
    vi.spyOn(fresh.MockApiClient.prototype, 'call').mockResolvedValue({ role: 'writer', identity: 'me' })
    let arrive!: () => void
    const chunk = new Promise<void>(r => { arrive = r })
    fresh.router.beforeResolve(() => chunk)
    void fresh.router.push('/queen')
    await new Promise(r => setTimeout(r, 0)) // past adminGuard, which does not know the role yet
    const done = fresh.useAuthStore().init()
    await new Promise(r => setTimeout(r, 20))
    arrive()
    await fresh.router.isReady()
    await done
    expect(fresh.router.currentRoute.value.name).toBe('search')
    vi.restoreAllMocks()
  })

  it('does not redirect when wake_up resolves an admin role', async () => {
    vi.spyOn(MockApiClient.prototype, 'call').mockImplementation(async (tool: string) => {
      if (tool === 'wake_up') return { role: 'admin', identity: 'me' }
      return {}
    })
    await router.push('/queen')
    await router.isReady()

    await useAuthStore().init()
    expect(router.currentRoute.value.name).toBe('queen')
    vi.restoreAllMocks()
  })

  it('does not redirect a non-admin role on a non-admin route', async () => {
    vi.spyOn(MockApiClient.prototype, 'call').mockImplementation(async (tool: string) => {
      if (tool === 'wake_up') return { role: 'writer', identity: 'me' }
      return {}
    })
    await router.push('/scans')
    await router.isReady()

    await useAuthStore().init()
    expect(router.currentRoute.value.name).toBe('scans')
    vi.restoreAllMocks()
  })
})
