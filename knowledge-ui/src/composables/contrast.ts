import type { Theme } from '../stores/prefs'

/** WCAG AA contrast for normal text. */
export const MIN_TEXT_CONTRAST = 4.5

/** `--bg-0` to `--bg-3` from styles/tokens.css; designTokens.spec.ts keeps the two in step. */
export const THEME_BACKGROUNDS: Record<Theme, string[]> = {
  dark: ['#090B10', '#0D1017', '#12161F', '#181D29'],
  light: ['#EFEAE0', '#F6F1E7', '#FFFFFF', '#F3EEE3'],
}

type Rgb = [number, number, number]

/** Parses `#rrggbb` and `rgb()/rgba()`; the fourth value is alpha. */
function parse(color: string): [...Rgb, number] {
  if (color.startsWith('#')) {
    const n = parseInt(color.slice(1, 7), 16)
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 1]
  }
  const [r, g, b, a = 1] = (color.match(/[\d.]+/g) ?? []).map(Number)
  return [r, g, b, a]
}

function toHex(rgb: number[]): string {
  return '#' + rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('').toUpperCase()
}

function mix(from: number[], to: number[], amount: number): number[] {
  return [0, 1, 2].map((i) => from[i] + (to[i] - from[i]) * amount)
}

function luminance(color: string): number {
  const [r, g, b] = parse(color).map((v) => {
    const c = v / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export function contrastRatio(a: string, b: string): number {
  const la = luminance(a)
  const lb = luminance(b)
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

/** The opaque colour that a translucent `color` shows on `background`. */
export function flatten(color: string, background: string): string {
  const [r, g, b, a] = parse(color)
  return toHex(mix(parse(background), [r, g, b], a))
}

/**
 * Returns `color` unchanged when it reaches AA on every background, otherwise the nearest
 * darker (light backgrounds) or lighter (dark backgrounds) shade that does.
 */
export function readableTextColor(color: string, backgrounds: string[]): string {
  const target = luminance(backgrounds[0]) > 0.18 ? [0, 0, 0] : [255, 255, 255]
  const base = parse(color)
  for (let step = 0; step <= 100; step += 2) {
    const candidate = step === 0 ? color : toHex(mix(base, target, step / 100))
    if (backgrounds.every((bg) => contrastRatio(candidate, bg) >= MIN_TEXT_CONTRAST)) return candidate
  }
  return toHex(target)
}
