import { describe, it, expect, vi, afterEach } from 'vitest'
import { focusRing } from '../../src/components/canvas/filters'

// The real filters build WebGL programs, which happy-dom cannot.
vi.mock('pixi-filters', () => {
  class FakeFilter { constructor(public options: unknown) {} }
  return { AdvancedBloomFilter: FakeFilter, OutlineFilter: FakeFilter, ZoomBlurFilter: FakeFilter }
})

describe('canvas focus ring', () => {
  afterEach(() => document.documentElement.style.removeProperty('--honey-text'))

  it('takes the --honey-text of the theme in use', () => {
    for (const color of ['#FF9E0D', '#844700']) {
      document.documentElement.style.setProperty('--honey-text', color)
      expect((focusRing() as any).options).toMatchObject({ color, thickness: 2 })
    }
  })
})
