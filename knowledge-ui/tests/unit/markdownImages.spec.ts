import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import MarkdownTab from '../../src/components/readers/MarkdownTab.vue'

// Cell text can come from a mail or a web page. Fetching its images would tell the sender that,
// when and from where the cell was opened.
const render = (content: string) => mount(MarkdownTab, { props: { content } })

describe('images in markdown', () => {
  it.each([
    ['https', 'https://img.example.com/a.png'],
    ['http', 'http://img.example.com/a.png'],
    ['uppercase scheme', 'HTTPS://IMG.EXAMPLE.COM/a.png'],
    ['protocol-relative', '//img.example.com/a.png'],
    ['backslashes', '\\\\\\\\img.example.com/a.png'],
    ['slash and backslash', '/\\\\img.example.com/a.png'],
    ['tab inside', 'https:/&#9;/img.example.com/a.png'],
    ['newline inside', 'ht&#10;tps://img.example.com/a.png'],
    ['raw control character', '\u0001https://img.example.com/a.png'],
    ['encoded control character', '%01https://img.example.com/a.png'],
    ['other port', `${location.protocol}//${location.hostname}:81/a.png`],
    ['user info', `https://${location.host || 'localhost'}@img.example.com/a.png`],
    ['an own address that redirects', '/oauth/authorize?redirect_uri=https://img.example.com/a.png'],
    ['any other own endpoint', '/api/config'],
    ['a relative file', 'bild.png'],
    ['dot segments', '/api/attachments/x/../../oauth/authorize'],
    ['encoded dot segments', '/api/attachments/x/%2e%2e/%2E%2e/oauth/content'],
    ['encoded slashes', '/api/attachments/x%2F..%2F..%2Foauth/content'],
    ['more after the attachment path', '/api/attachments/x/content/../../../logout'],
    ['credentials', `${location.protocol}//user:pw@${location.host}/api/attachments/x/content`],
    ['ftp', 'ftp://img.example.com/a.png'],
    ['javascript', 'javascript:alert(1)'],
    ['JavaScript with tab', 'Java&#9;Script:alert(1)'],
    ['svg data', 'data:image/svg+xml,<svg/>'],
    ['html data', 'data:text/html,x'],
  ])('%s is never an image', (_name, src) => {
    for (const text of [`![Alt](${src})`, `![Alt](<${src}> "t")`, `![Alt][r]\n\n[r]: ${src}`]) {
      const w = render(text)
      expect(w.find('img').exists(), text).toBe(false)
      for (const a of w.findAll('a')) expect(a.attributes('href')).toMatch(/^https?:\/\//i)
    }
  })

  it('a remote image becomes a link that names the host and gives nothing away', () => {
    const a = render('![Logo & <b>](https://img.example.com/a.png?u=1&v=2)').get('a')
    expect(a.text()).toBe('Logo & <b> (img.example.com)')
    expect(a.element.children).toHaveLength(0)
    expect(a.attributes()).toMatchObject({ href: 'https://img.example.com/a.png?u=1&v=2', target: '_blank', rel: 'noopener noreferrer' })
    expect(render('![](https://img.example.com/a.png)').get('a').text()).toBe('img.example.com')
  })

  it('a remote image inside a link stays text, links do not nest', () => {
    const w = render('[![Logo](https://img.example.com/a.png)](https://example.org/)')
    expect(w.findAll('a').map(a => a.attributes('href'))).toEqual(['https://example.org/'])
    expect(w.text()).toBe('Logo (img.example.com)')
  })

  it('attachments and embedded raster images are shown', () => {
    for (const src of ['/api/attachments/1/content', `${location.origin}/api/attachments/0b1c-2d/thumbnail`, 'data:image/png;base64,iVBORw0KGgo=', `blob:${location.origin}/x`]) {
      expect(render(`![Alt](${src})`).get('img').attributes('alt')).toBe('Alt')
    }
  })

  it('raw HTML stays text', () => {
    const w = render('<img src="https://img.example.com/a.png"> text <picture><source srcset="//img.example.com/b"></picture>')
    expect(w.find('img, source').exists()).toBe(false)
    expect(w.text()).toContain('<img')
  })

  it('math cannot load an image either', () => {
    const w = render('$\\includegraphics{https://img.example.com/a.png}$')
    expect(w.find('img').exists()).toBe(false)
  })
})
