import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useScansStore } from '../../src/stores/scans'
import { useReaderStore } from '../../src/stores/reader'
import { useUiStore } from '../../src/stores/ui'
import { resetApi } from '../../src/api/useApi'
import { MockApiClient } from '../../src/api/mockClient'
import type { DocumentRow } from '../../src/api/types'

function docRow(id: string): DocumentRow {
  return {
    id, realm: 'documents', signal: 'facts', topic: null, summary: id,
    tags: [], importance: 1, status: 'committed', created_at: '2026-01-01T00:00:00Z',
  }
}

describe('scans store — pagination, stale responses, status facet', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    localStorage.setItem('hivemem_mock', 'true')
    resetApi()
  })
  afterEach(() => vi.restoreAllMocks())

  it('loadMore() advances the offset and appends the next page (M54)', async () => {
    const calls: Array<Record<string, unknown>> = []
    vi.spyOn(MockApiClient.prototype, 'call').mockImplementation(async (tool: string, args?: Record<string, unknown>) => {
      if (tool !== 'list_documents') return {}
      calls.push(args ?? {})
      const offset = (args?.offset as number) ?? 0
      if (offset === 0) return Array.from({ length: 100 }, (_, i) => docRow(`d${i}`))
      return Array.from({ length: 40 }, (_, i) => docRow(`d${offset + i}`))
    })
    const s = useScansStore()
    await s.load()
    expect(s.results.length).toBe(100)
    expect(s.hasMore).toBe(true)

    await s.loadMore()
    expect(calls[1].offset).toBe(100)
    expect(s.results.length).toBe(140)
    expect(s.offset).toBe(140)
    expect(s.hasMore).toBe(false)

    await s.loadMore() // exhausted → no further request
    expect(calls.length).toBe(2)
  })

  it('a stale slower response never overwrites a newer one (M53)', async () => {
    let resolveFirst!: (rows: DocumentRow[]) => void
    let call = 0
    vi.spyOn(MockApiClient.prototype, 'call').mockImplementation((tool: string) => {
      if (tool !== 'list_documents') return Promise.resolve({})
      call++
      if (call === 1) return new Promise(res => { resolveFirst = res })
      return Promise.resolve([docRow('new')])
    })
    const s = useScansStore()
    const p1 = s.load()
    const p2 = s.load()
    await p2
    expect(s.results.map(d => d.id)).toEqual(['new'])
    resolveFirst([docRow('old')])
    await p1
    expect(s.results.map(d => d.id)).toEqual(['new'])
    expect(s.loading).toBe(false)
  })

  it('facets are multi-select', () => {
    const s = useScansStore()
    s.toggleFacet('tag', 'a')
    s.toggleFacet('tag', 'b')
    expect(s.facets.tag.size).toBe(2)
  })

  it('search rows are not nuked by a stale correspondent facet selection (M17)', async () => {
    vi.spyOn(MockApiClient.prototype, 'call').mockImplementation(async (tool: string, args?: Record<string, unknown>) => {
      if (tool === 'search') {
        expect((args?.include as string[])).toContain('summary')
        return Array.from({ length: 5 }, (_, i) => docRow(`s${i}`))
      }
      return {}
    })
    const s = useScansStore()
    s.facets.correspondent.add('Finanzamt') // selected while browsing; still active when a query starts
    s.setQuery('rent')
    await s.load()
    expect(s.results.length).toBe(5)
    expect(s.filtered.length).toBe(5) // must NOT be filtered to 0 (search rows have no `correspondent`)
  })

  it('search mode surfaces truncation instead of paginating (M54)', async () => {
    vi.spyOn(MockApiClient.prototype, 'call').mockImplementation(async (tool: string) => {
      if (tool === 'search') return Array.from({ length: 100 }, (_, i) => docRow(`s${i}`))
      return {}
    })
    const s = useScansStore()
    s.setQuery('x')
    await s.load()
    expect(s.hasMore).toBe(false)
    expect(s.searchTruncated).toBe(true)
    await s.loadMore() // must be a no-op in search mode
    expect(s.results.length).toBe(100)
  })

  it('loadFacets() discards a stale response overtaken by a newer load()/loadFacets() (M53 mirror)', async () => {
    let resolveFirst!: (v: unknown) => void
    let call = 0
    vi.spyOn(MockApiClient.prototype, 'call').mockImplementation((tool: string, args?: Record<string, unknown>) => {
      if (tool === 'list_documents') return Promise.resolve([])
      if (tool !== 'facet_count') return Promise.resolve({})
      // the segment counts are a second facet_count, on status alone
      if (!(args?.fields as string[]).includes('tag')) return Promise.resolve({ status: [] })
      call++
      if (call === 1) return new Promise(res => { resolveFirst = res })
      return Promise.resolve({ tag: [{ value: 'new', count: 1 }] })
    })
    const s = useScansStore()
    const p1 = s.loadFacets() // captures the current loadSeq
    await s.load() // bumps loadSeq — invalidates the in-flight loadFacets above
    const p2 = s.loadFacets()
    await p2
    expect(s.facetCounts.tag?.[0]?.value).toBe('new')
    resolveFirst({ tag: [{ value: 'old', count: 1 }] })
    await p1
    expect(s.facetCounts.tag?.[0]?.value).toBe('new') // stale response must not win
  })

  it('paging in more rows does not discard facets that are still loading', async () => {
    let resolveFacets!: (v: unknown) => void
    vi.spyOn(MockApiClient.prototype, 'call').mockImplementation((tool: string, args?: Record<string, unknown>) => {
      if (tool === 'list_documents') return Promise.resolve([docRow('a')])
      if (!(args?.fields as string[]).includes('tag')) return Promise.resolve({ status: [] })
      return new Promise(res => { resolveFacets = res })
    })
    const s = useScansStore()
    s.hasMore = true
    const facets = s.loadFacets()
    await s.loadMore()
    resolveFacets({ tag: [{ value: 'x', count: 1 }] })
    await facets
    expect(s.facetCounts.tag?.[0]?.value).toBe('x')
  })

  it('openDocument does not open the reader when the cell cannot be loaded (M55)', async () => {
    vi.spyOn(MockApiClient.prototype, 'call').mockRejectedValue(new Error('boom'))
    const s = useScansStore()
    const reader = useReaderStore()
    const ui = useUiStore()
    await s.openDocument('missing-id')
    expect(reader.open).toBe(false)
    expect(s.openId).toBeNull()
    expect(ui.toast?.kind).toBe('error')
  })

  it('openDocument falls back to a plain load when only the rich fetch fails (M55)', async () => {
    const orig = MockApiClient.prototype.call
    let failed = false
    vi.spyOn(MockApiClient.prototype, 'call').mockImplementation(function (
      this: MockApiClient, tool: string, args?: Record<string, unknown>,
    ) {
      // Only the first get_cell (the rich fetch) fails; the store's own load works.
      if (tool === 'get_cell' && !failed) { failed = true; return Promise.reject(new Error('boom')) }
      return orig.call(this, tool, args)
    })
    const s = useScansStore()
    await s.load()
    const id = s.results[0].id
    await s.openDocument(id)
    const reader = useReaderStore()
    expect(reader.open).toBe(true)
    expect(reader.cellId).toBe(id)
  })
})
