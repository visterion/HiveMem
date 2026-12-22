import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import TimeMachineRoute from '../../src/pages/TimeMachineRoute.vue'
import { dayOf } from '../../src/composables/timeline'
import { i18n } from '../../src/i18n'
import { useCanvasStore } from '../../src/stores/canvas'
import { useCellStore } from '../../src/stores/cell'
import { useReaderStore } from '../../src/stores/reader'
import { useUiStore } from '../../src/stores/ui'
import type { Cell } from '../../src/api/types'

function makeCell(id: string, validFrom: string): Cell {
  return {
    id, realm: 'personal', signal: 'facts', topic: null, title: id,
    content: `content ${id}`, summary: `summary ${id}`, key_points: [], insight: null,
    tags: [], importance: 1, status: 'committed', created_by: 'test',
    created_at: validFrom, valid_from: validFrom, valid_until: null
  }
}
const CELLS = [makeCell('jan', '2026-01-10'), makeCell('mar', '2026-03-10'), makeCell('jun', '2026-06-10')]

function mountPage(cells = CELLS, total = cells.length) {
  const canvas = useCanvasStore()
  canvas.$patch({ loaded: true, realms: [{ name: 'personal', cell_count: total, signals: [] }] })
  canvas.cells = cells
  return mount(TimeMachineRoute, { global: { plugins: [i18n] } })
}
const texts = (w: ReturnType<typeof mountPage>) => w.findAll('.tm-text').map(e => e.text())
const range = (w: ReturnType<typeof mountPage>) => w.find('.tm-range').element as HTMLInputElement

describe('TimeMachineRoute', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 6, 1, 12) })
    i18n.global.locale.value = 'de'
    setActivePinia(createPinia())
  })
  afterEach(() => vi.useRealTimers())

  it('opens on today and lists the newest cell first', () => {
    const w = mountPage()
    expect(w.find('h1').text()).toBe('Wissensstand am 1. Juli 2026')
    expect(w.find('[data-test="tm-count"]').text()).toBe('3 Zellen')
    expect(texts(w)).toEqual(['summary jun', 'summary mar', 'summary jan'])
    expect(w.find('[data-test="tm-today"]').exists()).toBe(false)
  })

  it('has one slider step per day from the first cell to today', () => {
    const r = range(mountPage())
    expect(Number(r.min)).toBe(dayOf('2026-01-10'))
    expect(Number(r.max)).toBe(dayOf('2026-07-01'))
    expect(r.step).toBe('1')
  })

  it('moving the slider changes date, count and list; "Heute" goes back', async () => {
    const w = mountPage()
    await w.find('.tm-range').setValue(dayOf('2026-03-10'))
    expect(w.find('h1').text()).toContain('10. März 2026')
    expect((w.find('[data-test="tm-date"]').element as HTMLInputElement).value).toBe('2026-03-10')
    expect(texts(w)).toEqual(['summary mar', 'summary jan'])
    await w.find('.tm-range').setValue(dayOf('2026-01-10'))
    expect(w.find('[data-test="tm-count"]').text()).toBe('1 Zelle')
    await w.find('[data-test="tm-today"]').trigger('click')
    expect(w.find('h1').text()).toContain('1. Juli 2026')
  })

  it('the date field applies days in range while typing and leaves the field alone', async () => {
    const w = mountPage()
    const field = w.find('[data-test="tm-date"]')
    const el = field.element as HTMLInputElement
    // What a browser reports while "2026" is typed into the year part.
    for (const partial of ['0002-04-01', '0020-04-01', '0202-04-01']) {
      el.value = partial
      await field.trigger('input'); await field.trigger('change')
      expect(el.value).toBe(partial)
      expect(w.find('h1').text()).toContain('1. Juli 2026')
    }
    el.value = '2026-04-01'
    await field.trigger('input')
    expect(range(w).value).toBe(String(dayOf('2026-04-01')))
  })

  it.each(['blur', 'keydown.enter'])('on %s the date field clamps a day out of range and refills an emptied field', async (leave) => {
    const w = mountPage()
    const field = w.find('[data-test="tm-date"]')
    const el = field.element as HTMLInputElement
    el.value = '2020-01-01'; await field.trigger('input'); await field.trigger(leave)
    expect(el.value).toBe('2026-01-10')
    expect(w.find('h1').text()).toContain('10. Januar 2026')
    el.value = ''; await field.trigger('input'); await field.trigger(leave)
    expect(el.value).toBe('2026-01-10')
  })

  it('stays on today while more cells stream in', async () => {
    const w = mountPage()
    useCanvasStore().cells = [...CELLS, makeCell('older', '2024-01-01')]
    await flushPromises()
    expect(w.find('h1').text()).toContain('1. Juli 2026')
    expect(Number(range(w).min)).toBe(dayOf('2024-01-01'))
  })

  it('keeps the page small: at most 12 marks and 20 rows', () => {
    const w = mountPage(Array.from({ length: 600 }, (_, i) => makeCell(`c${i}`, `20${10 + (i % 16)}-05-0${1 + (i % 9)}`)))
    expect(w.findAll('.tm-mark').length).toBeLessThanOrEqual(12)
    expect(w.findAll('[data-test="tm-card"]').length).toBe(20)
    expect(w.text()).toContain('Die 20 neuesten bis zu diesem Tag')
  })

  it('says when only part of the archive was loaded', async () => {
    const w = mountPage(CELLS, 1234)
    expect(w.find('[data-test="tm-partial"]').text()).toContain('1.234')
    useCanvasStore().realms = [{ name: 'personal', cell_count: 3, signals: [] }]
    await flushPromises()
    expect(w.find('[data-test="tm-partial"]').exists()).toBe(false)
  })

  it('names a missing realm and a missing date instead of leaving them blank', () => {
    const w = mountPage([{ ...makeCell('x', '2026-02-01'), realm: null, valid_from: null as never }])
    expect(w.find('.tm-realm').text()).toBe('Ohne Realm')
    expect(w.find('.tm-when').text()).toBe('Datum unbekannt')
  })

  it('clicking a row loads the cell and opens the reader (no ?cell= URL write)', async () => {
    const w = mountPage()
    const load = vi.spyOn(useCellStore(), 'load').mockResolvedValue(undefined)
    const reader = useReaderStore()
    await w.find('[data-test="tm-card"]').trigger('click')
    expect(load).toHaveBeenCalledWith('jun')
    expect(reader.open).toBe(true)
    expect(reader.activeTab).toBe('info')
    expect(reader.cellId).toBe('jun')
    // Only scans/search write deep-link params: timemachine must not.
    expect(window.location.search).not.toContain('cell=')
  })

  it('closes the empty reader and says so when the cell cannot be loaded', async () => {
    const w = mountPage()
    vi.spyOn(useCellStore(), 'load').mockRejectedValue(new Error('down'))
    await w.find('[data-test="tm-card"]').trigger('click')
    await flushPromises()
    expect(useReaderStore().open).toBe(false)
    expect(useUiStore().toast?.kind).toBe('error')
  })
})
