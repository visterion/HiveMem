import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory } from 'vue-router'
import PhotosRoute from '../../src/pages/PhotosRoute.vue'
import { resetApi } from '../../src/api/useApi'
import { useMediaStore } from '../../src/stores/media'
import { i18n } from '../../src/i18n'

function makeRouter() {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'search', component: { template: '<div/>' } },
      { path: '/graph', name: 'graph', component: { template: '<div/>' } },
    ],
  })
}

const globalOpts = { global: { plugins: [i18n, makeRouter()], stubs: { HmIcon: true, 'router-link': true } } }

describe('PhotosRoute', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.setItem('hivemem_mock', 'true')
    resetApi()
    // jsdom lacks ResizeObserver
    ;(globalThis as any).ResizeObserver = class { observe(){} unobserve(){} disconnect(){} }
  })

  it('loads photos and renders date-group sections with tiles', async () => {
    const w = mount(PhotosRoute, globalOpts)
    const media = useMediaStore()
    // mock client uses a 50–200ms latency; wait for the load to settle
    for (let i = 0; i < 40 && !media.loaded; i++) await new Promise(r => setTimeout(r, 20))
    await flushPromises()
    expect(w.findAll('.photo-group').length).toBeGreaterThan(0)
    expect(w.findAll('button.photo').length).toBeGreaterThan(5)
  })

  describe('infinite scroll (H8)', () => {
    let observeCb: ((entries: { isIntersecting: boolean }[]) => void) | null = null
    let originalIO: any

    beforeEach(() => {
      originalIO = (globalThis as any).IntersectionObserver
      ;(globalThis as any).IntersectionObserver = class {
        constructor(cb: (entries: { isIntersecting: boolean }[]) => void) { observeCb = cb }
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    })
    afterEach(() => { (globalThis as any).IntersectionObserver = originalIO; observeCb = null })

    it('calls media.loadMore() when the sentinel intersects and hasMore is true', async () => {
      const w = mount(PhotosRoute, globalOpts)
      const media = useMediaStore()
      for (let i = 0; i < 40 && !media.loaded; i++) await new Promise(r => setTimeout(r, 20))
      await flushPromises()
      media.hasMore = true
      const spy = vi.spyOn(media, 'loadMore').mockResolvedValue()
      observeCb!([{ isIntersecting: true }])
      expect(spy).toHaveBeenCalled()
      w.unmount()
    })

    it('does not call media.loadMore() when hasMore is false', async () => {
      const w = mount(PhotosRoute, globalOpts)
      const media = useMediaStore()
      for (let i = 0; i < 40 && !media.loaded; i++) await new Promise(r => setTimeout(r, 20))
      await flushPromises()
      media.hasMore = false
      const spy = vi.spyOn(media, 'loadMore').mockResolvedValue()
      observeCb!([{ isIntersecting: true }])
      expect(spy).not.toHaveBeenCalled()
      w.unmount()
    })
  })

  it('renders a localized label for the "older" bucket, not the raw key (E6)', async () => {
    const w = mount(PhotosRoute, globalOpts)
    const media = useMediaStore()
    for (let i = 0; i < 40 && !media.loaded; i++) await new Promise(r => setTimeout(r, 20))
    // Force a photo with no taken_at/created_at into the group list, landing in
    // the 'older' bucket (bucketKeyFor returns 'older' for a missing date).
    media.photos = [...media.photos, {
      cell_id: 'no-date', attachment_id: 'att-no-date', realm: 'private', summary: null,
      tags: [], mime_type: 'image/jpeg', size_bytes: null, created_at: null, taken_at: null,
      width: null, height: null, camera_make: null, camera_model: null,
      gps_lat: null, gps_lon: null, place_name: null, thumbnail_uri: null, content_uri: null,
    }]
    await flushPromises()
    expect(w.text()).not.toContain('older') // raw i18n key must not leak into the UI
    expect(w.findAll('.photo-date').some(d => d.text().length > 0 && d.text() !== 'older')).toBe(true)
  })

  async function mountLoaded() {
    i18n.global.locale.value = 'de'
    const w = mount(PhotosRoute, globalOpts)
    const media = useMediaStore()
    for (let i = 0; i < 40 && !media.loaded; i++) await new Promise(r => setTimeout(r, 20))
    await flushPromises()
    return { w, media }
  }

  it('has one heading with the number of photos', async () => {
    const { w, media } = await mountLoaded()
    expect(w.findAll('h1').map((h) => h.text())).toEqual(['Fotos'])
    expect(w.get('[data-test="photo-count"]').text()).toBe(`${media.photos.length} Bilder`)
    media.hasMore = true
    await flushPromises()
    expect(w.get('[data-test="photo-count"]').text()).toBe(`${media.photos.length}+ Bilder`)
  })

  it('packs rows into the width of the unpadded grid element, not of the page', async () => {
    const rect = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      return { width: this.classList.contains('photo-grid') ? 359.6 : 393 } as DOMRect
    })
    const { w } = await mountLoaded()
    rect.mockRestore()
    for (const row of w.findAll('.photo-row')) {
      const slots = row.findAll('.photo-slot').map((s) => parseFloat((s.element as HTMLElement).style.width))
      expect(slots.reduce((a, b) => a + b, 0) + (slots.length - 1) * 4).toBeLessThanOrEqual(359.6)
    }
  })

  it('hides previous on the first photo and next on the last', async () => {
    const { w, media } = await mountLoaded()
    media.openLightbox(0)
    await flushPromises()
    expect(w.find('[data-testid="lb-prev"]').exists()).toBe(false)
    expect(w.find('[data-testid="lb-next"]').exists()).toBe(true)
    media.openLightbox(media.photos.length - 1)
    await flushPromises()
    expect(w.find('[data-testid="lb-prev"]').exists()).toBe(true)
    expect(w.find('[data-testid="lb-next"]').exists()).toBe(false)
    w.unmount()
  })

  describe('lightbox and browser history', () => {
    afterEach(() => vi.restoreAllMocks())

    it('browser back closes it', async () => {
      const push = vi.spyOn(history, 'pushState')
      const { w, media } = await mountLoaded()
      media.openLightbox(1)
      await flushPromises()
      expect(push).toHaveBeenCalledTimes(1)
      media.next() // paging adds no history entries
      await flushPromises()
      expect(push).toHaveBeenCalledTimes(1)
      window.dispatchEvent(new PopStateEvent('popstate'))
      expect(media.lightboxIndex).toBeNull()
      w.unmount()
    })

    it.each(['Escape', 'the close button'])('%s goes back exactly once', async (how) => {
      const back = vi.spyOn(history, 'back').mockImplementation(() => { window.dispatchEvent(new PopStateEvent('popstate')) })
      const { w, media } = await mountLoaded()
      media.openLightbox(0)
      await flushPromises()
      if (how === 'Escape') window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
      else await w.get('[data-testid="lb-close"]').trigger('click')
      await flushPromises()
      expect(media.lightboxIndex).toBeNull()
      expect(back).toHaveBeenCalledTimes(1)
      w.unmount()
    })

    it('leaving the page closes it without going back', async () => {
      const back = vi.spyOn(history, 'back').mockImplementation(() => {})
      const { w, media } = await mountLoaded()
      media.openLightbox(0)
      await flushPromises()
      w.unmount()
      await flushPromises()
      expect(media.lightboxIndex).toBeNull()
      expect(back).not.toHaveBeenCalled()
    })
  })

  it('loads the next page when the lightbox gets near the last loaded photo', async () => {
    const { w, media } = await mountLoaded()
    media.hasMore = true
    const spy = vi.spyOn(media, 'loadMore').mockResolvedValue()
    media.openLightbox(media.photos.length - 1)
    await flushPromises()
    expect(spy).toHaveBeenCalled()
    w.unmount()
  })

  it('shows a loading state first, and a retry after an error', async () => {
    const w = mount(PhotosRoute, globalOpts)
    const media = useMediaStore()
    await w.vm.$nextTick()
    expect(w.find('[data-test="photos-loading"]').exists()).toBe(true)
    for (let i = 0; i < 40 && !media.loaded; i++) await new Promise(r => setTimeout(r, 20))
    media.loaded = false; media.photos = []; media.error = 'boom'
    await flushPromises()
    expect(w.find('[data-test="photos-loading"]').exists()).toBe(false)
    const spy = vi.spyOn(media, 'load').mockResolvedValue()
    await w.get('[data-test="load-retry"]').trigger('click')
    expect(spy).toHaveBeenCalled()
    w.unmount()
  })

  it('shows a hint on how photos get in when the empty state renders', async () => {
    const w = mount(PhotosRoute, globalOpts)
    const media = useMediaStore()
    for (let i = 0; i < 40 && !media.loaded; i++) await new Promise(r => setTimeout(r, 20))
    media.photos = []
    await flushPromises()
    expect(w.find('.state-title').text()).toBe(i18n.global.t('photos.empty'))
    expect(w.find('.state-text').text().length).toBeGreaterThan(0)
  })
})
