import { expect, it } from 'vitest'
import { installClock } from '../../scripts/film-clock.mjs'

interface Clock { load(what: string, until: () => boolean, limit?: number): Promise<void> }

// The clock replaces the timers of its page, so it has this file to itself.
it('gives up waiting after a while and names what was missing', async () => {
  document.getAnimations = () => []
  installClock()
  const { __clock: clock } = window as unknown as { __clock: Clock }
  await expect(clock.load('the hive', () => true, 50)).resolves.toBeUndefined()
  await expect(clock.load('the hive', () => false, 50)).rejects.toThrow('for the hive')
})
