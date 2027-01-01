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

function sourceFiles(dir: string, names: RegExp = /\.(vue|css)$/): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name)
    if (e.isDirectory()) return sourceFiles(path, names)
    return names.test(e.name) ? [path] : []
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

  it('keeps THEME_BACKGROUNDS in step with tokens.css', () => {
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
  ['ScansPanel active view', ['--text-0', '--text-2', '--honey-text', '--danger-text'], '--honey-dim', ['--bg-1', '--grad-panel']],
  ['approve buttons', ['--good-text'], 'rgba(0,200,100,.15)', ['--bg-1', '--bg-2', '--grad-panel']],
  ['approve buttons, hover', ['--good-text'], 'rgba(0,200,100,.25)', ['--bg-1', '--bg-2', '--grad-panel']],
  ['DocInfoTab pending badge', ['--honey-text'], 'rgba(255,180,0,.15)', ['--bg-1', '--grad-panel']],
  ['CellEditor added line', ['--good-text'], 'rgba(80, 200, 120, .14)', ['--bg-0', '--bg-1', '--bg-2']],
  ['CellEditor removed line', ['--danger-text'], 'rgba(230, 90, 90, .14)', ['--bg-0', '--bg-1', '--bg-2']],
]

const stops = (gradient: string) => gradient.match(/#[0-9A-Fa-f]{6}/g) ?? []

describe.each(['dark', 'light'] as const)('text on tints in the %s theme', (theme) => {
  const t = themes[theme]
  function tintColor(tint: string): string {
    const mixed = tint.match(/^(\d+)% (--[\w-]+)$/)
    if (!mixed) return t[tint] ?? tint
    const n = parseInt(t[mixed[2]].slice(1), 16)
    return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${Number(mixed[1]) / 100})`
  }

  it.each(TINTED_TEXT)('%s', (_where, texts, tint, surfaces) => {
    // A gradient stands for each of its stops.
    for (const surface of surfaces.flatMap((s) => (s.startsWith('--grad-') ? stops(t[s]) : [t[s]]))) {
      const bg = flatten(tintColor(tint), surface)
      for (const text of texts) {
        expect(contrastRatio(t[text], bg), `${text} on ${tint} over ${surface}`).toBeGreaterThanOrEqual(4.5)
      }
    }
  })
})

describe.each(['dark', 'light'] as const)('gradients in the %s theme', (theme) => {
  const t = themes[theme]
  const plain = ['--bg-0', '--bg-1', '--bg-2', '--bg-3'].map((k) => t[k])

  it('title stops reach 4.5:1 on every page colour', () => {
    expect(stops(t['--grad-title']).length).toBeGreaterThanOrEqual(2)
    for (const s of stops(t['--grad-title'])) for (const bg of plain) {
      expect(contrastRatio(s, bg), `${s} on ${bg}`).toBeGreaterThanOrEqual(4.5)
    }
  })
  it('button text reaches 4.5:1 on the action gradient and on plain honey', () => {
    for (const s of [...stops(t['--grad-action']), t['--honey'], t['--honey-bright']]) {
      expect(contrastRatio(t['--on-honey'], s), s).toBeGreaterThanOrEqual(4.5)
    }
  })
  it('every text token reaches 4.5:1 on the panel gradient', () => {
    for (const s of stops(t['--grad-panel'])) {
      for (const k of ['--text-0', '--text-1', '--text-2', '--text-3', '--honey-text', '--danger-text', '--good-text', '--warn-text', '--cyber-text']) {
        expect(contrastRatio(t[k], s), `${k} on ${s}`).toBeGreaterThanOrEqual(4.5)
      }
    }
  })
})

it('index.html and the manifest use the dark page colour', () => {
  const root = resolve(SRC, '..')
  expect(readFileSync(join(root, 'index.html'), 'utf8')).toContain(`name="theme-color" content="${dark['--bg-0']}"`)
  const vite = readFileSync(join(root, 'vite.config.ts'), 'utf8')
  for (const key of ['theme_color', 'background_color']) expect(vite).toContain(`${key}: '${dark['--bg-0']}'`)
})

// Values of the look before 2027-01. mock data and paper thumbnails are not part of the look.
const OLD = /#(090B10|0D1017|12161F|181D29|1C2331|ECEAE3|A7AEBD|8A92A4|818999|F4B740|FFCB5E|C98A1E|46D6E0|EFEAE0|F6F1E7|F3EEE3|211D16|5A5446|686253|6D6758|E0A434|9A6712|80540C|0E6670|1F97A1|6B7385|1a1206|0a0a14|0a0a12|000010|d4af37)\b|rgba\(5, ?6, ?9/i
const OLD_EXEMPT = /^(data\/|components\/media\/Lightbox\.vue$|components\/scans\/DocThumb\.vue$)/

describe('stylesheets', () => {
  it('no old colour is left in the source', () => {
    const found = sourceFiles(SRC, /\.(vue|css|tsx?)$/)
      .map((path) => path.slice(SRC.length + 1))
      .filter((path) => !OLD_EXEMPT.test(path))
      .flatMap((path) => readFileSync(join(SRC, path), 'utf8').split('\n')
        .flatMap((line, i) => (OLD.test(line) ? [`${path}:${i + 1} ${line.trim()}`] : [])))
    expect(found).toEqual([])
  })

  it('side panels use the panel gradient', () => {
    for (const file of ['components/ScanPanel.vue', 'components/shell/FilterPanel.vue', 'components/knowledge/CellInspector.vue']) {
      expect(sources.find((s) => s.path === file)!.text, file).toContain('background:var(--grad-panel)')
    }
  })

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
