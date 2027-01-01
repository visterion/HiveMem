import { describe, it, expect } from 'vitest'
import { hasRealmDescription, realmColorFor, realmKey, realmTone } from '../../src/composables/realmMeta'

describe('realmMeta', () => {
  it('knows which realms have a description text', () => {
    expect(['codebase', 'documents', 'engineering', 'finance', 'legal', 'medical', 'private', 'work']
      .every(hasRealmDescription)).toBe(true)
    expect(hasRealmDescription('gardening')).toBe(false)
    expect(hasRealmDescription('constructor')).toBe(false)
  })

  it('maps a missing realm to the shared sentinel', () => {
    expect(realmKey(null)).toBe('none')
    expect(realmKey('')).toBe('none')
    expect(realmKey('work')).toBe('work')
  })

  it('gives the eight known realms fixed, different tones', () => {
    const ids = ['legal', 'medical', 'private', 'work', 'documents', 'engineering', 'codebase', 'finance']
    expect(ids.map(realmTone)).toEqual([0, 5, 1, 6, 3, 2, 7, 4])
    expect(new Set(ids.map(realmColorFor)).size).toBe(8)
  })

  it('maps known realms to a CSS var color', () => {
    expect(realmColorFor('documents')).toBe('var(--r-4)')
    expect(realmColorFor('legal')).toBe('var(--r-1)')
    expect(realmColorFor('codebase')).toBe('var(--r-8)')
    expect(realmColorFor('engineering')).toBe('var(--r-3)')
  })

  it('hashes unknown realms to a stable one of the eight tones', () => {
    for (const id of ['Databases', 'constructor', 'gardening']) {
      expect(realmColorFor(id)).toMatch(/^var\(--r-[1-8]\)$/)
      expect(realmColorFor(id)).toBe(realmColorFor(id))
    }
  })
})

describe('realmColorFor with no realm', () => {
  it('returns a colour for null instead of throwing', () => {
    expect(() => realmColorFor(null)).not.toThrow()
    expect(realmColorFor(null)).toBeTypeOf('string')
    expect(realmColorFor(null).length).toBeGreaterThan(0)
  })

  it('returns the same neutral colour for null, undefined and empty string', () => {
    expect(realmColorFor(undefined)).toBe(realmColorFor(null))
    expect(realmColorFor('')).toBe(realmColorFor(null))
  })

  it('still maps a known realm to its CSS var', () => {
    expect(realmColorFor('documents')).toBe('var(--r-4)')
  })

  it('still hashes an unknown realm to a stable colour', () => {
    expect(realmColorFor('hivemem')).toBe(realmColorFor('hivemem'))
    expect(realmColorFor('hivemem')).not.toBe(realmColorFor(null))
  })
})
