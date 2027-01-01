import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// happy-dom has no 2D canvas: count what is drawn instead of looking at it.
vi.mock('pixi.js', () => ({ Texture: { from: vi.fn((options: unknown) => ({ options, destroy: vi.fn() })) } }))

const { createCombTextures } = await import('../../src/components/canvas/textures')

describe('comb textures', () => {
  beforeEach(() => {
    const ctx = new Proxy({} as Record<string, unknown>, {
      get: (t, k: string) => t[k] ?? (k.startsWith('create') ? () => ({ addColorStop: () => {} }) : () => {}),
    })
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as any)
  })
  afterEach(() => vi.restoreAllMocks())

  it('are drawn once per kind, colour and theme', () => {
    const textures = createCombTextures()
    const all = () => [
      textures.open('#FF9E0D', 'dark'), textures.open('#FF9E0D', 'light'), textures.open('#8FA6FF', 'dark'),
      textures.lit('#FF9E0D', 'dark'), textures.lit('#FF9E0D', 'light'),
    ]
    const first = all()
    expect(new Set(first).size).toBe(5)
    all().forEach((t, i) => expect(t).toBe(first[i]))
  })

  it('are freed with their canvases: the other theme after a switch, all of them at the end', () => {
    const textures = createCombTextures()
    const dark = textures.open('#FF9E0D', 'dark'), light = textures.open('#FF9E0D', 'light')
    textures.release('light')
    expect(dark.destroy).toHaveBeenCalledWith(true)
    expect(light.destroy).not.toHaveBeenCalled()
    expect(textures.open('#FF9E0D', 'light')).toBe(light)
    textures.release()
    expect(light.destroy).toHaveBeenCalledWith(true)
    expect(textures.open('#FF9E0D', 'light')).not.toBe(light)
  })
})
