import { describe, it, expect } from 'vitest'
import { cellsOnDay, dayOf, dayToIso, formatDay, monthMarks, sortByValidFrom } from '../../src/composables/timeline'

const cell = (id: string, valid_from: string | null, more: Record<string, unknown> = {}) => ({
  id, realm: 'r', signal: null, topic: null, title: id, content: '', summary: null,
  key_points: [], insight: null, tags: [], importance: 1, status: 'committed',
  created_by: 'x', created_at: valid_from, valid_from, valid_until: null, ...more,
}) as any
const day = (iso: string) => dayOf(iso)!

describe('sortByValidFrom', () => {
  it('sorts ascending by valid_from', () => {
    const out = sortByValidFrom([cell('c', '2026-03-01'), cell('a', '2026-01-01'), cell('b', '2026-02-01')])
    expect(out.map(c => c.id)).toEqual(['a', 'b', 'c'])
  })
  it('does not mutate the input array', () => {
    const input = [cell('c', '2026-03-01'), cell('a', '2026-01-01')]
    const copy = [...input]
    sortByValidFrom(input)
    expect(input.map(c => c.id)).toEqual(copy.map(c => c.id))
  })
  it('keeps relative order for equal/empty valid_from (stable)', () => {
    const out = sortByValidFrom([cell('x', ''), cell('y', ''), cell('z', '2026-01-01')])
    expect(out.map(c => c.id)).toEqual(['x', 'y', 'z'])
  })
})

describe('days', () => {
  it('counts calendar days, also across a daylight-saving change', () => {
    expect(day('2026-03-30') - day('2026-03-28')).toBe(2)
    expect(dayToIso(day('2024-02-29') + 1)).toBe('2024-03-01')
    expect(formatDay(day('2026-12-22'), 'de', { day: 'numeric', month: 'long', year: 'numeric' })).toBe('22. Dezember 2026')
  })
  it('has no day for a missing or unreadable date', () => {
    expect(dayOf(null)).toBeNull()
    expect(dayOf('')).toBeNull()
    expect(dayOf('soon')).toBeNull()
  })
})

describe('cellsOnDay', () => {
  it('keeps what was valid by then and drops what had expired', () => {
    const cells = [
      cell('early', '2026-01-01'),
      cell('expired', '2026-01-01', { valid_until: '2026-02-01' }),
      cell('late', '2026-03-01'),
    ]
    expect(cellsOnDay(cells, day('2026-01-01')).map(c => c.id)).toEqual(['early', 'expired'])
    expect(cellsOnDay(cells, day('2026-02-01')).map(c => c.id)).toEqual(['early'])
    expect(cellsOnDay(cells, day('2026-03-01')).map(c => c.id)).toEqual(['early', 'late'])
  })
  it('falls back to the creation date when the start is unknown', () => {
    const c = cell('x', null, { created_at: '2026-02-01' })
    expect(cellsOnDay([c], day('2026-01-31'))).toHaveLength(0)
    expect(cellsOnDay([c], day('2026-02-01'))).toHaveLength(1)
  })
})

describe('monthMarks', () => {
  it('marks the first of each month', () => {
    const { days, yearly } = monthMarks(day('2026-01-15'), day('2026-04-10'), 12)
    expect(days.map(dayToIso)).toEqual(['2026-02-01', '2026-03-01', '2026-04-01'])
    expect(yearly).toBe(false)
  })
  it.each([['2025-01-01', 12], ['2019-05-05', 12], ['1950-01-01', 12], ['1950-01-01', 5]])(
    'from %s never exceeds %i marks and still has some', (from, max) => {
      const { days } = monthMarks(day(from), day('2026-12-22'), max)
      expect(days.length).toBeGreaterThan(1)
      expect(days.length).toBeLessThanOrEqual(max)
    })
})
