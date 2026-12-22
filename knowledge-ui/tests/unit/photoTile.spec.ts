import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import { i18n } from '../../src/i18n'
import PhotoTile from '../../src/components/media/PhotoTile.vue'

const item = {
  cell_id: 'media-ph1', attachment_id: 'att-ph1', realm: 'private', summary: 'Foto 1',
  tags: [], mime_type: 'image/jpeg', size_bytes: 100, created_at: null, taken_at: null,
  width: 4032, height: 3024, camera_make: null, camera_model: null,
  gps_lat: null, gps_lon: null, place_name: null,
  thumbnail_uri: null, content_uri: null,
}

function mountTile(overrides = {}) {
  i18n.global.locale.value = 'de'
  return mount(PhotoTile, { props: { item: { ...item, ...overrides } }, global: { plugins: [i18n] } })
}

describe('PhotoTile', () => {
  it('renders an img pointing at the attachment thumbnail endpoint', () => {
    const w = mountTile()
    const img = w.find('img')
    expect(img.exists()).toBe(true)
    expect(img.attributes('src')).toBe('/api/attachments/att-ph1/thumbnail')
  })

  it('shows a placeholder icon instead of a broken image after a load error', async () => {
    const w = mountTile()
    expect(w.find('[data-test="photo-failed"]').exists()).toBe(false)
    await w.find('img').trigger('error')
    expect(w.find('img').exists()).toBe(false)
    expect(w.find('[data-test="photo-failed"]').exists()).toBe(true)
  })

  it('has a name for screen readers', () => {
    expect(mountTile().get('button').attributes('aria-label')).toBe('Foto 1')
    expect(mountTile({ summary: null }).get('button').attributes('aria-label')).toBe('Foto')
  })

  it('emits open on click', async () => {
    const w = mountTile()
    await w.find('button.photo').trigger('click')
    expect(w.emitted('open')).toBeTruthy()
  })
})
