/**
 * Shared sentinel for "no realm" (unclassified inbox cells). Mirrors the backend's
 * own `where.realm="none"` sentinel (see the search API's DocumentRow mapping) — this
 * is the single definition every call site should import instead of repeating the
 * literal string.
 */
export const NO_REALM = 'none'

/** A realm's id, or the sentinel when it has none — for keys, labels and `?realm=` links. */
export function realmKey(id: string | null | undefined): string {
  return id || NO_REALM
}

/** Fixed tone (index into REALM_TONES) of each design-system realm. */
const TONE_BY_REALM: Record<string, number> = {
  legal: 0, medical: 5, private: 1, work: 6, documents: 3, engineering: 2, codebase: 7, finance: 4,
}

/** Only the design-system realms have a description text (i18n `realms.desc.<id>`). */
export function hasRealmDescription(id: string): boolean {
  return Object.prototype.hasOwnProperty.call(TONE_BY_REALM, id)
}

/** Colour for cells that have no realm yet (unclassified inbox cells — a legitimate state). */
const NO_REALM_COLOR = 'var(--text-2)'

/** Stable tone for a realm name that has no fixed one. */
export function hashIndex(id: string): number {
  let h = 0
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0
  return h % 8
}

/** Tone 0 to 7 of a realm. Callers must pass a non-empty id; see realmColorFor for the null gate. */
export function realmTone(id: string): number {
  return hasRealmDescription(id) ? TONE_BY_REALM[id] : hashIndex(id)
}

/**
 * CSS colour of a realm: the token of its tone (e.g. `var(--r-4)`), or a neutral token without a
 * realm. Canvases use `colorForRealm` from graph/colors.ts instead.
 *
 * The backend legitimately returns realm=null for unclassified inbox cells (the search API even
 * has a `realm="none"` sentinel for them), so null is a normal input here, not a data defect.
 */
export function realmColorFor(id: string | null | undefined): string {
  if (!id) return NO_REALM_COLOR
  return `var(--r-${realmTone(id) + 1})`
}
