import { describe, expect, it } from 'vitest'
import { i18n } from '../../src/i18n'

describe('shell i18n keys', () => {
  const keys = [
    'nav.search','nav.hive','nav.graph','nav.realms','nav.photos','nav.scans',
    'nav.timemachine','nav.queen','nav.settings','nav.upload',
    'nav.more','nav.main','nav.filter','nav.sub.realms',
    'tweaks.appearance','tweaks.theme','tweaks.language','tweaks.accent','tweaks.density',
    'settings.title','settings.import','settings.mockOn',
    'common.comingSoon',
    'upload.title',
  ]
  it('resolves all shell keys in de and en (no key fallthrough)', () => {
    for (const locale of ['de','en'] as const) {
      i18n.global.locale.value = locale
      for (const k of keys) {
        expect(i18n.global.t(k), `${locale}:${k}`).not.toBe(k)
      }
    }
  })
})
