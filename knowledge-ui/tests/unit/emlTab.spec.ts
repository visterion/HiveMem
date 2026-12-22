import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import EmlTab from '../../src/components/readers/EmlTab.vue'
import { MAIL_COLORS } from '../../src/components/readers/mailDocument'
import { contrastRatio } from '../../src/composables/contrast'
import { i18n } from '../../src/i18n'
import { usePrefsStore } from '../../src/stores/prefs'

const mail = (type: string, body: string) => [
  'From: Alice <alice@example.com>', 'To: bob@example.com', 'Subject: Synthetic',
  'Date: Mon, 01 Jun 2026 10:00:00 +0000', `Content-Type: ${type}; charset=utf-8`, '', body,
].join('\r\n')

async function open(raw: string) {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(raw)))
  const w = mount(EmlTab, { props: { url: '/api/attachments/a/content' }, global: { plugins: [i18n] } })
  await flushPromises()
  await vi.waitFor(() => expect(w.find('iframe').exists()).toBe(true))
  return w
}

describe('EmlTab', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    i18n.global.locale.value = 'de'
  })
  afterEach(() => vi.unstubAllGlobals())

  it('keeps the mail in a sandbox without scripts or same-origin access', async () => {
    const w = await open(mail('text/html', '<p>Hi</p><script>alert(1)</script>'))
    const frame = w.get('iframe')
    expect(frame.attributes('sandbox')).toBe('allow-popups allow-popups-to-escape-sandbox')
    expect(frame.attributes('referrerpolicy')).toBe('no-referrer')
    expect(w.find('script').exists()).toBe(false)
  })

  it.each(['text/html', 'text/plain'])('forbids the referrer before anything else in a %s mail', async (type) => {
    const w = await open(mail(type, 'x'))
    // WebKit ignores the iframe's referrerpolicy for requests from inside a srcdoc document.
    expect(w.get('iframe').attributes('srcdoc')).toMatch(/^<!doctype html><html><head><meta name="referrer" content="no-referrer">/)
  })

  it('escapes a plain text mail', async () => {
    const w = await open(mail('text/plain', '<img src=x onerror=alert(1)>'))
    expect(w.get('iframe').attributes('srcdoc')).toContain('&lt;img src=x onerror=alert(1)&gt;')
  })

  it('gives a plain text mail the colours of the theme and follows a theme change', async () => {
    const w = await open(mail('text/plain', 'Hello'))
    const srcdoc = () => w.get('iframe').attributes('srcdoc')!
    expect(srcdoc()).toContain(`color:${MAIL_COLORS.dark.text}`)
    usePrefsStore().theme = 'light'
    await w.vm.$nextTick()
    expect(srcdoc()).toContain(`color:${MAIL_COLORS.light.text}`)
  })

  it('puts an HTML mail on light paper in both themes, because senders assume it', async () => {
    const w = await open(mail('text/html', '<p style="color:#000">Hello</p>'))
    expect(usePrefsStore().theme).toBe('dark')
    expect(w.get('iframe').attributes('srcdoc')).toContain(`background:${MAIL_COLORS.light.background}`)
  })

  it('shows an error text when the mail cannot be loaded', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 500 })))
    const w = mount(EmlTab, { props: { url: '/x' }, global: { plugins: [i18n] } })
    await flushPromises()
    expect(w.get('[role="alert"]').text()).toContain('E-Mail konnte nicht gelesen werden')
  })
})

describe('MAIL_COLORS', () => {
  const css = readFileSync(resolve(__dirname, '../../src/styles/tokens.css'), 'utf8')
  const blocks = { dark: css.slice(css.indexOf(':root {')), light: css.slice(css.indexOf(':root[data-theme="light"] {')) }

  it.each(['dark', 'light'] as const)('repeats the %s tokens, which the iframe cannot see', (theme) => {
    const token = (name: string) => blocks[theme].match(new RegExp(`${name}:\\s*(#\\w+)`))![1]
    const c = MAIL_COLORS[theme]
    expect(c).toEqual({ text: token('--text-0'), quote: token('--text-1'), link: token('--cyber-text'), background: token('--bg-2') })
    for (const color of [c.text, c.quote, c.link]) expect(contrastRatio(color, c.background)).toBeGreaterThanOrEqual(4.5)
  })
})
