import type { Relation } from '../api/types'
import type { Theme } from '../stores/prefs'
import { REALM_TONES } from '../composables/realmPalette'
import { realmTone } from '../composables/realmMeta'

// Four colours that can be told apart, dark enough for the light page and bright enough for
// the dark one (>= 3:1 on both), so lines, legend and detail panel need no theme switch.
const RELATION_HEX: Record<Relation, string> = {
  related_to: '#4F74E8',
  builds_on: '#B86A00',
  refines: '#7F7F95',
  contradicts: '#DB4C52',
}

// `--text-2` per theme, as realmColorFor(null) uses it in CSS.
const NO_REALM_HEX: Record<Theme, string> = { dark: '#A3A8C8', light: '#555B80' }

export function colorForRealm(name: string | null | undefined, theme: Theme): string {
  return name ? REALM_TONES[theme][realmTone(name)] : NO_REALM_HEX[theme]
}

export function colorForRelation(relation: string): string {
  return RELATION_HEX[relation as Relation] ?? RELATION_HEX.related_to
}
