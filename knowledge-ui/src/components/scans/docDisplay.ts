// How a scanned document's raw fields are shown in the list, the cards and the filters.

/** Tags are slugs ("tax_scanned"); shown with spaces, filtered by their raw value. */
export function tagLabel(tag: string): string {
  return tag.replace(/[_-]+/g, ' ').trim() || tag
}

/** The ingest date: 01.03.2025 in German, 1 Mar 2025 in English. */
export function docDate(iso: string | null | undefined, locale: string): string {
  const d = iso ? new Date(iso) : null
  if (!d || Number.isNaN(d.getTime())) return '—'
  return locale.startsWith('de')
    ? d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' })
    : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}
