import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import DocThumb from '../../src/components/scans/DocThumb.vue'
import Snippet from '../../src/components/scans/Snippet.vue'
import { docDate, tagLabel } from '../../src/components/scans/docDisplay'
import { i18n } from '../../src/i18n'
import FacetGroup from '../../src/components/scans/FacetGroup.vue'

describe('scans bits', () => {
  it('DocThumb shows an img when has_thumbnail, placeholder otherwise', () => {
    const withThumb: any = { id:'1', attachment_id:'att-1', has_thumbnail:true, page_count:3, status:'committed', tags:[] }
    const w = mount(DocThumb, { props: { d: withThumb } })
    expect(w.find('img').exists()).toBe(true)
    expect(w.find('img').attributes('src')).toContain('/api/attachments/att-1/thumbnail')
    const noThumb: any = { id:'2', has_thumbnail:false, status:'pending', tags:[] }
    const w2 = mount(DocThumb, { props: { d: noThumb } })
    expect(w2.find('img').exists()).toBe(false)
    expect(w2.find('.dt-paper').exists()).toBe(true)
  })
  it('DocThumb falls back to the drawn page when the thumbnail cannot be loaded, and tries a new one', async () => {
    const d: any = { id:'1', attachment_id:'att-1', has_thumbnail:true, status:'committed', tags:[] }
    const w = mount(DocThumb, { props: { d } })
    await w.find('img').trigger('error')
    expect(w.find('img').exists()).toBe(false)
    expect(w.find('.dt-paper').exists()).toBe(true)
    await w.setProps({ d: { ...d, attachment_id: 'att-2' } })
    expect(w.find('img').attributes('src')).toContain('att-2')
  })
  it('FacetGroup shows a label but toggles the raw value', async () => {
    const w = mount(FacetGroup, { props: {
      title: 'Tags', field: 'tag', options: [{ value: 'tax_return', count: 2 }],
      selected: new Set<string>(['tax_return']), labels: { tax_return: tagLabel('tax_return') },
    }, global: { plugins: [i18n] } })
    expect(w.text()).toContain('tax return')
    expect(w.find('.facet-row').attributes('aria-pressed')).toBe('true')
    await w.find('.facet-row').trigger('click')
    expect(w.emitted('toggle')![0]).toEqual(['tag', 'tax_return'])
  })
  it('docDate is a day in the reader\'s language, a dash without one', () => {
    expect(docDate('2025-03-01T12:00:00Z', 'de')).toBe('01.03.2025')
    expect(docDate('2025-03-01T12:00:00Z', 'en')).toBe('Mar 1, 2025')
    expect(docDate(undefined, 'de')).toBe('—')
  })
  it('Snippet highlights the query', () => {
    const w = mount(Snippet, { props: { text: 'foo [page=1] hello WORLD bar baz', q: 'world' } })
    expect(w.find('mark').exists()).toBe(true)
    expect(w.find('mark').text().toLowerCase()).toBe('world')
  })
  it('Snippet renders nothing when query is absent', () => {
    expect(mount(Snippet, { props: { text: 'abc', q: '' } }).find('.ocr-snip').exists()).toBe(false)
  })
  it('Snippet falls back to the summary head when the query has no literal match', () => {
    const w = mount(Snippet, { props: { text: 'abc', q: 'zzz' } })
    expect(w.find('.ocr-snip').exists()).toBe(true)
    expect(w.find('mark').text()).toBe('')
    expect(w.text()).toContain('abc')
  })
  it('FacetGroup renders rows with counts and emits toggle', async () => {
    const w = mount(FacetGroup, { props: {
      title: 'Tags', field: 'tag',
      options: [{value:'contract',count:5},{value:'invoice',count:2}],
      selected: new Set<string>(),
    }, global: { plugins: [i18n] } })
    expect(w.findAll('.facet-row').length).toBe(2)
    expect(w.text()).toContain('contract'); expect(w.text()).toContain('5')
    await w.findAll('.facet-row')[0].trigger('click')
    expect(w.emitted('toggle')![0]).toEqual(['tag','contract'])
  })
})
