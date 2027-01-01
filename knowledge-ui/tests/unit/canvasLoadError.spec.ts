import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import { useCanvasStore } from '../../src/stores/canvas'
import { usePrefsStore } from '../../src/stores/prefs'
import { MockApiClient } from '../../src/api/mockClient'
import { resetApi } from '../../src/api/useApi'
import { i18n } from '../../src/i18n'
import TimeMachineRoute from '../../src/pages/TimeMachineRoute.vue'
import GraphRoute from '../../src/pages/GraphRoute.vue'
import HomeRoute from '../../src/pages/HomeRoute.vue'

vi.mock('../../src/api/reauth', () => ({ triggerReauth: vi.fn() }))
vi.mock('../../src/api/authMode', () => ({ authMode: () => 'legacy' }))

const CELL = {
  id: 'c1', realm: 'garden', signal: null, topic: null, title: 'Rose bed', content: '', summary: 'Rose bed',
  key_points: [], insight: null, tags: [], importance: 1, status: 'committed', created_by: 'x',
  created_at: '2026-01-02T10:00:00Z', valid_from: '2026-01-02T10:00:00Z', valid_until: null,
}
const ok = () => new Response(JSON.stringify({ cells: [CELL], tunnels: [], done: true }), { status: 200 })

describe('canvas store: a failed load is not an empty archive', () => {
  const fetchMock = vi.fn()
  beforeEach(() => {
    localStorage.clear() // real stream path; the api client itself stays the mock under vitest
    resetApi()
    setActivePinia(createPinia())
    usePrefsStore().graphView = '2d' // the 3D view has data of its own
    i18n.global.locale.value = 'de'
    vi.spyOn(MockApiClient.prototype, 'call').mockResolvedValue([{ value: 'garden', cell_count: 1 }])
    vi.stubGlobal('fetch', fetchMock)
  })
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); fetchMock.mockReset() })

  it.each([503, 401])('sets loadError when the stream answers %i', async (status) => {
    fetchMock.mockResolvedValue(new Response('', { status }))
    const s = useCanvasStore()
    await s.loadTopLevel(); await flushPromises()
    expect(s.loadError).toBe(true)
    expect(s.streamActive).toBe(false)
  })

  it('sets loadError when the network drops, without an unhandled rejection', async () => {
    fetchMock.mockRejectedValue(new TypeError('offline'))
    const s = useCanvasStore()
    await s.loadTopLevel(); await flushPromises()
    expect(s.loadError).toBe(true)
  })

  it('sets loadError and still rejects when the realm list fails', async () => {
    vi.mocked(MockApiClient.prototype.call).mockRejectedValue(new Error('boom'))
    const s = useCanvasStore()
    await expect(s.loadTopLevel()).rejects.toThrow('boom')
    expect(s.loadError).toBe(true)
  })

  it('a retry clears the error and loads the cells', async () => {
    fetchMock.mockResolvedValueOnce(new Response('', { status: 503 })).mockResolvedValueOnce(ok())
    const s = useCanvasStore()
    await s.loadTopLevel(); await flushPromises()
    await s.loadTopLevel(); await flushPromises()
    expect(s.loadError).toBe(false)
    expect(s.cells).toHaveLength(1)
  })

  it.each([['TimeMachine', TimeMachineRoute], ['Graph', GraphRoute], ['Hive', HomeRoute]])(
    '%s says that loading failed and retries', async (_name, page) => {
      fetchMock.mockResolvedValue(new Response('', { status: 503 }))
      const w = mount(page as typeof GraphRoute, {
        global: { plugins: [i18n], stubs: { ScanPanel: true, ForceGraphBridge: true, SphereCanvas: true } },
      })
      await flushPromises()
      expect(w.find('[role="alert"]').text()).toContain('Daten konnten nicht geladen werden')
      expect(w.text()).not.toContain('Noch keine Zellen')
      await w.find('[data-test="load-retry"]').trigger('click')
      await flushPromises()
      expect(fetchMock).toHaveBeenCalledTimes(2)
      w.unmount()
    })

  it.each([['TimeMachine', TimeMachineRoute], ['Graph', GraphRoute], ['Hive', HomeRoute]])(
    '%s calls an archive empty only after a successful load', async (_name, page) => {
      fetchMock.mockResolvedValue(new Response(JSON.stringify({ cells: [], tunnels: [], done: true }), { status: 200 }))
      vi.mocked(MockApiClient.prototype.call).mockResolvedValue([])
      const w = mount(page as typeof GraphRoute, {
        global: { plugins: [i18n], stubs: { ScanPanel: true, ForceGraphBridge: true, SphereCanvas: true } },
      })
      await flushPromises()
      expect(w.text()).toContain('Noch keine Zellen')
      expect(w.find('[role="alert"]').exists()).toBe(false)
      w.unmount()
    })

  it.each([['TimeMachine', TimeMachineRoute], ['Graph', GraphRoute], ['Hive', HomeRoute]])(
    '%s shows loading, not "empty", while a retry waits for the realm list', async (_name, page) => {
      fetchMock.mockResolvedValue(new Response('', { status: 503 }))
      const w = mount(page as typeof GraphRoute, {
        global: { plugins: [i18n], stubs: { ScanPanel: true, ForceGraphBridge: true, SphereCanvas: true } },
      })
      await flushPromises()
      vi.mocked(MockApiClient.prototype.call).mockReturnValue(new Promise(() => {}))
      await w.find('[data-test="load-retry"]').trigger('click')
      await flushPromises()
      expect(useCanvasStore().loading).toBe(true)
      expect(w.text()).toContain('Lädt')
      expect(w.text()).not.toContain('Noch keine Zellen')
      w.unmount()
    })
})
