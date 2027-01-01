import { describe, expect, it } from 'vitest'
import { combLayers, COMB_INK, type Stop } from '../../src/composables/comb'
import { contrastRatio, flatten } from '../../src/composables/contrast'
import { REALM_TONES } from '../../src/composables/realmPalette'
import { colorForRealm } from '../../src/graph/colors'

/** Colour of a gradient at `at` (0 top, 1 bottom). */
function colorAt(stops: readonly Stop[], at: number): string {
  const i = Math.max(1, stops.findIndex(([offset]) => offset >= at))
  const [from, a] = stops[i - 1], [to, b] = stops[i]
  const share = (at - from) / (to - from)
  const [r, g, bl] = [1, 3, 5].map((p) => parseInt(b.slice(p, p + 2), 16))
  return flatten(`rgba(${r},${g},${bl},${share})`, a)
}

describe.each(['dark', 'light'] as const)('the honeycomb in the %s theme', (theme) => {
  const tones = [...REALM_TONES[theme], colorForRealm(null, theme)]

  it('keeps a letter in its middle readable on every realm tone', () => {
    for (const tone of tones) {
      const face = combLayers('lit', tone, theme)[3].stops
      // The letter takes up 0.34 to 0.66 of the face, a little more with the lean of the light.
      for (let at = 0.3; at <= 0.7; at += 0.05) {
        expect(contrastRatio(COMB_INK, colorAt(face, at)), `${tone} at ${at.toFixed(2)}`).toBeGreaterThanOrEqual(4.5)
      }
    }
  })

  it.each(['lit', 'open'] as const)('has a rim lit from above around a %s face that lies deeper', (kind) => {
    const brightness = (color: string) => contrastRatio(color, '#000000')
    for (const tone of tones) {
      const [edge, rim, wall, face] = combLayers(kind, tone, theme)
      expect(edge.radius > rim.radius && rim.radius > wall.radius && wall.radius > face.radius).toBe(true)
      const ends = [edge, rim, wall, face].map(({ stops }) => brightness(stops[0][1]) > brightness(stops[stops.length - 1][1]))
      expect(ends).toEqual([true, true, false, true])
    }
  })
})
