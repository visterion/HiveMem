import { palace as mockPalace } from '../data/mock'
import type { ApiClient, HiveEvent, Cell, ListEntry, Tunnel, Fact, StatusSummary, Reference, SearchResult, DocumentRow, FacetValue, SavedSearch, MediaItem, IngestQueue, ArchivistLogEntry, GraphCell, PendingApproval, Realm, GraphData, GraphLinkRow } from './types'
import { NO_REALM } from '../composables/realmMeta'

// 'populated' (default): one failed file + one degraded batch, like a small backlog.
// 'empty': consumption pipeline healthy, nothing to review — must render distinctly from
// 'unavailable': pipeline switched off, all collections empty AND unavailable:true — see
// ConsumptionQueueToolHandler.unavailable() on the backend, which this mirrors.
type IngestScenario = 'populated' | 'empty' | 'unavailable'

/** What the mock backend knows. The optional parts replace its built-in samples. */
export interface MockWorld {
  cells: Cell[]; realms: Realm[]; tunnels: Tunnel[]; facts: Fact[]; references: Reference[]
  pending?: PendingApproval[]; archivistLog?: ArchivistLogEntry[]; media?: MediaItem[]
}

interface MockConfig {
  latencyMs?: [number, number]; eventInterval?: number; ingestScenario?: IngestScenario
  /** Fetches another world than the default one, with the first call. */
  loadWorld?: () => Promise<MockWorld>
}

type Handler = (args: any) => unknown

// Synthesized vendor/party data keyed by cell id (for fact:* facet simulation)
const MOCK_CELL_FACTS: Record<string, { vendor?: string; party?: string }> = {
  'doc-contract-001': { vendor: 'Acme Corp' },
  'doc-invoice-001':  { vendor: 'CloudProvider GmbH' },
  'doc-contract-002': { party: 'Beta Partners' },
  'doc-invoice-002':  { vendor: 'Design Tools AG' },
  'doc-contract-003': { vendor: 'Munich Datacenter GmbH' },
  'doc-receipt-001':  { party: 'Conference Org Berlin' },
}

interface SearchArgs {
  query?: string; limit?: number; status?: string; tags?: string[]
  realm?: string; realm_in?: string[]; signal?: string
}

/** realm / realm_in as the backend reads them: "none" stands for cells without a realm. */
function inRealms(c: Cell, f: { realm?: string; realm_in?: string[] }): boolean {
  const realm = c.realm ?? NO_REALM
  return (!f.realm || realm === f.realm) && (!f.realm_in || f.realm_in.includes(realm))
}

export class MockApiClient implements ApiClient {
  private config: Required<Omit<MockConfig, 'loadWorld'>>
  private world: MockWorld = mockPalace
  private arriving: Promise<void> | null = null
  private subscribers = new Set<(e: HiveEvent) => void>()
  private timer: number | null = null
  private handlers: Record<string, Handler>

  // Long-poll stream state — chronological cursor over the seeded dataset.
  private streamQueue: Cell[] = []
  private streamDelivered = new Set<string>()
  private streamTunnelQueue: Tunnel[] = []
  private streamInitialized = false

  // In-memory saved searches (upsert by owner+name).
  // filter is stored as a JSON string to match the real backend contract (filter::text).
  private savedSearches: Array<Omit<SavedSearch, 'filter'> & { owner: string; filter: string }> = []
  private savedSearchCounter = 1
  private mediaSeed: MediaItem[] | null = null

