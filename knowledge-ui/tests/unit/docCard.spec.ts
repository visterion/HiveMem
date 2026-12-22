import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import DocCard from '../../src/components/scans/DocCard.vue'
import DocTable from '../../src/components/scans/DocTable.vue'
import { i18n } from '../../src/i18n'

const row: any = { id:'d1', realm:'documents', signal:'facts', topic:null, summary:'Mietvertrag 2025',
  tags:['contract'], importance:2, status:'committed', created_at:'2025-03-01T00:00:00Z',
  attachment_id:'att-d1', mime_type:'application/pdf', page_count:3, has_thumbnail:true }

describe('DocCard + DocTable', () => {
  it('DocCard renders title/date/thumb; emits open on body click and select on checkbox', async () => {
    const w = mount(DocCard, { props: { d: row, q: '', selected: false }, global: { plugins: [i18n] } })
    expect(w.text()).toContain('Mietvertrag 2025')
    expect(w.find('.docthumb').exists()).toBe(true)
    await w.find('.dc-thumb').trigger('click')
    expect(w.emitted('open')).toBeTruthy()        // thumbnail → document viewer
    await w.find('.dc-body').trigger('click')
    expect(w.emitted('openInfo')).toBeTruthy()    // text → overview (summaries + raw text)
    await w.find('.dc-check').trigger('click')
    expect(w.emitted('select')).toBeTruthy()
  })

  it('DocCard title prefers the LLM short title (topic) over the summary', () => {
    const titled = { ...row, topic: 'Schornsteinfeger-Rechnung 2025' }
    const w = mount(DocCard, { props: { d: titled, q: '', selected: false }, global: { plugins: [i18n] } })
    expect(w.find('.dc-title').text()).toBe('Schornsteinfeger-Rechnung 2025')
  })
  it('DocTable renders a row and emits open on title click', async () => {
    const w = mount(DocTable, { props: { rows: [row], q: '', selection: new Set<string>() }, global: { plugins: [i18n] } })
    expect(w.text()).toContain('Mietvertrag 2025')
    await w.find('.dtbl-title').trigger('click')
    expect(w.emitted('open')![0]).toEqual(['d1'])
  })

  // M17: a row shaped like what `search` actually returns — no status,
  // attachment_id, mime_type, page_count, has_thumbnail or correspondent.
  const searchRow: any = { id: 's1', realm: 'documents', signal: 'facts', topic: null,
    summary: 'Mietvertrag 2025', tags: ['contract'], created_at: '2025-03-01T00:00:00Z' }

  it('DocCard renders a search-shaped row without throwing on missing fields', () => {
    const w = mount(DocCard, { props: { d: searchRow, q: '', selected: false }, global: { plugins: [i18n] } })
    expect(w.text()).toContain('Mietvertrag 2025')
    expect(w.find('.docthumb').exists()).toBe(true) // falls back to the placeholder paper icon
  })

  it('DocTable renders a search-shaped row without throwing on missing fields', () => {
    const w = mount(DocTable, { props: { rows: [searchRow], q: '', selection: new Set<string>() }, global: { plugins: [i18n] } })
    expect(w.text()).toContain('Mietvertrag 2025')
    expect(w.find('.sl-status').exists()).toBe(false) // no status badge rendered for a missing status
  })

  it('the check mark is empty until selected and tells its state', async () => {
    const w = mount(DocCard, { props: { d: row, q: '', selected: false }, global: { plugins: [i18n] } })
    expect(w.find('.dc-check svg').exists()).toBe(false)
    expect(w.find('.dc-check').attributes('aria-pressed')).toBe('false')
    await w.setProps({ selected: true })
    expect(w.find('.dc-check svg').exists()).toBe(true)
    expect(w.find('.dc-check').attributes('aria-pressed')).toBe('true')
  })

  it('DocCard shows no realm, no empty correspondent and no tag that every document has', async () => {
    const d = { ...row, tags: ['all_scans', 'tax_return'] }
    const w = mount(DocCard, { props: { d, q: '', selected: false, hiddenTags: new Set(['all_scans']) }, global: { plugins: [i18n] } })
    expect(w.text()).not.toContain('documents')
    expect(w.text()).not.toContain('—')
    expect(w.findAll('.dc-tag').map(x => x.text())).toEqual(['tax return'])
    await w.setProps({ d: { ...d, correspondent: 'SYNTHETIC ENERGY' } })
    expect(w.text()).toContain('SYNTHETIC ENERGY')
  })

  it('DocTable uses the title, the real correspondent, translated status and at most two tags', () => {
    i18n.global.locale.value = 'de'
    const d = { ...row, topic: 'Stromrechnung', correspondent: 'SYNTHETIC ENERGY', status: 'rejected', tags: ['a', 'b', 'c', 'd'] }
    const w = mount(DocTable, { props: { rows: [d], q: '', selection: new Set<string>() }, global: { plugins: [i18n] } })
    expect(w.find('.dtbl-name').text()).toBe('Stromrechnung')
    expect(w.findAll('.dtbl-col')[0].text()).toBe('SYNTHETIC ENERGY')
    expect(w.find('.sl-status').text()).toBe('Abgelehnt')
    expect(w.findAll('.mini-tag')).toHaveLength(2)
    expect(w.find('.tag-more').text()).toBe('+2')
  })
})
