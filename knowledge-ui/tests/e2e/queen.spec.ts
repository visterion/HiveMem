import { test, expect, type Page } from '@playwright/test'

// Invented rows: 45 link proposals, half of them between two cells of the same name.
async function openQueen(page: Page) {
  await page.addInitScript(() => localStorage.setItem('hivemem_mock', 'true'))
  await page.goto('/queen')
  await expect(page.locator('.prop-card').first()).toBeVisible({ timeout: 15_000 })
  await page.evaluate(() => {
    const app = (document.querySelector('#app') as any).__vue_app__
    app.config.globalProperties.$pinia.state.value.queen.pending = Array.from({ length: 45 }, (_, i) => ({
      type: 'tunnel', id: `e2e-${i}`,
      title: `garden/tomatoes-${i} -[builds_on]-> garden/${i % 2 ? `compost-${i}` : `tomatoes-${i}`}`,
      description: 'Both notes describe the same raised bed.', realm: 'garden', signal: null,
      from_cell: 'aaaaaaaa-0000-0000-0000-000000000001', to_cell: 'bbbbbbbb-0000-0000-0000-000000000002',
      created_by: 'queen', created_at: '2026-06-02T03:00:13Z',
    }))
  })
  await expect(page.locator('.prop-card')).toHaveCount(20)
}

for (const width of [320, 390, 820, 1280]) {
  test(`queen at ${width}px: confirm never overlaps the spot of the accept-all button`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    await openQueen(page)
    const arm = (await page.locator('[data-test="accept-all"]').boundingBox())!
    // The left edge is the critical one: Cancel is the shorter word.
    await page.mouse.dblclick(arm.x + 3, arm.y + arm.height / 2)
    await expect(page.locator('[data-test="accept-all"]')).toBeVisible()
    await expect(page.locator('.prop-card')).toHaveCount(20)

    await page.locator('[data-test="accept-all"]').click()
    const confirm = (await page.locator('[data-test="accept-all-confirm"]').boundingBox())!
    const apart = confirm.x + confirm.width <= arm.x || confirm.x >= arm.x + arm.width
      || confirm.y + confirm.height <= arm.y || confirm.y >= arm.y + arm.height
    expect(apart, JSON.stringify({ arm, confirm })).toBe(true)
    expect(confirm.x).toBeGreaterThanOrEqual(0)
    const overflow = await page.locator('.page').evaluate(e => e.scrollWidth - e.clientWidth)
    expect(overflow).toBeLessThanOrEqual(0)
  })
}
