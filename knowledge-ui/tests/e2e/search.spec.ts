import { test, expect, type Page } from '@playwright/test'

async function gotoMock(page: Page, path = '/') {
  await page.addInitScript(() => localStorage.setItem('hivemem_mock', 'true'))
  await page.goto(path)
  await expect(page.locator('.stage-results .row').first()).toBeVisible()
}
const field = (page: Page) => page.locator('[data-test="search-field"]')
const rows = (page: Page) => page.locator('.stage-results .row')

test.describe('search on a phone', () => {
  test.use({ viewport: { width: 393, height: 760 }, hasTouch: true, isMobile: true })

  test('start page lists the newest cells below a field that does not zoom', async ({ page }) => {
    await gotoMock(page)
    await expect(page.getByRole('heading', { name: 'Zuletzt hinzugefügt' })).toBeVisible()
    const box = (await field(page).boundingBox())!
    expect(box.y + box.height).toBeLessThan(200)
    expect(await field(page).evaluate(el => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16)
  })

  test('hit → document → back to the cell → back to the list', async ({ page }) => {
    await gotoMock(page)
    await field(page).fill('hosting')
    await expect(page.getByRole('heading', { name: 'Treffer' })).toBeVisible()
    await rows(page).first().tap()

    // The cell itself is on top, not its metadata.
    await expect(page.locator('.reader .title')).toBeVisible()
    await expect(page.locator('.inspector')).toHaveCount(0)
    await expect(page).toHaveURL(/\?cell=doc-invoice-001/)
    const onTop = await page.evaluate(() => !!document.elementFromPoint(innerWidth / 2, innerHeight / 2)?.closest('.cell-overlay'))
    expect(onTop).toBe(true)

    await page.locator('[data-test="open-document"]').tap()
    await expect(page.locator('.reader-shell')).toBeVisible()
    await page.keyboard.press('Escape') // closes only the document
    await expect(page.locator('.reader-shell')).toBeHidden()
    await expect(page.locator('.reader .title')).toBeVisible()
    await page.locator('[data-test="open-document"]').tap()
    await expect(page.locator('.reader-shell')).toBeVisible()
    await page.goBack()
    await expect(page.locator('.reader-shell')).toBeHidden()
    await expect(page.locator('.reader .title')).toBeVisible()

    await page.goBack()
    await expect(page.locator('.cell-overlay')).toHaveCount(0)
    await expect(page).toHaveURL(/\/$/)
    await expect(field(page)).toHaveValue('hosting')
    await expect(rows(page).first()).toBeVisible()
  })

  test('the back button leaves no extra step in the history', async ({ page }) => {
    await gotoMock(page, '/settings').catch(() => {})
    await page.goto('/')
    await rows(page).first().tap()
    await page.locator('[data-test="reader-close"]').tap()
    await expect(page.locator('.cell-overlay')).toHaveCount(0)
    await expect(page).toHaveURL(/\/$/)
    await page.goBack()
    await expect(page).toHaveURL(/\/settings$/)
  })

  test('browser back asks before a draft is lost', async ({ page }) => {
    await gotoMock(page)
    await rows(page).first().tap()
    await page.locator('[data-test="reader-edit"]').tap()
    const cm = page.locator('[data-test="cell-editor-cm"] .cm-content')
    await cm.tap()
    await page.keyboard.type('KEEP_ME_9 ')
    await page.goBack()
    await page.locator('[data-test="discard-keep"]').tap()
    await expect(cm).toContainText('KEEP_ME_9')
    await expect(page).toHaveURL(/\?cell=/)
    await page.goBack()
    await page.locator('[data-test="discard-confirm"]').tap()
    await expect(page.locator('.cell-overlay')).toHaveCount(0)
  })

  test('filters: choose in the drawer, see the hits, take the filter away', async ({ page }) => {
    await gotoMock(page)
    await page.locator('[data-test="stage-filter"]').tap()
    await expect(page.locator('.panel.open')).toBeVisible()
    await page.locator('.panel .facet-row', { hasText: 'finance' }).tap()
    await expect(page.locator('[data-test="panel-show"]')).toHaveText(/^\d+ Treffer anzeigen$/)
    await page.locator('[data-test="panel-show"]').tap()
    await expect(page.locator('.panel.open')).toHaveCount(0)
    await expect(page.locator('.row-realm').first()).toHaveText('finance')
    await page.locator('[data-test="filter-chip"]').tap()
    await expect(page.getByRole('heading', { name: 'Zuletzt hinzugefügt' })).toBeVisible()
  })

  test('controls of list and cell are at least 44px', async ({ page }) => {
    await gotoMock(page)
    const small = () => page.evaluate(() => [...document.querySelectorAll('.stage-body :is(button, input, summary)')]
      .map(e => [e.className, e.getBoundingClientRect()] as const)
      .filter(([, r]) => r.width > 0 && (r.width < 43.5 || r.height < 43.5)).map(([c, r]) => `${c} ${r.width}x${r.height}`))
    expect(await small()).toEqual([])
    await rows(page).first().tap()
    await expect(page.locator('[data-test="cell-tag-remove"]').first()).toBeVisible()
    expect(await small()).toEqual([])
  })
})

for (const [width, columns] of [[960, false], [1024, false], [1180, false], [1280, true], [1440, true]] as const) {
  test(`opened cell at ${width}px has room inside the stage`, async ({ page }) => {
    await page.setViewportSize({ width, height: 820 })
    await gotoMock(page)
    await rows(page).nth(1).click()
    const cell = (await page.locator('.cell-overlay').boundingBox())!
    const rail = (await page.locator('.rail').boundingBox())!
    const list = (await page.locator('.stage-results').boundingBox())!
    expect(cell.x).toBeGreaterThanOrEqual(rail.x + rail.width - 1)
    expect(cell.x + cell.width).toBeLessThanOrEqual(width + 1)
    expect(cell.width).toBeGreaterThan(480)
    // List and details stand beside the cell, or the cell has the stage and holds the details.
    expect(list.x + list.width <= cell.x + 1).toBe(columns)
    await expect(page.locator('.inspector')).toHaveCount(columns ? 1 : 0)
    await expect(page.locator('[data-test="cell-details"]')).toHaveCount(columns ? 0 : 1)
  })
}

test('desktop keyboard: Ctrl+K, arrows between hits, Escape', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await gotoMock(page)
  await page.keyboard.press('Control+k')
  await expect(field(page)).toBeFocused()
  await rows(page).first().click()
  await expect(page.locator('.cv-step')).toContainText('1 von')
  await page.keyboard.press('ArrowRight')
  await expect(page.locator('.cv-step')).toContainText('2 von')
  await expect(rows(page).nth(1)).toHaveClass(/\bsel\b/)
  await page.keyboard.press('Escape')
  await expect(page.locator('.cell-overlay')).toHaveCount(0)
  await expect(rows(page).nth(1)).toBeFocused()
})

