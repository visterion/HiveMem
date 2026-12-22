/** Formatting and parsing for the Queen page. Every function takes the UI locale: the browser's
 *  own locale is a different setting and showed US dates in a German UI. */
const DASH = '—'

export function fmtDateTime(iso: string | null | undefined, locale: string): string {
  if (!iso) return DASH
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })
}

export function fmtCost(micros: number | null, locale: string): string {
  if (micros == null) return DASH
  return (micros / 1_000_000).toLocaleString(locale,
    { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 4 })
}

function fmtUnit(value: number, unit: string, locale: string): string {
  return value.toLocaleString(locale, { style: 'unit', unit, unitDisplay: 'short', maximumFractionDigits: 1 })
}

export function fmtDuration(ms: number | null, locale: string): string {
  return ms == null ? DASH : fmtUnit(ms / 1000, 'second', locale)
}

export function fmtAge(seconds: number, locale: string): string {
  if (seconds < 3600) return fmtUnit(Math.round(seconds / 60), 'minute', locale)
  if (seconds < 86_400) return fmtUnit(seconds / 3600, 'hour', locale)
  return fmtUnit(seconds / 86_400, 'day', locale)
}

export interface TunnelTitle { from: string; relation: string; to: string }

/** Splits the title the pending_approvals view builds for a tunnel, `A -[relation]-> B`.
 *  Null for any other text, which the caller then shows as it is. */
export function parseTunnelTitle(title: string): TunnelTitle | null {
  const m = /^(.+?) -\[([^\]]+)\]-> (.+)$/s.exec(title)
  return m ? { from: m[1], relation: m[2], to: m[3] } : null
}
