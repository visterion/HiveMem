import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CHECKED_FILES, foreignHosts } from '../../scripts/foreign-hosts.mjs'

const ROOT = resolve(__dirname, '../..')
const files = ['index.html', ...['src', 'public'].flatMap((dir) =>
  (readdirSync(join(ROOT, dir), { recursive: true }) as string[]).map((f) => join(dir, f)))]
  .filter((f) => CHECKED_FILES.test(f))

describe('foreign hosts', () => {
  it('no source file refers to one', () => {
    expect(files.length).toBeGreaterThan(100)
    expect(files.flatMap((f) => foreignHosts(readFileSync(join(ROOT, f), 'utf8')).map((host) => `${f}: ${host}`))).toEqual([])
  })

  it.each([
    ['@import url("https://fonts.googleapis.com/css2?family=Figtree")', 'fonts.googleapis.com'],
    ['@font-face{src:url(//fonts.gstatic.com/a.woff2)}', 'fonts.gstatic.com'],
    ['<script src="https://cdn.jsdelivr.net/npm/x"></script>', 'cdn.jsdelivr.net'],
    ['<link rel="stylesheet" href="https://github.com/a.css">', 'github.com'],
    ['i.src=`https://unpkg.com/x.js`', 'unpkg.com'],
    ['fetch("//cdn.example.net/x")', 'cdn.example.net'],
    ['{"a":"https:\\/\\/cdn.example.net\\/x"}', 'cdn.example.net'],
    ['fetch("http://192.0.2.10:8080/x")', '192.0.2.10'],
    ['fetch("https://[2001:db8::1]/x")', '[2001:db8::1]'],
    ['@import url(//192.0.2.10/a.css)', '192.0.2.10'],
    ['fetch("https://www.w3.org@cdn.example.net/x")', 'cdn.example.net'],
    ['new WebSocket("wss://live.example.net")', 'live.example.net'],
  ])('finds %s', (text, host) => expect(foreignHosts(text)).toEqual([host]))

  it.each([
    'xmlns="http://www.w3.org/2000/svg"', '// see a.b/c', 'const a = 1 // foo.bar', '`https://${host}/x`',
    "url('./fonts/figtree-latin.woff2')", '<a href="https://www.openstreetmap.org/">',
  ])('leaves %s alone', (text) => expect(foreignHosts(text)).toEqual([]))
})

describe('bundled fonts', () => {
  const css = readFileSync(join(ROOT, 'src/styles/fonts.css'), 'utf8')
  const faces = [...css.matchAll(/@font-face \{([^}]+)\}/g)].map((m) => m[1])

  it.each([['Figtree', [500, 600, 700]], ['IBM Plex Sans', [400, 500, 600, 700]], ['IBM Plex Mono', [400, 500]]] as const)(
    '%s has every weight in both subsets', (family, weights) => {
      for (const weight of weights) {
        const hits = faces.filter((f) => {
          const [from, to = from] = f.match(/font-weight:([\d ]+);/)![1].split(' ').map(Number)
          return f.includes(`font-family:'${family}'`) && from <= weight && weight <= to
        })
        expect(hits.map((f) => f.match(/latin(-ext)?(?=\.woff2)/)![0])).toEqual(['latin-ext', 'latin'])
      }
    })

  it('every face exists, swaps and names its characters', () => {
    for (const face of faces) {
      expect(existsSync(join(ROOT, 'src/styles', face.match(/url\('([^']+)'\)/)![1]))).toBe(true)
      expect(face).toContain('font-display:swap')
      expect(face).toContain('unicode-range:U+')
    }
  })
})
