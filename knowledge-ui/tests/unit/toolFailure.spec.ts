import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { EditorView } from '@codemirror/view'
import KnowledgeReader from '../../src/components/knowledge/KnowledgeReader.vue'
import NewCellDialog from '../../src/components/knowledge/NewCellDialog.vue'
import BulkBar from '../../src/components/scans/BulkBar.vue'
import ScansResults from '../../src/components/scans/ScansResults.vue'
import QueenRoute from '../../src/pages/QueenRoute.vue'
import { HttpApiClient } from '../../src/api/httpClient'
import { MockApiClient } from '../../src/api/mockClient'
import { resetApi } from '../../src/api/useApi'
import { __resetKnowledgeSearch } from '../../src/composables/useKnowledgeSearch'
import { i18n } from '../../src/i18n'
import { useQueenStore } from '../../src/stores/queen'
import { useScansStore } from '../../src/stores/scans'
import { useUiStore } from '../../src/stores/ui'

enableAutoUnmount(afterEach)

const CELL = { id: 'a', realm: 'work', signal: 'facts', topic: 'a', content: 'VOLLTEXT', summary: 'S', key_points: [], insight: null, tags: [],
  importance: 1, status: 'committed', created_at: '2026-01-02T00:00:00Z', valid_from: '2026-01-02', valid_until: null, attachments: [] }
const PROPOSAL = { type: 'tunnel', id: 'p1', title: 'Link', description: 'x', realm: 'work', created_by: 'queen', created_at: '2026-01-02T00:00:00Z' }

// Everything goes through the real HTTP client, with the answers in the shape of McpResponse:
// a tool that failed is HTTP 200 with isError and plain text.
describe('a tool that fails', () => {
  let failing: string
  const answers: Record<string, unknown> = {
    list: [{ value: 'work', label: 'work', cell_count: 1 }], search: [CELL], facet_count: {}, get_cell: CELL,
    traverse: { edges: [] }, entity_overview: { facts: [] }, list_documents: [], pending_approvals: [PROPOSAL],
    queen_runs: { items: [], total: 0, costAvailable: false }, archivist_log: { entries: [] }, consumption_queue: { failedFiles: [], degradedBatches: [], stalledRows: [], stateCounts: {} },
  }
  beforeEach(() => {
    setActivePinia(createPinia())
    i18n.global.locale.value = 'de'
    localStorage.setItem('hivemem_mock', 'true')
    resetApi()
    __resetKnowledgeSearch()
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      const { id, params: { name } } = JSON.parse(init.body as string)
      const result = name === failing
        ? { content: [{ type: 'text', text: 'canceling statement due to statement timeout' }], isError: true }
        : { content: [{ type: 'text', text: JSON.stringify(answers[name] ?? {}) }] }
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: String(id), result }))
    }))
    const http = new HttpApiClient({ endpoint: '/api/tools/call', token: '' })
    vi.spyOn(MockApiClient.prototype, 'call').mockImplementation((tool, args) => http.call(tool, args))
  })
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

  const router = () => createRouter({ history: createMemoryHistory(), routes: [
    { path: '/', name: 'search', component: { template: '<i/>' } }, { path: '/scans', name: 'scans', component: { template: '<i/>' } },
  ] })
  async function openCell() {
    const r = router()
    await r.push('/?cell=a')
    const w = mount(KnowledgeReader, { attachTo: document.body, global: { plugins: [r, i18n], stubs: { teleport: true } } })
    await flushPromises()
    return w
  }
  const type = async (el: Element, text: string) => {
    EditorView.findFromDOM(el as HTMLElement)!.dispatch({ changes: { from: 0, insert: text } })
    await flushPromises()
  }

  it('revise_cell: the draft stays and the error shows', async () => {
    failing = 'revise_cell'
    const w = await openCell()
    await w.get('[data-test="reader-edit"]').trigger('click')
    await type(w.get('.cm-editor').element, 'ENTWURF ')
    await w.get('[data-test="cell-editor-save"]').trigger('click')
    await flushPromises()
    expect(w.get('.cm-content').text()).toContain('ENTWURF VOLLTEXT')
    expect(w.find('[data-test="reader-save-error"]').exists()).toBe(true)
    expect(w.get('[data-test="cell-editor-save"]').attributes('disabled')).toBeUndefined()
  })

  it('add_cell: the dialog stays with its text', async () => {
    failing = 'add_cell'
    const w = mount(NewCellDialog, { attachTo: document.body, global: { plugins: [i18n] } })
    await flushPromises()
    await w.get('[data-test="new-cell-realm"]').setValue('work')
    await type(w.get('.cm-editor').element, 'ENTWURF')
    await w.get('[data-test="cell-editor-save"]').trigger('click')
    await flushPromises()
    expect(w.emitted('created')).toBeUndefined()
    expect(w.find('[data-test="new-cell-error"]').exists()).toBe(true)
    expect(w.get('.cm-content').text()).toContain('ENTWURF')
  })

  it('approve_pending: a scan stays selected and no success is reported', async () => {
    failing = 'approve_pending'
    const s = useScansStore()
    s.results = [{ id: 'd1', realm: 'documents', status: 'pending', tags: [], created_at: '' }] as any
    s.toggleSelect('d1')
    const w = mount(BulkBar, { global: { plugins: [i18n] } })
    await w.get('[data-test="bulk-approve"]').trigger('click')
    await w.get('[data-test="bulk-confirm"]').trigger('click')
    await flushPromises()
    expect(useUiStore().toast?.kind).toBe('error')
    expect(s.selectedIds).toEqual(['d1'])
  })

  it('approve_pending: outdated proposals are named beside the approved ones', async () => {
    failing = ''
    vi.spyOn(useScansStore(), 'decideSelected').mockResolvedValue({ done: 1, asked: 3, outdated: 2 })
    const s = useScansStore()
    s.results = [{ id: 'd1', realm: 'documents', status: 'pending', tags: [], created_at: '' }] as any
    s.toggleSelect('d1')
    const w = mount(BulkBar, { global: { plugins: [i18n] } })
    await w.get('[data-test="bulk-approve"]').trigger('click')
    await w.get('[data-test="bulk-confirm"]').trigger('click')
    await flushPromises()
    expect(useUiStore().toast?.kind).toBe('info')
    expect(useUiStore().toast?.text).toContain('2 Vorschläge sind veraltet')
  })

  it('approve_pending: a proposal of the Queen stays in the list', async () => {
    failing = 'approve_pending'
    const w = mount(QueenRoute, { global: { plugins: [i18n], stubs: { HmIcon: true, RouterLink: true } } })
    await flushPromises()
    await w.get('[data-act="accept"]').trigger('click')
    await flushPromises()
    expect(useUiStore().toast?.kind).toBe('error')
    expect(useQueenStore().pending).toHaveLength(1)
  })

  it('traverse: the links say that they failed', async () => {
    failing = 'traverse'
    const w = await openCell()
    expect(w.find('[data-test="tunnels-failed"]').exists()).toBe(true)
    expect(w.text()).not.toContain('Noch keine Verknüpfungen')
  })

  it('list_documents: a linked document still opens, and nothing is left unhandled', async () => {
    failing = 'list_documents'
    const r = router()
    await r.push('/scans?doc=a')
    const open = vi.spyOn(useScansStore(), 'openDocument').mockResolvedValue()
    mount(ScansResults, { global: { plugins: [r, i18n] } })
    await flushPromises()
    expect(useScansStore().loadState).toBe('failed')
    expect(open).toHaveBeenCalledWith('a', 'document')
  })
})
