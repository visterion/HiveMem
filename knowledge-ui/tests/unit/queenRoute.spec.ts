import { describe, it, expect, beforeEach, vi } from 'vitest'
import { nextTick } from 'vue'
import { mount, flushPromises, RouterLinkStub } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import QueenRoute from '../../src/pages/QueenRoute.vue'
import { resetApi } from '../../src/api/useApi'
import { MockApiClient } from '../../src/api/mockClient'
import { i18n } from '../../src/i18n'
import { useQueenStore } from '../../src/stores/queen'
import { useUiStore } from '../../src/stores/ui'
import type { PendingApproval } from '../../src/api/types'

const opts = { global: { plugins: [i18n], stubs: { HmIcon: true } } }

/**
 * Mount with a fixed pending list and no live API underneath.
 *
 * The earlier version of these tests mounted, then assigned `store.pending` while the
 * component's own onMounted refresh() against MockApiClient was still in flight. They passed
 * only because the mock's `latencyMs: [0, 0]` resolves on a timer (macrotask) while the
 * assertions await nextTick() (microtask) — the moment that sleep became microtask-based the
 * mock's rows would overwrite the fixture and these tests would start passing or failing for
 * reasons unrelated to what they assert. Stubbing the two loading actions before mount removes
 * the race entirely: nothing but the fixture ever writes to the store.
 */
async function mountSeeded(pending: PendingApproval[]) {
  const store = useQueenStore()
  vi.spyOn(store, 'refresh').mockResolvedValue(undefined)
  vi.spyOn(store, 'loadArchivistLog').mockResolvedValue(undefined)
  const w = mount(QueenRoute, {
    global: { plugins: [i18n], stubs: { HmIcon: true, RouterLink: RouterLinkStub } },
  })
  store.pending = pending
  await flushPromises()
  return { w, store }
}

function dataRows(w: any) {
  return w.findAll('.qtable .qrow').filter((r: any) => !r.classes('qhead'))
}
async function openTab(w: any, key: string) {
  await w.find(`[data-test="tab-${key}"]`).trigger('click')
}
async function mountReady() {
  const w = mount(QueenRoute, opts)
  for (let i = 0; i < 60 && !w.find('.prop-card').exists(); i++) {
    await new Promise(r => setTimeout(r, 25)); await flushPromises()
  }
  return w
}

async function mountIngestReady() {
  const w = await mountReady()
  await openTab(w, 'ingest')
  return w
}

