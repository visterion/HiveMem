import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { contrastRatio } from '../../src/composables/contrast'
import { vuetify } from '../../src/plugins/vuetify'

const css = readFileSync(resolve(__dirname, '../../src/styles/tokens.css'), 'utf8')

describe('vuetify theme', () => {
  it.each([
    ['hivememDark', ':root {'],
    ['hivememLight', ':root[data-theme="light"] {'],
  ])('%s takes its text colour from --text-0', (name, selector) => {
    const text0 = css.slice(css.indexOf(selector)).match(/--text-0:(#\w{6})/)![1]
    const colors = vuetify.theme.themes.value[name].colors
    expect(colors['on-background']).toBe(text0)
    expect(colors['on-surface']).toBe(text0)
  })

  // Text and action label of the snackbar (App.vue) use on-<kind> on <kind>.
  it.each(['hivememDark', 'hivememLight'])('%s has readable toasts of every kind', (name) => {
    const colors = vuetify.theme.themes.value[name].colors
    for (const kind of ['info', 'success', 'error']) {
      expect(contrastRatio(colors[`on-${kind}`]!, colors[kind]!), kind).toBeGreaterThanOrEqual(4.5)
    }
  })
})
