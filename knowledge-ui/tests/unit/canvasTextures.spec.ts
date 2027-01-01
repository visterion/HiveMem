import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// happy-dom has no 2D canvas: count what is drawn instead of looking at it.
vi.mock('pixi.js', () => ({ Texture: { from: vi.fn((options: unknown) => ({ options })) } }))

const { realmTexture, cellTexture } = await import('../../src/components/canvas/textures')

describe('comb textures', () => {
  beforeEach(() => {
    const ctx = new Proxy({} as Record<string, unknown>, {
      get: (t, k: string) => t[k] ?? (k.startsWith('create') ? () => ({ addColorStop: () => {} }) : () => {}),
    })
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as any)
  })
  afterEach(() => vi.restoreAllMocks())

  it('are drawn once per kind, colour and theme', () => {
    const all = () => [
      realmTexture('#FF9E0D', 'dark'), realmTexture('#FF9E0D', 'light'), realmTexture('#8FA6FF', 'dark'),
      cellTexture('#FF9E0D', 'dark'), cellTexture('#FF9E0D', 'light'),
    ]
    const first = all()
    expect(new Set(first).size).toBe(5)
    all().forEach((t, i) => expect(t).toBe(first[i]))
  })
})
