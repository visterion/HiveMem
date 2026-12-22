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

// Every text colour that sits on a tint, with the tint as written in the component and the
// surfaces under it. '18% --x' stands for color-mix(in srgb, var(--x) 18%, transparent).
const TINTED_TEXT: [where: string, text: string[], tint: string, surfaces: string[]][] = [
  ['DocTable selected row', ['--text-0', '--text-1'], '--honey-dim', ['--bg-0']],
  ['DocTable committed badge', ['--good-text'], 'rgba(34, 197, 94, 0.12)', ['--bg-0']],
  ['DocTable pending badge', ['--honey-text'], 'rgba(229, 160, 0, 0.15)', ['--bg-0']],
  ['DocTable rejected badge', ['--danger-text'], 'rgba(239, 68, 68, 0.12)', ['--bg-0']],
  ['DocCard pending badge', ['--warn-text'], '18% --warn', ['--bg-1']],
  ['DocCard rejected badge', ['--danger-text'], '18% --danger', ['--bg-1']],
  ['Snippet highlight', ['--text-0'], '--honey-glow', ['--bg-0']],
  ['search result, selected', ['--text-0', '--text-2'], '--honey-dim', ['--bg-0']],
  ['ScansPanel active view', ['--text-0', '--honey-text'], '--honey-dim', ['--bg-1']],
  ['approve buttons', ['--good-text'], 'rgba(0,200,100,.15)', ['--bg-1', '--bg-2']],
  ['approve buttons, hover', ['--good-text'], 'rgba(0,200,100,.25)', ['--bg-1', '--bg-2']],
  ['DocInfoTab pending badge', ['--honey-text'], 'rgba(255,180,0,.15)', ['--bg-1']],
  ['CellEditor added line', ['--good-text'], 'rgba(80, 200, 120, .14)', ['--bg-0', '--bg-1', '--bg-2']],
  ['CellEditor removed line', ['--danger-text'], 'rgba(230, 90, 90, .14)', ['--bg-0', '--bg-1', '--bg-2']],
]

describe.each(['dark', 'light'] as const)('text on tints in the %s theme', (theme) => {
  const t = themes[theme]
  function tintColor(tint: string): string {
    const mixed = tint.match(/^(\d+)% (--[\w-]+)$/)
    if (!mixed) return t[tint] ?? tint
    const n = parseInt(t[mixed[2]].slice(1), 16)
    return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${Number(mixed[1]) / 100})`
  }

  it.each(TINTED_TEXT)('%s', (_where, texts, tint, surfaces) => {
    for (const surface of surfaces) {
      const bg = flatten(tintColor(tint), t[surface])
      for (const text of texts) {
        expect(contrastRatio(t[text], bg), `${text} on ${tint} over ${surface}`).toBeGreaterThanOrEqual(4.5)
      }
    }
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
