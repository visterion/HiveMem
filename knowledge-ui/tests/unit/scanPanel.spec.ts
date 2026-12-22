import { beforeEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import ScanPanel from '../../src/components/ScanPanel.vue'
import { useCanvasStore } from '../../src/stores/canvas'
import { useCellStore } from '../../src/stores/cell'
import { useReaderStore } from '../../src/stores/reader'
import { i18n } from '../../src/i18n'

const cell = (id: string, summary: string, topic: string | null = null) => ({ id, realm: 'garden', signal: 'facts', topic, title: summary, summary,
  content: '', key_points: [], insight: null, tags: [], importance: 1, status: 'committed' }) as any

function open(summary: string, topic: string | null = null) {
  const store = useCellStore()
  store.cache.set('a', { cell: cell('a', summary, topic), facts: [], tunnels: [
    { id: 't1', from_cell: 'b', to_cell: 'a', relation: 'builds_on', note: null },
    { id: 't2', from_cell: 'a', to_cell: 'gone', relation: 'related_to', note: null },
  ] as any })
  store.currentId = 'a'
  useCanvasStore().cells = [cell('b', 'Rake and shovel')]
  return mount(ScanPanel, { global: { plugins: [i18n] } })
}

describe('ScanPanel (graph detail)', () => {
  beforeEach(() => { setActivePinia(createPinia()); i18n.global.locale.value = 'de' })

  it('prints a short summary once, a cut one in full below the title', () => {
    expect(open('Garden tools').text().match(/Garden tools/g)).toHaveLength(1)
    setActivePinia(createPinia())
    const long = 'Garden tools and where each of them hangs in the shed, with the date of the last sharpening'
    expect(open(long).find('.lead').text()).toBe(long)
  })

  it('uses the topic as title when there is one, with the summary below', () => {
    const w = open('Garden tools', 'Shed inventory')
    expect(w.find('h2').text()).toBe('Shed inventory')
    expect(w.find('.lead').text()).toBe('Garden tools')
  })

  it('names linked cells and relations in words, as buttons', () => {
    const rows = open('Garden tools').findAll('button.tunnel')
    expect(rows[0].text()).toContain('baut auf')
    expect(rows[0].text()).toContain('Rake and shovel')
    expect(rows[1].text()).toContain('verwandt mit')
    expect(rows[1].text()).toContain('Zelle außerhalb des Graphen')
  })

  it('has a named close button and opens the reader', async () => {
    const w = open('Garden tools')
    expect(w.find('[data-testid="scan-panel-close"]').attributes('aria-label')).toBe('Schließen')
    await w.find('[data-test="scan-panel-open"]').trigger('click')
    expect(useReaderStore().cellId).toBe('a')
  })

  it('takes all surfaces and text colours from the tokens', () => {
    const src = readFileSync(resolve(__dirname, '../../src/components/ScanPanel.vue'), 'utf8')
    const hex = [...src.matchAll(/#[0-9a-f]{3,8}\b/gi)].map(m => m[0])
    expect(hex).toEqual(['#1a1206']) // text on the honey button, the same in both themes
  })
})
