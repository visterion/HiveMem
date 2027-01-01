import { expect, test, type Page } from '@playwright/test'

/** Everything the page asks another host for. The requests are answered here, none leaves the machine. */
async function watchForeign(page: Page): Promise<string[]> {
  const asked: string[] = []
  await page.route((url) => /^https?:$/.test(url.protocol) && url.hostname !== 'localhost', async (route) => {
    asked.push(route.request().url())
    const body = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"><rect width="40" height="30" fill="teal"/></svg>'
    await route.fulfill({ contentType: 'image/svg+xml', headers: { 'access-control-allow-origin': '*' }, body })
  })
  return asked
}

async function start(page: Page, locale = 'de') {
  await page.addInitScript((l) => {
    localStorage.setItem('hivemem_mock', 'true')
    localStorage.setItem('hivemem_locale', l)
  }, locale)
}

test('no page of the app asks another host for anything, and the fonts are there', async ({ page }) => {
  const asked = await watchForeign(page)
  await start(page)
  for (const path of ['/', '/graph', '/hive', '/scans', '/photos', '/realms', '/queen', '/upload', '/settings', '/error/4xx.html', '/error/5xx.html']) {
    await page.goto(path)
    await page.waitForTimeout(600)
  }
  await page.goto('/settings')
  const missing = await page.evaluate(async () => {
    const text = 'Zelle Łódź'
    const fonts = ['500', '600', '700'].map((w) => `${w} 20px Figtree`)
      .concat(['400', '500', '600', '700'].map((w) => `${w} 20px "IBM Plex Sans"`), ['400', '500'].map((w) => `${w} 20px "IBM Plex Mono"`))
    const loaded = await Promise.all(fonts.map(async (f) => (await document.fonts.load(f, text)).length))
    return fonts.filter((_, i) => loaded[i] !== 2) // latin and latin-ext
  })
  expect(missing).toEqual([])
  expect(asked).toEqual([])
})

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
const H = 'https://mail.example.net'
const HTML = `<html><head><meta http-equiv="refresh" content="0;url=${H}/refresh"><link rel="stylesheet" href="${H}/link.css">
<link rel="preconnect" href="${H}"><link rel="prefetch" href="${H}/prefetch"><link rel="preload" as="image" href="${H}/preload.png"><link rel="icon" href="${H}/icon.png">
<style>@import url(${H}/import.css); @font-face{font-family:f;src:url(${H}/font.woff2)} h2{font-family:f;background:url(${H}/css.png)}</style></head>
<body><table background="${H}/table.png"><tr><td>x</td></tr></table><h2>Hi</h2><img class="remote" src="${H}/open.png?u=1"><img srcset="${H}/set.png 1x"><img src="//mail.example.net/rel.png">
<img class="cid" src="cid:logo@example.com"><img class="data" src="data:image/png;base64,${PNG}">
<div style="background-image:url(${H}/style.png);height:9px"></div><video autoplay src="${H}/v.mp4" poster="${H}/poster.png"></video><audio autoplay src="${H}/a.mp3"></audio>
<iframe src="${H}/frame"></iframe><object data="${H}/object"></object><embed src="${H}/embed"><svg><image href="${H}/svg.png" width="9" height="9"/></svg>
<script>fetch("${H}/script")</script><a href="${H}/page">Link</a></body></html>`
const MAIL = ['From: Alice <alice@example.com>', 'To: bob@example.com', 'Subject: Synthetic', 'MIME-Version: 1.0',
  'Content-Type: multipart/related; boundary=b', '', '--b', 'Content-Type: text/html; charset=utf-8', '', HTML,
  '--b', 'Content-Type: image/png', 'Content-ID: <logo@example.com>', 'Content-Transfer-Encoding: base64', '', PNG, '--b--'].join('\r\n')

test('a mail asks nobody for anything until its images are loaded by keyboard', async ({ page, context }) => {
  const asked = await watchForeign(page)
  await start(page, 'en')
  await page.route('**/api/attachments/**', (route) => route.fulfill({ contentType: 'message/rfc822', body: MAIL }))
  // The sample data has no mail: one of its documents becomes one.
  await page.route('**/src/data/mock.ts*', async (route) => {
    const response = await route.fetch()
    const code = await response.text()
    const attachment = /(id: ?["']att-doc-invoice-001["'],\s*mime_type: ?["'])application\/pdf/
    expect(code).toMatch(attachment)
    await route.fulfill({ response, body: code.replace(attachment, '$1message/rfc822') })
  })
  await page.goto('/scans?doc=doc-invoice-001')
  await page.getByRole('tab', { name: 'Email' }).click()
  const width = (selector: string) => page.frameLocator('.body-frame').locator(selector)
    .evaluate((i) => (i as HTMLImageElement).naturalWidth)
  await expect(page.frameLocator('.body-frame').getByRole('heading', { name: 'Hi' })).toBeVisible()
  await expect.poll(() => width('.cid')).toBe(1)
  expect(await width('.data')).toBe(1)
  expect(await width('.remote')).toBe(0)
  await page.waitForTimeout(1000)
  expect(asked).toEqual([])

  const button = page.getByRole('button', { name: 'Load images' })
  await button.focus()
  await page.keyboard.press('Enter')
  await expect.poll(() => width('.remote')).toBeGreaterThan(0)
  await expect(button).toHaveCount(0)
  expect(await width('.cid')).toBe(1)
  await page.waitForTimeout(1000)
  const paths = [...new Set(asked.map((u) => new URL(u).pathname))].sort()
  // Pictures only: no style sheets, fonts, media, frames or scripts.
  expect(paths).toEqual(['/css.png', '/open.png', '/poster.png', '/rel.png', '/set.png', '/style.png', '/svg.png', '/table.png'])

  await context.route(`${H}/page`, (route) => route.fulfill({ contentType: 'text/html', body: '<h1>Linked page</h1><script>document.title = "ran"</script>' }))
  const [popup] = await Promise.all([page.waitForEvent('popup'), page.frameLocator('.body-frame').getByRole('link', { name: 'Link' }).click()])
  await expect(popup).toHaveTitle('ran') // the policy of the mail does not follow into the new tab
})
