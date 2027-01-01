import { beforeEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { i18n } from '../../src/i18n'
import { resetApi } from '../../src/api/useApi'
import { useCellStore } from '../../src/stores/cell'
import KnowledgeReader from '../../src/components/knowledge/KnowledgeReader.vue'
import type { Cell } from '../../src/api/types'

// The gradient fill would turn an emoji into a flat silhouette.
describe('gradient on the cell title', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    localStorage.setItem('hivemem_mock', 'true')
    resetApi()
  })

  function heading(summary: string) {
    const store = useCellStore()
    store.store('p1', { cell: { id: 'p1', realm: 'work', summary, tags: [] } as unknown as Cell, facts: [], tunnels: [] })
    store.currentId = 'p1'
    const w = mount(KnowledgeReader, { global: { plugins: [i18n] } })
    const h1 = w.get('h1.title')
    expect(h1.text()).toBe(summary)
    return h1.classes()
  }

  it('is left off a title with an emoji', () => {
    expect(heading('Synthetic launch party 🎉 plan')).not.toContain('grad-title')
  })

  it('stays on a title without one, digits, # and * included', () => {
    expect(heading('Synthetic item #12 * 3')).toContain('grad-title')
  })
})
