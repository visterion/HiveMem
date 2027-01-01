import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useGraphTrail } from '../../src/composables/useGraphTrail'
import { useCellStore } from '../../src/stores/cell'
import { useHiveGraphStore } from '../../src/stores/hiveGraph'

describe('useGraphTrail', () => {
  let trail: ReturnType<typeof useGraphTrail>
  const open = vi.fn<(id: string) => Promise<boolean>>()
  const state = () => [trail.canBack, trail.canForward]

  beforeEach(() => {
    setActivePinia(createPinia())
    // The page tells the trail about every cell that appears in the panel.
    open.mockReset().mockImplementation(async id => {
      useCellStore().currentId = id
      trail.visit(id)
      return true
    })
    useHiveGraphStore().open = open as never
    trail = useGraphTrail()
  })

  it('walks back and forward through the visited cells', async () => {
    expect(state()).toEqual([false, false])
    for (const id of ['a', 'b', 'c']) trail.visit(id)
    expect(state()).toEqual([true, false])
    await trail.back()
    await trail.back()
    expect(open.mock.calls).toEqual([['b'], ['a']])
    expect(state()).toEqual([false, true])
    await trail.forward()
    expect(open).toHaveBeenLastCalledWith('b')
    expect(state()).toEqual([true, true])
  })

  it('a new cell drops what lay ahead; the same cell twice counts once', async () => {
    for (const id of ['a', 'b', 'b']) trail.visit(id)
    await trail.back()
    trail.visit('x')
    expect(state()).toEqual([true, false])
    await trail.back()
    expect(open).toHaveBeenLastCalledWith('a')
  })

  it('does nothing at either end, and nothing after a reset', async () => {
    trail.visit('a')
    await trail.back()
    await trail.forward()
    trail.visit('b')
    trail.reset()
    await trail.back()
    expect(open).not.toHaveBeenCalled()
    expect(state()).toEqual([false, false])
  })

  it('two quick steps back count as two, whichever answers first', async () => {
    for (const id of ['a', 'b', 'c']) trail.visit(id)
    let overtaken!: (v: boolean) => void
    open.mockReturnValueOnce(new Promise(r => { overtaken = r }))
    const first = trail.back()
    await trail.back()
    overtaken(false)
    await first
    expect(open.mock.calls).toEqual([['b'], ['a']])
    expect(state()).toEqual([false, true])
  })

  it('stays where it is when the cell cannot be loaded', async () => {
    for (const id of ['a', 'b']) trail.visit(id)
    useCellStore().currentId = 'b'
    open.mockResolvedValueOnce(false)
    await trail.back()
    expect(state()).toEqual([true, false])
  })

  it('a tap while a step is under way continues from the cell on screen', async () => {
    for (const id of ['a', 'b', 'c']) trail.visit(id)
    open.mockReturnValueOnce(new Promise(() => {}))
    void trail.back()
    trail.visit('x')
    await trail.back()
    expect(open).toHaveBeenLastCalledWith('c')
  })
})
