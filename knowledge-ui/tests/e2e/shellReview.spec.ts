import { test, expect, type Page } from '@playwright/test'

const mock = (page: Page) => page.addInitScript(() => localStorage.setItem('hivemem_mock', 'true'))

/** Real client against a stubbed backend with invented data, for answers the mock cannot give. */
async function stubBackend(page: Page, stream: () => { status: number; json?: unknown }) {
  await page.route('**/api/config', r => r.fulfill({ json: { authMode: 'legacy' } }))
  await page.route('**/api/gui/stream', r => r.fulfill(stream()))
  await page.route('**/api/tools/call', r => {
    const { id, params } = r.request().postDataJSON()
    const answers: Record<string, unknown> = {
      wake_up: { role: 'admin', identity: 'alice' },
      list: [{ value: 'garden', label: 'garden', cell_count: 1 }],
    }
    return r.fulfill({ json: { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify(answers[params.name] ?? []) }] } } })
  })
}

test('hive: a stream that fails at once shows the error, and the app stays usable', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', e => errors.push(e.message))
  await stubBackend(page, () => ({ status: 503 }))
  await page.goto('/hive')
  await expect(page.locator('[data-test="load-retry"]')).toBeVisible()
  await page.locator('[data-test="nav-settings"]').click()
  await expect(page.locator('h1')).toBeVisible()
  expect(errors).toEqual([])
})

test('time machine: a date can be typed key by key', async ({ page }) => {
  await mock(page)
  await page.goto('/timemachine')
  const field = page.locator('[data-test="tm-date"]')
  const max = (await field.getAttribute('max'))!
  const year = String(Number(max.slice(0, 4)) - 1)
  // The mock streams its cells oldest first, so the range reaches back at once.
  await expect(async () => {
    expect((await field.getAttribute('min'))! < `${year}-06-15`).toBe(true)
  }).toPass()
  await field.focus()
  await page.keyboard.type(`0615${year}`, { delay: 60 }) // en-US field order: month, day, year
  await expect(field).toHaveValue(`${year}-06-15`)
  await expect(page.locator('h1')).toContainText(year)
  await field.blur()
  await expect(field).toHaveValue(`${year}-06-15`)
})

test('graph: Enter on the close button only closes the panel', async ({ page }) => {
  await mock(page)
  await page.goto('/graph')
  await page.waitForFunction(() => {
    const pinia = (document.querySelector('#app') as any)?.__vue_app__?.config.globalProperties.$pinia
    return pinia?._s.get('hiveGraph')?.data?.cells.length > 0
  })
  await page.evaluate(() => {
    const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties.$pinia._s
    return stores.get('cell').load(stores.get('hiveGraph').data.cells[0].id)
  })
  await page.locator('[data-testid="scan-panel-close"]').focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('.scan')).toHaveCount(0)
  await page.waitForTimeout(300)
  await expect(page.locator('.v-overlay--active')).toHaveCount(0)
})

test.describe('More sheet and the history', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('back closes the sheet, every other way out leaves no extra step', async ({ page }) => {
    await mock(page)
    await page.goto('/')
    await page.locator('[data-test="nav-scans"]').click()
    await expect(page).toHaveURL(/scans/)
    const more = page.locator('[data-test="nav-more"]')
    const sheet = page.locator('[data-test="nav-more-sheet"]')

    await more.click()
    await expect(sheet).toBeVisible()
    await page.goBack()
    await expect(sheet).toHaveCount(0)
    await expect(page).toHaveURL(/scans/)

    await more.click()
    await page.keyboard.press('Escape')
    await expect(sheet).toHaveCount(0)
    await page.waitForTimeout(200)
    await expect(page).toHaveURL(/scans/)

    await more.click()
    await page.locator('[data-test="more-settings"]').click()
    await expect(page).toHaveURL(/settings/)
    await page.goBack()
    await expect(page).toHaveURL(/scans/)
    await page.goBack()
    await expect(page).not.toHaveURL(/scans/)
  })
})
