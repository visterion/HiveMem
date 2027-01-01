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

const TEXT_TOKENS = ['--text-0', '--text-1', '--text-2', '--text-3',
  '--honey-text', '--danger-text', '--good-text', '--warn-text', '--cyber-text']
const stops = (gradient: string) => gradient.match(/#[0-9A-Fa-f]{6}/g) ?? []

/** The sky on a grid over the window, its lights put over each other as the browser does it. */
function skyPoints(t: Record<string, string>): string[] {
  const base = stops(t['--sky']).at(-1)!
  const layers = [...t['--sky'].matchAll(
    /radial-gradient\(([\d.]+)% ([\d.]+)% at ([\d.]+)% ([\d.]+)%,\s*(rgba\([^)]*\)|transparent)(?: ([\d.]+)%)?,\s*(rgba\([^)]*\)|transparent)\)/g)]
  expect(layers).toHaveLength(t['--sky'].split('radial-gradient').length - 1)
  const points = new Set<string>()
  for (let x = 0; x <= 100; x += 4) for (let y = 0; y <= 100; y += 4) {
    points.add(layers.reduceRight((bg, [, w, h, cx, cy, from, start = '0', to]) => {
      const d = Math.hypot((x - Number(cx)) / Number(w), (y - Number(cy)) / Number(h))
      const at = Math.min(1, Math.max(0, (d - Number(start) / 100) / (1 - Number(start) / 100)))
      // One end of every light is transparent, so only its alpha changes on the way.
      const color = from === 'transparent' ? to : from
      const [r, g, b, a] = color.match(/[\d.]+/g)!.map(Number)
      return flatten(`rgba(${r},${g},${b},${a * (from === 'transparent' ? at : 1 - at)})`, bg)
    }, base))
  }
  return [...points]
}
/** The lit combs at full strength (hive setting "stark"). Their box covers a different part of the
 *  sky on every screen and reaches into both lights, so they are checked on all of it. */
