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

    test('one sky lies behind rail, panel and stage, and nothing on it moves or blurs', async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 800 })
      await gotoMock(page, theme, '/')
      await expect(page.locator('.stage-results .row').first()).toBeVisible()
      const bg = (selector: string) => page.locator(selector).first().evaluate((el) => {
        const s = getComputedStyle(el)
        return { color: s.backgroundColor, image: s.backgroundImage }
      })
      expect((await bg('.v-application')).image).toContain('radial-gradient')
      for (const clear of ['.app', '.stage', '.topbar', '.stage-results']) {
        expect(await bg(clear), clear).toEqual({ color: 'rgba(0, 0, 0, 0)', image: 'none' })
      }
      for (const glass of ['.rail', '.panel']) expect((await bg(glass)).image, glass).toContain('linear-gradient')
      await expect(page.locator('.sr-skeleton')).toHaveCount(0)
      const busy = await page.evaluate(() => ({
        running: document.getAnimations().filter((a) => !(a instanceof CSSTransition)).length,
        blurred: [...document.querySelectorAll('body *')].filter((el) => getComputedStyle(el).backdropFilter !== 'none').length,
      }))
      expect(busy).toEqual({ running: 0, blurred: 0 })
    })

    test('the combs in the corner follow the hive setting', async ({ page }) => {
      await gotoMock(page, theme, '/settings')
      const combs = page.locator('.hexfield')
      await expect(combs).toBeVisible()
      expect(await combs.evaluate((el) => getComputedStyle(el).backgroundImage)).toContain('data:image/svg+xml')
      await page.evaluate(() => { document.documentElement.dataset.hive = 'subtil' })
      await expect(combs).toBeHidden()
    })

    test('forced colours: the sky and its combs give way to the system colour', async ({ page }) => {
      await page.emulateMedia({ forcedColors: 'active' })
      await gotoMock(page, theme, '/settings')
      await expect(page.locator('h1.page-title')).toBeVisible()
      const sky = await page.locator('.v-application').evaluate((el) => {
        const probe = document.body.appendChild(document.createElement('i'))
        probe.style.backgroundColor = 'Canvas'
        const canvas = getComputedStyle(probe).backgroundColor
        probe.remove()
        const s = getComputedStyle(el)
        return { image: s.backgroundImage, isCanvas: s.backgroundColor === canvas }
      })
      expect(sky).toEqual({ image: 'none', isCanvas: true })
      await expect(page.locator('.hexfield')).toBeHidden()
    })

    test('a segment control with four options scrolls in itself at 320px', async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 700 })
      await gotoMock(page, theme, '/settings')
      const seg = page.locator('.hm-seg').first()
      await expect(seg).toBeVisible()
      const box = await seg.evaluate((el) => {
        el.innerHTML = ['Freigegeben', 'Offen', 'Abgelehnt', 'Alle Dokumente'].map((s) => `<button type="button">${s}</button>`).join('')
        return {
          cut: [...el.children].filter((b) => b.scrollWidth > b.clientWidth).length,
          scrolls: el.scrollWidth > el.clientWidth,
          right: el.getBoundingClientRect().right,
          page: document.documentElement.scrollWidth,
        }
      })
      expect(box).toMatchObject({ cut: 0, scrolls: true, page: 320 })
      expect(box.right).toBeLessThanOrEqual(320)
    })

    test('scans at 320px: every status, both views and every bulk action fit', async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 700 })
      await gotoMock(page, theme, '/scans')
      await page.locator('[data-test="status-pending"]').click()
      await page.locator('.dc-check').first().click()
      await expect(page.locator('[data-test="bulk-approve"]')).toBeVisible()
      const cut = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.seg, .toggle, .tools button, .bulk-actions button')]
        .filter((el) => el.scrollWidth > el.clientWidth || el.getBoundingClientRect().right > innerWidth).map((el) => el.className))
      expect(cut).toEqual([])
    })

    test('search at 320px: heading, sorting and filter are whole with a filter in use', async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 700 })
      await gotoMock(page, theme, '/')
      await page.locator('[data-test="realm-chip"]').first().click()
      await expect(page.locator('.sr-tools .sort-btn')).toBeVisible()
      const cut = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.sr-scroll, .sr-count, .sr-tools button, .row')]
        .filter((el) => el.scrollWidth > el.clientWidth || el.getBoundingClientRect().right > innerWidth).map((el) => el.className))
      expect(cut).toEqual([])
    })

    test('a cell prints in dark text', async ({ page }) => {
      await gotoMock(page, theme, '/?cell=doc-contract-001')
      await expect(page.locator('.cv-realm')).toBeVisible()
      await page.emulateMedia({ media: 'print' })
      const brightest = await page.evaluate(() => Math.max(...['.cv-realm', '.cv-meta', '.cv-lead', '.reader h2', '.reader .title', '.tagchip'].map((s) => {
        const [r, g, b] = getComputedStyle(document.querySelector(s)!).color.match(/\d+/g)!.map(Number)
        return (r * 299 + g * 587 + b * 114) / 1000
      })))
      expect(brightest).toBeLessThan(110)
    })

    test('the reader tabs fade where more of them wait', async ({ page }) => {
      await page.setViewportSize({ width: 393, height: 760 })
      await page.route('**/api/attachments/**', (r) => r.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="3"/>' }))
      await gotoMock(page, theme, '/scans')
      await page.locator('.doccard .dc-body').first().click()
      await expect(page.locator('.dinfo')).toBeVisible()
      await page.evaluate(() => {
        const { $pinia } = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
        $pinia._s.get('cell').current.cell.attachments = ['plan', 'photo', 'sketch', 'scan'].map((name) => (
          { id: `synthetic-${name}`, mime_type: 'image/png', original_filename: `${name}.png`, size_bytes: 1 }))
      })
      const tabs = page.locator('.reader-shell .tabs')
      const state = () => tabs.evaluate((el) => {
        const box = el.getBoundingClientRect(), chosen = el.querySelector('[aria-selected="true"]')!.getBoundingClientRect()
        return { more: el.dataset.more ?? '', mask: getComputedStyle(el).maskImage !== 'none', clear: chosen.left >= box.left && chosen.right <= box.right }
      })
      await expect.poll(state).toEqual({ more: 'end', mask: true, clear: true })
      await page.locator('.reader-shell .v-slide-group__container').evaluate((el) => { el.scrollLeft = 60 })
      await expect.poll(state).toMatchObject({ more: 'start end', mask: true })
      await page.getByRole('tab', { name: 'scan.png' }).click()
      await expect.poll(state).toEqual({ more: 'start', mask: true, clear: true })
    })

    test('the question about a draft keeps both buttons whole at 320px', async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 700 })
      await gotoMock(page, theme, '/')
      await page.locator('[data-test="reader-new"]').first().click()
      await page.locator('[data-test="new-cell-topic"]').fill('synthetic topic')
      await page.locator('[data-test="new-cell-close"]').click()
      const panel = (await page.locator('[data-test="discard-draft"] .ds-panel').boundingBox())!
      for (const button of ['discard-confirm', 'discard-keep']) {
        const box = (await page.locator(`[data-test="${button}"]`).boundingBox())!
        expect(box.x, button).toBeGreaterThanOrEqual(panel.x + 8)
        expect(box.x + box.width, button).toBeLessThanOrEqual(panel.x + panel.width - 8)
      }
    })

    test('an opened cell floats on the sky, with the list out of sight behind it', async ({ page }) => {
      await page.setViewportSize({ width: 1100, height: 800 })
      await gotoMock(page, theme, '/')
      const row = page.locator('.stage-results .row').nth(1)
      await row.click()
      const cell = page.locator('.cell-overlay')
      expect(await cell.evaluate((el) => getComputedStyle(el).backgroundImage)).toContain('linear-gradient')
      await expect(row).toBeHidden()
      await page.keyboard.press('Escape')
      await expect(cell).toHaveCount(0)
      await expect(row).toBeFocused()
    })

    test('forced colours: cell and dialog are opaque', async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.emulateMedia({ forcedColors: 'active' })
      await gotoMock(page, theme, '/?cell=doc-contract-001')
      await page.locator('[data-test="reader-new"]').first().click()
      for (const box of ['.cell-overlay', '.ds-panel']) {
        expect(await page.locator(box).evaluate((el) => getComputedStyle(el).backgroundColor), box).toMatch(/^rgb\(/)
      }
    })

    test('the Queen tabs fade where more of them wait, and never over the chosen or focused one', async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 700 })
      await gotoMock(page, theme, '/queen')
      const tabs = page.getByRole('tablist')
      const state = () => tabs.evaluate((el) => {
        const box = el.getBoundingClientRect(), more = el.dataset.more ?? ''
        const clear = (b: Element | null) => {
          const r = b!.getBoundingClientRect()
          return r.left >= box.left + (more.includes('start') ? 28 : 0) && r.right <= box.right - (more.includes('end') ? 28 : 0)
        }
        return { more, mask: getComputedStyle(el).maskImage !== 'none', clear: clear(el.querySelector('[aria-selected="true"]')) }
      })
      await expect.poll(state).toEqual({ more: 'end', mask: true, clear: true })
      await page.locator('[data-test="tab-proposals"]').focus()
      for (const more of ['start end', 'start end', 'start']) {
        await page.keyboard.press('ArrowRight')
        await expect.poll(state).toEqual({ more, mask: true, clear: true })
      }
      await page.setViewportSize({ width: 820, height: 700 })
      await expect.poll(state).toEqual({ more: '', mask: false, clear: true })
    })

    test('forced colours: the switch shows whether it is on', async ({ page }) => {
      await page.emulateMedia({ forcedColors: 'active' })
      await gotoMock(page, theme, '/settings')
      const track = page.locator('[data-test="mock-switch"] span')
      const colour = () => track.evaluate((el) => getComputedStyle(el).backgroundColor)
      const on = await colour()
      await track.evaluate((el) => el.parentElement!.setAttribute('aria-checked', 'false'))
      expect(await colour()).not.toBe(on)
    })

    test('the combs of the drop zone light up while a file is over the window', async ({ page }) => {
      await gotoMock(page, theme, '/upload')
      const combs = () => page.locator('[data-test="upload-drop"]').evaluate((el) => {
        const s = getComputedStyle(el, '::before')
        return { mask: s.maskImage.includes('data:image/svg+xml'), lit: s.backgroundImage.includes('gradient') }
      })
      await expect.poll(combs).toEqual({ mask: true, lit: false })
      await page.evaluate(() => {
        const files = new DataTransfer()
        files.items.add(new File(['x'], 'synthetic.pdf', { type: 'application/pdf' }))
        window.dispatchEvent(new DragEvent('dragover', { dataTransfer: files, cancelable: true }))
      })
      await expect.poll(combs).toEqual({ mask: true, lit: true })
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
