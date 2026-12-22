import { test, expect, type Page } from '@playwright/test'

/** Controls of the bulk bar and the toast that something else covers. */
const covered = (page: Page) => page.evaluate(() => [...document.querySelectorAll('.bulkbar :is(button, input), .v-snackbar button')]
  .filter((el) => {
    const r = el.getBoundingClientRect()
    return !el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
  }).map(el => el.textContent?.trim() || el.className))

for (const [name, viewport] of Object.entries({ desktop: { width: 1440, height: 900 }, phone: { width: 393, height: 700 } })) {
  test.describe(name, () => {
    test.use({ viewport })

    test('a toast leaves every button of the bulk bar free', async ({ page }) => {
      await page.addInitScript(() => localStorage.setItem('hivemem_mock', 'true'))
      await page.goto('/scans')
      await page.locator('[data-test="status-pending"]').click()
      await page.locator('.dc-check').first().click()
      await page.locator('[data-test="bulk-tag"]').click()
      await page.locator('.bulk-input').fill('synthetic')
      await page.keyboard.press('Enter')
      await expect(page.locator('[data-test="toast-close"]')).toBeVisible()
      await expect.poll(() => covered(page)).toEqual([])
      await page.locator('[data-test="bulk-approve"]').click()
      await expect.poll(() => covered(page)).toEqual([])
      await page.locator('[data-test="bulk-cancel"]').click()
      await page.locator('[data-test="bulk-tag"]').click()
      await expect.poll(() => covered(page)).toEqual([])
      await expect(page.locator('[data-test="toast-close"]')).toBeVisible()
    })
  })
}
