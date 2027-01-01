import { Texture } from 'pixi.js'
import type { Theme } from '../../stores/prefs'
import { combCorners, combLayers, CELL_PX, COMB_FILL, COMB_LEAN, type CombKind } from '../../composables/comb'

function combTexture(kind: CombKind, hex: string, theme: Theme, size: number): Texture {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')!
  ctx.translate(size / 2, size / 2)
  const scale = size / 2 * COMB_FILL
  combLayers(kind, hex, theme).forEach(({ radius, stops }, i) => {
    const r = radius * scale
    const g = ctx.createLinearGradient(-COMB_LEAN * r, -r, COMB_LEAN * r, r)
    for (const [offset, color] of stops) g.addColorStop(offset, color)
    ctx.fillStyle = g
    ctx.beginPath()
    combCorners(r).forEach(([x, y]) => ctx.lineTo(x, y))
    ctx.closePath()
    // Only the outermost shape throws light (or, on the light page, a shadow).
    ctx.shadowBlur = i ? 0 : size * 0.045
    ctx.shadowColor = theme === 'dark' ? `${hex}a0` : 'rgba(120,70,0,.45)'
    ctx.fill()
  })
  if (kind === 'open') drawFloor(ctx, hex, theme, scale)
  // Small combs are shown far below this size: without mipmaps their rims flicker.
  return Texture.from({ resource: canvas, autoGenerateMipmaps: true }, true)
}

/** Empty combs on the floor of an open one, strongest at its edge: the middle belongs to the cells. */
function drawFloor(ctx: CanvasRenderingContext2D, hex: string, theme: Theme, scale: number) {
  const layers = combLayers('open', hex, theme)
  const trace = (r: number, x = 0, y = 0) => {
    ctx.beginPath()
    combCorners(r).forEach(([cx, cy]) => ctx.lineTo(x + cx, y + cy))
    ctx.closePath()
  }
  ctx.save()
  trace(layers[3].radius * scale); ctx.clip()
  const r = scale * 0.118, dx = r * Math.sqrt(3), dy = r * 1.5
  ctx.lineWidth = r * 0.16
  for (let row = -5; row <= 5; row++) for (let col = -5; col <= 5; col++) {
    const x = (col + (row % 2 ? 0.5 : 0)) * dx, y = row * dy
    const g = ctx.createLinearGradient(x, y - r, x, y + r)
    g.addColorStop(0, theme === 'dark' ? '#000000' : hex)
    g.addColorStop(1, theme === 'dark' ? `${hex}a0` : '#FFFFFF')
    ctx.globalAlpha = (theme === 'dark' ? 0.14 : 0.08) + (theme === 'dark' ? 0.3 : 0.18) * Math.min(1, Math.hypot(x, y) / scale) ** 2
    ctx.strokeStyle = g
    trace(r * 0.88, x, y); ctx.stroke()
  }
  ctx.restore()
}

/** The comb pictures of one canvas, each drawn once per colour and theme until it is released. */
export function createCombTextures() {
  const cache = new Map<string, { theme: Theme; texture: Texture }>()
  const get = (kind: CombKind, hex: string, theme: Theme, size: number) => {
    const key = `${kind}:${hex}:${theme}`
    let entry = cache.get(key)
    if (!entry) cache.set(key, entry = { theme, texture: combTexture(kind, hex, theme, size) })
    return entry.texture
  }
  return {
    /** Comb of a realm or a signal (#rrggbb), dim inside so that the cells in it stand out. */
    open: (hex: string, theme: Theme) => get('open', hex, theme, 512),
    /** Lit comb of a cell in the colour of its realm (#rrggbb). */
    lit: (hex: string, theme: Theme) => get('lit', hex, theme, CELL_PX),
    /** Frees the pictures and the canvases they came from; no sprite may still use them. */
    release(keep?: Theme) {
      for (const [key, { theme, texture }] of cache) {
        if (theme === keep) continue
        texture.destroy(true)
        cache.delete(key)
      }
    },
  }
}
