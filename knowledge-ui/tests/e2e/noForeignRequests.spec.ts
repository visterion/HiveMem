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
