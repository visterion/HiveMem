import { beforeEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import GraphLegend from '../../src/components/graph/GraphLegend.vue'
import { useCanvasStore } from '../../src/stores/canvas'
import { useHiveGraphStore } from '../../src/stores/hiveGraph'
import { i18n } from '../../src/i18n'

const lists = (view: '2d' | '3d') => {
  const w = mount(GraphLegend, { props: { view }, global: { plugins: [i18n] } })
  return { w, names: w.findAll('ul').map(u => u.findAll('.nm').map(n => n.text())) }
}

describe('GraphLegend', () => {
  beforeEach(() => { setActivePinia(createPinia()); i18n.global.locale.value = 'de' })

  it('2D: lists the realms on the graph, most cells first, then relations and the meaning of size', () => {
    useCanvasStore().cells = [{ realm: 'work' }, { realm: 'garden' }, { realm: 'garden' }, { realm: null }] as any
    const { w, names } = lists('2d')
    expect(names).toEqual([['garden', 'work', 'Ohne Realm'], ['verwandt mit', 'baut auf', 'präzisiert', 'widerspricht']])
    expect(w.text()).toContain('desto mehr Verknüpfungen')
  })

  it('3D: lists the realms of the hive in the tones of the stage, and only the two kinds of line it draws', () => {
    useHiveGraphStore().data = {
      realms: [{ name: 'legal', cell_count: 9, shown: 9 }, { name: null, cell_count: 2, shown: 2 }], cells: [], tunnels: [],
    }
    const { w, names } = lists('3d')
    expect(names).toEqual([['legal', 'Ohne Realm'], ['Verknüpfung', 'widerspricht', 'Für die Ansicht dazugeholt']])
    expect(w.findAll('.dot').map(d => d.attributes('style'))).toEqual(['background: #ff9e0d;', 'background: #AEB3D1;'])
    expect(w.text()).not.toContain('desto mehr Verknüpfungen')
  })
})
