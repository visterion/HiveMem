import { describe, it, expect } from 'vitest'
import { colorForRealm, colorForRelation } from '../../src/graph/colors'
import { contrastRatio, THEME_BACKGROUNDS } from '../../src/composables/contrast'
import { paletteForRealm } from '../../src/composables/realmPalette'

describe('graph colors', () => {
  it('maps known realms to their token hex', () => {
    expect(colorForRealm('documents')).toBe('#4FB3F0')
    expect(colorForRealm('legal')).toBe('#F4B740')
    expect(colorForRealm('engineering')).toBe('#9BCB3C')
    expect(colorForRealm('codebase')).toBe('#A781F2')
    expect(colorForRealm('finance')).toBe('#46C08A')
  })
  it('gives unknown realms a stable hex fallback', () => {
    const a = colorForRealm('Distributed Systems')
    expect(a).toBe(colorForRealm('Distributed Systems'))
    expect(a.startsWith('#')).toBe(true)
  })
  it('is null/undefined safe', () => {
    expect(colorForRealm(null).startsWith('#')).toBe(true)
    expect(colorForRealm(undefined).startsWith('#')).toBe(true)
  })
  it('does not paint a null realm like a hashed realm (Finding 4)', () => {
    // Before the fix, colorForRealm(null) fell through to paletteForRealm(0).base —
    // indistinguishable from whatever real realm name happens to hash to index 0 —
    // so an unclassified node looked classified on the force graph.
    const hashedZero = paletteForRealm(0).base
    expect(colorForRealm(null)).not.toBe(hashedZero)
    expect(colorForRealm(undefined)).not.toBe(hashedZero)
    // Must agree with realmColorFor(null)'s neutral intent (var(--text-2)), just as
    // a literal hex since ctx.fillStyle can't resolve CSS custom properties.
    expect(colorForRealm(null)).toBe('#6B7385')
  })
  it('gives the four relations different colours that stand out from the page in both themes', () => {
    const colors = ['related_to', 'builds_on', 'refines', 'contradicts'].map(colorForRelation)
    expect(new Set(colors).size).toBe(4)
    for (const c of colors) {
      for (const theme of ['dark', 'light'] as const) {
        expect(contrastRatio(c, THEME_BACKGROUNDS[theme][0]), `${c} ${theme}`).toBeGreaterThanOrEqual(3)
      }
    }
  })
  it('shows unknown relations like the general one', () => {
    expect(colorForRelation('unknown_relation')).toBe(colorForRelation('related_to'))
  })
})
