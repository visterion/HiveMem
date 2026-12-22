import { describe, expect, it } from 'vitest'
import { fmtAge, fmtCost, fmtDateTime, fmtDuration, parseTunnelTitle } from '../../src/composables/queenFormat'

describe('queen formatting', () => {
  it('formats dates in the UI language, not the browser language', () => {
    expect(fmtDateTime('2026-06-02T12:00:00Z', 'de')).toMatch(/^02\.06\.2026/)
    expect(fmtDateTime('2026-06-02T12:00:00Z', 'en')).toMatch(/^Jun 2, 2026/)
    expect(fmtDateTime(null, 'de')).toBe('—')
    expect(fmtDateTime('not a date', 'de')).toBe('not a date')
  })

  it('formats numbers with the separators of the UI language', () => {
    expect(fmtDuration(14_500, 'de')).toContain('14,5')
    expect(fmtDuration(null, 'de')).toBe('—')
    expect(fmtCost(18_200, 'de')).toContain('0,0182')
    expect(fmtCost(18_200, 'en')).toBe('$0.0182')
    expect(fmtCost(null, 'en')).toBe('—')
    expect(fmtAge(5400, 'de')).toMatch(/^1,5 Std/)
    expect(fmtAge(600, 'en')).toBe('10 min')
    expect(fmtAge(172_800, 'en')).toBe('2 days')
  })

  it('splits a tunnel title into both ends and the relation', () => {
    expect(parseTunnelTitle('a/one -[builds_on]-> b/two')).toEqual({ from: 'a/one', relation: 'builds_on', to: 'b/two' })
    expect(parseTunnelTitle('HiveMem -> runs on -> Java')).toBeNull()
  })
})
