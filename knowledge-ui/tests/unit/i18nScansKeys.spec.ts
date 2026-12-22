import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { i18n } from '../../src/i18n'

describe('scans i18n keys', () => {
  const keys = [
    'scans.savedViews', 'scans.allDocs', 'scans.items', 'scans.searchDocs',
    'scans.correspondent', 'scans.year', 'scans.date', 'scans.amount',
    'scans.selected', 'scans.bulkTag', 'scans.bulkRealm', 'scans.bulkApprove', 'scans.bulkExport',
    'scans.resetFilters', 'scans.extracted', 'scans.subtype', 'scans.archiveNo',
    'scans.confidence', 'scans.states', 'scans.ocrText', 'scans.similar', 'scans.sameCorr',
    'scans.page', 'scans.of', 'scans.approve', 'scans.editMeta', 'scans.openOriginal',
    'scans.noResults', 'scans.noResultsSub',
    'scans.newestFirst', 'scans.oldestFirst', 'scans.titleAZ', 'scans.sortBy',
    // t('scans.' + status) is how a status is labelled everywhere, DocInfoTab included
    'scans.pending', 'scans.committed', 'scans.rejected',
  ]
  it('resolves all keys in de and en', () => {
    for (const locale of ['de', 'en'] as const) {
      i18n.global.locale.value = locale
      for (const k of keys) expect(i18n.global.t(k), `${locale}:${k}`).not.toBe(k)
    }
  })

  it('has every key the scans components name literally', () => {
    const dir = resolve(__dirname, '../../src/components/scans')
    const used = new Set(readdirSync(dir).flatMap(f =>
      [...readFileSync(resolve(dir, f), 'utf8').matchAll(/'((?:scans|common|nav)\.\w+)'/g)].map(m => m[1])))
    expect(used.size).toBeGreaterThan(20)
    for (const locale of ['de', 'en'] as const) {
      i18n.global.locale.value = locale
      for (const k of used) expect(i18n.global.te(k) || i18n.global.te(k + '.newest'), `${locale}:${k}`).toBe(true)
    }
  })
})
