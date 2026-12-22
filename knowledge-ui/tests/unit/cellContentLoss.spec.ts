import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { i18n } from '../../src/i18n'
import { resetApi, useApi } from '../../src/api/useApi'
import { useCellStore } from '../../src/stores/cell'
import KnowledgeReader from '../../src/components/knowledge/KnowledgeReader.vue'
import type { Cell } from '../../src/api/types'

// get_cell without `include` returns no content and no validity dates. The store used to
// call it that way, so the editor opened empty and saving replaced the real text.
const ID = 'doc-contract-001'

describe('get_cell field selection', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    localStorage.setItem('hivemem_mock', 'true')
    i18n.global.locale.value = 'de'
    resetApi()
  })
  afterEach(() => vi.restoreAllMocks())

  it('the mock leaves out what the backend leaves out by default', async () => {
    const c = await useApi().call<Partial<Cell>>('get_cell', { cell_id: ID })
    expect(c.summary).toBeTruthy()
    expect(c).not.toHaveProperty('content')
    expect(c).not.toHaveProperty('valid_from')
    expect(c).not.toHaveProperty('valid_until')
  })

  it('load() brings the content and the validity dates', async () => {
    const store = useCellStore()
    await store.load(ID)
    expect(store.current?.cell.content).toContain('AZ 2026/0815')
    expect(store.current?.cell.valid_from).toBe('2026-07-01T09:00:00Z')
    expect(store.current?.cell.valid_until).toBeNull()
    expect(store.current?.cell.attachments).toEqual([])
  })

  it('ensureAttachments() completes a partial row', async () => {
    const store = useCellStore()
    await store.open({ id: ID, realm: 'documents', signal: 'facts', topic: 'contracts' } as Cell)
    expect(store.current?.cell.content).toBeUndefined()
    await store.ensureAttachments(ID)
    expect(store.current?.cell.content).toContain('AZ 2026/0815')
    expect(store.current?.cell.valid_from).toBeTruthy()
  })

  it('revise() keeps the new content on screen', async () => {
    const store = useCellStore()
    const { id } = await store.addCell({ content: 'first text', realm: 'work' })
    await store.revise(id, { content: 'second text' })
    expect(store.current?.cell.content).toBe('second text')
    expect(store.current?.cell.valid_from).toBeTruthy()
  })

  it('does not offer to edit while the content is not there', async () => {
    const store = useCellStore()
    vi.spyOn(useApi(), 'call').mockRejectedValue(new Error('offline'))
    store.store('p1', { cell: { id: 'p1', realm: 'work', summary: 'Teil' } as Cell, facts: [], tunnels: [] })
    store.currentId = 'p1'
    const w = mount(KnowledgeReader, { global: { plugins: [i18n] } })
    const edit = w.get('[data-test="reader-edit"]')
    expect(edit.attributes('disabled')).toBeDefined()

    store.cache.get('p1')!.cell.content = 'da'
    await w.vm.$nextTick()
    expect(edit.attributes('disabled')).toBeUndefined()
  })
})
