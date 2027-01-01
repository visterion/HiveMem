import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useScansStore } from '../../src/stores/scans'
import { useCellStore } from '../../src/stores/cell'
import { useReaderStore } from '../../src/stores/reader'
import { resetApi, useApi } from '../../src/api/useApi'

describe('scans store', () => {
  beforeEach(() => {
    setActivePinia(createPinia()); localStorage.clear()
    localStorage.setItem('hivemem_mock','true'); resetApi(); vi.useFakeTimers()
  })
  afterEach(() => vi.useRealTimers())

  it('load() browses documents via list_documents', async () => {
    const s = useScansStore()
    const p = s.load(); await vi.advanceTimersByTimeAsync(300); await p
    expect(s.results.length).toBeGreaterThan(0)
    expect(s.results[0]).toHaveProperty('tags')
  })

  it('statusView "all" loads every status and rows carry it', async () => {
    const s = useScansStore()
    s.setStatusView('all')
    const p = s.load(); await vi.advanceTimersByTimeAsync(300); await p
    expect(s.results.some(r => r.status === 'rejected')).toBe(true)
    expect(s.results.some(r => r.status === 'pending')).toBe(true)
    expect(s.results.some(r => r.status === 'committed')).toBe(true)
  })

  it('load() rows include confidence field', async () => {
    const s = useScansStore()
    const p = s.load(); await vi.advanceTimersByTimeAsync(300); await p
    expect(s.results.length).toBeGreaterThan(0)
    expect(s.results[0]).toHaveProperty('confidence')
    expect(typeof s.results[0].confidence === 'number' || s.results[0].confidence === null).toBe(true)
  })

  it('setQuery + load() runs the search path', async () => {
    const s = useScansStore()
    s.setQuery('a')
    const p = s.load(); await vi.advanceTimersByTimeAsync(300); await p
    expect(Array.isArray(s.results)).toBe(true)
  })

  it('search results are enriched with thumbnail meta from list_documents', async () => {
    const s = useScansStore()
    s.setStatusView('all')
    s.query = 'Acme'
    const p = s.load(); await vi.advanceTimersByTimeAsync(300); await p
    expect(s.results.length).toBeGreaterThan(0)
    const withThumb = s.results.find(r => r.attachment_id)
    expect(withThumb?.has_thumbnail).toBe(true)
  })

  it('starts on committed documents: list and search both send that status', async () => {
    const s = useScansStore()
    expect(s.statusView).toBe('committed')
    const spy = vi.spyOn(useApi(), 'call')
    const p1 = s.load(); await vi.advanceTimersByTimeAsync(300); await p1
    expect(spy.mock.calls.find(c => c[0] === 'list_documents')?.[1]).toMatchObject({ status: 'committed' })
    expect(s.results.every(r => r.status === 'committed')).toBe(true)
    s.query = 'SYNTHETIC ENERGY'
    const p2 = s.load(); await vi.advanceTimersByTimeAsync(300); await p2
    expect(spy.mock.calls.find(c => c[0] === 'search')?.[1]).toMatchObject({ status: 'committed' })
    s.setStatusView('rejected')
    spy.mockClear()
    const p3 = s.load(); await vi.advanceTimersByTimeAsync(300); await p3
    expect(spy.mock.calls.find(c => c[0] === 'search')?.[1]).toMatchObject({ status: 'rejected' })
  })

  it('the status view is not a counted filter', () => {
    const s = useScansStore()
    s.setStatusView('rejected')
    expect(s.activeCount).toBe(0)
  })

  it('counts the segments without a status filter and totals the selected one', async () => {
    const s = useScansStore()
    const p = s.loadFacets(); await vi.advanceTimersByTimeAsync(300); await p
    const buckets = s.facetCounts.status ?? []
    expect(buckets.map(b => b.value).sort()).toEqual(['committed', 'pending', 'rejected'])
    const of = (v: string) => buckets.find(b => b.value === v)!.count
    expect(s.totalDocs).toBe(of('committed'))
    s.setStatusView('rejected')
    expect(s.totalDocs).toBe(of('rejected'))
    s.setStatusView('all')
    expect(s.totalDocs).toBe(buckets.reduce((n, b) => n + b.count, 0))
  })

  it('"all" counts a document with an open change proposal once', async () => {
    const s = useScansStore()
    vi.spyOn(useApi(), 'call').mockImplementation(async () => ({
      realm: [{ value: 'documents', count: 5 }], status: [{ value: 'committed', count: 5 }, { value: 'pending', count: 1 }] }))
    s.setStatusView('all')
    await s.loadFacets()
    expect(s.totalDocs).toBe(5)
  })

  it('facets follow the status view and leave the status out for "all"', async () => {
    const s = useScansStore()
    const spy = vi.spyOn(useApi(), 'call')
    const facetArgs = () => spy.mock.calls.filter(c => c[0] === 'facet_count').map(c => c[1] as any)
      .find(a => a.fields.includes('tag'))
    const p1 = s.loadFacets(); await vi.advanceTimersByTimeAsync(300); await p1
    expect(facetArgs().status).toBe('committed')
    spy.mockClear(); s.setStatusView('all')
    const p2 = s.loadFacets(); await vi.advanceTimersByTimeAsync(300); await p2
    expect(facetArgs()).not.toHaveProperty('status')
  })

  it('totals the found rows while searching: full-text facet counts do not match the semantic hits', () => {
    const s = useScansStore()
    s.facetCounts = { status: [{ value: 'committed', count: 6 }] } as any
    s.results = Array.from({ length: 40 }, (_, i) => ({ id: `s${i}`, realm: 'documents' } as any))
    s.query = 'x'
    expect(s.totalDocs).toBe(40)
  })

  it('stamps the status view on search rows, which never carry a status', async () => {
    const s = useScansStore()
    vi.spyOn(useApi(), 'call').mockImplementation(async (tool: string) =>
      tool === 'search' ? [{ id: 's1', realm: 'documents', tags: [] }] : [])
    s.query = 'x'
    s.setStatusView('pending')
    await s.load()
    expect(s.results[0].status).toBe('pending')
    s.setStatusView('all')
    await s.load()
    expect(s.results[0].status).toBeUndefined()
  })

  it('collects thumbnail meta per status view', async () => {
    const s = useScansStore()
    const spy = vi.spyOn(useApi(), 'call').mockResolvedValue([])
    s.metaById.set('d1', { status: 'committed' })
    s.setStatusView('rejected')
    s.query = 'x'
    await s.load()
    expect(spy.mock.calls.find(c => c[0] === 'list_documents')?.[1]).toMatchObject({ status: 'rejected' })
  })

  it('reset and "all documents" go back to committed', () => {
    const s = useScansStore()
    s.setStatusView('rejected'); s.toggleFacet('tag', 'a'); s.clearFacets()
    expect(s.statusView).toBe('committed'); expect(s.activeCount).toBe(0)
    s.setStatusView('rejected'); s.setSavedView('all')
    expect(s.statusView).toBe('committed')
  })

  it('a status change drops the selection: hidden documents must not be part of a bulk action', () => {
    const s = useScansStore()
    s.toggleSelect('d1'); s.setStatusView('pending')
    expect(s.selection.size).toBe(0)
  })

  it('saved views store the status; one without it loads as all', () => {
    const s = useScansStore()
    s.setStatusView('rejected'); s.toggleFacet('tag', 'a')
    expect(s.currentFilter()).toEqual({ tag: ['a'], status: ['rejected'] })
    s.savedViews = [
      { id: 'old', name: 'Old', filter: { tag: ['a'] } },
      { id: 'new', name: 'New', filter: { status: ['pending'] } },
      { id: 'bad', name: 'Bad', filter: { status: ['nonsense'] } },
    ]
    s.setSavedView('old'); expect(s.statusView).toBe('all'); expect(s.facets.tag.has('a')).toBe(true)
    s.setSavedView('new'); expect(s.statusView).toBe('pending')
    s.setSavedView('bad'); expect(s.statusView).toBe('all')
  })

  it('only pending or unknown documents can be decided', () => {
    const s = useScansStore()
    s.results = [{ id: 'c', status: 'committed' }, { id: 'p', status: 'pending' }, { id: 'r', status: 'rejected' }, { id: 'u' }] as any
    for (const id of ['c', 'p', 'r', 'u']) s.toggleSelect(id)
    expect(s.decidableIds).toEqual(['p', 'u'])
  })

  it('decideSelected sends the decidable ids, returns the server count and clears the selection', async () => {
    const s = useScansStore()
    s.results = [{ id: 'p', status: 'pending' }, { id: 'c', status: 'committed' }] as any
    s.toggleSelect('p'); s.toggleSelect('c')
    const spy = vi.spyOn(useApi(), 'call').mockImplementation(async (tool: string) =>
      tool === 'approve_pending' ? { decision: 'rejected', count: 1 } : tool === 'facet_count' ? {} : [])
    await expect(s.decideSelected('rejected')).resolves.toEqual({ done: 1, asked: 1 })
    expect(spy).toHaveBeenCalledWith('approve_pending', { ids: ['p'], decision: 'rejected' })
    expect(s.selection.size).toBe(0)
  })

  describe('tags on nearly every document', () => {
    function facets(total: number, tags: Record<string, number>) {
      vi.spyOn(useApi(), 'call').mockImplementation(async (tool: string, args: any) => {
        if (tool !== 'facet_count') return []
        return !args.fields.includes('tag') ? { status: [{ value: 'committed', count: total }] }
          : { tag: Object.entries(tags).map(([value, count]) => ({ value, count })) }
      })
    }
    it('are known once the collection is big enough', async () => {
      const s = useScansStore()
      facets(100, { scanned: 97, tax: 40 }); await s.loadFacets()
      expect([...s.ubiquitousTags]).toEqual(['scanned'])
      facets(2, { scanned: 2 }); await s.loadFacets()
      expect(s.ubiquitousTags.size).toBe(0)
    })
    it('stay known during a search, but not in another status view', async () => {
      const s = useScansStore()
      facets(100, { scanned: 97 }); await s.loadFacets()
      s.setQuery('rent')
      facets(3, { rent: 3 }); await s.loadFacets()
      expect([...s.ubiquitousTags]).toEqual(['scanned'])
      s.setStatusView('rejected')
      expect(s.ubiquitousTags.size).toBe(0)
    })
    it('are not relearned from a tag filter, where the chosen tag is on every document', async () => {
      const s = useScansStore()
      facets(100, { scanned: 97, tax: 40 }); await s.loadFacets()
      s.toggleFacet('tag', 'tax')
      facets(40, { scanned: 40, tax: 40 }); await s.loadFacets()
      expect([...s.ubiquitousTags]).toEqual(['scanned'])
    })
  })

  describe('bulk actions only reach documents on screen', () => {
    const row = (id: string, status: string, year = '2025') =>
      ({ id, status, realm: 'documents', tags: [], signal: null, created_at: `${year}-01-01T00:00:00Z` })
    function withRows(...rows: ReturnType<typeof row>[]) {
      const s = useScansStore()
      s.results = rows as any
      for (const r of rows) s.toggleSelect(r.id)
      const spy = vi.spyOn(useApi(), 'call').mockImplementation(async (tool: string) =>
        tool === 'facet_count' ? {} : tool === 'list_documents' ? rows : [])
      return { s, spy }
    }

    it.each([
      ['facet', (s: any) => s.toggleFacet('year', '2025')],
      ['query', (s: any) => s.setQuery('rent')],
      ['saved view', (s: any) => s.setSavedView('v1')],
      ['reset', (s: any) => s.clearFacets()],
      ['status', (s: any) => s.setStatusView('all')],
    ])('a %s change drops the selection', (_name, change) => {
      const { s } = withRows(row('a', 'pending'))
      s.savedViews = [{ id: 'v1', name: 'V', filter: { status: ['committed'] } }]
      change(s)
      expect(s.selection.size).toBe(0)
    })

    it('an unchanged query keeps it', () => {
      const { s } = withRows(row('a', 'pending'))
      s.setQuery('')
      expect(s.selection.size).toBe(1)
    })

    it('approves only what the year filter shows', async () => {
      const { s, spy } = withRows(row('a', 'pending', '2024'), row('b', 'pending', '2025'))
      s.facets.year.add('2025')
      expect(s.selectedIds).toEqual(['b'])
      await s.decideSelected('committed')
      expect(spy).toHaveBeenCalledWith('approve_pending', { ids: ['b'], decision: 'committed' })
    })

    it('tags and moves only what the year filter shows', async () => {
      const { s, spy } = withRows(row('a', 'committed', '2024'), row('b', 'committed', '2025'))
      s.facets.year.add('2025')
      await s.bulkTag(['x'])
      expect(spy.mock.calls.find(c => c[0] === 'manage_tags')?.[1]).toMatchObject({ cell_ids: ['b'] })
      await s.bulkReclassify('archive')
      expect(spy.mock.calls.find(c => c[0] === 'reclassify')?.[1]).toMatchObject({ cell_ids: ['b'] })
    })

    it('a load reduces the selection to the documents it returned', async () => {
      const { s, spy } = withRows(row('a', 'committed'), row('b', 'committed'))
      spy.mockResolvedValue([row('b', 'committed')])
      await s.load()
      expect([...s.selection]).toEqual(['b'])
    })

    it('rows of the old view cannot be selected while the new one loads', async () => {
      const { s } = withRows(row('a', 'committed'))
      s.setStatusView('pending')
      const p = s.reload()
      s.toggleSelect('a')
      expect(s.selection.size).toBe(0)
      await p
      s.toggleSelect('a')
      expect(s.selection.size).toBe(1)
    })

    it('never moves rejected documents: one of them would fail the whole batch', async () => {
      const { s, spy } = withRows(row('a', 'rejected'), row('b', 'pending'), row('c', 'committed'))
      expect(s.movableIds).toEqual(['b', 'c'])
      spy.mockImplementation(async (tool: string) => tool === 'reclassify' ? { updated: 2 } : tool === 'facet_count' ? {} : [])
      await expect(s.bulkReclassify('archive')).resolves.toEqual({ done: 2, asked: 2 })
      expect(spy).toHaveBeenCalledWith('reclassify', expect.objectContaining({ cell_ids: ['b', 'c'] }))
    })

    it('reports how many the server changed', async () => {
      const { s, spy } = withRows(row('a', 'pending'), row('b', 'pending'), row('c', 'pending'))
      spy.mockImplementation(async (tool: string) =>
        tool === 'manage_tags' ? { updated: 2, matched: 3 } : tool === 'approve_pending' ? { count: 1 } : tool === 'facet_count' ? {} : s.results)
      await expect(s.bulkTag(['x'])).resolves.toEqual({ done: 2, asked: 3 })
      await expect(s.decideSelected('committed')).resolves.toEqual({ done: 1, asked: 3 })
    })

    it('reports how many proposals were outdated', async () => {
      const { s, spy } = withRows(row('a', 'pending'), row('b', 'pending'))
      spy.mockImplementation(async (tool: string) =>
        tool === 'approve_pending' ? { count: 1, outdated: ['b'] } : tool === 'facet_count' ? {} : s.results)
      await expect(s.decideSelected('committed')).resolves.toEqual({ done: 1, asked: 2, outdated: 1 })
    })
  })

  describe('a reload stands on the list alone', () => {
    it('keeps the list and drops the counts when only the facets fail', async () => {
      const s = useScansStore()
      s.facetCounts = { status: [{ value: 'committed', count: 500 }] } as any
      vi.spyOn(useApi(), 'call').mockImplementation(async (tool: string) => {
        if (tool === 'facet_count') throw new Error('boom')
        return Array.from({ length: 100 }, (_, i) => ({ id: `d${i}`, status: 'committed', tags: [], created_at: '2025-01-01' }))
      })
      await expect(s.reload()).resolves.toBeUndefined()
      expect(s.loadState).toBe('ok')
      expect(s.results).toHaveLength(100)
      expect(s.facetCounts).toEqual({})
      expect(s.totalKnown).toBe(false) // 100 loaded, more to come
    })
    it('is over when the list is there, however long the facets take', async () => {
      const s = useScansStore()
      vi.spyOn(useApi(), 'call').mockImplementation((tool: string) =>
        tool === 'facet_count' ? new Promise(() => {}) : Promise.resolve([]))
      s.reload()
      await vi.advanceTimersByTimeAsync(10)
      expect(s.reloading).toBe(false)
      expect(s.loadState).toBe('ok')
    })
  })

  it('toggleFacet updates the facet set', () => {
    const s = useScansStore()
    s.toggleFacet('tag','contract'); expect(s.facets.tag.has('contract')).toBe(true)
    s.toggleFacet('tag','contract'); expect(s.facets.tag.has('contract')).toBe(false)
  })

  it('loadFacets() populates facetCounts with correspondent merged from fact:vendor+fact:party', async () => {
    const s = useScansStore()
    const p = s.loadFacets(); await vi.advanceTimersByTimeAsync(300); await p
    expect(s.facetCounts).toHaveProperty('tag')
    // correspondent facet should be present since mock data has vendor/party entries
    expect(s.facetCounts).toHaveProperty('correspondent')
    const corrFacet = s.facetCounts['correspondent']
    expect(Array.isArray(corrFacet)).toBe(true)
    expect(corrFacet.length).toBeGreaterThan(0)
    // Raw fact: keys should NOT appear in facetCounts
    expect(s.facetCounts).not.toHaveProperty('fact:vendor')
    expect(s.facetCounts).not.toHaveProperty('fact:party')
  })

  it('correspondent facet values are sum-merged (no duplicates by value)', async () => {
    const s = useScansStore()
    const p = s.loadFacets(); await vi.advanceTimersByTimeAsync(300); await p
    const corrFacet = s.facetCounts['correspondent'] ?? []
    // No duplicate values
    const values = corrFacet.map((f: any) => f.value)
    expect(values.length).toBe(new Set(values).size)
  })

  it('filtered getter respects correspondent facet selection', async () => {
    const s = useScansStore()
    const lp = s.load(); await vi.advanceTimersByTimeAsync(300); await lp
    // Find a document that has a correspondent
    const withCorr = s.results.find(r => r.correspondent)
    if (!withCorr || !withCorr.correspondent) return // skip if none in filtered set

    s.toggleFacet('correspondent', withCorr.correspondent)
    const filtered = s.filtered
    expect(filtered.every(d => d.correspondent === withCorr.correspondent)).toBe(true)
    expect(filtered.length).toBeGreaterThan(0)
  })

  // ── Saved views via server tools (localStorage replaced) ────────────────────
  it('saveView + loadSavedViews round-trips via server (not localStorage)', async () => {
    const s = useScansStore()
    // saveView calls saved_searches{save} (1 round-trip) then loadSavedViews/saved_searches{list} (1 round-trip) — advance enough
    const p1 = s.saveView('Steuer 2025', { tag: ['contract'] })
    await vi.advanceTimersByTimeAsync(600); await p1

    expect(s.savedViews.some(v => v.name === 'Steuer 2025')).toBe(true)
    // localStorage must NOT be used — verify it is empty
    expect(localStorage.getItem('hivemem_scans_views')).toBeNull()
  })

  it('loadSavedViews parses filter JSON string from server (round-trip)', async () => {
    const s = useScansStore()
    // Save a view — mock now returns filter as a JSON string
    const p1 = s.saveView('Contracts Filter', { tag: ['contract'], status: ['pending'] })
    await vi.advanceTimersByTimeAsync(600); await p1

    // Reset in-memory state and reload so we exercise the string→object parse path
    s.savedViews = []
    const p2 = s.loadSavedViews(); await vi.advanceTimersByTimeAsync(300); await p2

    const restored = s.savedViews.find(v => v.name === 'Contracts Filter')
    expect(restored).toBeDefined()
    // filter must have been parsed back to an object (not a string)
    expect(typeof restored!.filter).toBe('object')
    expect(Array.isArray(restored!.filter.tag)).toBe(true)
    expect(restored!.filter.tag).toContain('contract')

    // Apply the saved view and verify facets restore correctly
    s.setSavedView(restored!.id)
    expect(s.facets.tag.has('contract')).toBe(true)
    expect(s.statusView).toBe('pending')
  })

  it('loadSavedViews loads from server and populates savedViews', async () => {
    const s = useScansStore()
    // First save (saved_searches{save} + saved_searches{list})
    const p1 = s.saveView('Contracts', { tag: ['contract'] })
    await vi.advanceTimersByTimeAsync(600); await p1

    // Reset store state and reload from server
    s.savedViews = []
    const p2 = s.loadSavedViews(); await vi.advanceTimersByTimeAsync(300); await p2
    expect(s.savedViews.some(v => v.name === 'Contracts')).toBe(true)
  })

  it('deleteView removes saved view from server', async () => {
    const s = useScansStore()
    const p1 = s.saveView('ToDelete', { tag: ['other'] })
    await vi.advanceTimersByTimeAsync(600); await p1
    expect(s.savedViews.some(v => v.name === 'ToDelete')).toBe(true)

    const toDelete = s.savedViews.find(v => v.name === 'ToDelete')!
    // deleteView calls saved_searches{delete} then loadSavedViews — need 2 round-trips
    const p2 = s.deleteView(toDelete.id); await vi.advanceTimersByTimeAsync(600); await p2
    expect(s.savedViews.some(v => v.name === 'ToDelete')).toBe(false)
  })

  it('bulkTag calls manage_tags then reloads', async () => {
    const s = useScansStore()
    const p0 = s.load(); await vi.advanceTimersByTimeAsync(300); await p0

    s.toggleSelect('doc-invoice-001')
    const p1 = s.bulkTag(['archived'], [])
    await vi.advanceTimersByTimeAsync(600); await p1

    const updated = s.results.find(r => r.id === 'doc-invoice-001')
    expect(updated?.tags).toContain('archived')
  })

  it('openDocument seeds the cellStore and opens the reader for the same cell', async () => {
    const s = useScansStore()
    const p0 = s.load(); await vi.advanceTimersByTimeAsync(300); await p0
    const id = s.results[0].id

    const p1 = s.openDocument(id); await vi.advanceTimersByTimeAsync(300); await p1

    const cells = useCellStore()
    const reader = useReaderStore()
    expect(s.openId).toBe(id)
    expect(cells.currentId).toBe(id)
    expect(reader.open).toBe(true)
    expect(reader.cellId).toBe(id)
  })

  it('openDocument focus="info" lands on the overview tab, not the document', async () => {
    const s = useScansStore()
    const p0 = s.load(); await vi.advanceTimersByTimeAsync(300); await p0
    const id = s.results[0].id
    const p = s.openDocument(id, 'info'); await vi.advanceTimersByTimeAsync(300); await p
    const reader = useReaderStore()
    expect(reader.open).toBe(true)
    expect(reader.activeTab).toBe('info')
  })

  it('openDocument fetches the summary layers (include replaces get_cell defaults)', async () => {
    const s = useScansStore()
    const lp = s.load(); await vi.advanceTimersByTimeAsync(300); await lp
    const id = s.results[0].id

    const api = (await import('../../src/api/useApi')).useApi()
    const spy = vi.spyOn(api, 'call')
    const p = s.openDocument(id); await vi.advanceTimersByTimeAsync(300); await p

    const getCellCall = spy.mock.calls.find(c => c[0] === 'get_cell')
    expect(getCellCall).toBeDefined()
    const include = (getCellCall![1] as any).include as string[]
    // Without these explicitly, the server drops the layers (include overrides defaults).
    expect(include).toEqual(expect.arrayContaining(['summary', 'key_points', 'insight', 'content', 'attachments']))
  })

  it('bulkReclassify calls reclassify then clears selection + reloads', async () => {
    const s = useScansStore()
    const p0 = s.load(); await vi.advanceTimersByTimeAsync(300); await p0

    s.toggleSelect('doc-invoice-001')
    expect(s.selection.size).toBe(1)

    const p1 = s.bulkReclassify('documents', 'archive')
    await vi.advanceTimersByTimeAsync(600); await p1

    // Selection cleared
    expect(s.selection.size).toBe(0)
  })

  describe('a write stands when only the reload after it fails', () => {
    const cases: [string, string, (s: ReturnType<typeof useScansStore>) => Promise<unknown>][] = [
      ['bulkTag', 'manage_tags', s => s.bulkTag(['x'])],
      ['bulkReclassify', 'reclassify', s => s.bulkReclassify('archive')],
      ['decideSelected', 'approve_pending', s => s.decideSelected('committed')],
    ]
    function setup(failing: string[]) {
      const s = useScansStore()
      s.results = [{ id: 'p', status: 'pending' }] as any
      s.toggleSelect('p')
      vi.spyOn(useApi(), 'call').mockImplementation(async (tool: string) => {
        if (failing.includes(tool)) throw new Error('boom')
        return tool === 'list_documents' ? [] : {}
      })
      return s
    }
    for (const [name, tool, write] of cases) {
      it(`${name}: resolves and marks the list as failed`, async () => {
        const s = setup(['list_documents'])
        await expect(write(s)).resolves.not.toThrow()
        expect(s.loadState).toBe('failed')
        expect(s.reloading).toBe(false)
      })
      it(`${name}: still rejects when the write itself fails`, async () => {
        const s = setup([tool])
        await expect(write(s)).rejects.toThrow('boom')
        expect(s.selection.size).toBe(1)
      })
    }
  })
})
