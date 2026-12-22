import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory } from 'vue-router'
import { defineComponent, h } from 'vue'
import { vuetify } from '../../src/plugins/vuetify'
import { i18n } from '../../src/i18n'
import UploadRoute from '../../src/pages/UploadRoute.vue'
import { useUploadsStore } from '../../src/stores/uploads'
import { loadAuthMode, __resetAuthMode } from '../../src/api/authMode'
import { triggerReauth } from '../../src/api/reauth'

// The re-login button navigates the real window through triggerReauth; stub it so the
// options it passes stay inspectable.
vi.mock('../../src/api/reauth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/api/reauth')>()
  return { ...actual, triggerReauth: vi.fn() }
})

const Stage = defineComponent({ render: () => h('div', 'STAGE') })

// A stub router, not the app router — the real router's initial navigation resolves lazy imports after environment teardown.
function makeRouter() {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'search', component: Stage },
      { path: '/upload', name: 'upload', component: Stage },
    ],
  })
}

describe('UploadRoute', () => {
  let g: { global: { plugins: [typeof vuetify, typeof i18n, ReturnType<typeof makeRouter>] } }

  beforeEach(async () => {
    setActivePinia(createPinia())
    // The resolved mode is module-level cache: reset it in a hook, not in a test body, so a
    // mid-test throw cannot leak it into the next test.
    __resetAuthMode()
    const router = makeRouter()
    router.push('/upload')
    await router.isReady()
    g = { global: { plugins: [vuetify, i18n, router] } }
  })

  afterEach(() => {
    __resetAuthMode()
    vi.unstubAllGlobals()
  })

  it('shows the empty hint when there are no jobs', () => {
    const w = mount(UploadRoute, g)
    expect(w.get('[data-test="upload-empty"]').isVisible()).toBe(true)
  })

  function drop(files: File[]) {
    const e = new Event('drop', { bubbles: true, cancelable: true }) as any
    e.dataTransfer = { types: ['Files'], files }
    return e as Event
  }

  it('offers several files at once and, on a phone, the camera', () => {
    const w = mount(UploadRoute, g)
    const file = w.get('[data-test="upload-file"]')
    expect(file.attributes('accept')).toBe('image/*,application/pdf')
    expect(file.attributes('multiple')).toBeDefined()
    const camera = w.get('[data-test="upload-camera-input"]')
    expect(camera.attributes('accept')).toBe('image/*')
    expect(camera.attributes('capture')).toBe('environment')
  })

  it('picks files with the buttons on the page itself', async () => {
    const w = mount(UploadRoute, g)
    const enqueue = vi.spyOn(useUploadsStore(), 'enqueue').mockImplementation(() => {})
    for (const [button, input] of [['upload-choose', 'upload-file'], ['upload-camera', 'upload-camera-input']]) {
      const el = w.get(`[data-test="${input}"]`).element as HTMLInputElement
      const click = vi.spyOn(el, 'click').mockImplementation(() => {})
      await w.get(`[data-test="${button}"]`).trigger('click')
      expect(click).toHaveBeenCalled()
      const file = new File(['a'], 'a.pdf', { type: 'application/pdf' })
      Object.defineProperty(el, 'files', { value: [file], configurable: true })
      await w.get(`[data-test="${input}"]`).trigger('change')
      expect(enqueue).toHaveBeenLastCalledWith([file])
    }
  })

  it('checks picked files like dropped ones, because a picker can be switched to all files', async () => {
    const w = mount(UploadRoute, g)
    const enqueue = vi.spyOn(useUploadsStore(), 'enqueue').mockImplementation(() => {})
    const pdf = new File(['a'], 'a.pdf', { type: 'application/pdf' })
    const input = w.get('[data-test="upload-file"]')
    Object.defineProperty(input.element, 'files', { value: [pdf, new File(['a'], 'b.exe', { type: 'application/x-msdownload' })], configurable: true })
    await input.trigger('change')
    expect(enqueue).toHaveBeenCalledWith([pdf])
    expect(w.get('[data-test="upload-skipped"]').text()).toContain('b.exe')
  })

  it('uploads dropped PDFs and images and names what it skipped', async () => {
    const w = mount(UploadRoute, { ...g, attachTo: document.body })
    const enqueue = vi.spyOn(useUploadsStore(), 'enqueue').mockImplementation(() => {})
    const pdf = new File(['a'], 'a.pdf', { type: 'application/pdf' })
    const heic = new File(['a'], 'b.HEIC', { type: '' }) // several browsers know no type for HEIC
    const zip = new File(['a'], 'c.zip', { type: 'application/zip' })
    const e = drop([pdf, heic, zip])
    w.get('[data-test="upload-drop"]').element.dispatchEvent(e)
    await w.vm.$nextTick()
    expect(e.defaultPrevented).toBe(true)
    expect(enqueue).toHaveBeenCalledWith([pdf, heic])
    expect(w.get('[data-test="upload-skipped"]').text()).toContain('c.zip')
    w.unmount()
  })

  it('accepts a drop anywhere on the page, so a near miss does not open the file', async () => {
    const w = mount(UploadRoute, g)
    const enqueue = vi.spyOn(useUploadsStore(), 'enqueue').mockImplementation(() => {})
    const e = drop([new File(['a'], 'a.png', { type: 'image/png' })])
    window.dispatchEvent(e)
    expect(e.defaultPrevented).toBe(true)
    expect(enqueue).toHaveBeenCalledTimes(1)
    w.unmount()
    window.dispatchEvent(drop([new File(['a'], 'a.png', { type: 'image/png' })]))
    expect(enqueue).toHaveBeenCalledTimes(1)
  })

  it('renders a row per job with its status', async () => {
    const w = mount(UploadRoute, g)
    const s = useUploadsStore()
    s.jobs.push({ id: 'u1', file: new File(['a'], 'a.pdf'), fileName: 'a.pdf', size: 3, status: 'done', progress: 1, retryable: false, result: { cellId: 'c1', deduplicated: false } })
    await w.vm.$nextTick()
    const rows = w.findAll('[data-test="upload-job"]')
    expect(rows.length).toBe(1)
    expect(rows[0].text()).toContain('a.pdf')
  })

  it('shows a re-login banner when authError is set', async () => {
    const w = mount(UploadRoute, g)
    useUploadsStore().authError = true
    await w.vm.$nextTick()
    expect(w.find('[data-test="upload-relogin"]').exists()).toBe(true)
  })

  // The re-login button is a deliberate user action and must not be swallowed by the
  // re-auth guard — see documentation/auth.md.
  it('forces the re-auth navigation past the guard when re-login is clicked', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ authMode: 'access' }))))
    await loadAuthMode()
    vi.unstubAllGlobals()
    vi.mocked(triggerReauth).mockClear()

    // The app registers Vuetify's components through the vite plugin, not the shared
    // vuetify instance, so VBtn does not resolve under the test runner — stub it with a
    // plain button that forwards the click.
    const w = mount(UploadRoute, {
      global: {
        ...g.global,
        stubs: { VBtn: { template: '<button @click="$emit(\'click\')"><slot /></button>' } },
      },
    })
    useUploadsStore().authError = true
    await w.vm.$nextTick()
    await w.get('[data-test="upload-relogin"] button').trigger('click')
    expect(triggerReauth).toHaveBeenCalledWith('access', undefined, { force: true })
  })
})
