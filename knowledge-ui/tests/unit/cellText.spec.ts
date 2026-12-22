import { describe, expect, it } from 'vitest'
import { cellTitle, formatDay, highlight, plainText, rowSnippet } from '../../src/composables/cellText'

describe('cellTitle', () => {
  it('uses the topic and makes a machine slug readable', () => {
    expect(cellTitle({ id: 'x', topic: 'backup-plan_offsite', summary: 'S' })).toBe('Backup plan offsite')
  })
  it('capitalises a plain word', () => {
    expect(cellTitle({ id: 'x', topic: 'invoices' })).toBe('Invoices')
  })
  it('keeps versions and dates in a slug whole', () => {
    expect(cellTitle({ id: 'x', topic: 'release-v9-45-0-from-2026-12-19' })).toBe('Release v9-45-0 from 2026-12-19')
  })
  it('leaves written titles and short codes alone', () => {
    expect(cellTitle({ id: 'x', topic: 'Kfz-Versicherung 2024' })).toBe('Kfz-Versicherung 2024')
    expect(cellTitle({ id: 'x', topic: 'ACME' })).toBe('ACME')
  })
  it('falls back to the whole summary, then the text, then a short id', () => {
    const long = 'Wort '.repeat(40).trim()
    expect(cellTitle({ id: 'x', topic: ' ', summary: long })).toBe(long)
    expect(cellTitle({ id: 'x', content: '[page=1] ## Rechnung\nBetrag' })).toBe('Rechnung Betrag')
    expect(cellTitle({ id: 'abcdef0123456' })).toBe('#abcdef01')
  })
})

describe('plainText', () => {
  it('removes markdown but keeps the words', () => {
    expect(plainText('## Titel\n\n- **fett** und `code`\n- [Link](https://example.com)')).toBe('Titel fett und code Link')
  })
  it('turns table syntax into plain words', () => {
    expect(plainText('| Variable | Default |\n|---|---|\n| PORT | 8080 |')).toBe('Variable · Default PORT · 8080')
    // an excerpt starts in the middle of a flattened table
    expect(plainText('| Variable | Default |---|---| | PORT |')).toBe('Variable · Default · PORT')
  })
  it('reads links with brackets in the address and images inside links', () => {
    expect(plainText('[a](http://x.example/z_(b)) und [![Logo](l.png)](https://example.com)')).toBe('a und Logo')
  })
  it('keeps underscores and stars inside words and numbers', () => {
    expect(plainText('max_wal_size = 2 * 3')).toBe('max_wal_size = 2 * 3')
    expect(plainText('in __init__.py')).toBe('in __init__.py')
  })
})

describe('plainText on hostile text', () => {
  it.each(['\n', ' ', '-', '| ', '[', '**a ', '[](', '`', '_', '* ', '![', '\n- ', '|-'])('%j repeated takes linear time', (unit) => {
    const start = performance.now()
    plainText('a' + unit.repeat(100_000) + 'b')
    expect(performance.now() - start).toBeLessThan(400)
  })
})

describe('rowSnippet', () => {
  it('prefers the matched passage', () => {
    expect(rowSnippet({ id: '1', topic: 'a', summary: 'S', match: { excerpt: '## Fund `x`' } }, '')).toBe('Fund x')
  })
  it('does not repeat the title', () => {
    expect(rowSnippet({ id: '1', summary: 'Nur die Zusammenfassung' }, '')).toBe('')
    expect(rowSnippet({ id: '1', topic: 'thema', summary: 'Die Zusammenfassung' }, '')).toBe('Die Zusammenfassung')
  })
  it('shows the place in the text where the word stands if the summary lacks it', () => {
    const content = `${'Vorspann '.repeat(40)}und dann der Suchbegriff im Satz.`
    const s = rowSnippet({ id: '1', topic: 't', summary: 'Kurz', content }, 'suchbegriff')
    expect(s).toContain('Suchbegriff')
    expect(s.startsWith('…')).toBe(true)
    expect(s.length).toBeLessThan(260)
  })
})

describe('highlight', () => {
  it('splits a text at the query words, ignoring case', () => {
    expect(highlight('Docker und docker-compose', 'DOCKER')).toEqual([
      { text: 'Docker', hit: true }, { text: ' und ', hit: false }, { text: 'docker', hit: true }, { text: '-compose', hit: false },
    ])
  })
  it('ignores single letters and treats special characters as text', () => {
    expect(highlight('a+b (c)', 'a (c)')).toEqual([{ text: 'a+b ', hit: false }, { text: '(c)', hit: true }])
    expect(highlight('nichts', '')).toEqual([{ text: 'nichts', hit: false }])
  })
})

describe('formatDay', () => {
  it('writes the date in the language of the app and never invents one', () => {
    expect(formatDay('2024-01-31T23:30:00Z', 'de')).toBe('31.01.2024')
    expect(formatDay('2024-01-31', 'en')).toBe('Jan 31, 2024')
    expect(formatDay(null, 'de')).toBeNull()
    expect(formatDay(undefined, 'de')).toBeNull()
    expect(formatDay('kaputt', 'de')).toBeNull()
  })
})
