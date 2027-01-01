import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import EmlTab from '../../src/components/readers/EmlTab.vue'
import { hasRemoteImages, MAIL_COLORS, mailDocument } from '../../src/components/readers/mailDocument'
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

describe('pictures from the web in a mail', () => {
  const REMOTE = mail('text/html', '<p>Hi</p><img src="https://img.example.com/a.png">')
  beforeEach(() => {
    setActivePinia(createPinia())
    i18n.global.locale.value = 'de'
  })
  afterEach(() => vi.unstubAllGlobals())
  const policy = (srcdoc: string) => srcdoc.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)![1]

  it('are blocked until the button is pressed, which stores nothing', async () => {
    const stored = JSON.stringify({ ...localStorage })
    const w = await open(REMOTE)
    const srcdoc = () => w.get('iframe').attributes('srcdoc')!
    expect(policy(srcdoc())).toContain("default-src 'none'")
    expect(policy(srcdoc())).not.toMatch(/https?:/)
    expect(srcdoc().indexOf('Content-Security-Policy')).toBeLessThan(srcdoc().indexOf('<body>'))
    expect(w.get('[data-test="eml-blocked"]').text()).toContain('blockiert')
    await w.get('button[data-test="eml-load-images"]').trigger('click')
    expect(policy(srcdoc())).toContain('img-src data: https: http:;')
    expect(policy(srcdoc())).toContain("default-src 'none'")
    expect(w.find('[data-test="eml-blocked"]').exists()).toBe(false)
    expect(JSON.stringify({ ...localStorage })).toBe(stored)
  })

  it('are blocked again in the next mail', async () => {
    const w = await open(REMOTE)
    await w.get('[data-test="eml-load-images"]').trigger('click')
    vi.stubGlobal('fetch', vi.fn(async () => new Response(REMOTE)))
    await w.setProps({ url: '/api/attachments/b/content' })
    await vi.waitFor(() => expect(w.find('[data-test="eml-load-images"]').exists()).toBe(true))
    expect(policy(w.get('iframe').attributes('srcdoc')!)).not.toMatch(/https?:/)
  })

  it.each([
    '<img src="https://img.example.com/a.png">', '<IMG SRC=" HTTP://img.example.com/a.png">', '<img src="//img.example.com/a.png">',
    '<img src="x.png" srcset="data:image/png;base64,AAAA 1x, https://img.example.com/a.png 2x">',
    '<base href="https://img.example.com/"><img src="a.png">',
    '<table background="https://img.example.com/a.png"></table>', '<video poster="https://img.example.com/a.png"></video>',
    '<div style="background:url(https://img.example.com/a.png)"></div>', '<style>p{background:url("//img.example.com/a.png")}</style>',
    '<svg><image href="https://img.example.com/a.png"/></svg>',
  ])('offers to load %s', (html) => expect(hasRemoteImages(html)).toBe(true))

  it.each([
    '', '<p>https://img.example.com/a.png</p>', '<a href="https://example.com/">x</a>', '<img src="cid:a@example.com">',
    '<img src="data:image/png;base64,AAAA">', '<style>@import url(https://css.example.com/a.css);</style>',
    '<style>@font-face{font-family:x;src:url(https://font.example.com/a.woff2)}</style>',
    '<link rel="stylesheet" href="https://css.example.com/a.css">',
  ])('offers nothing for %s', (html) => expect(hasRemoteImages(html)).toBe(false))

  it('a picture sent along is shown from the mail itself', async () => {
    const w = await open([
      'From: alice@example.com', 'Subject: Synthetic', 'MIME-Version: 1.0', 'Content-Type: multipart/related; boundary=b', '',
      '--b', 'Content-Type: text/html', '', '<img src="cid:logo%40example.com"><img src="cid:unknown">',
      '--b', 'Content-Type: image/png', 'Content-ID: <logo@example.com>', 'Content-Transfer-Encoding: base64', '', 'iVBORw0KGgo=', '--b--',
    ].join('\r\n'))
    expect(w.get('iframe').attributes('srcdoc')).toContain('<img src="data:image/png;base64,iVBORw0KGgo="><img src="cid:unknown">')
    expect(w.find('[data-test="eml-blocked"]').exists()).toBe(false)
  })

  it('<link> has no effect, because the policy does not cover preconnect', () => {
    const doc = mailDocument({ html: '<LINK rel=preconnect href=https://img.example.com><link\nrel=x>' }, 'dark', true)
    expect(doc).not.toMatch(/<link/i)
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