function combPoints(t: Record<string, string>): string[] {
  const svg = decodeURIComponent(t['--comb-field'])
  const gradients = [...svg.matchAll(/<linearGradient id='(\w)'.*?<\/linearGradient>/g)]
  expect(gradients).toHaveLength(2)
  return gradients.flatMap(([markup, id]) => {
    const alpha = svg.match(new RegExp(`url\\(#${id}\\)'[^>]*fill-opacity='([\\d.]+)'`))![1]
    return stops(markup).flatMap((c) => skyPoints(t).map((bg) => flatten(rgba(c, Number(alpha)), bg)))
  })
}
function rgba(color: string, alpha: number): string {
  const n = parseInt(color.slice(1), 16)
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${alpha})`
}

describe.each(['dark', 'light'] as const)('sky and glass in the %s theme', (theme) => {
  const t = themes[theme]
  const surfaces: [string, string[]][] = [
    ['sky', skyPoints(t)], ['combs in the corner', combPoints(t)], ['glass', stops(t['--glass'])], ['fields', [t['--field']]],
  ]
  it.each(surfaces)('every text token and title stop reaches 4.5:1 on the %s', (_name, points) => {
    expect(points.length).toBeGreaterThan(0)
    for (const bg of points) {
      for (const k of TEXT_TOKENS) expect(contrastRatio(t[k], bg), `${k} on ${bg}`).toBeGreaterThanOrEqual(4.5)
      for (const s of stops(t['--grad-title'])) expect(contrastRatio(s, bg), `${s} on ${bg}`).toBeGreaterThanOrEqual(4.5)
    }
  })
  it('the line of a field reaches 3:1 inside and outside', () => {
    for (const bg of [t['--field'], ...skyPoints(t), ...stops(t['--glass'])]) {
      expect(contrastRatio(t['--field-line'], bg), bg).toBeGreaterThanOrEqual(3)
    }
  })
  it('focus rings reach 3:1 on the sky, its combs, glass and fields', () => {
    for (const bg of surfaces.flatMap(([, points]) => points)) {
      expect(contrastRatio(t['--honey-text'], bg), bg).toBeGreaterThanOrEqual(3)
    }
  })
  it('the mark of a toast stands out from its glass, and its icon from the mark', () => {
    for (const kind of ['--cyber', '--good', '--danger']) {
      for (const s of stops(t['--glass'])) expect(contrastRatio(t[kind], s), kind).toBeGreaterThanOrEqual(3)
      expect(contrastRatio(t['--bg-0'], t[kind]), kind).toBeGreaterThanOrEqual(3)
    }
  })
  it('icons and letters are readable on a lit and on an unlit comb', () => {
    for (const s of stops(t['--comb-lit'])) expect(contrastRatio(t['--on-honey'], s), s).toBeGreaterThanOrEqual(4.5)
    for (const s of stops(t['--comb-off'])) expect(contrastRatio(t['--text-1'], s), s).toBeGreaterThanOrEqual(3)
  })
})

// Every text colour that sits on a tint, with the tint as written in the component and the
// surfaces under it. 'sky' and 'combs' are all their points. '18% --x' stands for color-mix(in srgb, var(--x) 18%, transparent).
const TINTED_TEXT: [where: string, text: string[], tint: string, surfaces: string[]][] = [
  ['DocTable selected row', ['--text-0', '--text-1'], '--honey-dim', ['--glass']],
  ['hovered row of a list on glass', ['--text-0', '--text-1', '--text-2'], '--line', ['--glass']],
  ['pending badge', ['--warn-text'], '14% --warn', ['--field']],
  ['rejected badge', ['--danger-text'], '12% --danger', ['--field']],
  ['Queen run done', ['--good-text'], '8% --good-text', ['--glass', '--bg-1']],
  ['Queen run running', ['--honey-text'], '8% --honey-text', ['--glass', '--bg-1']],
  ['Queen run failed', ['--danger-text'], '8% --danger-text', ['--glass', '--bg-1']],
  ['Snippet highlight', ['--text-0'], '--honey-glow', ['--glass']],
  ['search result, selected', ['--text-0', '--text-1', '--text-2'], '--honey-dim', ['--glass']],
  ['ScansPanel active view', ['--text-0', '--text-2', '--honey-text', '--danger-text'], '--honey-dim', ['--bg-1', '--glass']],
  ['approve buttons', ['--good-text'], 'rgba(0,200,100,.15)', ['--bg-1', '--bg-2', '--glass']],
  ['approve buttons, hover', ['--good-text'], 'rgba(0,200,100,.25)', ['--bg-1', '--bg-2', '--glass']],
  ['NavMoreSheet current page', ['--text-0', '--text-2'], '--honey-dim', ['--glass']],
  ['chip in use', ['--honey-text'], '--honey-dim', ['--field']],
  ['CellEditor current line', ['--text-0', '--text-2'], '--honey-dim', ['--field']],
  ['CellEditor added line', ['--good-text'], 'rgba(80, 200, 120, .14)', ['--bg-0', '--bg-1', '--bg-2', '--field']],
  ['CellEditor removed line', ['--danger-text'], 'rgba(230, 90, 90, .14)', ['--bg-0', '--bg-1', '--bg-2', '--field']],
]

describe.each(['dark', 'light'] as const)('text on tints in the %s theme', (theme) => {
  const t = themes[theme]
  function tintColor(tint: string): string {
    const mixed = tint.match(/^(\d+)% (--[\w-]+)$/)
    return mixed ? rgba(t[mixed[2]], Number(mixed[1]) / 100) : t[tint] ?? tint
  }

  it.each(TINTED_TEXT)('%s', (_where, texts, tint, surfaces) => {
    // A gradient stands for each of its stops.
    const points = (s: string) => s === 'sky' ? skyPoints(t) : s === 'combs' ? combPoints(t) : s === '--glass' ? stops(t[s]) : [t[s]]
    for (const surface of surfaces.flatMap(points)) {
      const bg = flatten(tintColor(tint), surface)
      for (const text of texts) {
        expect(contrastRatio(t[text], bg), `${text} on ${tint} over ${surface}`).toBeGreaterThanOrEqual(4.5)
      }
    }
  })
})

it('the dark theme prints with the values of the light one', () => {
  const start = tokensCss.indexOf('@media print {')
  const print = customProps(':root:not([data-theme="light"])')
  expect(start).toBeGreaterThan(0)
  const { '--sky': sky, ...rest } = print
  expect(sky).toBe('#FFFFFF')
  for (const k of [...TEXT_TOKENS, '--line', '--glass', '--field']) expect(rest).toHaveProperty(k)
  for (const [k, v] of Object.entries(rest)) expect(v, k).toBe(themes.light[k])
})

describe.each(['dark', 'light'] as const)('search results in the %s theme', (theme) => {
  const t = themes[theme]
  it('a highlighted word is readable in the selected card too', () => {
    for (const s of stops(t['--glass'])) {
      const bg = flatten(t['--honey-glow'], flatten(t['--honey-dim'], s))
      expect(contrastRatio(t['--text-0'], bg), bg).toBeGreaterThanOrEqual(4.5)
    }
  })
  it('the frame of the selected card reaches 3:1 on the sky, its combs and the card', () => {
    const points = [...skyPoints(t), ...combPoints(t), ...stops(t['--glass']).map((s) => flatten(t['--honey-dim'], s))]
    for (const bg of points) expect(contrastRatio(t['--honey-text'], bg), bg).toBeGreaterThanOrEqual(3)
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
  it('a bar at the bottom of a panel has the colour the glass ends in', () => {
    expect(t['--glass-end']).toBe(stops(t['--glass']).at(-1))
  })
  it('side panels are glass', () => {
    expect(t['--grad-panel']).toBe('var(--glass)')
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
    expect(sources.find((s) => s.path === 'components/ScanPanel.vue')!.text).toContain('class="scan glass"')
    for (const file of ['components/shell/FilterPanel.vue', 'components/knowledge/CellInspector.vue']) {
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
