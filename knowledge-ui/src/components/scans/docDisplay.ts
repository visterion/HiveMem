import { formatDay } from '../../composables/cellText'

// How a scanned document's raw fields are shown in the list, the cards and the filters.

/** Tags are slugs ("tax_scanned"); shown with spaces, filtered by their raw value. */
export function tagLabel(tag: string): string {
  return tag.replace(/[_-]+/g, ' ').trim() || tag
}

/** The ingest date in the language of the app. */
export function docDate(iso: string | null | undefined, locale: string): string {
  return formatDay(iso, locale) ?? '—'
}
