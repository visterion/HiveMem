import { test, expect, type Page } from '@playwright/test'

const PHOTO = '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="teal"/></svg>'

async function open(page: Page, path: string, theme: 'dark' | 'light', image: 'ok' | 'fail' | 'pending') {
  await page.addInitScript((t) => {
    localStorage.setItem('hivemem_mock', 'true')
    localStorage.setItem('hivemem_locale', 'de')
    localStorage.setItem('hivemem_prefs', JSON.stringify({ theme: t }))
  }, theme)
  await page.route('**/api/attachments/**', async (route) => {
    if (image === 'pending' && route.request().url().endsWith('/content')) return // never answered
    await (image === 'fail' ? route.fulfill({ status: 404 }) : route.fulfill({ contentType: 'image/svg+xml', body: PHOTO }))
  })
  await page.goto(path)
}

for (const [name, width, height] of [['phone', 393, 659], ['tablet', 820, 1180], ['desktop', 1280, 800]] as const) {
  test(`photo rows end inside the page on a ${name}`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await open(page, '/photos', 'dark', 'ok')
    await expect(page.locator('.photo-slot').first()).toBeVisible()
    await expect(async () => {
      const [right, limit] = await page.evaluate(() => [
        Math.max(...[...document.querySelectorAll('.photo-slot')].map((e) => e.getBoundingClientRect().right)),
        document.querySelector('.photo-grid')!.getBoundingClientRect().right,
      ])
      expect(right).toBeLessThanOrEqual(limit + 0.5)
    }).toPass({ timeout: 10_000 })
  })
}

for (const image of ['ok', 'fail', 'pending'] as const) {
  test(`the lightbox keeps its photo area on a phone (image: ${image})`, async ({ page }) => {
    await page.setViewportSize({ width: 393, height: 659 })
    await open(page, '/photos', 'light', image)
    await page.locator('button.photo').first().click()
    const area = (await page.locator('.lb-img').boundingBox())!
    expect(area.height).toBeGreaterThan(350)
    await expect(page.getByTestId('lb-loading')).toHaveCount(image === 'pending' ? 1 : 0)
    await expect(page.getByTestId('lb-failed')).toHaveCount(image === 'fail' ? 1 : 0)
    const nav = (await page.getByTestId('lb-next').boundingBox())!
    expect(nav.y + nav.height).toBeLessThanOrEqual(area.y + area.height)
  })
}

test('document text is dark on light in the light theme and never scrolls sideways', async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 659 })
  await open(page, '/scans', 'light', 'fail')
  await page.locator('.doccard .dc-body').first().click()
  await expect(page.locator('.dinfo')).toBeVisible()
  await page.locator('[data-test="di-text-toggle"]').click()
  const text = page.locator('.di-plain').first()
  await expect(text).toHaveCSS('color', 'rgb(33, 29, 22)') // --text-0
  await expect(page.locator('.v-tab').first()).toHaveCSS('text-transform', 'none')
  const [scroll, client] = await page.locator('.reader-body').evaluate((e) => [e.scrollWidth, e.clientWidth])
  expect(scroll).toBeLessThanOrEqual(client)
})
