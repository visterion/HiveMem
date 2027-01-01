import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import HiveSearch from '../../src/components/graph/HiveSearch.vue'
import { useCanvasStore } from '../../src/stores/canvas'
import { useCellStore } from '../../src/stores/cell'
import { useHiveGraphStore } from '../../src/stores/hiveGraph'
import { i18n } from '../../src/i18n'

const cell = (id: string, title: string, realm: string | null = 'garden') =>
  ({ id, realm, signal: null, topic: null, title, importance: 1, degree: 0 })

describe('HiveSearch', () => {
  let w: VueWrapper
  const search = vi.fn<(q: string) => Promise<void>>()
  const open = vi.fn(async () => true)
  const field = () => w.get<HTMLInputElement>('[data-test="hive-search"]')
  const rows = () => w.findAll('[data-test="hive-hit"]')
  async function type(text: string) {
    await field().setValue(text)
    await vi.advanceTimersByTimeAsync(300)
  }

  beforeEach(() => {
    vi.useFakeTimers()
    setActivePinia(createPinia())
    i18n.global.locale.value = 'de'
    const hive = useHiveGraphStore()
    hive.guests = [cell('a', 'Rose bed'), cell('b', '(untitled)', null)]
    search.mockReset().mockImplementation(async q => { hive.query = q; hive.hits = q === 'nothing' ? [] : ['a', 'b', 'unknown'] })
    open.mockClear()
    hive.search = search as never
    hive.open = open as never
    w = mount(HiveSearch, { attachTo: document.body, global: { plugins: [i18n] } })
  })
  afterEach(() => { w.unmount(); vi.useRealTimers() })

  it('searches 300 ms after the last key and lists the hits with title and realm', async () => {
    await field().setValue('ro')
    await vi.advanceTimersByTimeAsync(299)
    await field().setValue('rose')
    await vi.advanceTimersByTimeAsync(299)
    expect(search).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(search.mock.calls).toEqual([['rose']])
    expect(rows().map(r => [r.get('.title').text(), r.get('.realm').text()]))
      .toEqual([['Rose bed', 'garden'], ['#b', 'Ohne Realm'], ['Titel nicht geladen', '']])
    expect(w.text()).toContain('3 Treffer')
    await rows()[1].trigger('click')
    expect(open).toHaveBeenCalledWith('b')
    expect(field().element.value).toBe('rose') // closing the cell leads back to the hits
  })

  it('Enter opens the first hit, also before the pause is over', async () => {
    await field().setValue('rose')
    await field().trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(search).toHaveBeenCalledTimes(1)
    expect(open).toHaveBeenCalledWith('a')
    await vi.advanceTimersByTimeAsync(400)
    expect(search).toHaveBeenCalledTimes(1)
    await field().trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(search).toHaveBeenCalledTimes(1)
    expect(open).toHaveBeenCalledTimes(2)
  })

  it('Enter does not open a hit over a cell tapped meanwhile', async () => {
    let answer!: () => void
    search.mockImplementation(async () => { await new Promise<void>(r => { answer = r }); useHiveGraphStore().hits = ['a'] })
    await field().setValue('rose')
    await field().trigger('keydown', { key: 'Enter' })
    useCellStore().loadSeq++
    answer()
    await flushPromises()
    expect(open).not.toHaveBeenCalled()
  })

  it('says when there is nothing, and when the search failed', async () => {
    await type('nothing')
    expect(w.text()).toContain('Nichts gefunden')
    expect(rows()).toHaveLength(0)
    search.mockRejectedValueOnce(new Error('offline'))
    await type('rose')
    expect(w.text()).toContain('Die Suche ist fehlgeschlagen')
    await field().trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(w.text()).not.toContain('fehlgeschlagen')
    expect(open).toHaveBeenCalledWith('a')
  })

  it('a search closes the open cell, but not one opened after the last key', async () => {
    const store = useCellStore()
    store.currentId = 'x'
    useCanvasStore().setFocus('x')
    await type('rose')
    expect([store.currentId, useCanvasStore().focusedId]).toEqual([null, null])
    await field().setValue('roses')
    store.loadSeq++
    store.currentId = 'y'
    await vi.advanceTimersByTimeAsync(300)
    expect(store.currentId).toBe('y')
  })

  it('Escape in the field clears the search and only that; the next one is for the page', async () => {
    const page = vi.fn()
    window.addEventListener('keydown', page)
    await type('rose')
    await field().trigger('keydown', { key: 'Escape' })
    expect([field().element.value, useHiveGraphStore().hits]).toEqual(['', null])
    expect(page).not.toHaveBeenCalled()
    await field().trigger('keydown', { key: 'Escape' })
    expect(page).toHaveBeenCalledTimes(1)
    window.removeEventListener('keydown', page)
  })

  it('follows a search that is cleared from outside', async () => {
    await type('rose')
    useHiveGraphStore().clearSearch()
    await flushPromises()
    expect(field().element.value).toBe('')
  })

  it('an Enter key held down opens nothing more', async () => {
    await type('rose')
    await field().trigger('keydown', { key: 'Enter', repeat: true })
    await flushPromises()
    expect(open).not.toHaveBeenCalled()
  })

  it('takes the focus back to the opened hit, else to the field, but not on touch', async () => {
    const api = w.vm as unknown as { takeFocus: () => void }
    await type('rose')
    await rows()[1].trigger('click')
    api.takeFocus()
    expect(document.activeElement).toBe(rows()[1].element)
    await w.setProps({ folded: true })
    api.takeFocus()
    expect(document.activeElement).toBe(field().element)
  })

  it('the clear button empties the field, and so does deleting the text', async () => {
    await type('rose')
    await w.get('[data-test="hive-search-clear"]').trigger('click')
    expect([field().element.value, useHiveGraphStore().hits]).toEqual(['', null])
    expect(document.activeElement).toBe(field().element)
    await type('rose')
    await field().setValue('')
    expect(useHiveGraphStore().hits).toBe(null)
  })

  it('folds the list away but keeps the search, and lets go of it at the end', async () => {
    await type('rose')
    await w.setProps({ folded: true })
    expect(rows()).toHaveLength(0)
    expect(w.text()).toContain('3 Treffer')
    w.unmount()
    expect(useHiveGraphStore().hits).toBe(null)
  })
})
