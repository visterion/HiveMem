import { AdvancedBloomFilter, OutlineFilter, ZoomBlurFilter } from 'pixi-filters'
import { cssToken } from '../../composables/cssToken'

export const focusFilter = () =>
  new AdvancedBloomFilter({
    threshold: 0.25,
    bloomScale: 1.4,
    brightness: 1,
    blur: 8,
    quality: 5
  })

export const hoverFilter = () =>
  new AdvancedBloomFilter({
    threshold: 0.4,
    bloomScale: 0.8,
    brightness: 1,
    blur: 4,
    quality: 3
  })

// The text tone of honey: plain amber is invisible on the light page.
export const focusRing = () => new OutlineFilter({ color: cssToken('--honey-text') || '#FF9E0D', thickness: 2 })

export const snapPulse = () => new ZoomBlurFilter({ strength: 0.25 })
