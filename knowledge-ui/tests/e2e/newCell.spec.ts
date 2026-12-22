import { test, expect, type Page } from '@playwright/test'

async function gotoMock(page: Page, path: string) {
  await page.addInitScript(() => localStorage.setItem('hivemem_mock', 'true'))
  await page.goto(path)
  await page.waitForTimeout(700)
}

test.describe('new cell (SP4)', () => {
  test.use({ viewport: { width: 1280, height: 800 } })

  test('create a cell from the start page', async ({ page }) => {
    await gotoMock(page, '/')

    await page.locator('[data-test="reader-new"]').first().click()
    await expect(page.locator('[data-test="new-cell-dialog"]')).toBeVisible()

    // realms are suggested from `list`, but none is preselected
    const realm = page.locator('[data-test="new-cell-realm"]')
    await expect(realm).toHaveValue('')
    await expect(page.locator('[data-test="new-cell-dialog"] datalist option[value="engineering"]')).toHaveCount(1)
    await realm.fill('engineering')
    await page.locator('[data-test="new-cell-signal"]').selectOption('facts')
    await page.locator('[data-test="new-cell-topic"]').fill('my new topic')

    const cm = page.locator('[data-test="cell-editor-cm"] .cm-content')
    await cm.click()
    await page.keyboard.type('NEW_CELL_CONTENT_99')

    const save = page.locator('[data-test="cell-editor-save"]')
    await expect(save).toBeEnabled()
    await save.click()

    // dialog closes and the new cell is shown in the reader with our topic, content and realm
    await expect(page.locator('[data-test="new-cell-dialog"]')).toHaveCount(0)
    await expect(page.locator('.reader')).toBeVisible()
    await expect(page.locator('.reader .title')).toHaveText('my new topic')
    await expect(page.locator('.reader [data-test="cell-text"]')).toContainText('NEW_CELL_CONTENT_99')
    await expect(page.locator('[data-test="detail-realm"]')).toContainText('engineering')
  })

  test('signal defaults to none and create is blocked until content is typed', async ({ page }) => {
    await gotoMock(page, '/')
    await page.locator('[data-test="reader-new"]').first().click()
    await expect(page.locator('[data-test="new-cell-signal"]')).toHaveValue('')
    // no content yet → CellEditor save disabled
    await expect(page.locator('[data-test="cell-editor-save"]')).toBeDisabled()
  })

  test('a cell without a realm is not created', async ({ page }) => {
    await gotoMock(page, '/')
    await page.locator('[data-test="reader-new"]').first().click()
    await page.locator('[data-test="cell-editor-cm"] .cm-content').click()
    await page.keyboard.type('text without a realm')
    await page.locator('[data-test="cell-editor-save"]').click()
    await expect(page.locator('[data-test="new-cell-realm-error"]')).toBeVisible()
    await expect(page.locator('[data-test="new-cell-realm"]')).toBeFocused()
    await expect(page.locator('[data-test="new-cell-dialog"]')).toBeVisible()
  })

  test('a draft survives Escape, backdrop and browser back until it is discarded', async ({ page }) => {
    await gotoMock(page, '/settings')
    await page.locator('.rail a, .rail button').first().click()
    await page.locator('[data-test="reader-new"]').first().click()
    const cm = page.locator('[data-test="cell-editor-cm"] .cm-content')
    await cm.click()
    await page.keyboard.type('KEEP_ME_7')
    const question = page.locator('[data-test="discard-draft"]')

    await page.keyboard.press('Escape')
    await expect(question).toBeVisible()
    await expect(page.locator('[data-test="discard-keep"]')).toBeFocused()
    await page.keyboard.press('Escape') // closes only the question
    await expect(question).toHaveCount(0)
    await expect(cm).toBeFocused()

    await page.mouse.click(5, 5)
    await expect(question).toBeVisible()
    await page.locator('[data-test="discard-keep"]').click()

    await page.goBack()
    await expect(question).toBeVisible()
    await page.locator('[data-test="discard-keep"]').click()
    await expect(page).toHaveURL(/\/$/)
    await expect(cm).toContainText('KEEP_ME_7')

    await page.goBack()
    await page.locator('[data-test="discard-confirm"]').click()
    await expect(page).toHaveURL(/\/settings$/)
    await expect(page.locator('[data-test="new-cell-dialog"]')).toHaveCount(0)
  })

  test.describe('on a phone', () => {
    test.use({ viewport: { width: 393, height: 660 }, hasTouch: true, isMobile: true })
    test('the dialog fills the screen and the actions stay inside it with a long text', async ({ page }) => {
      await gotoMock(page, '/')
      await page.locator('[data-test="reader-new"]').first().click()
      await page.locator('[data-test="cell-editor-cm"] .cm-content').click()
      await page.keyboard.insertText('line\n'.repeat(60))
      const panel = (await page.locator('[data-test="new-cell-dialog"] [role="dialog"]').boundingBox())!
      expect(panel).toMatchObject({ x: 0, y: 0, width: 393, height: 660 })
      for (const id of ['cell-editor-cancel', 'cell-editor-save']) {
        const b = (await page.locator(`[data-test="${id}"]`).boundingBox())!
        expect(b.x).toBeGreaterThanOrEqual(0)
        expect(b.x + b.width).toBeLessThanOrEqual(393)
        expect(b.y + b.height).toBeLessThanOrEqual(660)
        expect(b.height).toBeGreaterThanOrEqual(44)
      }
    })
  })

  // Playwright has no on-screen keyboard: report the smaller visible area as iOS does.
  async function openKeyboard(page: Page, height: number) {
    await page.evaluate((h) => {
      const vv = window.visualViewport!
      Object.defineProperty(vv, 'height', { value: h, configurable: true })
      vv.dispatchEvent(new Event('resize'))
    }, height)
  }
  /** Bottom edge of the action row, and whether editor text shows below it. */
  function barState(page: Page) {
    return page.evaluate(() => {
      const bar = document.querySelector('.ce-bar')!.getBoundingClientRect()
      const save = document.querySelector('[data-test="cell-editor-save"]')!.getBoundingClientRect()
      const limit = window.visualViewport!.height
      const below = []
      for (let y = Math.ceil(save.bottom) + 1; y < limit - 1; y += 2) {
        if (document.elementFromPoint(bar.left + 24, y)?.closest('.ce-cm')) below.push(y)
      }
      return { saveBottom: save.bottom, limit, below }
    })
  }

  for (const mode of ['new', 'edit'] as const) {
    test.describe(`action bar on a phone (${mode})`, () => {
      test.use({ viewport: { width: 393, height: 660 }, hasTouch: true, isMobile: true })
      test('stays above the keyboard and hides the text below it', async ({ page }) => {
        await gotoMock(page, mode === 'new' ? '/' : '/?cell=doc-contract-001')
        if (mode === 'new') await page.locator('[data-test="reader-new"]').first().click()
        else await page.locator('[data-test="reader-edit"]').dispatchEvent('click') // the inspector covers it on phones
        await page.locator('.cm-content').focus()
        await page.keyboard.insertText('line\n'.repeat(60))
        // Somewhere in the middle, so text continues below the bar.
        await page.evaluate(() => {
          const s = document.querySelector('.ds-body, .reader')!
          s.scrollTop = 400
        })
        for (const height of [660, 320]) {
          await openKeyboard(page, height)
          await expect(async () => {
            const s = await barState(page)
            expect(s.saveBottom).toBeLessThanOrEqual(s.limit)
            expect(s.saveBottom).toBeGreaterThan(s.limit - 40)
            expect(s.below).toEqual([])
          }).toPass({ timeout: 3000 })
        }
        // Typing brings the caret back into view, above the bar.
        await page.keyboard.type('x')
        await expect(async () => {
          const [caret, bar] = await page.evaluate(() => [
            document.querySelector('.cm-cursor')!.getBoundingClientRect().bottom,
            document.querySelector('.ce-bar')!.getBoundingClientRect().top,
          ])
          expect(caret).toBeLessThanOrEqual(bar)
        }).toPass({ timeout: 3000 })
      })
    })
  }
})
