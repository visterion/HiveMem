import { describe, expect, it } from 'vitest'
import { contrastRatio, flatten, readableTextColor } from '../../src/composables/contrast'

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

  it('keeps a colour that is already readable', () => {
    expect(readableTextColor('#80540C', ['#FFFFFF'])).toBe('#80540C')
  })

  it('darkens on light and lightens on dark backgrounds until readable', () => {
    const onLight = readableTextColor('#F4B740', ['#EFEAE0', '#FFFFFF'])
    expect(contrastRatio(onLight, '#EFEAE0')).toBeGreaterThanOrEqual(4.5)
    const onDark = readableTextColor('#331100', ['#090B10', '#181D29'])
    expect(contrastRatio(onDark, '#181D29')).toBeGreaterThanOrEqual(4.5)
  })
})