  constructor({ loadWorld, ...config }: MockConfig = {}) {
    if (loadWorld) {
      this.arriving = loadWorld().then(world => { this.world = world }, cause => {
        throw new Error('Mock world could not be loaded', { cause })
      })
      // Every call reports it; without a call there is nobody to tell.
      this.arriving.catch(() => {})
    }
    // In Vitest the real timers still run, but 900 ms per cell makes the streaming
    // tests time out. Use minimal latency when running inside the test runner.
    const isTest = (import.meta.env as unknown as Record<string, string>).MODE === 'test'
    const defaultLatency: [number, number] = isTest ? [0, 0] : [50, 200]
    this.config = { latencyMs: defaultLatency, eventInterval: 15000, ingestScenario: 'populated', ...config }
    this.handlers = {
      status: () => this.status(),
      wake_up: () => this.wakeUp(),
      list: (args: { realm?: string; signal?: string }) => this.list(args),
      search: (args: SearchArgs & { where?: SearchArgs }) => this.search(args),
      get_cell: (args: { cell_id: string; include?: string[] }) => this.getCell(args),
      // entity_overview returns { cells, facts, tunnels }; the mock only needs to keep the
      // UI functional, so a facts-only shape (via quickFacts) is fine for all depths.
      entity_overview: (a: any) => ({ cells: [], facts: this.quickFacts(a), tunnels: [] }),
      traverse: (args: { cell_id: string; depth?: number; max_depth?: number }) => this.traverse(args),
      hivemem_list_tunnels: () => this.world.tunnels,
      gui_graph: () => this.guiGraph(),
      gui_graph_cells: (args: { ids: string[] }) => this.guiGraphCells(args),
      hivemem_stream_next: (args: { since?: string; timeout_ms?: number }) => this.streamNext(args),
      reading_list: () => this.world.references ?? [],
      pending_approvals: () => this.queenPending(),
      approve_pending: () => ({ ok: true }),
      queen_runs: () => this.queenRuns(),
      queen_run_detail: (args: { run_id: string }) => this.queenRunDetail(args),
      archivist_log: () => this.archivistLog(),
      consumption_queue: () => this.consumptionQueue(),
      consumption_retry: (args: { sha256?: string }) => this.consumptionRetry(args),
      list_agents: () => [],
      diary_read: () => [],
      get_blueprint: () => null,
      time_machine: () => this.world.facts,
      search_kg: () => this.world.facts,
      history: () => [],
      list_documents: (a: any) => this.listDocuments(a),
      facet_count: (a: any) => this.facetCount(a),
      saved_searches: (a: any) => a.action === 'save' ? this.saveSearch(a) : a.action === 'delete' ? this.deleteSavedSearch(a) : this.listSavedSearches(),
      add_cell: (a: any) => this.addCell(a),
      add_tunnel: (a: any) => this.addTunnel(a),
      revise_cell: (a: any) => this.reviseCell(a),
      manage_tags: (a: any) => this.manageTags(a),
      reclassify: (a: any) => this.bulkReclassify(a),
      list_media: (a: any) => this.listMedia(a),
    }
  }

  async call<T>(tool: string, args: Record<string, unknown> = {}): Promise<T> {
    await this.arriving
    await this.delay()
    // For tests: the tools named in localStorage (comma-separated) fail, like isError from the backend.
    if (localStorage.getItem('hivemem_mock_fail')?.split(',').includes(tool)) throw new Error('simulated failure')
    const fn = this.handlers[tool]
    if (!fn) throw new Error(`Mock not implemented: ${tool}`)
    return fn(args) as T
  }

  subscribe(onEvent: (e: HiveEvent) => void): () => void {
    this.subscribers.add(onEvent)
    if (!this.timer) this.startTicker()
    return () => {
      this.subscribers.delete(onEvent)
      if (this.subscribers.size === 0 && this.timer) {
        clearInterval(this.timer); this.timer = null
      }
    }
  }

  private startTicker() {
    // Intentionally silent — streaming happens via hivemem_stream_next long-poll.
    // Subscribers can still attach; they simply won't receive synthetic events.
  }

  private delay() {
    const [a, b] = this.config.latencyMs
    return new Promise(r => setTimeout(r, a + this.spread() * (b - a)))
  }

  /** Random, unless the answer time is a fixed one. */
  private spread(): number {
    const [a, b] = this.config.latencyMs
    return a === b ? 0 : Math.random()
  }

  private status(): StatusSummary {
    return {
      cell_count: this.world.cells.length,
      fact_count: this.world.facts.length,
      realm_count: this.world.realms.length,
      tunnel_count: this.world.tunnels.length,
      pending_count: 0,
      last_activity: new Date().toISOString(),
    }
  }

  private wakeUp() {
    return { role: 'admin', identity: 'mock-user', realms: this.world.realms.map(r => r.name) }
  }

