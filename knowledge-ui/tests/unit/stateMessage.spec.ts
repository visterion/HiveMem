import { beforeEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import LoadError from '../../src/components/shell/LoadError.vue'
import StateMessage from '../../src/components/shell/StateMessage.vue'
import { i18n } from '../../src/i18n'

describe('StateMessage', () => {
  beforeEach(() => { i18n.global.locale.value = 'en' })

  it('draws honeycombs with a lit one beside a title, hidden from assistive technology', () => {
    const w = mount(StateMessage, { props: { title: 'Nothing here' } })
    expect(w.find('.combs').attributes('aria-hidden')).toBe('true')
    expect(w.findAll('.hm-comb')).toHaveLength(7)
    expect(w.findAll('.hm-comb.lit')).toHaveLength(1)
  })

  it('puts the icon into the lit comb', () => {
    const w = mount(StateMessage, { props: { title: 'No photos', icon: 'photos' } })
    expect(w.findAll('.hm-comb svg')).toHaveLength(1)
    expect(w.find('.hm-comb.lit svg').exists()).toBe(true)
  })

  it('is words only while something loads', () => {
    expect(mount(StateMessage, { props: { text: 'Loading' } }).find('.combs').exists()).toBe(false)
  })

  it('a failed load has no lit comb', () => {
    const w = mount(LoadError, { global: { plugins: [i18n] } })
    expect(w.findAll('.hm-comb')).toHaveLength(7)
    expect(w.find('.hm-comb.lit').exists()).toBe(false)
  })
})
