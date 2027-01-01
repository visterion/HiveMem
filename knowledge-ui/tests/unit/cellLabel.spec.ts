import { describe, it, expect } from 'vitest'
import { cellLabel, contentSnippet, titleOrName } from '../../src/api/cellLabel'

describe('cellLabel', () => {
  it('prefers summary when present', () => {
    expect(cellLabel({ id: 'abc12345', summary: 'A short summary', content: 'x' })).toBe('A short summary')
  })

  it('falls back to a content snippet, stripping [page=N] markers', () => {
    const c = { id: 'abc12345', summary: null, content: '[page=1]\nHUK-COBURG VVaG\nPostanschrift' }
    expect(cellLabel(c)).toBe('HUK-COBURG VVaG Postanschrift')
  })

  it('falls back to topic, then short id', () => {
    expect(cellLabel({ id: 'deadbeef-1', summary: null, content: '', topic: 'invoices' })).toBe('invoices')
    expect(cellLabel({ id: 'deadbeef-1', summary: null, content: null, topic: null })).toBe('#deadbeef')
  })

  it('truncates very long summaries', () => {
    const long = 'x'.repeat(200)
    expect(cellLabel({ id: 'a', summary: long }).endsWith('…')).toBe(true)
  })

  it('contentSnippet collapses whitespace and caps length', () => {
    expect(contentSnippet('  a\n\n  b   c ')).toBe('a b c')
    expect(contentSnippet('y'.repeat(200)).length).toBe(80)
  })

  it('content-snippet labels end with an ellipsis when truncated', () => {
    expect(cellLabel({ id: 'a', content: 'x'.repeat(200) } as any)).toMatch(/…$/)
  })
})

describe('titleOrName', () => {
  it('ends a title that the server cut with a whole word and an ellipsis', () => {
    const cut = 'A synthetic note about shelves, lamps and paint for the shed, with (plan) colours'.slice(0, 80)
    expect(cut).toHaveLength(80)
    expect(titleOrName({ id: 'a', title: cut })).toBe('A synthetic note about shelves, lamps and paint for the shed, with (plan)…')
    expect(titleOrName({ id: 'a', title: 'x'.repeat(80) })).toBe('x'.repeat(80) + '…')
    expect(titleOrName({ id: 'a', title: 'Ends here' })).toBe('Ends here')
  })

  it('takes the title first, and the name when there is none', () => {
    expect(titleOrName({ id: 'a', title: 'Shed', topic: 'tools' })).toBe('Shed')
    expect(titleOrName({ id: 'a', title: '  ', topic: 'tools' })).toBe('tools')
    expect(titleOrName({ id: 'a', title: '(untitled)', topic: 'tools' })).toBe('tools')
    expect(titleOrName({ id: 'deadbeef-1', title: '(untitled)' })).toBe('#deadbeef')
  })
})
