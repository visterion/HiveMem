import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it, expect } from 'vitest'
import { colorForRealm, colorForRelation } from '../../src/graph/colors'
import { contrastRatio, THEME_BACKGROUNDS } from '../../src/composables/contrast'
import { paletteForRealm, REALM_TONES } from '../../src/composables/realmPalette'
import { realmColorFor } from '../../src/composables/realmMeta'

const css = readFileSync(resolve(__dirname, '../../src/styles/tokens.css'), 'utf8')

function themeBlock(theme: 'dark' | 'light'): string {
  const selector = theme === 'dark' ? ':root {' : ':root[data-theme="light"] {'
  return css.slice(css.indexOf(selector), css.indexOf('}', css.indexOf(selector)))
}

describe.each(['dark', 'light'] as const)('realm tones in the %s theme', (theme) => {
  it('are eight different colours with 3:1 on bg-0 to bg-2', () => {
    expect(new Set(REALM_TONES[theme]).size).toBe(8)
    for (const c of REALM_TONES[theme]) for (const bg of THEME_BACKGROUNDS[theme].slice(0, 3)) {
      expect(contrastRatio(c, bg), `${c} on ${bg}`).toBeGreaterThanOrEqual(3)
    }
  })
  it('agree with tokens.css', () => {
    const block = themeBlock(theme)
    expect(REALM_TONES[theme].map((_, i) => block.match(new RegExp(`--r-${i + 1}:\\s*(#\\w{6})`))?.[1]))
      .toEqual([...REALM_TONES[theme]])
  })
  it('no realm is neutral and equals --text-2', () => {
    expect(colorForRealm(null, theme)).toBe(themeBlock(theme).match(/--text-2:\s*(#\w{6})/)?.[1])
    expect(colorForRealm(undefined, theme)).toBe(colorForRealm(null, theme))
    expect(REALM_TONES[theme]).not.toContain(colorForRealm(null, theme))
  })
  it('canvas and CSS pick the same tone', () => {
    for (const id of ['legal', 'documents', 'hivemem', 'Distributed Systems']) {
      expect(realmColorFor(id)).toBe(`var(--r-${REALM_TONES[theme].indexOf(colorForRealm(id, theme)) + 1})`)
    }
  })
})

describe('graph colors', () => {
  it('uses the dark realm tones by default in the realm palette', () => {
    expect(paletteForRealm(0).base).toBe(REALM_TONES.dark[0])
    expect(paletteForRealm(9).base).toBe(REALM_TONES.dark[1])
    expect(paletteForRealm(0, '#123456').base).toBe('#123456')
  })
  it('uses the relation colours of the family', () => {
    expect(['related_to', 'builds_on', 'refines', 'contradicts'].map(colorForRelation))
      .toEqual(['#4F74E8', '#B86A00', '#7F7F95', '#DB4C52'])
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
