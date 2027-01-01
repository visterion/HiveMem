import { describe, expect, it } from 'vitest'
import { contrastRatio, flatten } from '../../src/composables/contrast'

describe('contrast helpers', () => {
  it('computes the WCAG ratio', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 5)
    expect(contrastRatio('#FFFFFF', '#FFFFFF')).toBeCloseTo(1, 5)
    expect(contrastRatio('#767676', '#FFFFFF')).toBeCloseTo(4.54, 2)
  })

  it('flattens a translucent colour onto a background', () => {
    expect(flatten('rgba(255,255,255,0.5)', '#000000')).toBe('#808080')
    expect(flatten('#123456', '#000000')).toBe('#123456')
  })
})
