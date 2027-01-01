import { test, expect, type Page } from '@playwright/test'

async function gotoMock(page: Page, theme: 'dark' | 'light', path: string) {
  await page.addInitScript((theme) => {
    localStorage.setItem('hivemem_mock', 'true')
    localStorage.setItem('hivemem_prefs', JSON.stringify({ theme, density: 'regular', hive: 'spürbar' }))
  }, theme)
  await page.goto(path)
}

const textFill = (el: Element) => getComputedStyle(el).getPropertyValue('-webkit-text-fill-color')

for (const theme of ['dark', 'light'] as const) {
  test.describe(`${theme} theme`, () => {
    test('the page title is clipped to the title gradient and not cut off', async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 800 })
      await gotoMock(page, theme, '/settings')
      const title = page.locator('h1.page-title')
      await expect(title).toBeVisible()
      const style = await title.evaluate((el) => {
        const s = getComputedStyle(el)
        return { clip: s.backgroundClip, image: s.backgroundImage, over: el.scrollWidth - el.clientWidth }
      })
      expect(style.clip).toBe('text')
      expect(style.image).toContain('linear-gradient')
      expect(style.over).toBeLessThanOrEqual(1)

      // The crumb beside a page title is not a second title.
      expect(await page.locator('.crumbs b').evaluate((el) => getComputedStyle(el).backgroundImage)).toBe('none')

      await page.emulateMedia({ forcedColors: 'active' })
      expect(await title.evaluate(textFill)).not.toBe('rgba(0, 0, 0, 0)')
    })

    // Browsers drop backgrounds in print, and a transparent fill would leave nothing.
    test('gradient titles keep a text fill in print', async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 800 })
      await gotoMock(page, theme, '/settings')
      await page.emulateMedia({ media: 'print' })
      await expect(page.locator('h1.page-title')).toBeVisible()
      expect(await page.locator('h1.page-title').evaluate(textFill)).not.toBe('rgba(0, 0, 0, 0)')

      await page.setViewportSize({ width: 390, height: 844 })
      expect(await page.locator('.crumbs b').evaluate(textFill)).not.toBe('rgba(0, 0, 0, 0)')
    })

    test('a primary button has solid honey under its gradient', async ({ page }) => {
      await gotoMock(page, theme, '/upload')
      const button = page.locator('[data-test="upload-choose"]')
      await expect(button).toBeVisible()
      const colours = await button.evaluate((el) => {
        const probe = document.body.appendChild(document.createElement('i'))
        probe.style.color = 'var(--honey)'
        const honey = getComputedStyle(probe).color
        probe.remove()
        return { honey, background: getComputedStyle(el).backgroundColor }
      })
      expect(colours.honey).toMatch(/^rgb\(/) // opaque
      expect(colours.background).toBe(colours.honey)
    })

    test('a long cell title wraps on a phone', async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 })
      await gotoMock(page, theme, '/')
      await page.locator('[data-test="reader-new"]').first().click()
      await page.locator('[data-test="new-cell-realm"]').fill('engineering')
      await page.locator('[data-test="new-cell-topic"]').fill(
        'A quite long synthetic title gauging ägypten jelly pyjamas with-one-unbroken-' + 'g'.repeat(60))
      await page.locator('[data-test="cell-editor-cm"] .cm-content').click()
      await page.keyboard.type('synthetic content')
      await page.locator('[data-test="cell-editor-save"]').click()

      const title = page.locator('.reader h1.title')
      await expect(title).toContainText('synthetic title')
      const box = await title.evaluate((el) => ({
        image: getComputedStyle(el).backgroundImage,
        over: el.scrollWidth - el.clientWidth,
        lines: el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight),
        page: document.documentElement.scrollWidth,
      }))
      expect(box.image).toContain('linear-gradient')
      expect(box.over).toBeLessThanOrEqual(1)
      expect(box.lines).toBeGreaterThan(2)
      expect(box.page).toBeLessThanOrEqual(390)
    })
  })
}
