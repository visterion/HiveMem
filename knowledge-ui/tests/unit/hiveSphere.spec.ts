import { describe, it, expect } from 'vitest'
import { defineComponent } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import HiveSphere from '../../src/components/hive/HiveSphere.vue'
import { realmTone } from '../../src/composables/realmMeta'
import { REALM_TONES } from '../../src/composables/realmPalette'

const HiveCell = defineComponent({ name: 'HiveCell', props: ['realmName', 'palette'], template: '<i />' })

describe('HiveSphere', () => {
  it('gives each realm its own tone, whatever its position in the list', async () => {
    const names = ['finance', 'legal', 'Distributed Systems']
    const realms = names.map((name) => ({ name, cell_count: 5, signals: [] }))
    const wrapper = mount(HiveSphere, {
      props: { realms, cells: [] },
      global: { stubs: { TresGroup: { template: '<div><slot /></div>' }, HiveCell } },
    })
    await flushPromises()
    const bases = new Map(wrapper.findAllComponents(HiveCell)
      .filter((c) => c.props('realmName'))
      .map((c) => [c.props('realmName') as string, (c.props('palette') as { base: string }).base]))
    expect(Object.fromEntries(bases)).toEqual(Object.fromEntries(names.map((n) => [n, REALM_TONES.dark[realmTone(n)]])))
  })
})
