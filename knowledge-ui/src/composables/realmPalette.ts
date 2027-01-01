import type { Theme } from '../stores/prefs'

/**
 * The eight realm tones per theme, in the same order in both. Canvases cannot read CSS custom
 * properties, so these repeat `--r-1` to `--r-8` of styles/tokens.css; graphColors.spec.ts keeps
 * the two in step.
 */
export const REALM_TONES: Record<Theme, readonly string[]> = {
  dark: ['#FF9E0D', '#FFCF7A', '#D97A2B', '#EFE7DA', '#B8A88E', '#8FA6FF', '#5B78F0', '#C3CCF5'],
  light: ['#B86A00', '#8A5A12', '#9A4A12', '#6B6252', '#857257', '#4A62C8', '#2C44B8', '#5A648F'],
}

export interface RealmPalette {
  glow: string
  base: string
  tint: string
  hueDeg: number
}

function hexToHsl(hex: string): { h: number; s: number; l: number } {
  const c = hex.replace('#', '')
  const n = parseInt(c.length === 3 ? c.split('').map((x) => x + x).join('') : c, 16)
  const r = ((n >> 16) & 255) / 255
  const g = ((n >> 8) & 255) / 255
  const b = (n & 255) / 255
  const max = Math.max(r, g, b), min = Math.min(r, g, b)
  const l = (max + min) / 2
  let h = 0, s = 0
  if (max !== min) {
    const d = max - min
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
    switch (max) {
      case r: h = ((g - b) / d + (g < b ? 6 : 0)); break
      case g: h = (b - r) / d + 2; break
      case b: h = (r - g) / d + 4; break
    }
    h *= 60
  }
  return { h, s, l }
}

function hsl(h: number, s: number, l: number): string {
  const clampedH = ((h % 360) + 360) % 360
  const clampedS = Math.max(0, Math.min(1, s))
  const clampedL = Math.max(0, Math.min(1, l))
  return `hsl(${clampedH.toFixed(1)}, ${(clampedS * 100).toFixed(1)}%, ${(clampedL * 100).toFixed(1)}%)`
}

export function paletteForRealm(index: number, declaredColor?: string): RealmPalette {
  const hex = declaredColor ?? REALM_TONES.dark[index % REALM_TONES.dark.length]
  const { h, s, l } = hexToHsl(hex)
  return {
    glow: hsl(h, Math.min(1, s + 0.1), Math.min(0.95, l + 0.2)),
    base: hex,
    tint: hsl(h, Math.max(0, s - 0.2), Math.max(0.05, l - 0.3)),
    hueDeg: h,
  }
}
