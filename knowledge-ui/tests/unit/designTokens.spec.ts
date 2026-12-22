import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { contrastRatio, flatten, THEME_BACKGROUNDS } from '../../src/composables/contrast'

const SRC = resolve(__dirname, '../../src')
const tokensCss = readFileSync(join(SRC, 'styles/tokens.css'), 'utf8')
const styleCss = readFileSync(join(SRC, 'style.css'), 'utf8')

function customProps(selector: string): Record<string, string> {
  const start = tokensCss.indexOf(`${selector} {`)
  expect(start, selector).toBeGreaterThanOrEqual(0)
  const body = tokensCss.slice(start, tokensCss.indexOf('}', start))
  return Object.fromEntries([...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]))
}
const dark = customProps(':root')
const themes = { dark, light: { ...dark, ...customProps(':root[data-theme="light"]') } }

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name)
    if (e.isDirectory()) return sourceFiles(path)
    return /\.(vue|css)$/.test(e.name) ? [path] : []
  })
}
const sources = sourceFiles(SRC).map((path) => ({ path: path.slice(SRC.length + 1), text: readFileSync(path, 'utf8') }))

function offenders(pattern: RegExp): string[] {
  return sources.flatMap(({ path, text }) =>
    text.split('\n').flatMap((line, i) => (pattern.test(line) ? [`${path}:${i + 1} ${line.trim()}`] : [])))
}

describe.each(['dark', 'light'] as const)('text tokens in the %s theme', (theme) => {
  const t = themes[theme]
  const plain = ['--bg-0', '--bg-1', '--bg-2', '--bg-3'].map((k) => t[k])

  it.each(['--text-0', '--text-1', '--text-2', '--text-3',
    '--honey-text', '--danger-text', '--good-text', '--warn-text', '--cyber-text'])(
    '%s reaches 4.5:1 on bg-0 to bg-3', (token) => {
      for (const bg of plain) expect(contrastRatio(t[token], bg), `${token} on ${bg}`).toBeGreaterThanOrEqual(4.5)
    })

  it('--honey-text reaches 4.5:1 on a honey tint', () => {
    for (const bg of plain) {
      expect(contrastRatio(t['--honey-text'], flatten(t['--honey-dim'], bg)), bg).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('keeps the backgrounds used by the prefs store in step with tokens.css', () => {
    expect(THEME_BACKGROUNDS[theme].map((c) => c.toLowerCase())).toEqual(plain.map((c) => c.toLowerCase()))
  })
})

describe('stylesheets', () => {
  it('style.css sets no font and no colour', () => {
    expect(styleCss).not.toMatch(/(^|[\s;{])(font[\w-]*|color|background[\w-]*)\s*:/)
  })

  it('main.ts loads style.css before the tokens', () => {
    const main = readFileSync(join(SRC, 'main.ts'), 'utf8')
    expect(main.indexOf("'./style.css'")).toBeLessThan(main.indexOf("'./styles/tokens.css'"))
  })

  it('no component uses the undefined --accent token', () => {
    expect(offenders(/var\(--accent/)).toEqual([])
  })

  it('no component colours text with a fill token', () => {
    expect(offenders(/(^|[^-\w])color:\s*var\(--(honey|honey-bright|honey-deep|danger|good|warn|cyber)\b(?!-)/)).toEqual([])
  })

  it('no font size is below 12px', () => {
    expect(offenders(/font-size:\s*(\d|1[01])(\.\d+)?px/)).toEqual([])
  })

  it('gives touch devices 44px controls and 16px form fields', () => {
    expect(dark['--tap']).toBe('44px')
    const start = tokensCss.indexOf('@media (pointer:coarse)')
    expect(start).toBeGreaterThanOrEqual(0)
    const coarse = tokensCss.slice(start)
    expect(coarse).toMatch(/min-height:var\(--tap\)/)
    expect(coarse).toMatch(/font-size:16px/)
  })
})