describe('QueenRoute (restyled)', () => {
  beforeEach(() => {
    i18n.global.locale.value = 'de'
    setActivePinia(createPinia())
    localStorage.setItem('hivemem_mock', 'true')
    localStorage.removeItem('hivemem_mock_ingest_scenario')
    resetApi()
  })

  it('opens on the proposals, with the counts in the tab labels', async () => {
    const w = await mountReady()
    const tabs = w.findAll('[role="tab"]')
    expect(tabs.map(x => x.text().replace(/\s+/g, ' '))).toEqual(
      ['Vorschläge 2', 'Scan-Nachkontrolle 3', 'Läufe 3', 'Ablage 2'])
    expect(tabs.map(x => x.attributes('aria-selected'))).toEqual(['true', 'false', 'false', 'false'])
    expect(w.find('[role="tabpanel"]').findAll('.prop-card')).toHaveLength(2)
    expect(w.find('.qtable').exists()).toBe(false)
  })

  it('moves between the tabs with the arrow keys', async () => {
    const w = await mountReady()
    await w.find('[data-test="tab-proposals"]').trigger('keydown', { key: 'ArrowRight' })
    expect(w.find('[data-test="tab-ingest"]').attributes('aria-selected')).toBe('true')
    expect(w.find('.q-ingest').exists()).toBe(true)
    await w.find('[data-test="tab-ingest"]').trigger('keydown', { key: 'End' })
    expect(w.find('[data-test="tab-log"]').attributes('aria-selected')).toBe('true')
    expect(w.findAll('.alog-row')).toHaveLength(2)
  })

  it('renders one run row per run with a status pill and dates in the UI language', async () => {
    const w = await mountReady()
    await openTab(w, 'runs')
    expect(dataRows(w).length).toBeGreaterThanOrEqual(3)
    expect(w.text()).toContain('isolated-cell-bee')
    expect(w.findAll('.qstatus').length).toBeGreaterThanOrEqual(3)
    expect(w.html()).not.toContain('v-table')
    expect(w.find('.q-time').text()).toMatch(/^02\.06\.2026/)
  })

  it('renders proposal cards and accepting one removes it', async () => {
    const w = await mountReady()
    const before = w.findAll('.prop-card').length
    expect(before).toBeGreaterThanOrEqual(1)
    await w.find('.prop-card [data-act="accept"]').trigger('click')
    for (let i = 0; i < 60 && w.findAll('.prop-card').length === before; i++) {
      await new Promise(r => setTimeout(r, 25)); await flushPromises()
    }
    expect(w.findAll('.prop-card').length).toBe(before - 1)
  })

  it('opens the run-detail overlay with summary on row click, and closes it on Escape', async () => {
    const w = await mountReady()
    await openTab(w, 'runs')
    await dataRows(w)[0].trigger('click')
    for (let i = 0; i < 60 && !w.find('.q-detail').exists(); i++) {
      await new Promise(r => setTimeout(r, 25)); await flushPromises()
    }
    const ov = w.find('.q-detail')
    expect(ov.exists()).toBe(true)
    expect(ov.text()).toContain('Surveyed')
    expect(w.find('[role="dialog"]').text()).toContain('run-001')
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await nextTick()
    expect(w.find('.q-detail').exists()).toBe(false)
  })

  const TUNNEL_ROW: PendingApproval = {
    type: 'tunnel', id: 'p-1',
    title: 'alpha/yoyo -[related_to]-> beta/yoyo',
    description: 'Both notes cover the same yoyo migration.',
    realm: 'alpha', signal: null,
    from_cell: '00000000-0000-0000-0000-0000000000a1',
    to_cell: '00000000-0000-0000-0000-0000000000b2',
    created_by: 'queen', created_at: '2026-06-02T03:00:13Z',
  }
  function cellRow(id: string, title: string, createdAt: string): PendingApproval {
    return {
      type: 'cell', id, title, description: 's', realm: 'a', signal: null,
      from_cell: null, to_cell: null, created_by: 'queen', created_at: createdAt,
    }
  }

  it('renders both ends, a readable relation and the rationale as separate fields', async () => {
    const { w } = await mountSeeded([TUNNEL_ROW])
    const card = w.find('.prop-card')
    expect(card.findAll('.prop-end').map(e => e.text())).toEqual(['alpha/yoyo', 'beta/yoyo'])
    expect(card.find('.prop-rel').text()).toBe('verwandt mit')
    expect(card.find('.prop-detail').text()).toBe('Both notes cover the same yoyo migration.')
    expect(card.text()).not.toContain('-[')
  })

  it('links both endpoint cells of a tunnel proposal through their names', async () => {
    const { w } = await mountSeeded([TUNNEL_ROW])
    const links = w.find('.prop-card').findAllComponents(RouterLinkStub)
    expect(links).toHaveLength(2)
    expect(links[0].props('to')).toEqual({ name: 'search', query: { cell: '00000000-0000-0000-0000-0000000000a1' } })
    expect(links[1].props('to')).toEqual({ name: 'search', query: { cell: '00000000-0000-0000-0000-0000000000b2' } })
  })

  it('adds the short ids when both ends carry the same name', async () => {
    // More than half of the real proposals join two cells of one realm and topic. Names alone
    // would read "A related to A" and leave nothing to decide on.
    const { w } = await mountSeeded([{ ...TUNNEL_ROW, title: 'alpha/yoyo -[refines]-> alpha/yoyo',
      from_cell: 'aaaaaaaa-0000-0000-0000-000000000001', to_cell: 'bbbbbbbb-0000-0000-0000-000000000002' }])
    const ends = w.findAll('.prop-end').map(e => e.text().replace(/\s+/g, ' '))
    expect(ends).toEqual(['alpha/yoyo aaaaaaaa', 'alpha/yoyo bbbbbbbb'])
  })

  it('shows a title it cannot split as it is, and an unknown relation by its raw name', async () => {
    const { w } = await mountSeeded([
      cellRow('p-1', 'a plain title', '2026-06-02T03:00:13Z'),
      { ...TUNNEL_ROW, id: 'p-9', title: 'a/b -[invented_by]-> c/d' },
    ])
    expect(w.findAll('.prop-card')[0].find('.prop-title').text()).toContain('a plain title')
    expect(w.findAll('.prop-card')[1].find('.prop-rel').text()).toBe('invented_by')
  })

  const many = (n: number) => Array.from({ length: n }, (_, i) =>
    cellRow(`p-${i}`, `a/topic-${i}`, '2026-06-02T03:00:13Z'))

  it('shows 20 proposals at a time', async () => {
    const { w } = await mountSeeded(many(45))
    expect(w.findAll('.prop-card')).toHaveLength(20)
    expect(w.find('.prop-count').text()).toBe('20 von 45 angezeigt')
    expect(w.find('[data-test="show-more"]').text()).toBe('Weitere 20 anzeigen')
    await w.find('[data-test="show-more"]').trigger('click')
    expect(w.findAll('.prop-card')).toHaveLength(40)
    expect(w.find('[data-test="show-more"]').text()).toBe('Weitere 5 anzeigen')
    await w.find('[data-test="show-more"]').trigger('click')
    expect(w.findAll('.prop-card')).toHaveLength(45)
    expect(w.find('[data-test="show-more"]').exists()).toBe(false)
  })

  it('accept-all states and commits the whole list, not only the page on screen', async () => {
    const { w } = await mountSeeded(many(45))
    const call = vi.spyOn(MockApiClient.prototype, 'call').mockResolvedValue({ decision: 'committed', count: 45 } as never)
    expect(w.find('[data-test="accept-all"]').text()).toContain('45')
    await w.find('[data-test="accept-all"]').trigger('click')
    expect(w.find('[data-test="accept-all-confirm"]').text()).toContain('45')
    expect(w.find('.accept-all-hint').text()).toContain('25')

    await w.find('[data-test="accept-all-confirm"]').trigger('click')
    await flushPromises()
    const sent = call.mock.calls.filter(c => c[0] === 'approve_pending')
    expect(sent).toHaveLength(1)
    expect((sent[0][1] as { ids: string[] }).ids).toHaveLength(45)
    call.mockRestore()
  })

  it('sends one decision for a double click on a card', async () => {
    const { w, store } = await mountSeeded(many(1))
    let settle: () => void = () => {}
    const approve = vi.spyOn(store, 'approve').mockReturnValue(new Promise<void>(r => { settle = r }))
    const btn = w.find('.prop-card [data-act="accept"]')
    await btn.trigger('click')
    await btn.trigger('click')
    expect(approve).toHaveBeenCalledTimes(1)
    settle(); await flushPromises()
    expect(w.find('.prop-card [data-act="accept"]').attributes('disabled')).toBeUndefined()
  })

  it('does not claim "no proposals" when they could not be loaded', async () => {
    const real = MockApiClient.prototype.call
    const spy = vi.spyOn(MockApiClient.prototype, 'call').mockImplementation(function (this: MockApiClient, tool: string, args?: any) {
      return tool === 'pending_approvals' ? Promise.reject(new Error('offline')) : real.call(this, tool, args) as any
    })
    const w = mount(QueenRoute, opts)
    expect(w.text()).not.toContain('Keine offenen Vorschläge')
    for (let i = 0; i < 60 && !w.find('[role="alert"]').exists(); i++) {
      await new Promise(r => setTimeout(r, 25)); await flushPromises()
    }
    expect(w.find('[role="alert"]').text()).toContain('Daten konnten nicht geladen werden.')
    expect(w.text()).not.toContain('Keine offenen Vorschläge')
    spy.mockRestore()
  })

  it('renders no body and no links for a proposal without a description or endpoints', async () => {
    const { w } = await mountSeeded([{
      type: 'fact', id: 'p-2', title: 'HiveMem -> runs on -> Python',
      description: null, realm: null, signal: null,
      from_cell: null, to_cell: null,
      created_by: 'queen', created_at: '2026-06-02T03:00:14Z',
    }])
    // An empty paragraph leaves a gap that reads like a half-loaded card.
    expect(w.find('.prop-card .prop-detail').exists()).toBe(false)
    expect(w.find('.prop-card .prop-end').exists()).toBe(false)
  })

  it('arms the accept-all button before committing, and commits every listed id on confirm', async () => {
    const { w, store } = await mountSeeded([
      cellRow('p-1', 'a/b', '2026-06-02T03:00:13Z'),
      cellRow('p-2', 'a/c', '2026-06-02T03:00:14Z'),
    ])
    const approveAll = vi.spyOn(store, 'approveAll').mockResolvedValue(2)

    expect(w.find('[data-test="accept-all"]').text()).toContain('2')
    await w.find('[data-test="accept-all"]').trigger('click')
    // One click must not commit: this is not undoable from the UI.
    expect(approveAll).not.toHaveBeenCalled()

    await w.find('[data-test="accept-all-confirm"]').trigger('click')
    expect(approveAll).toHaveBeenCalledTimes(1)
  })

  it('never places the confirm button where the arm button was', async () => {
    const { w } = await mountSeeded([cellRow('p-1', 'a/b', '2026-06-02T03:00:13Z')])
    await w.find('[data-test="accept-all"]').trigger('click')

    // The arm button is right-aligned by `margin-left:auto`, and so is the confirm/cancel
    // wrapper. The wrapper's LAST child therefore sits exactly where the arm button was — and
    // it must be Cancel, so the second click of a double-click cancels instead of committing
    // hundreds of proposals with no undo. This held by accident before: all three buttons had
    // margin-left:auto, and two auto margins happened to split the free space in Cancel's
    // favour. A CSS tweak could have silently moved Confirm back under that click.
    const pair = w.find('.accept-all-pair')
    expect(pair.exists()).toBe(true)
    const order = pair.findAll('button').map(b => b.attributes('data-test'))
    expect(order).toEqual(['accept-all-confirm', 'accept-all-cancel'])
  })

  it('cancelling the accept-all confirmation commits nothing', async () => {
    const { w, store } = await mountSeeded([cellRow('p-1', 'a/b', '2026-06-02T03:00:13Z')])
    const approveAll = vi.spyOn(store, 'approveAll').mockResolvedValue(0)

    await w.find('[data-test="accept-all"]').trigger('click')
    await w.find('[data-test="accept-all-cancel"]').trigger('click')
    expect(approveAll).not.toHaveBeenCalled()
    expect(w.find('[data-test="accept-all"]').exists()).toBe(true)
  })

  it('ignores a second confirm while the first accept-all request is still in flight', async () => {
    const { w, store } = await mountSeeded([cellRow('p-1', 'a/b', '2026-06-02T03:00:13Z')])
    let settle: (n: number) => void = () => {}
    const approveAll = vi.spyOn(store, 'approveAll')
      .mockReturnValue(new Promise<number>(resolve => { settle = resolve }))

    await w.find('[data-test="accept-all"]').trigger('click')
    await w.find('[data-test="accept-all-confirm"]').trigger('click')
    expect(approveAll).toHaveBeenCalledTimes(1)

    // The request has not answered yet. Re-arming and confirming again would fire a second
    // approve_pending that matches nothing (the backend filters on status = 'pending') and
    // reports count = 0 — a toast contradicting the successful one still to come.
    await nextTick()
    expect(w.find('[data-test="accept-all"]').attributes('disabled')).toBeDefined()
    await w.find('[data-test="accept-all"]').trigger('click')
    expect(w.find('[data-test="accept-all-confirm"]').exists()).toBe(false)
    expect(approveAll).toHaveBeenCalledTimes(1)

    settle(1)
    await flushPromises()
    expect(approveAll).toHaveBeenCalledTimes(1)
    // Buttons come back once the request has answered.
    expect(w.find('[data-test="accept-all"]').attributes('disabled')).toBeUndefined()
  })

  it('disarms the accept-all confirmation when the pending list changes underneath it', async () => {
    const { w, store } = await mountSeeded([cellRow('p-1', 'a/b', '2026-06-02T03:00:13Z')])
    const approveAll = vi.spyOn(store, 'approveAll').mockResolvedValue(0)

    await w.find('[data-test="accept-all"]').trigger('click')
    expect(w.find('[data-test="accept-all-confirm"]').exists()).toBe(true)

    // Simulate the background poll (refreshSafe) repopulating the list independently of the
    // user's arm click — e.g. the rows were decided elsewhere, or a Queen run cycled them.
    store.pending = []
    await nextTick()
    store.pending = [cellRow('p-2', 'a/c', '2026-06-02T03:00:14Z')]
    await nextTick()

    // The re-populated list must render the armed button, not a live confirm/cancel pair —
    // otherwise a single click on it would irreversibly commit a set the user never armed.
    expect(w.find('[data-test="accept-all"]').exists()).toBe(true)
    expect(w.find('[data-test="accept-all-confirm"]').exists()).toBe(false)
    expect(approveAll).not.toHaveBeenCalled()
  })

  it('disarms the accept-all confirmation when a poll grows the pending list while armed', async () => {
    const { w, store } = await mountSeeded([cellRow('p-1', 'a/b', '2026-06-02T03:00:13Z')])
    const approveAll = vi.spyOn(store, 'approveAll').mockResolvedValue(0)

    await w.find('[data-test="accept-all"]').trigger('click')
    expect(w.find('[data-test="accept-all-confirm"]').exists()).toBe(true)

    // A poll adds a proposal while armed: the confirm button would now commit a different,
    // larger set than the one the user armed against.
    store.pending = [...store.pending, cellRow('p-2', 'a/c', '2026-06-02T03:00:14Z')]
    await nextTick()

    expect(w.find('[data-test="accept-all"]').exists()).toBe(true)
    expect(w.find('[data-test="accept-all-confirm"]').exists()).toBe(false)
    expect(approveAll).not.toHaveBeenCalled()
  })

  it('disarms the accept-all confirmation when a poll swaps the pending set 1-for-1', async () => {
    const { w, store } = await mountSeeded([cellRow('p-1', 'a/b', '2026-06-02T03:00:13Z')])
    const approveAll = vi.spyOn(store, 'approveAll').mockResolvedValue(0)

    await w.find('[data-test="accept-all"]').trigger('click')
    expect(w.find('[data-test="accept-all-confirm"]').exists()).toBe(true)

    // Same count, different ids: a poll that decided p-1 and staged a new p-3 in the same tick
    // would leave a length-only watcher armed, letting the confirm button commit p-3 without
    // the user ever having armed against it.
    store.pending = [cellRow('p-3', 'a/d', '2026-06-02T03:00:15Z')]
    await nextTick()

    expect(w.find('[data-test="accept-all"]').exists()).toBe(true)
    expect(w.find('[data-test="accept-all-confirm"]').exists()).toBe(false)
    expect(approveAll).not.toHaveBeenCalled()
  })

  it('reports the store\'s returned count in the toast, not pending.length', async () => {
    const { w, store } = await mountSeeded([
      cellRow('p-1', 'a/b', '2026-06-02T03:00:13Z'),
      cellRow('p-2', 'a/c', '2026-06-02T03:00:14Z'),
    ])
    const ui = useUiStore()
    // Backend committed only 1 of the 2 listed ids (e.g. one was already decided elsewhere) —
    // the toast must honestly report what the backend returned, not the size of the request.
    vi.spyOn(store, 'approveAll').mockResolvedValue(1)

    await w.find('[data-test="accept-all"]').trigger('click')
    await w.find('[data-test="accept-all-confirm"]').trigger('click')
    await flushPromises()

    // Singular, because exactly one proposal was committed: "1 Vorschläge angenommen." is the
    // string this pluralisation exists to prevent.
    expect(ui.toast?.text).toBe('1 Vorschlag angenommen.')
  })

  describe('ingest queue section', () => {
    it('renders failed files and degraded batches when the queue is populated', async () => {
      const w = await mountIngestReady()
      const section = w.find('.q-ingest')
      expect(section.exists()).toBe(true)
      expect(section.text()).toContain('scan-0001.pdf')
      expect(section.find('.notice').exists()).toBe(false)
      expect(section.findAll('.ingest-row').length).toBeGreaterThanOrEqual(2)
    })

    it('renders stalled rows with their state and a retry button', async () => {
      const w = await mountIngestReady()
      const section = w.find('.q-ingest')
      // A row stuck in 'staged'/'processing' past the stale threshold used to exist only as an
      // anonymous integer in stateCounts — no filename, nothing to click.
      expect(section.text()).toContain('Hängengebliebene Dateien')
      expect(section.text()).toContain('scan-0003.pdf')
      expect(section.text()).toContain('processing')
      expect(section.findAll('.ingest-row').length).toBeGreaterThanOrEqual(3)
      expect(section.findAll('.ingest-retry').length).toBeGreaterThanOrEqual(3)
    })

    it('renders the non-terminal ledger states in the per-state census', async () => {
      const w = await mountIngestReady()
      const chips = w.findAll('.ingest-state-chip').map(c => c.text())
      expect(chips.join(' ')).toContain('staged')
      expect(chips.join(' ')).toContain('processing')
    })

    it('shows "nothing to review" for a healthy empty queue, with no rows', async () => {
      localStorage.setItem('hivemem_mock_ingest_scenario', 'empty')
      resetApi()
      const w = await mountIngestReady()
      const section = w.find('.q-ingest')
      expect(section.exists()).toBe(true)
      expect(section.find('.notice').exists()).toBe(false)
      expect(section.findAll('.ingest-row').length).toBe(0)
      expect(section.text()).toContain('Nichts zu prüfen')
    })

    // The blank-page-count span is the only one carrying a `title` attribute (the tooltip),
    // which lets these two tests target it precisely instead of scanning the whole row's text —
    // the row's other fields (degradedPages, totalPages) can themselves contain "0" or "3".
    function blankPagesCell(w: any) {
      return w.find('.q-ingest .ingest-row span[title]')
    }

    it('renders a degraded batch\'s blank page count', async () => {
      const w = await mountIngestReady()
      const store = useQueenStore()
      store.ingestQueue!.degradedBatches = [
        { sha256: 'bbbb0002', filename: 'scan-0002.pdf', totalPages: 40, degradedPages: 3,
          blankPages: 3, updatedAt: '2026-08-02T10:00:00Z' },
      ]
      await nextTick()
      expect(blankPagesCell(w).text()).toContain('3')
    })

    it('renders "—" instead of an invented 0 when blankPages is null (row predates V0055)', async () => {
      const w = await mountIngestReady()
      const store = useQueenStore()
      store.ingestQueue!.degradedBatches = [
        { sha256: 'bbbb0002', filename: 'scan-0002.pdf', totalPages: 40, degradedPages: 3,
          blankPages: null, updatedAt: '2026-08-02T10:00:00Z' },
      ]
      await nextTick()
      const cell = blankPagesCell(w)
      expect(cell.text()).toContain('—')
      expect(cell.text()).not.toContain('0')
    })

    it('shows the distinct unavailable notice and renders no tables when disabled', async () => {
      localStorage.setItem('hivemem_mock_ingest_scenario', 'unavailable')
      resetApi()
      const w = await mountIngestReady()
      const section = w.find('.q-ingest')
      expect(section.exists()).toBe(true)
      expect(section.find('.notice').exists()).toBe(true)
      expect(section.text()).toContain('abgeschaltet')
      expect(section.findAll('.ingest-row').length).toBe(0)
      expect(section.text()).not.toContain('Nichts zu prüfen')
    })
  })
})