test('a remote image in a cell is a link and is never requested', async ({ page }) => {
  const remote: string[] = []
  page.on('request', r => { if (/example\.(com|net)/i.test(r.url())) remote.push(r.url()) })
  await gotoMock(page)
  await page.locator('[data-test="reader-new"]').click()
  await page.locator('[data-test="new-cell-realm"]').fill('engineering')
  await page.locator('[data-test="cell-editor-cm"] .cm-content').click()
  await page.keyboard.insertText([
    '![Pixel](https://img.example.com/p.png)', '![](//img.example.com/q.png)', '![x](HTTP:\\\\img.example.net/r.png)',
    '![y](https:/&#9;/img.example.net/s.png)', '<img src="https://img.example.com/t.png">',
    '![own](data:image/gif;base64,R0lGODlhAQABAAAAACwAAAAAAQABAAA=)',
  ].join('\n\n'))
  await page.locator('[data-test="cell-editor-save"]').click()
  const text = page.locator('[data-test="cell-text"] .md')
  await expect(text.getByRole('link', { name: 'Pixel (img.example.com)' })).toHaveAttribute('rel', 'noopener noreferrer')
  await expect(text.locator('img')).toHaveCount(1) // the embedded one
  await page.waitForTimeout(500)
  expect(remote).toEqual([])
})
