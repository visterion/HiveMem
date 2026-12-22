import { test, expect, type Page } from '@playwright/test'

// Touch device wide enough for the desktop layout (iPad landscape): (pointer:coarse) applies.
test.use({ viewport: { width: 1180, height: 820 }, hasTouch: true, isMobile: true })

const TAP = 44

async function gotoMock(page: Page, path: string) {
  await page.addInitScript(() => localStorage.setItem('hivemem_mock', 'true'))
  await page.goto(path)
  await page.waitForTimeout(1200) // mock load + view mount
}

async function openScanList(page: Page) {
  await gotoMock(page, '/scans')
  await page.locator('.toggle-btn').nth(1).tap()
  await expect(page.locator('.dtbl-row').first()).toBeVisible()
}

/** Problems with the hit area of every visible control that draws smaller than it taps:
 *  .tap-dense enlarges a small control invisibly, .dc-check is a real 44px button around a small ring. */
function hitAreaProblems(page: Page): Promise<{ checked: number; problems: string[] }> {
  return page.evaluate((tap) => {
    const problems: string[] = []
    let checked = 0
    for (const el of document.querySelectorAll('.tap-dense, .dc-check')) {
      const r = el.getBoundingClientRect()
      if (!r.width || r.bottom > innerHeight - tap || r.top < 0) continue
      checked++
      const after = getComputedStyle(el, '::after')
      const [w, h] = [parseFloat(after.width), parseFloat(after.height)]
      if (w > Math.max(r.width, tap) + 0.5 || h > Math.max(r.height, tap) + 0.5) {
        problems.push(`${el.className}: ${w}x${h} is larger than ${Math.max(r.width, tap)}x${Math.max(r.height, tap)}`)
      }
      // The area is centred on the control and nothing clips or covers it.
      const [cx, cy] = [r.x + r.width / 2, r.y + r.height / 2]
      const reach = tap / 2 - 1
      for (const [dx, dy] of [[0, 0], [reach, 0], [-reach, 0], [0, reach], [0, -reach]]) {
        if (!el.contains(document.elementFromPoint(cx + dx, cy + dy))) problems.push(`${el.className}: no hit at ${dx},${dy}`)
      }
    }
    return { checked, problems }
  }, TAP)
}

test('scan list: tapping a title opens the document and selects nothing', async ({ page }) => {
  await openScanList(page)
  const title = (await page.locator('.dtbl-title').first().boundingBox())!
  await page.touchscreen.tap(title.x + title.width / 2, title.y + title.height / 2)
  await expect(page.locator('.reader-shell')).toBeVisible()
  await expect(page.locator('.dtbl-row.sel')).toHaveCount(0)
})

test('scan list: a tap beside the check ring selects its own row', async ({ page }) => {
  await openScanList(page)
  const check = (await page.locator('.dtbl-row .dc-check').nth(1).boundingBox())!
  await page.touchscreen.tap(check.x + check.width / 2, check.y + 3)
  await expect(page.locator('.dtbl-row').nth(1)).toHaveClass(/\bsel\b/)
  await expect(page.locator('.dtbl-row.sel')).toHaveCount(1)
})

for (const view of ['scan grid', 'scan list', 'settings'] as const) {
  test(`${view}: hit areas of small controls are 44px, centred and unobstructed`, async ({ page }) => {
    if (view === 'scan list') await openScanList(page)
    else await gotoMock(page, view === 'settings' ? '/settings' : '/scans')
    const { checked, problems } = await hitAreaProblems(page)
    expect(checked).toBeGreaterThan(0)
    expect(problems).toEqual([])
  })
}

for (const width of [393, 1180]) {
  test(`scan view toggle has two whole 44px buttons at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 820 })
    await gotoMock(page, '/scans')
    const group = (await page.locator('.toggle').last().boundingBox())!
    for (const button of await page.locator('.toggle-btn').all()) {
      const box = (await button.boundingBox())!
      expect(box.width).toBeGreaterThanOrEqual(TAP)
      expect(box.height).toBeGreaterThanOrEqual(TAP)
      expect(box.x + box.width).toBeLessThanOrEqual(group.x + group.width + 0.5)
      expect(box.x + box.width).toBeLessThanOrEqual(width)
    }
  })
}
