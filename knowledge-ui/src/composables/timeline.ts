import type { Cell } from '../api/types'

/** Cells sorted ascending by valid_from (stable; null/empty valid_from sort first). */
export function sortByValidFrom(cells: Cell[]): Cell[] {
  return [...cells].sort((a, b) => (a.valid_from || '').localeCompare(b.valid_from || ''))
}

const DAY_MS = 86_400_000

/** Calendar day as a day number: plain integer arithmetic, no daylight-saving gaps. */
function dayNumber(year: number, month: number, date: number): number {
  return Math.round(Date.UTC(year, month, date) / DAY_MS)
}

/** Day of a timestamp in the reader's time zone; a date without time is taken as written. */
export function dayOf(iso: string | null | undefined): number | null {
  if (!iso) return null
  const plain = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso)
  if (plain) return dayNumber(+plain[1], +plain[2] - 1, +plain[3])
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? null : dayNumber(d.getFullYear(), d.getMonth(), d.getDate())
}

export function today(): number {
  const d = new Date()
  return dayNumber(d.getFullYear(), d.getMonth(), d.getDate())
}

/** YYYY-MM-DD, the value format of a date field. */
export function dayToIso(day: number): string {
  return new Date(day * DAY_MS).toISOString().slice(0, 10)
}

export function formatDay(day: number, locale: string, options: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' }).format(new Date(day * DAY_MS))
}

/** Cells known on the given day: already valid by its end and not yet expired. */
export function cellsOnDay(cells: Cell[], day: number): Cell[] {
  return cells.filter(c => {
    const from = dayOf(c.valid_from) ?? dayOf(c.created_at)
    const until = dayOf(c.valid_until)
    return (from === null || from <= day) && (until === null || until > day)
  })
}

const MONTH_STEPS = [1, 2, 3, 6, 12, 24, 60, 120, 240, 600]

/** First-of-month marks between two days, thinned to at most `max` even steps. */
export function monthMarks(min: number, max: number, count: number): { days: number[]; yearly: boolean } {
  const start = new Date(min * DAY_MS)
  const end = new Date(max * DAY_MS)
  const first = start.getUTCFullYear() * 12 + start.getUTCMonth()
  const last = end.getUTCFullYear() * 12 + end.getUTCMonth()
  for (const step of MONTH_STEPS) {
    const days: number[] = []
    for (let m = Math.ceil(first / step) * step; m <= last; m += step) {
      const day = dayNumber(Math.floor(m / 12), m % 12, 1)
      if (day >= min && day <= max) days.push(day)
    }
    if (days.length <= count) return { days, yearly: step >= 12 }
  }
  return { days: [], yearly: true }
}
