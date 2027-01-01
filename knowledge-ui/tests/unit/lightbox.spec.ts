import { beforeEach, describe, it, expect, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { defineComponent, h } from 'vue'
import Lightbox from '../../src/components/media/Lightbox.vue'
import { useCellStore } from '../../src/stores/cell'
import { useHiveGraphStore } from '../../src/stores/hiveGraph'
import { i18n } from '../../src/i18n'

const withGps = {
  cell_id: 'media-ph1', attachment_id: 'att-ph1', realm: 'private', summary: 'Foto 1',
  tags: ['holiday'], mime_type: 'image/jpeg', size_bytes: 3_100_000,
  created_at: '2026-06-07T00:00:00Z', taken_at: '2026-06-07T00:00:00Z',
  width: 4032, height: 3024, camera_make: 'Apple', camera_model: 'iPhone 16 Pro',
  gps_lat: 49.4874, gps_lon: 8.4660, place_name: 'Mannheim, DE',
  thumbnail_uri: null, content_uri: null,
}
const noExif = { ...withGps, cell_id: 'media-ph2', attachment_id: 'att-ph2', summary: null,
  taken_at: null, camera_make: null, camera_model: null, gps_lat: null, gps_lon: null, place_name: null }

function makeRouter() {
  const Blank = defineComponent({ render: () => h('div') })
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'search', component: Blank },
      { path: '/graph', name: 'graph', component: Blank },
    ],
  })
}

function mountLb(item: any, router?: Router) {
  setActivePinia(createPinia())
  const global: any = { plugins: [i18n], stubs: { HmIcon: true, 'router-link': true } }
  if (router) global.plugins.push(router)
  return mount(Lightbox, { props: { item }, global })
}

describe('Lightbox', () => {
  beforeEach(() => { i18n.global.locale.value = 'de' })

  it('shows camera, resolution, place, and an OSM link when GPS is present', () => {
    const w = mountLb(withGps)
    const txt = w.text()
    expect(txt).toContain('Apple iPhone 16 Pro')
    expect(txt).toContain('4032 × 3024')
    expect(txt).toContain('Mannheim, DE')
    const osm = w.find('a.osm-link')
    expect(osm.exists()).toBe(true)
    expect(osm.attributes('href')).toContain('openstreetmap.org')
    expect(osm.attributes('href')).toContain('49.4874')
  })

  it('leaves out rows without a value and the OSM link without GPS', () => {
    const w = mountLb({ ...noExif, width: null })
    expect(w.text()).not.toContain('—')
    expect(w.findAll('.meta-grid .k').map((k) => k.text())).toEqual(['Größe', 'Erfasst am'])
    expect(w.find('a.osm-link').exists()).toBe(false)
  })

  it('does not show the raw id as title of a photo without a summary', () => {
    const w = mountLb(noExif)
    expect(w.text()).not.toContain('media-ph2')
    expect(w.get('.lb-title').text()).toBe('Foto')
  })

  it('is a labelled modal dialog with named controls', () => {
    const w = mountLb(withGps)
    const root = w.get('.lightbox')
    expect(root.attributes()).toMatchObject({ role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Foto 1' })
    expect(w.get('[data-testid="lb-close"]').attributes('aria-label')).toBe('Schließen')
    expect(w.get('[data-testid="lb-prev"]').attributes('aria-label')).toBe('Vorheriges Foto')
    expect(w.get('[data-testid="lb-next"]').attributes('aria-label')).toBe('Nächstes Foto')
  })

  it('shows a spinner while loading, then the photo, or an error text', async () => {
    const w = mountLb(withGps)
    expect(w.find('[data-testid="lb-loading"]').exists()).toBe(true)
    await w.get('img').trigger('load')
    expect(w.find('[data-testid="lb-loading"]').exists()).toBe(false)
    expect(w.find('[data-testid="lb-failed"]').exists()).toBe(false)

    await w.setProps({ item: noExif })
    expect(w.find('[data-testid="lb-loading"]').exists()).toBe(true)
    await w.get('img').trigger('error')
    expect(w.find('[data-testid="lb-loading"]').exists()).toBe(false)
    expect(w.get('[data-testid="lb-failed"]').text()).toBe('Bild konnte nicht geladen werden')
  })

  it('says so at once when the photo has no file', () => {
    expect(mountLb({ ...withGps, attachment_id: null }).find('[data-testid="lb-failed"]').exists()).toBe(true)
  })

  it('leaves Escape to its host, which owns the history entry', () => {
    const w = mountLb(withGps)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(w.emitted('close')).toBeUndefined()
    w.unmount()
  })

  it('has no way past the ends, by button or by arrow key', async () => {
    const w = mountLb(withGps)
    await w.setProps({ hasPrev: false, hasNext: false })
    expect(w.find('[data-testid="lb-prev"]').exists()).toBe(false)
    expect(w.find('[data-testid="lb-next"]').exists()).toBe(false)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }))
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))
    expect(w.emitted('prev')).toBeUndefined()
    expect(w.emitted('next')).toBeUndefined()
    w.unmount()
  })

  it('takes the focus and gives it back', async () => {
    const opener = document.body.appendChild(document.createElement('button'))
    opener.focus()
    setActivePinia(createPinia())
    const w = mount(Lightbox, { props: { item: withGps }, attachTo: document.body, global: { plugins: [i18n], stubs: { HmIcon: true } } })
    await w.vm.$nextTick()
    expect(w.element.contains(document.activeElement)).toBe(true)
    w.unmount()
    expect(document.activeElement).toBe(opener)
    opener.remove()
  })

  it('emits close / next / prev from the controls', async () => {
    const w = mountLb(withGps)
    await w.find('[data-testid="lb-close"]').trigger('click')
    await w.find('[data-testid="lb-next"]').trigger('click')
    await w.find('[data-testid="lb-prev"]').trigger('click')
    expect(w.emitted('close')).toBeTruthy()
    expect(w.emitted('next')).toBeTruthy()
    expect(w.emitted('prev')).toBeTruthy()
  })

  it('"show in graph" navigates to the graph route and opens the cell there', async () => {
    const router = makeRouter()
    router.push('/'); await router.isReady()
    const w = mountLb(withGps, router)
    const open = vi.spyOn(useHiveGraphStore(), 'open').mockResolvedValue(true)
    await w.find('[data-testid="lb-graph"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('graph')
    expect(open).toHaveBeenCalledWith('media-ph1')
    expect(useCellStore().preserveOnce).toBe(true) // consumed by the real router, see hiveGraph e2e
  })

  it('resets imgFailed when navigating to another gallery image sharing the same cell_id (E6)', async () => {
    // Two gallery images belonging to the same cell (attachment_id differs,
    // cell_id doesn't) — before this fix, imgFailed was keyed on cell_id, so it
    // never reset navigating between them.
    const sameCellOther = { ...withGps, attachment_id: 'att-ph1-other' }
    const w = mountLb(withGps)
    await w.find('img').trigger('error')
    expect(w.find('img').classes()).toContain('hidden')

    await w.setProps({ item: sameCellOther })
    expect(w.find('img').classes()).not.toContain('hidden')
  })
})