  // Mirrors CellReadRepository.listRealms/listSignals/listTopics: active cells only,
  // grouped one level below the given path, ordered by value, unclassified cells left out.
  private list(args: { realm?: string; signal?: string }): ListEntry[] {
    const level = !args.realm ? 'realm' : !args.signal ? 'signal' : 'topic'
    const counts = new Map<string, number>()
    for (const c of this.world.cells) {
      if (c.valid_until || (c.status ?? 'committed') !== 'committed') continue
      if (args.realm && c.realm !== args.realm) continue
      if (args.signal && c.signal !== args.signal) continue
      const value = c[level]
      if (value) counts.set(value, (counts.get(value) ?? 0) + 1)
    }
    return [...counts].sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([value, cell_count]) => ({ value, label: value, cell_count }))
  }

  private search(params: SearchArgs & { where?: SearchArgs }): SearchResult[] {
    const args: SearchArgs = { ...params, ...params.where }
    const q = (args.query || '').toLowerCase()
    // 'all' mirrors the backend sentinel (DocumentListRepository): bypass the
    // status filter entirely rather than matching the literal string "all"
    // (same pattern as filterDocCells below).
    const status = args.status ?? (params.where ? 'committed' : undefined)
    const filterStatus = status && status !== 'all' ? status : null
    const filterTags = args.tags && args.tags.length > 0 ? args.tags : null
    let all = q
      ? this.world.cells.filter(c => c.title.toLowerCase().includes(q) || c.content.toLowerCase().includes(q))
      : this.world.cells
    all = all.filter(c => inRealms(c, args))
    if (args.signal) all = all.filter(c => c.signal === args.signal)
    if (params.where) all = all.filter(c => !c.valid_until)
    // A blank query with a filter lists the newest cells first, like the backend.
    if (!q && params.where) all = [...all].sort((a, b) => b.created_at.localeCompare(a.created_at))
    if (filterStatus) {
      all = all.filter(c => (c.status ?? 'committed') === filterStatus)
    }
    if (filterTags) {
      all = all.filter(c => filterTags.some(t => (c.tags ?? []).includes(t)))
    }
    const SIGS = ['semantic', 'keyword', 'recency', 'importance', 'popularity', 'graph_proximity'] as const
    return all.slice(0, args.limit ?? 100).map((cell, i) => {
      const base = Math.max(0.1, 0.92 - i * 0.05)
      const scores: Record<string, number> = {}
      for (const s of SIGS) {
        scores['score_' + s] = Math.max(0, Math.min(1, base - 0.08 + ((i + s.length) % 4) * 0.06))
      }
      return { ...cell, ...scores, score_total: base, confidence_level: base > 0.6 ? 'HIGH' : 'MEDIUM' } as SearchResult
    })
  }

  // The two graph endpoints follow the rules of GraphReadRepository: only active cells, links
  // only between them, and per realm 127 cells by connection plus the 42 newest of the rest.
  private graphSource() {
    const active = (x: { status?: string; valid_until: string | null }) =>
      !x.valid_until && (x.status ?? 'committed') === 'committed'
    const cells = new Map(this.world.cells.filter(active).map(c => [c.id, c]))
    const links = this.world.tunnels.filter(t =>
      active(t) && t.from_cell !== t.to_cell && cells.has(t.from_cell) && cells.has(t.to_cell))
    const degree = new Map<string, number>()
    const crossRealm = new Set<string>()
    for (const t of links) {
      const cross = cells.get(t.from_cell)!.realm !== cells.get(t.to_cell)!.realm
      for (const id of [t.from_cell, t.to_cell]) {
        degree.set(id, (degree.get(id) ?? 0) + 1)
        if (cross) crossRealm.add(id)
      }
    }
    const slim = (c: Cell): GraphCell => ({
      id: c.id, realm: c.realm, signal: c.signal ?? null, topic: c.topic ?? null, title: c.title,
      importance: c.importance ?? null, degree: degree.get(c.id) ?? 0,
    })
    return { cells, links, degree, crossRealm, slim }
  }

  private guiGraph(): GraphData {
    const { cells, links, degree, crossRealm, slim } = this.graphSource()
    const byRealm = new Map<string | null, Cell[]>()
    for (const c of cells.values()) {
      const list = byRealm.get(c.realm)
      if (list) list.push(c)
      else byRealm.set(c.realm, [c])
    }
    const newest = (a: Cell, b: Cell) => b.created_at.localeCompare(a.created_at) || a.id.localeCompare(b.id)
    const rank = (a: Cell, b: Cell) =>
      Number(crossRealm.has(b.id)) - Number(crossRealm.has(a.id))
      || (degree.get(b.id) ?? 0) - (degree.get(a.id) ?? 0)
      || (b.importance ?? -1) - (a.importance ?? -1)
      || newest(a, b)
    // Largest realm first, then by name; the cells without a realm come last among equals.
    const groups = [...byRealm].sort(([a, x], [b, y]) => y.length - x.length
      || Number(a === null) - Number(b === null) || String(a).localeCompare(String(b)))
    const data: GraphData = { realms: [], cells: [], tunnels: [] }
    for (const [name, list] of groups) {
      list.sort(rank)
      const chosen = [...list.slice(0, 127), ...list.slice(127).sort(newest).slice(0, 42)]
      data.realms.push({ name, cell_count: list.length, shown: chosen.length })
      data.cells.push(...chosen.map(slim))
    }
    const index = new Map(data.cells.map((c, i) => [c.id, i]))
    data.tunnels = links
      .filter(t => index.has(t.from_cell) && index.has(t.to_cell))
      .map((t): GraphLinkRow => [index.get(t.from_cell)!, index.get(t.to_cell)!, t.relation])
    return data
  }

  private guiGraphCells(args: { ids: string[] }): { cells: GraphCell[] } {
    const ids = [...new Set(args.ids)]
    if (ids.length > 100) throw new Error('Too many ids')
    const { cells, slim } = this.graphSource()
    return { cells: ids.flatMap(id => cells.has(id) ? [slim(cells.get(id)!)] : []) }
  }

  private filterDocCells(args: {
    realm?: string; status?: string; tags?: string[]
    signal?: string; topic?: string
  }): Cell[] {
    const realm = args.realm ?? 'documents'
    // 'all' mirrors the backend sentinel (DocumentListRepository): bypass the
    // status filter entirely rather than matching the literal string "all".
    const status = args.status && args.status !== 'all' ? args.status : null
    const filterTags = args.tags && args.tags.length > 0 ? args.tags : null
    let cells = this.world.cells.filter(c => c.realm === realm)
    if (status) cells = cells.filter(c => (c.status ?? 'committed') === status)
    if (filterTags) cells = cells.filter(c => filterTags.some(t => (c.tags ?? []).includes(t)))
    if (args.signal) cells = cells.filter(c => c.signal === args.signal)
    if (args.topic) cells = cells.filter(c => c.topic === args.topic)
    return cells
  }

  private listDocuments(args: {
    realm?: string; status?: string; tags?: string[]
    signal?: string; topic?: string
    sort?: string; offset?: number; limit?: number
  }): DocumentRow[] {
    let cells = this.filterDocCells(args)
    // Sort
    const sort = args.sort ?? 'newest'
    if (sort === 'newest') {
      cells = [...cells].sort((a, b) => (b.created_at ?? '').localeCompare(a.created_at ?? ''))
    } else if (sort === 'oldest') {
      cells = [...cells].sort((a, b) => (a.created_at ?? '').localeCompare(b.created_at ?? ''))
    } else if (sort === 'title') {
      cells = [...cells].sort((a, b) => (a.title ?? '').localeCompare(b.title ?? ''))
    }
    // Paginate
    const offset = args.offset ?? 0
    const limit = args.limit ?? 50
    cells = cells.slice(offset, offset + limit)
    // Map to DocumentRow — synthesize attachment fields for ~half the docs
    return cells.map((c, i): DocumentRow => {
      const hasAtt = i % 2 === 0
      // Synthesize a confidence score (0–1) from the cell index as a deterministic mock
      const confidence = parseFloat((0.55 + ((c.id.charCodeAt(c.id.length - 1) % 10) * 0.04)).toFixed(2))
      const facts = MOCK_CELL_FACTS[c.id]
      const correspondent = facts?.vendor ?? facts?.party ?? null
      return {
        id: c.id,
        // Unclassified inbox cells (realm=null) map to the NO_REALM sentinel the backend
        // search API already uses, rather than lying about DocumentRow.realm being non-null.
        realm: c.realm ?? NO_REALM,
        signal: c.signal ?? null,
        topic: c.topic ?? null,
        summary: c.summary ?? null,
        tags: c.tags ?? [],
        importance: c.importance,
        status: c.status ?? 'committed',
        created_at: c.created_at,
        attachment_id: hasAtt ? 'att-' + c.id : null,
        mime_type: hasAtt ? 'application/pdf' : null,
        page_count: hasAtt ? (1 + (c.id.charCodeAt(c.id.length - 1) % 4)) : null,
        has_thumbnail: hasAtt,
        confidence,
        correspondent,
      }
    })
  }

  private facetCount(args: {
    realm?: string; status?: string; tags?: string[]
    signal?: string; topic?: string; fields?: string[]; where?: SearchArgs
  }): Record<string, FacetValue[]> {
    // Mirror FacetRepository: with no realm filter, count across ALL active
    // cells; with a realm given, restrict to that realm (+doc filters).
    const cells = args.where ? this.search({ where: args.where, limit: Infinity })
      : args.realm ? this.filterDocCells(args) : this.world.cells
    const fields = args.fields ?? ['tag', 'status']
    const result: Record<string, FacetValue[]> = {}
    for (const field of fields) {
      // `string | null` because the realm branch below deliberately keys on a real
      // `null` (see comment there); every other branch only ever inserts strings.
      const counts = new Map<string | null, number>()
      if (field === 'tag') {
        for (const c of cells) {
          for (const t of (c.tags ?? [])) {
            counts.set(t, (counts.get(t) ?? 0) + 1)
          }
        }
      } else if (field === 'status') {
        for (const c of cells) {
          const s = c.status ?? 'committed'
          counts.set(s, (counts.get(s) ?? 0) + 1)
        }
      } else if (field === 'realm') {
        // Mirror FacetRepository.java: the realm facet SQL has no `IS NOT NULL` clause
        // (unlike the signal branch below), so unclassified cells legitimately produce
        // a null-valued bucket on the wire — do not fall back to a string sentinel here,
        // or mock-driven tests stay structurally blind to consumers that mishandle the
        // real null (see useKnowledgeSearch.normalizeFacetCounts, which is where null
        // gets normalised to NO_REALM, on the client side of that same boundary).
        for (const c of cells) {
          counts.set(c.realm, (counts.get(c.realm) ?? 0) + 1)
        }
      } else if (field === 'signal') {
        for (const c of cells) {
          const s = c.signal ?? '(none)'
          counts.set(s, (counts.get(s) ?? 0) + 1)
        }
      } else if (field === 'year') {
        for (const c of cells) {
          const y = (c.created_at ?? '').slice(0, 4) || 'unknown'
          counts.set(y, (counts.get(y) ?? 0) + 1)
        }
      } else if (field.startsWith('fact:')) {
        const predicate = field.slice(5) as 'vendor' | 'party' | string
        for (const c of cells) {
          const cellFacts = MOCK_CELL_FACTS[c.id]
          if (!cellFacts) continue
          let val: string | undefined
          if (predicate === 'vendor') val = cellFacts.vendor
          else if (predicate === 'party') val = cellFacts.party
          // other predicates (amount_total, etc.) are not seeded — skip
          if (val) counts.set(val, (counts.get(val) ?? 0) + 1)
        }
      }
      // Cast: FacetValue.value is declared `string`, but the realm branch above can
      // legitimately produce a `null` entry here — that's the point (see comment
      // there), matching the real backend's wire shape rather than typing around it.
      result[field] = [...counts.entries()]
        .sort((a, b) => b[1] - a[1])
        .map(([value, count]) => ({ value, count })) as FacetValue[]
    }
    return result
  }

  private saveSearch(args: { name: string; filter: Record<string, unknown> }): Omit<SavedSearch, 'filter'> & { owner: string; filter: string } {
    const owner = 'mock-user'
    const existing = this.savedSearches.findIndex(s => s.owner === owner && s.name === args.name)
    const row = {
      id: existing >= 0 ? this.savedSearches[existing].id : 'ss-' + (this.savedSearchCounter++),
      owner,
      name: args.name,
      // Serialize to JSON string — mirrors real backend `filter::text` projection
      filter: JSON.stringify(args.filter),
      created_at: new Date().toISOString(),
    }
    if (existing >= 0) this.savedSearches[existing] = row
    else this.savedSearches.push(row)
    return row
  }

  private listSavedSearches(): Array<Omit<SavedSearch, 'filter'> & { owner: string; filter: string }> {
    return this.savedSearches.filter(s => s.owner === 'mock-user')
  }

  private deleteSavedSearch(args: { id: string }): { id: string; deleted: boolean } {
    const before = this.savedSearches.length
    this.savedSearches = this.savedSearches.filter(s => s.id !== args.id)
    return { id: args.id, deleted: this.savedSearches.length < before }
  }

  // manage_tags: unified add/remove over one or more cells (cell_ids single- or multi-element).
  private manageTags(args: { cell_ids: string[]; add?: string[]; remove?: string[] }): { updated: number } {
    let updated = 0
    for (const id of args.cell_ids ?? []) {
      const c = this.world.cells.find(x => x.id === id)
      if (!c) continue
      const current = new Set(c.tags ?? [])
      for (const t of args.add ?? []) current.add(t)
      const remove = new Set(args.remove ?? [])
      c.tags = [...current].filter(t => !remove.has(t))
      updated++
    }
    return { updated }
  }

  private bulkReclassify(args: { cell_ids: string[]; realm?: string; signal?: string; topic?: string }): { updated: number } {
    let updated = 0
    for (const id of args.cell_ids) {
      const c = this.world.cells.find(x => x.id === id)
      if (!c) continue
      if (args.realm !== undefined) c.realm = args.realm
      if (args.signal !== undefined) (c as any).signal = args.signal
      if (args.topic !== undefined) (c as any).topic = args.topic
      updated++
    }
    return { updated }
  }

  // Mirrors CellFieldSelection.forGetCell: `include` replaces the default field set, and the
  // defaults leave out content, valid_from and valid_until.
  private getCell(args: { cell_id: string; include?: string[] }): Partial<Cell> {
    const c = this.world.cells.find(x => x.id === args.cell_id)
    if (!c) throw new Error(`Cell not found: ${args.cell_id}`)
    const fields = new Set(['id', 'realm', 'signal', 'topic', ...(args.include
      ?? ['summary', 'key_points', 'insight', 'tags', 'importance', 'status', 'created_at', 'attachments'])])
    return Object.fromEntries(Object.entries({ ...c, attachments: c.attachments ?? [] })
      .filter(([k]) => fields.has(k)))
  }

  // Insert a brand-new cell. Mirrors the real add_cell contract, which returns
  // { inserted, id, realm, signal, topic, status } (the caller re-fetches via get_cell).
  private addCounter = 1
  private addCell(args: {
    content: string; realm?: string; signal?: string; topic?: string
    summary?: string; key_points?: string[]; insight?: string; tags?: string[]
    importance?: number; valid_from?: string; status?: string
  }): { inserted: boolean; id: string; realm: string; signal: string | null; topic: string | null; status: string } {
    let n = this.addCounter++
    while (this.world.cells.some(c => c.id === `new-${n}`)) n = this.addCounter++
    const id = `new-${n}`
    const now = new Date().toISOString()
    const realm = args.realm ?? 'personal'
    const signal = (args.signal ?? null) as Cell['signal']
    const topic = args.topic ?? null
    const status = (args.status ?? 'committed') as Cell['status']
    const cell: Cell = {
      id,
      realm,
      signal,
      topic,
      title: topic ?? (args.content.slice(0, 40)),
      content: args.content,
      summary: args.summary ?? null,
      key_points: args.key_points ?? [],
      insight: args.insight ?? null,
      tags: args.tags ?? [],
      importance: (args.importance ?? 3) as Cell['importance'],
      status,
      created_by: 'mock-user',
      created_at: now,
      valid_from: args.valid_from ?? now,
      valid_until: null,
      attachments: [],
    }
    this.world.cells.push(cell)
    return { inserted: true, id, realm, signal, topic, status }
  }

  // Create a cell→cell tunnel. Mirrors add_tunnel, returning
  // { id, from_cell, to_cell, relation, note, status }.
  private tunnelCounter = 1
  private addTunnel(args: { from_cell: string; to_cell: string; relation: string; note?: string; status?: string }):
    { id: string; from_cell: string; to_cell: string; relation: string; note: string | null; status: string } {
    let n = this.tunnelCounter++
    while (this.world.tunnels.some(t => t.id === `tun-new-${n}`)) n = this.tunnelCounter++
    const id = `tun-new-${n}`
    const note = args.note ?? null
    const status = (args.status ?? 'committed') as Tunnel['status']
    const tunnel: Tunnel = {
      id,
      from_cell: args.from_cell,
      to_cell: args.to_cell,
      relation: args.relation as Tunnel['relation'],
      note,
      status,
      created_at: new Date().toISOString(),
      valid_until: null,
    }
    this.world.tunnels.push(tunnel)
    return { id, from_cell: args.from_cell, to_cell: args.to_cell, relation: args.relation, note, status }
  }

  // Append-only revision: close the old version (valid_until) and insert a new cell
  // with a fresh id and parent link. Mirrors the real revise_cell contract, which
  // returns only { old_id, new_id } (the caller re-fetches the new revision).
  private reviseCounter = 1
  private reviseCell(args: { old_id: string; new_content: string; new_summary?: string }): { old_id: string; new_id: string } {
    const old = this.world.cells.find(c => c.id === args.old_id)
    if (!old) throw new Error(`Cell not found: ${args.old_id}`)
    // Guard against id collisions — the default world is module-level shared state, so a fresh
    // client instance (counter reset) could otherwise reuse an id minted in a prior test.
    let n = this.reviseCounter++
    while (this.world.cells.some(c => c.id === `${args.old_id}-r${n}`)) n = this.reviseCounter++
    const newId = `${args.old_id}-r${n}`
    const now = new Date().toISOString()
    const clone: Cell = {
      ...old,
      id: newId,
      content: args.new_content,
      summary: args.new_summary ?? old.summary,
      // The new version keeps the event time; the revision time is the old version's valid_until.
      valid_from: old.valid_from,
      valid_until: null,
    }
    old.valid_until = now
    this.world.cells.push(clone)
    return { old_id: args.old_id, new_id: newId }
  }

  private quickFacts(args: { subject: string }): Fact[] {
    return this.world.facts.filter(f => f.subject === args.subject)
  }

  // Long-poll: holds the request for up to `timeout_ms`, returning as soon as
  // a new cell (and any now-ready tunnels) is available. Mirrors the contract
  // expected from a real server-sent long-poll endpoint.
  private async streamNext(args: { timeout_ms?: number }): Promise<{ cells: Cell[]; tunnels: Tunnel[]; done: boolean }> {
    if (!this.streamInitialized) {
      this.streamQueue = [...this.world.cells].sort((a, b) =>
        (a.valid_from ?? '').localeCompare(b.valid_from ?? ''))
      this.streamTunnelQueue = [...this.world.tunnels]
      this.streamInitialized = true
    }
    // Simulate server-side blocking wait. First call returns ~instantly so the
    // UI has seed data; subsequent calls wait ~1s before returning the next cell.
    // In the test runner use zero wait so cells stream instantly without timeouts.
    const isTest = (import.meta.env as unknown as Record<string, string>).MODE === 'test'
    const firstCall = this.streamDelivered.size === 0
    const wait = isTest ? 0 : (firstCall ? 0 : Math.min(args.timeout_ms ?? 25000, 900 + this.spread() * 500))
    if (wait > 0) await new Promise(r => setTimeout(r, wait))

    const next = this.streamQueue.shift()
    if (!next) return { cells: [], tunnels: [], done: true }
    this.streamDelivered.add(next.id)

    const ready: Tunnel[] = []
    const remaining: Tunnel[] = []
    for (const t of this.streamTunnelQueue) {
      if (this.streamDelivered.has(t.from_cell) && this.streamDelivered.has(t.to_cell)) ready.push(t)
      else remaining.push(t)
    }
    this.streamTunnelQueue = remaining
    return { cells: [next], tunnels: ready, done: this.streamQueue.length === 0 }
  }

  private traverse(args: { cell_id: string; depth?: number; max_depth?: number }): { edges: Tunnel[]; node_count: number; truncated: boolean } {
    const depth = args.max_depth ?? args.depth ?? 1
    const seen = new Set<string>([args.cell_id])
    const frontier = [args.cell_id]
    const result: Tunnel[] = []
    for (let d = 0; d < depth; d++) {
      const next: string[] = []
      for (const id of frontier) {
        for (const t of this.world.tunnels) {
          if (t.from_cell === id && !seen.has(t.to_cell)) { seen.add(t.to_cell); next.push(t.to_cell); result.push(t) }
          if (t.to_cell === id && !seen.has(t.from_cell)) { seen.add(t.from_cell); next.push(t.from_cell); result.push(t) }
        }
      }
      frontier.splice(0, frontier.length, ...next)
    }
    return { edges: result, node_count: seen.size, truncated: false }
  }

  private queenRuns() {
    return {
      items: [
        { id: 'run-001', agent: 'queen', trigger: 'scheduled', status: 'done',
          startedAt: '2026-06-02T03:00:00Z', finishedAt: '2026-06-02T03:00:14Z',
          durationMs: 14000, llmCalls: 4, costMicros: 18200 },
        { id: 'run-002', agent: 'isolated-cell-bee', trigger: 'subagent', status: 'done',
          startedAt: '2026-06-02T03:00:02Z', finishedAt: '2026-06-02T03:00:09Z',
          durationMs: 7000, llmCalls: 1, costMicros: 4100 },
        { id: 'run-003', agent: 'queen', trigger: 'scheduled', status: 'failed',
          startedAt: '2026-06-01T03:00:00Z', finishedAt: '2026-06-01T03:00:03Z',
          durationMs: 3000, llmCalls: 0, costMicros: 0 },
      ],
      total: 3,
      costAvailable: true,
    }
  }

  private queenRunDetail(args: { run_id: string }) {
    return {
      run: { id: args.run_id, status: 'done', summary: 'Surveyed 12 isolated cells, proposed 3 tunnels.',
             output: { proposals: 3 }, error: null },
      events: [
        { type: 'run_started', at: '2026-06-02T03:00:00Z' },
        { type: 'subagent_spawned', at: '2026-06-02T03:00:02Z', agent: 'isolated-cell-bee', cell_id: 'c-42' },
        { type: 'run_finished', at: '2026-06-02T03:00:14Z' },
      ],
    }
  }

  private queenPending() {
    return this.world.pending ?? [
      { type: 'tunnel', id: 'p-1', title: 'engineering/yoyo -[related_to]-> engineering/rollout',
        description: 'Both notes cover the same yoyo migration.',
        realm: 'engineering', signal: null,
        from_cell: '00000000-0000-0000-0000-0000000000a1',
        to_cell: '00000000-0000-0000-0000-0000000000b2',
        created_by: 'queen', created_at: '2026-06-02T03:00:13Z' },
      { type: 'tunnel', id: 'p-2', title: 'hivemem/naming -[refines]-> hivemem/naming',
        description: 'Supersedes the older rename note.',
        realm: 'hivemem', signal: null,
        from_cell: 'c3000000-0000-0000-0000-000000000000',
        to_cell: 'd4000000-0000-0000-0000-000000000000',
        created_by: 'queen', created_at: '2026-06-02T03:00:14Z' },
    ]
  }

  private archivistLog(): { entries: ArchivistLogEntry[] } {
    return {
      entries: this.world.archivistLog ?? [
        { op_type: 'reclassify_cell', at: '2026-06-02T04:00:00Z', cell_id: '00000000-0000-0000-0000-0000000000e5',
          reason: 'Mentions a rollout plan and a release date.', agent_id: 'inbox-archivist',
          old_realm: 'inbox', old_topic: null, old_signal: null,
          new_realm: 'engineering', new_topic: 'rollout', new_signal: 'events' },
        { op_type: 'archivist_skip', at: '2026-06-02T04:00:05Z', cell_id: '00000000-0000-0000-0000-0000000000f6',
          reason: 'Too short to classify.', agent_id: 'inbox-archivist' },
      ],
    }
  }

  // Synthetic ingest-review data only: never a real filename, sender or document title —
  // this repo is public (see CLAUDE.md "Public repo — what must never be committed").
  private consumptionQueue(): IngestQueue {
    if (this.config.ingestScenario === 'unavailable') {
      // Mirrors ConsumptionQueueToolHandler.unavailable() field for field, so a UI test can
      // exercise the "pipeline disabled" branch without a real backend.
      return {
        failedFiles: [], degradedBatches: [], stalledRows: [],
        reconciliation: { orphansRestaged: 0, rowsWithoutFile: 0, misplacedFailed: 0 },
        stateCounts: {}, unavailable: true,
      }
    }
    if (this.config.ingestScenario === 'empty') {
      return {
        failedFiles: [], degradedBatches: [], stalledRows: [],
        reconciliation: { orphansRestaged: 0, rowsWithoutFile: 0, misplacedFailed: 0 },
        stateCounts: {},
      }
    }
    return {
      failedFiles: [
        { sha256: 'aaaa0001', filename: 'scan-0001.pdf', state: 'failed', attempts: 2,
          lastError: 'page count 240 exceeds max-pages 200' },
      ],
      degradedBatches: [
        { sha256: 'bbbb0002', filename: 'scan-0002.pdf', totalPages: 40, degradedPages: 3,
          blankPages: 1, updatedAt: '2026-08-02T10:00:00Z' },
      ],
      stalledRows: [
        { sha256: 'cccc0003', filename: 'scan-0003.pdf', state: 'processing',
          updatedAt: '2026-08-02T08:30:00Z', ageSeconds: 5400 },
      ],
      reconciliation: { orphansRestaged: 0, rowsWithoutFile: 0, misplacedFailed: 0 },
      // Includes the two non-terminal states, so the fixture exercises the model the
      // staged→processing→done/failed ledger actually produces, not just its endpoints.
      stateCounts: { done: 20, processing: 2, staged: 3, failed: 1 },
    }
  }

  private consumptionRetry(args: { sha256?: string }) {
    // The mock always misses — there is no real ledger to re-stage against — so the UI's
    // failure-surfacing path (a retry that visibly did not work) gets exercised, matching
    // the real handler's "unknown hash" case.
    return { sha256: String(args.sha256 ?? ''), restaged: false, error: 'unknown sha256' }
  }

  private buildMediaSeed(): MediaItem[] {
    const makes: Array<[string, string]> = [
      ['Apple', 'iPhone 16 Pro'], ['Google', 'Pixel 9 Pro'], ['Apple', 'iPhone 15'],
    ]
    // [daysAgo, width, height, hasGps]
    const specs: Array<[number, number, number, boolean]> = [
      [0, 4032, 3024, true], [0, 3024, 4032, true], [0, 4032, 3024, false],
      [2, 3024, 4032, true], [5, 4032, 3024, false], [9, 4032, 3024, true],
      [12, 3024, 4032, false], [20, 4032, 3024, true], [28, 4032, 3024, false],
      [33, 3024, 4032, true], [40, 4032, 3024, true], [47, 4032, 3024, false],
      [55, 3024, 4032, true], [62, 4032, 3024, false],
    ]
    const base = Date.parse('2026-06-12T12:00:00Z')
    return specs.map(([daysAgo, w, h, hasGps], i) => {
      const taken = new Date(base - daysAgo * 86400000).toISOString()
      const [mk, md] = makes[i % makes.length]
      const noExif = i % 4 === 2 // ~every 4th has null camera/taken to exercise "—"
      const id = 'ph' + (i + 1)
      return {
        cell_id: 'media-' + id,
        attachment_id: 'att-' + id,
        realm: 'private',
        summary: noExif ? null : 'Foto ' + (i + 1),
        tags: ['subtype_photo_general'],
        mime_type: 'image/jpeg',
        size_bytes: 2_000_000 + i * 137_000,
        created_at: taken,
        taken_at: noExif ? null : taken,
        width: w,
        height: h,
        camera_make: noExif ? null : mk,
        camera_model: noExif ? null : md,
        gps_lat: hasGps ? 49.4874 : null,
        gps_lon: hasGps ? 8.4660 : null,
        place_name: hasGps ? 'Mannheim, DE' : null,
        thumbnail_uri: 'hivemem://attachments/att-' + id + '/thumbnail',
        content_uri: 'hivemem://attachments/att-' + id + '/content',
      }
    })
  }

  private listMedia(args: { realm?: string; sort?: string; limit?: number; offset?: number }): MediaItem[] {
    if (!this.mediaSeed) this.mediaSeed = this.world.media ?? this.buildMediaSeed()
    let rows = this.mediaSeed.slice()
    if (args.realm) rows = rows.filter(r => r.realm === args.realm)
    const eff = (r: MediaItem) => r.taken_at ?? r.created_at ?? ''
    rows.sort((a, b) => args.sort === 'oldest'
      ? eff(a).localeCompare(eff(b)) : eff(b).localeCompare(eff(a)))
    const offset = args.offset ?? 0
    const limit = args.limit ?? 100
    return rows.slice(offset, offset + limit)
  }
}

// Silence unused-import warnings for Reference — retained for when references are populated
export type { Reference }
