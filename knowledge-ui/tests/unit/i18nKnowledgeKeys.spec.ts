import { describe, expect, it } from 'vitest'
import { i18n } from '../../src/i18n'

function keys(node: unknown, path: string): string[] {
  return typeof node === 'string' ? [path]
    : Object.entries(node as Record<string, unknown>).flatMap(([k, v]) => keys(v, `${path}.${k}`)).sort()
}

describe('search, knowledge and inspector texts', () => {
  const messages = i18n.global.messages.value as unknown as Record<'de' | 'en', Record<string, unknown>>
  it.each(['search', 'knowledge', 'inspector'])('%s has the same keys in de and en', (ns) => {
    const de = keys(messages.de[ns], ns)
    expect(de.length).toBeGreaterThan(5)
    expect(keys(messages.en[ns], ns)).toEqual(de)
  })
})
