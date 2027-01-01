import { realmTone } from '../../composables/realmMeta'
import { colorForRealm } from '../colors'

/**
 * The eight realm tones of the 3D stage, in the order of `realmTone()`. Stronger than the tones of
 * the page: the stage is always night, and its tone curve would wash pale ones out.
 */
export const HIVE_TONES: readonly string[] = [
  '#ff9e0d', '#ffb84a', '#ff7f11', '#efe0c4', '#ffc977', '#5470ee', '#3f5bdc', '#2c44b8',
]

/** Colour of a realm on the stage, and of its mark in what floats above it. */
export function hiveColor(realm: string | null | undefined): string {
  return realm ? HIVE_TONES[realmTone(realm)]! : colorForRealm(null, 'dark')
}
