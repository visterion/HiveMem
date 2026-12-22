import { Texture } from 'pixi.js'

const cache = new Map<string, Texture>()

/** Soft disc in a realm colour (#rrggbb), faint enough for the cells on top to stand out. */
export function realmTexture(hex: string, size = 256): Texture {
  const key = `${hex}:${size}`
  const cached = cache.get(key); if (cached) return cached
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')!
  const g = ctx.createRadialGradient(size/2, size/2, 0, size/2, size/2, size/2)
  g.addColorStop(0, `${hex}70`)
  g.addColorStop(0.6, `${hex}40`)
  g.addColorStop(1, `${hex}00`)
  ctx.fillStyle = g; ctx.fillRect(0, 0, size, size)
  const tex = Texture.from(canvas)
  cache.set(key, tex); return tex
}

export function cellTexture(size = 64): Texture {
  const key = `cell:${size}`
  const cached = cache.get(key); if (cached) return cached
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')!
  const g = ctx.createRadialGradient(size/2, size/2, 0, size/2, size/2, size/2)
  g.addColorStop(0.72, 'rgba(255,255,255,1)')
  g.addColorStop(0.86, 'rgba(255,255,255,0)')
  ctx.fillStyle = g; ctx.fillRect(0, 0, size, size)
  const tex = Texture.from(canvas)
  cache.set(key, tex); return tex
}
