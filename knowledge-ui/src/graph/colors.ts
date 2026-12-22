import type { Relation } from '../api/types'
import { paletteForRealm } from '../composables/realmPalette'
import { hashIndex } from '../composables/realmMeta'

// Canvas (ctx.fillStyle) cannot read CSS custom properties, so these mirror the
// theme-stable token hex values from styles/tokens.css (--r-*
// are defined once, not overridden per theme). Keep in sync with tokens.css.
const REALM_HEX: Record<string, string> = {
  legal: '#F4B740',
  medical: '#3FB6A8',
  private: '#E8638C',
  work: '#6E78F0',
  documents: '#4FB3F0',
  engineering: '#9BCB3C',
  codebase: '#A781F2',
  finance: '#46C08A',
}

// Four hues that can be told apart, dark enough for the light page and bright enough for
// the dark one (>= 3:1 on both), so lines, legend and detail panel need no theme switch.
const RELATION_HEX: Record<Relation, string> = {
  related_to: '#1F8E9B',
  builds_on: '#2F8F5C',
  refines: '#8470DC',
  contradicts: '#DB4C52',
}

// Neutral hex for unclassified (realm=null) nodes — must agree with realmColorFor(null)'s
// `var(--text-2)`, but canvas ctx.fillStyle can't resolve CSS custom properties, so this
// pins the dark-theme value (`--text-2` in tokens.css's :root block) since the force
// graph canvas is theme-blind and dark reads correctly there.
const NO_REALM_HEX = '#6B7385'

export function colorForRealm(name: string | null | undefined): string {
  if (!name) return NO_REALM_HEX
  return REALM_HEX[name] ?? paletteForRealm(hashIndex(name)).base
}

export function colorForRelation(relation: string): string {
  return RELATION_HEX[relation as Relation] ?? RELATION_HEX.related_to
}
