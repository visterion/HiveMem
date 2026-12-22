import { describe, it, expect, beforeEach, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useCellStore } from '../../src/stores/cell'
import { MockApiClient } from '../../src/api/mockClient'
import { resetApi, useApi } from '../../src/api/useApi'
import type { Cell } from '../../src/api/types'

describe('cell store revise()', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    localStorage.setItem('hivemem_mock', 'true')
    resetApi()
  })

  it('creates a new revision (new id) and makes it current with the new content', async () => {
    const store = useCellStore()
    const api = useApi()
    const results = await api.call<Cell[]>('search', { query: '' })
    const orig = results[0]
    await store.load(orig.id)
    expect(store.currentId).toBe(orig.id)

    const res = await store.revise(orig.id, { content: 'revised body text' })

    expect(res.new_id).toBeTruthy()
    expect(res.new_id).not.toBe(orig.id)
    expect(store.currentId).toBe(res.new_id)
    expect(store.current?.cell.content).toBe('revised body text')
  })

  it('preserves the previous revision (append-only history)', async () => {
    const store = useCellStore()
    const api = useApi()
    const results = await api.call<Cell[]>('search', { query: '' })
    const orig = results[0]
    await store.load(orig.id)

    await store.revise(orig.id, { content: 'v2 content' })

    // the original revision is still retrievable by its id
    const old = await api.call<Cell>('get_cell', { cell_id: orig.id })
    expect(old.id).toBe(orig.id)
  })

  it('passes new_summary through when provided', async () => {
    const store = useCellStore()
    const api = useApi()
    const results = await api.call<Cell[]>('search', { query: '' })
    const orig = results[0]
    await store.load(orig.id)

    const res = await store.revise(orig.id, { content: 'body', summary: 'fresh summary' })
    const revised = await api.call<Cell>('get_cell', { cell_id: res.new_id })
    expect(revised.summary).toBe('fresh summary')
  })

  it('loads the links of the new revision when those of the old one were still on their way', async () => {
    const store = useCellStore()
    const row = (id: string) => ({ id, realm: 'work', summary: 's', content: 'c' }) as Cell
    const edge = { id: 't1', from_cell: 'n', to_cell: 'x', relation: 'related_to', note: null }
    const spy = vi.spyOn(MockApiClient.prototype, 'call').mockImplementation(async (tool: string, args?: any) => {
      if (tool === 'traverse') return args.cell_id === 'o' ? new Promise(() => {}) : { edges: [edge] }
      if (tool === 'revise_cell') return { old_id: 'o', new_id: 'n' }
      return tool === 'get_cell' ? row(args.cell_id) : { facts: [] }
    })
    void store.open(row('o'))
    await store.revise('o', { content: 'new' })
    await flushPromises()
    expect(store.currentId).toBe('n')
    expect(store.current?.tunnelsState).toBeUndefined()
    expect(store.current?.tunnels).toEqual([edge])
    spy.mockRestore()
  })
})
