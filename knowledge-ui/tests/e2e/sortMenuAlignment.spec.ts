import { test, expect } from '@playwright/test'

// Regression: the popup used to grow out of its container and off the screen.
for (const [width, height] of [[390, 844], [960, 800], [1280, 800]]) {
  test(`sort popup stays inside the stage at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await page.addInitScript(() => localStorage.setItem('hivemem_mock', 'true'))
    await page.goto('/')
    await page.locator('[data-test="search-field"]').fill('a')
    await page.locator('.stage-results .sort-btn').click()
    const box = (await page.locator('.sort-pop').boundingBox())!
    const stage = (await page.locator('.stage').boundingBox())!
    expect(box.x).toBeGreaterThanOrEqual(stage.x)
    expect(box.x + box.width).toBeLessThanOrEqual(stage.x + stage.width)
  })
}
