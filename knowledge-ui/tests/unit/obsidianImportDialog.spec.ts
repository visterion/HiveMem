import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import type { Plugin } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { createPinia, setActivePinia } from 'pinia'
import ObsidianImportDialog from '../../src/components/knowledge/ObsidianImportDialog.vue'
import { i18n } from '../../src/i18n'
import { resetApi } from '../../src/api/useApi'
import { useCellStore } from '../../src/stores/cell'

const { loadAsyncMock } = vi.hoisted(() => ({ loadAsyncMock: vi.fn() }))
vi.mock('jszip', () => ({
  default: { loadAsync: loadAsyncMock },
}))

function zipStub(fileNames: string[]) {
  const files: Record<string, { name: string; dir: boolean; async: (t: string) => Promise<string> }> = {}
  for (const name of fileNames) files[name] = { name, dir: false, async: async () => `# ${name}\nbody` }
  return { files }
}

describe('ObsidianImportDialog — file input reset (E6)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.setItem('hivemem_mock', 'true')
    resetApi()
    loadAsyncMock.mockReset()
  })

  it('clears the file input value after handling a file — real browsers only re-fire "change" for an identical filename once the value is reset', async () => {
    loadAsyncMock.mockResolvedValue(zipStub(['note.md']))
    const w = mount(ObsidianImportDialog, { global: { plugins: [i18n] } })
    await flushPromises()

    const input = w.find('input[data-test="obsidian-file"]').element as HTMLInputElement
    const file = new File(['zip-bytes'], 'vault.zip', { type: 'application/zip' })
    Object.defineProperty(input, 'files', { value: [file], configurable: true })

    // Spy on the native `value` setter (real browsers refuse to let JS set a
    // file input's value to anything but '', so we can't fake a non-empty
    // starting value — instead assert the handler explicitly writes '' back,
    // which is what makes the browser treat a later identical selection as a
    // real change again).
    const nativeDesc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!
    const valueWrites: string[] = []
    Object.defineProperty(input, 'value', {
      configurable: true,
      get() { return nativeDesc.get!.call(input) },
      set(v: string) { valueWrites.push(v); nativeDesc.set!.call(input, v) },
    })

    await w.find('input[data-test="obsidian-file"]').trigger('change')
    await flushPromises()

    expect(loadAsyncMock).toHaveBeenCalledTimes(1)
    expect(valueWrites).toContain('') // onFile() resets the input so a re-pick of the same file still fires 'change'
  })
})

describe('ObsidianImportDialog — import run', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.setItem('hivemem_mock', 'true')
    resetApi()
    loadAsyncMock.mockReset()
  })
  const escape = () => {
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    return flushPromises()
  }
  async function openWithFile(plugins: Plugin[] = []) {
    loadAsyncMock.mockResolvedValue(zipStub(['a.md', 'b.md']))
    const w = mount(ObsidianImportDialog, { global: { plugins: [i18n, ...plugins] } })
    await flushPromises()
    const input = w.find('input[data-test="obsidian-file"]')
    Object.defineProperty(input.element, 'files', { value: [new File(['z'], 'vault.zip')], configurable: true })
    await input.trigger('change')
    await flushPromises()
    return w
  }

  it('names the chosen file', async () => {
    const w = await openWithFile()
    expect(w.text()).toContain('vault.zip')
    w.unmount()
  })

  it('stays open while importing, closes on Escape afterwards', async () => {
    const w = await openWithFile()
    let finish!: (r: { cellsCreated: number; tunnelsCreated: number; stubsCreated: number; failed: number }) => void
    vi.spyOn(useCellStore(), 'importObsidian').mockReturnValue(new Promise(r => { finish = r }))
    await w.find('[data-test="obsidian-run"]').trigger('click')
    await escape()
    expect(w.emitted('close')).toBeUndefined()
    finish({ cellsCreated: 2, tunnelsCreated: 0, stubsCreated: 0, failed: 0 })
    await flushPromises()
    expect(w.emitted('imported')).toHaveLength(1)
    expect(w.find('[data-test="obsidian-failed"]').exists()).toBe(false)
    await escape()
    expect(w.emitted('close')).toHaveLength(1)
    w.unmount()
  })

  it('reports steps that failed, and no success when nothing was imported', async () => {
    const w = await openWithFile()
    const run = vi.spyOn(useCellStore(), 'importObsidian')
    run.mockResolvedValue({ cellsCreated: 0, tunnelsCreated: 0, stubsCreated: 0, failed: 2 })
    await w.find('[data-test="obsidian-run"]').trigger('click')
    await flushPromises()
    expect(w.find('[data-test="obsidian-error"]').exists()).toBe(true)
    expect(w.find('[data-test="obsidian-done"]').exists()).toBe(false)
    expect(w.emitted('imported')).toBeUndefined()

    run.mockResolvedValue({ cellsCreated: 1, tunnelsCreated: 0, stubsCreated: 0, failed: 1 })
    await w.find('[data-test="obsidian-run"]').trigger('click')
    await flushPromises()
    expect(w.find('[data-test="obsidian-done"]').exists()).toBe(true)
    expect(w.find('[data-test="obsidian-failed"]').text()).toContain('1')
    w.unmount()
  })

  it('holds route change and tab close, and locks the realm, only while importing', async () => {
    const page = { template: '<div/>' }
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: page }, { path: '/other', component: page }] })
    await router.push('/')
    const unload = () => {
      const e = new Event('beforeunload', { cancelable: true })
      window.dispatchEvent(e)
      return e.defaultPrevented
    }
    const w = await openWithFile([router])
    let finish!: (r: { cellsCreated: number; tunnelsCreated: number; stubsCreated: number; failed: number }) => void
    vi.spyOn(useCellStore(), 'importObsidian').mockReturnValue(new Promise(r => { finish = r }))
    expect(unload()).toBe(false)
    await w.find('[data-test="obsidian-run"]').trigger('click')
    expect(unload()).toBe(true)
    expect(w.find('[data-test="obsidian-realm"]').attributes('disabled')).toBeDefined()
    expect(w.find('[data-test="obsidian-wait"]').exists()).toBe(true)
    await router.push('/other')
    expect(router.currentRoute.value.path).toBe('/')

    finish({ cellsCreated: 2, tunnelsCreated: 0, stubsCreated: 0, failed: 0 })
    await flushPromises()
    expect(unload()).toBe(false)
    await router.push('/other')
    expect(router.currentRoute.value.path).toBe('/other')
    w.unmount()
  })
})
