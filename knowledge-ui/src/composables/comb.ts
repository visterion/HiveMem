import type { Theme } from '../stores/prefs'

/**
 * The honeycomb of the 3D hive as a flat picture: a thick metal rim, a wall leading down and a
 * recessed face, lit from above. RealmHex draws the layers as SVG, components/canvas/textures.ts
 * on a canvas, so both show the same comb.
 *
 * lit: the face glows in the realm's tone. open: a dim, deep face for other combs to lie in.
 */
export type CombKind = 'lit' | 'open'
export type Stop = readonly [offset: number, color: string]
/** A hexagon of `radius` (the comb itself has 1) under a gradient from top to bottom. */
export interface CombLayer { radius: number; stops: readonly Stop[] }

/** Letters and icons on a lit comb: --on-honey, readable on every tone. */
export const COMB_INK = '#1C0F00'
/** The gradients lean this far, so that the light comes a little from the left. */
export const COMB_LEAN = 0.2
/** Share of a canvas sprite that the comb takes up; the rest is for its glow. */
export const COMB_FILL = 0.9
/** Distance from the middle to a side, as a share of a sprite's size: the whole comb; the face of an open one. */
export const COMB_APOTHEM = COMB_FILL / 2 * Math.sqrt(3) / 2
/** Side of a cell's picture in pixels. */
export const CELL_PX = 128
export const OPEN_APOTHEM = COMB_APOTHEM * 0.85

/** Outer edge, rim, wall, face. An open comb is drawn far bigger, so its rim is thinner in proportion. */
const RADII = [1, 0.95, 0.82, 0.765]
/** On the light page the outer edge is a dark contour, wide enough to show on the smallest cell. */
const LIGHT_RADII = [1, 0.89, 0.81, 0.765]
const OPEN_RADII = [1, 0.967, 0.885, 0.85]

const NIGHT = '#0A0B24', WARM = '#FFF4DC'

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
const toHex = (c: number[]) => '#' + c.map((v) => Math.round(Math.min(255, v)).toString(16).padStart(2, '0')).join('')
/** `share` of b in a; both are #rrggbb. */
const mix = (a: string, b: string, share: number) => {
  const [x, y] = [rgb(a), rgb(b)]
  return toHex(x.map((v, i) => v + (y[i] - v) * share))
}
/** The tones of the light theme are dark enough for text; light shining through brings them up. */
const glowing = (tone: string, theme: Theme) => {
  if (theme === 'dark') return tone
  const c = rgb(tone), gain = Math.max(1, 225 / Math.max(...c))
  return toHex(c.map((v) => v * gain))
}

function face(kind: CombKind, tone: string, theme: Theme): Stop[] {
  const t = glowing(tone, theme)
  if (kind === 'lit') {
    const light = theme === 'dark' ? [0.68, 0.3, 0.08] : [0.5, 0.32, 0.24]
    return [[0, mix(t, WARM, light[0])], [0.3, mix(t, WARM, light[1])], [0.64, mix(t, WARM, light[2])], [1, theme === 'dark' ? mix(t, NIGHT, 0.5) : tone]]
  }
  return theme === 'dark'
    ? [[0, mix(t, NIGHT, 0.55)], [0.5, mix(t, NIGHT, 0.76)], [1, mix(t, NIGHT, 0.9)]]
    : [[0, mix(t, '#FFFFFF', 0.88)], [0.5, mix(t, '#FFF8EC', 0.76)], [1, mix(t, '#FFE9C6', 0.66)]]
}

export function combLayers(kind: CombKind, tone: string, theme: Theme): CombLayer[] {
  const metal = (color: string) => mix(color, glowing(tone, theme), 0.16)
  const rim: Stop[][] = [
    kind === 'lit' && theme === 'light'
      ? [[0, metal('#8E4C00')], [0.5, metal('#7A4000')], [1, metal('#5E3200')]]
      : [[0, metal('#FFF3D2')], [0.5, metal('#F0A63A')], [1, metal('#5E3200')]], // outer edge
    [[0, metal('#FFCB66')], [0.45, metal('#DB8C1C')], [1, metal('#8A4E06')]], // rim
    [[0, metal('#4A2600')], [0.5, metal('#8C5410')], [1, metal('#FFD07A')]], // wall: its lower side faces the light
  ]
  const radii = kind === 'open' ? OPEN_RADII : theme === 'light' ? LIGHT_RADII : RADII
  return [...rim, face(kind, tone, theme)].map((stops, i) => ({ radius: radii[i], stops }))
}

/** Corners of a pointy-top hexagon around the origin. */
export function combCorners(radius: number): [number, number][] {
  const side = radius * Math.sqrt(3) / 2
  return [[0, -radius], [side, -radius / 2], [side, radius / 2], [0, radius], [-side, radius / 2], [-side, -radius / 2]]
}
