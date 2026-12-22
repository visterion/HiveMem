import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { i18n } from '../../src/i18n'

const SRC = resolve(__dirname, '../../src')
const GROUPS = Object.keys(i18n.global.getLocaleMessage('de')).join('|')
const source = (readdirSync(SRC, { recursive: true }) as string[])
  .filter(f => /\.(vue|ts|tsx)$/.test(f) && !f.includes('messages'))
  .map(f => readFileSync(join(SRC, f), 'utf8')).join('\n')

describe('message keys', () => {
  it('every key written out in the source exists in both languages', () => {
    const used = new Set([...source.matchAll(new RegExp(`\\b\\$?t\\(\\s*'((?:${GROUPS})\\.[\\w.]*\\w)'`, 'g'))].map(m => m[1]))
    expect(used.size).toBeGreaterThan(200)
    for (const locale of ['de', 'en'] as const) {
      expect([...used].filter(k => !i18n.global.te(k, locale)), locale).toEqual([])
    }
  })

  it('the German texts call a cell "Zelle" and a tunnel "Verknüpfung"', () => {
    const texts = JSON.stringify(i18n.global.getLocaleMessage('de'))
    expect(texts).not.toMatch(/\bCells?\b|\bTunnel\b|Attachment|ingest(iert)|Ledger/)
  })
})
