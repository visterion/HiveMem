import { beforeEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import GraphLegend from '../../src/components/graph/GraphLegend.vue'
import { useCanvasStore } from '../../src/stores/canvas'
import { i18n } from '../../src/i18n'

describe('GraphLegend', () => {
  beforeEach(() => { setActivePinia(createPinia()); i18n.global.locale.value = 'de' })

  it('lists the realms on the graph, most cells first, then relations and the meaning of size', () => {
    useCanvasStore().cells = [{ realm: 'work' }, { realm: 'garden' }, { realm: 'garden' }, { realm: null }] as any
    const w = mount(GraphLegend, { global: { plugins: [i18n] } })
    const [realms, relations] = w.findAll('ul').map(u => u.findAll('.nm').map(n => n.text()))
    expect(realms).toEqual(['garden', 'work', 'Ohne Realm'])
    expect(relations).toEqual(['verwandt mit', 'baut auf', 'präzisiert', 'widerspricht'])
    expect(w.text()).toContain('desto mehr Verknüpfungen')
    expect(w.find('details').attributes('open')).toBeDefined()
  })
})
