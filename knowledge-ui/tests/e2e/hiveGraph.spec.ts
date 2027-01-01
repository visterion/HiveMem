import { test, expect, type Page } from '@playwright/test'

// WebGL on the processor: slow, so the tests move the clock of the scene themselves where they can.
test.use({
  viewport: { width: 960, height: 560 },
  launchOptions: { args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] },
})

// A frame can take half a second here, and the page answers only between two of them.
const patient = expect.configure({ timeout: 20_000 })
test.slow()

/** Problems the page reported so far. */
function listen(page: Page): string[] {
  const errors: string[] = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
  return errors
}
const drawn = (page: Page) =>
  expect.poll(() => page.evaluate(() => window.__hive?.stats.calls ?? 0), { timeout: 15_000 }).toBeGreaterThan(0)

async function openStage(page: Page): Promise<string[]> {
  const errors = listen(page)
  await page.addInitScript(() => localStorage.setItem('hivemem_mock', 'true'))
  await page.goto('/graph')
  await drawn(page)
  return errors
}

// A freshly started dev server finds the libraries of both views only now and reloads the page.
test.beforeAll(async ({ browser, baseURL }) => {
  test.setTimeout(90_000) // a hook has its own limit
  await expect(async () => {
    const context = await browser.newContext({ baseURL })
    try {
      const page = await context.newPage()
      await openStage(page)
      await page.locator('[data-test=graph-view]').click()
      await expect(page.locator('[data-testid=force-graph-bridge] canvas')).toBeVisible()
    } finally {
      await context.close()
    }
  }).toPass({ timeout: 60_000 })
})
const step = (page: Page, seconds: number) => page.evaluate(s => window.__hive!.step(s), seconds)
/** The name under the cell in focus. */
const main = (page: Page) => page.locator('.labels .main')

/** A point of the canvas with a cell under it, or with none; nothing else covers it. */
function findPoint(page: Page, cell: boolean) {
  return page.evaluate(wanted => {
    const hive = window.__hive!
    const canvas = document.querySelector('canvas')!
    const box = canvas.getBoundingClientRect()
    for (let y = 30; y < box.height - 30; y += 12) {
      for (let x = 30; x < box.width - 30; x += 12) {
        if (document.elementFromPoint(box.x + x, box.y + y) !== canvas) continue
        if (!!hive.pick(x, y) === wanted) return { x: box.x + x, y: box.y + y }
      }
    }
    throw new Error('No such point')
  }, cell)
}

/** Taps cells until one opens: the hive turns on between looking for a cell and the tap. */
const tapCell = (page: Page) => expect(async () => {
  const cell = await findPoint(page, true)
  await page.mouse.click(cell.x, cell.y)
  await expect(page.locator('.scan')).toBeVisible({ timeout: 3000 })
}).toPass({ timeout: 30_000 })

test('draws the hive within its budget and names the realms', async ({ page }) => {
  const errors = await openStage(page)
  const stats = await page.evaluate(() => {
    window.__hive!.step(1)
    return { ...window.__hive!.stats }
  })
  expect(stats.calls).toBeLessThanOrEqual(25)
  expect(stats.vertices).toBeLessThanOrEqual(400_000)
  await patient(page.locator('.labels .realm').first()).toBeVisible()
  // Something bright is on the picture, not just the night sky.
  const brightest = await page.evaluate(() => {
    const canvas = document.querySelector('canvas')!
    window.__hive!.step(1 / 30)
    const copy = document.createElement('canvas')
    copy.width = copy.height = 200
    const c = copy.getContext('2d')!
    c.drawImage(canvas, 0, 0, 200, 200)
    return Math.max(...c.getImageData(0, 0, 200, 200).data.filter((_, i) => i % 4 === 0))
  })
  expect(brightest).toBeGreaterThan(120)
  expect(errors).toEqual([])
})

test('follows the size of the window without a resize event', async ({ page }) => {
  await page.addInitScript(() => {
    window.addEventListener('resize', e => e.stopImmediatePropagation(), { capture: true })
    window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as typeof ResizeObserver
  })
  await openStage(page)
  const ratio = () => page.evaluate(() => {
    const canvas = document.querySelector('canvas')!
    return { drawn: canvas.width / canvas.height, shown: canvas.clientWidth / canvas.clientHeight, width: canvas.clientWidth }
  })
  const before = await ratio()
  await page.setViewportSize({ width: 1400, height: 620 })
  await patient.poll(async () => (await ratio()).width).toBeGreaterThan(before.width)
  await patient.poll(async () => { const r = await ratio(); return Math.abs(r.drawn - r.shown) }).toBeLessThan(0.02)
})

test('a tap on a cell opens the panel, one on empty space closes it', async ({ page }) => {
  const errors = await openStage(page)
  await tapCell(page)
  await patient(page.getByTestId('scan-panel-close')).toBeVisible()
  await page.evaluate(() => window.__hive!.step(4))
  await patient(page.locator('.labels .main')).toHaveCount(1)
  const empty = await findPoint(page, false)
  await page.mouse.click(empty.x, empty.y)
  await patient(page.getByTestId('scan-panel-close')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('leaving the page in flight stops the drawing and throws nothing', async ({ page }) => {
  const errors = await openStage(page)
  await tapCell(page)
  await patient(page.getByTestId('scan-panel-close')).toBeVisible()
  await page.evaluate(() => {
    const w = window as unknown as { left: typeof window.__hive }
    w.left = window.__hive
  })
  await page.locator('[data-test=nav-settings]').click()
  await patient(page.getByTestId('hive-stage')).toHaveCount(0)
  const draws = () => page.evaluate(() => JSON.stringify((window as unknown as { left: { stats: object } }).left.stats))
  const then = await draws()
  await page.waitForTimeout(500)
  expect(await draws()).toBe(then)
  expect(await page.evaluate(() => window.__hive)).toBeUndefined()
  expect(errors).toEqual([])
})

test('search lights and lists the hits, Enter flies to the first; neighbour, back, Escape', async ({ page }) => {
  const errors = await openStage(page)
  const field = page.locator('[data-test=hive-search]')
  const hits = page.locator('[data-test=hive-hit]')
  await field.fill('invoice')
  await patient(hits.first()).toBeVisible()
  const first = (await hits.first().locator('.title').textContent())!
  await step(page, 2)
  await patient(page.locator('.labels .near').first()).toBeVisible()
  await expect(page.locator('.labels .realm')).toHaveCount(0)

  await field.press('Enter')
  const title = page.locator('.scan h2')
  await patient(title).toHaveText(first)
  await expect(hits).toHaveCount(0)
  await step(page, 4)
  await patient(main(page)).toHaveCount(1)

  const back = page.locator('[data-test=trail-back]')
  await expect(back).toBeDisabled()
  await page.locator('.tunnel').first().click()
  await patient(title).not.toHaveText(first)
  await back.click()
  await patient(title).toHaveText(first)
  await expect(page.locator('[data-test=trail-forward]')).toBeEnabled()

  // Back to the lit hits, and only then to the whole hive.
  await page.keyboard.press('Escape')
  await expect(page.locator('.scan')).toHaveCount(0)
  await patient(hits.first()).toBeVisible()
  await field.press('Escape')
  await expect(hits).toHaveCount(0)
  await expect(field).toHaveValue('')
  await step(page, 1)
  await patient(page.locator('.labels .realm').first()).toBeVisible()

  await field.fill('zzzz')
  await patient(page.getByText('Nichts gefunden')).toBeVisible()
  expect(errors).toEqual([])
})

test('the calm view is remembered', async ({ page }) => {
  await openStage(page)
  await page.locator('[data-test=graph-view]').click()
  await patient(page.getByTestId('force-graph-bridge')).toBeVisible()
  await expect(page.getByTestId('hive-stage')).toHaveCount(0)
  await page.reload()
  await patient(page.getByTestId('force-graph-bridge')).toBeVisible()
  await expect(page.getByTestId('hive-stage')).toHaveCount(0)
  await page.locator('[data-test=graph-view]').click()
  await patient(page.getByTestId('hive-stage')).toBeVisible()
})

test('without WebGL 2 the calm view opens with a note', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('hivemem_mock', 'true')
    const real = HTMLCanvasElement.prototype.getContext as (...a: unknown[]) => unknown
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...a: unknown[]) {
      return a[0] === 'webgl2' ? null : real.apply(this, a)
    } as typeof HTMLCanvasElement.prototype.getContext
  })
  await page.goto('/graph')
  await patient(page.locator('[data-test=graph-no3d]')).toBeVisible()
  await patient(page.getByTestId('force-graph-bridge')).toBeVisible()
  // The choice itself is not touched.
  expect(await page.evaluate(() => localStorage.getItem('hivemem_prefs') ?? '')).not.toContain('2d')
})

test('full screen: the page alone, until the button, Escape or another page', async ({ page }) => {
  await openStage(page)
  const button = page.locator('[data-test=graph-full]')
  const rail = page.locator('.rail')
  await button.click()
  await expect(rail).toBeHidden()
  await expect(page.locator('.topbar')).toBeHidden()
  await expect(button).toHaveAccessibleName('Vollbild verlassen')
  const stage = (await page.getByTestId('hive-stage').boundingBox())!
  expect([stage.x, stage.y, stage.width, stage.height]).toEqual([0, 0, 960, 560])
  await button.click()
  await expect(rail).toBeVisible()

  await button.click()
  await tapCell(page)
  await patient(page.locator('.scan h2')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.scan')).toHaveCount(0)
  await expect(rail).toBeHidden()
  await page.keyboard.press('Escape')
  await expect(rail).toBeVisible()
})

test('a cell outside the selection that is shown from elsewhere is fetched, docked and named', async ({ page }) => {
  // The real client with a server that leaves one invented cell out of its selection.
  const cell = (id: string, title: string) => ({ id, realm: 'garden', signal: null, topic: null, title, importance: 3, degree: 1 })
  const answers: Record<string, unknown> = {
    wake_up: { role: 'admin', identity: 'alice' }, list: [],
    get_cell: { id: 'outside', realm: 'garden', topic: 'tools', summary: null, content: 'Rake', key_points: [], tags: [], attachments: [] },
    traverse: { edges: [] }, entity_overview: { cells: [], facts: [], tunnels: [] },
  }
  await page.route('**/api/config', r => r.fulfill({ json: { authMode: 'legacy' } }))
  await page.route('**/api/gui/graph', r => r.fulfill({ json: {
    realms: [{ name: 'garden', cell_count: 200, shown: 2 }], cells: [cell('a', 'Rose bed'), cell('b', 'Compost')], tunnels: [[0, 1, 'related_to']],
  } }))
  await page.route('**/api/gui/graph/cells?*', r => r.fulfill({ json: { cells: [cell('outside', 'Rake and shovel')] } }))
  await page.route('**/api/tools/call', r => {
    const { id, params } = r.request().postDataJSON()
    return r.fulfill({ json: { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify(answers[params.name] ?? []) }] } } })
  })
  await page.goto('/settings')
  await expect(page.locator('h1')).toBeVisible()
  // What the button "Im Graph zeigen" does.
  await page.evaluate(async () => {
    const { $pinia, $router } = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
    const store = $pinia._s.get('cell')
    await store.load('outside')
    store.preserveOnce = true
    await $router.push('/graph')
  })
  await patient(page.locator('.scan h2')).toHaveText('Rake and shovel')
  await drawn(page)
  await step(page, 4)
  await patient(main(page)).toHaveText('Rake and shovel')
})

/** The stores of the page. */
const PINIA = `document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s`

test('the keyboard keeps its place: hit, heading, neighbour, back at the hit', async ({ page }) => {
  await openStage(page)
  const field = page.locator('[data-test=hive-search]')
  const hits = page.locator('[data-test=hive-hit]')
  const title = page.locator('.scan h2')
  await field.fill('invoice')
  await patient(hits.first()).toBeVisible()
  await hits.nth(1).focus()
  await page.keyboard.press('Enter')
  await patient(title).toBeFocused()
  const first = await title.textContent()
  await page.locator('.tunnel').first().focus()
  await page.keyboard.press('Enter')
  await patient(title).not.toHaveText(first!)
  await patient(title).toBeFocused()
  await page.keyboard.press('Escape')
  await patient(hits.nth(1)).toBeFocused()
  // Without a hit to return to, the field.
  await field.fill('')
  await tapCell(page)
  await patient(title).toBeFocused()
  await page.getByTestId('scan-panel-close').press('Enter')
  await patient(field).toBeFocused()
})

test('3D code that cannot be fetched: retry, then a fresh page', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('hivemem_mock', 'true'))
  await page.route('**/src/graph/hive/scene.ts*', r => r.abort())
  await page.goto('/graph')
  const retry = page.locator('[data-test=load-retry]')
  await patient(page.getByText('Die 3D-Ansicht konnte nicht geladen werden')).toBeVisible()
  await retry.click()
  await patient(retry).toBeVisible()
  await page.unroute('**/src/graph/hive/scene.ts*')
  await Promise.all([page.waitForEvent('load'), retry.click()])
  await drawn(page)
})

test('newer data neither empties the picture nor moves the camera', async ({ page }) => {
  await openStage(page)
  await tapCell(page)
  await patient(page.locator('.scan h2')).toBeVisible()
  await step(page, 5)
  const places = await page.evaluate(async pinia => {
    const hive = window.__hive as any
    hive.setMotion(true) // no turning in between, and no frames but these
    hive.stop()
    hive.step(1)
    const look = () => ({
      camera: hive.view.camera.position.toArray().map((v: number) => Math.round(v * 100)),
      cells: hive.nodes.filter((n: any) => n && n.scale > 0.5).length,
      focus: hive.focusedId, flying: hive.view.flying,
    })
    const before = look()
    const store = (0, eval)(pinia).get('hiveGraph')
    const built = hive.plates
    const last = store.data.cells.at(-1)
    store.data = { ...store.data, cells: [...store.data.cells.slice(0, -1), { ...last, title: 'Renamed' }] }
    await new Promise(r => setTimeout(r, 50))
    const after = look()
    return { before, after, rebuilt: hive.plates !== built }
  }, PINIA)
  expect(places.rebuilt).toBe(true)
  expect(places.after).toEqual(places.before)
  expect(places.before.flying).toBe(false)
})

test('"show in graph" opens the cell, from a search result and from a photo', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('hivemem_mock', 'true'))
  await page.goto('/?q=invoice')
  await page.locator('.stage-results .row').first().click()
  await page.locator('[data-test=cell-details] > summary').click()
  await page.locator('[data-test=show-graph]').click()
  await expect(page).toHaveURL(/\/graph/)
  await patient(page.locator('.scan h2')).toBeVisible()

  await page.goto('/photos')
  await page.locator('button.photo').first().click()
  // The sample photos belong to no cell of the sample data.
  await page.evaluate(async pinia => {
    const stores = (0, eval)(pinia)
    await stores.get('hiveGraph').load()
    stores.get('media').photos[0].cell_id = stores.get('hiveGraph').data.cells[0].id
  }, PINIA)
  await page.getByTestId('lb-graph').click()
  await expect(page).toHaveURL(/\/graph/)
  await patient(page.locator('.scan h2')).toBeVisible()
  await drawn(page)
  await step(page, 4)
  await patient(main(page)).toHaveCount(1)
})

for (const [device, width, height, safe] of [
  ['phone', 393, 760, [59, 0, 34, 0]], ['phone on its side', 852, 393, [0, 59, 21, 59]], ['iPad on its side', 1180, 820, [24, 0, 20, 0]],
] as const) {
  test(`${device}: alone on the screen, everything keeps clear of notch and home bar`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await openStage(page)
    await page.addStyleTag({ content: `.graph-stage.alone { --safe-top:${safe[0]}px !important; --safe-right:${safe[1]}px !important;
      --safe-bottom:${safe[2]}px !important; --safe-left:${safe[3]}px !important; }` })
    await page.locator('[data-test=graph-full]').click()
    const outside = () => page.evaluate(([top, right, bottom, left]) =>
      ['.field', '.dock', '.scan'].filter(selector => {
        const e = document.querySelector(selector)
        if (!e?.checkVisibility()) return false
        const r = e.getBoundingClientRect()
        return r.top < top - 0.5 || r.right > innerWidth - right + 0.5 || r.bottom > innerHeight - bottom + 0.5 || r.left < left - 0.5
      }), safe)
    await patient.poll(outside).toEqual([])
    await tapCell(page)
    await patient(page.locator('.scan h2')).toBeVisible()
    await patient.poll(outside).toEqual([])
    // What the page tells the stage is what the panel really covers.
    await patient.poll(() => page.evaluate(() => {
      const free = document.querySelector('.free')!.getBoundingClientRect()
      const panel = document.querySelector('.scan')!.getBoundingClientRect()
      return Math.round(Math.min(Math.abs(free.right - panel.left), Math.abs(free.bottom - panel.top)))
    })).toBe(0)
  })
}

for (const [width, height] of [[393, 760], [1000, 700]] as const) {
  test(`a toast covers neither the buttons nor "open cell" at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await openStage(page)
    const covers = () => page.evaluate(() => {
      const box = (s: string) => {
        const e = document.querySelector(s)
        return e?.checkVisibility() ? e.getBoundingClientRect() : null
      }
      const toast = box('.v-snackbar__wrapper')
      if (!toast) return 'no toast'
      return ['.dock', '[data-test=scan-panel-open]'].filter(s => {
        const r = box(s)
        return r && r.top < toast.bottom && toast.top < r.bottom && r.left < toast.right && toast.left < r.right
      }).join()
    })
    const say = () => page.evaluate(pinia => (0, eval)(pinia).get('ui').pushToast('info', 'A synthetic message'), PINIA)
    await say()
    await patient.poll(covers).toBe('')
    await tapCell(page)
    await patient(page.locator('.scan h2')).toBeVisible()
    await say()
    await patient.poll(covers).toBe('')
  })
}

test('light theme: the stage is a rounded window, nothing on it blurs, and the focus ring shows on the night', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('hivemem_prefs', JSON.stringify({ theme: 'light' })))
  await openStage(page)
  const look = () => page.evaluate(() => {
    const window_ = getComputedStyle(document.querySelector('.graph-stage')!)
    return {
      rounded: parseFloat(window_.borderTopLeftRadius) > 0,
      blurred: [...document.querySelectorAll('.graph-stage, .graph-stage *')].filter(e => getComputedStyle(e).backdropFilter !== 'none').length,
    }
  })
  expect(await look()).toEqual({ rounded: true, blurred: 0 })
  await page.locator('[data-test=hive-search]').focus()
  await expect(page.locator('.field')).toHaveCSS('outline-color', 'rgb(255, 158, 13)')
  await page.locator('[data-test=graph-full]').click()
  await patient.poll(look).toEqual({ rounded: false, blurred: 0 })
})

test('a long realm name leaves the key of the links in view on a small phone on its side', async ({ page }) => {
  await page.setViewportSize({ width: 568, height: 320 })
  await openStage(page)
  await page.evaluate(pinia => {
    const store = (0, eval)(pinia).get('hiveGraph')
    const [first, ...rest] = store.data.realms
    store.data = { ...store.data, realms: [{ ...first, name: 'an-invented-realm-with-a-name-that-does-not-want-to-end' }, ...rest] }
  }, PINIA)
  await page.locator('[data-test=graph-legend]').click()
  const legend = (await page.locator('.legend').boundingBox())!
  const key = (await page.locator('.legend ul').nth(1).boundingBox())!
  expect(key.x + key.width).toBeLessThanOrEqual(legend.x + legend.width)
  expect((await page.locator('.field').boundingBox())!.width).toBeLessThanOrEqual(240)
})

for (const [screen, width, height] of [['desktop', 1280, 720], ['phone', 393, 760]] as const) {
  test(`${screen}: the cell stands in the middle of the part that the panel leaves`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await openStage(page)
    const inTheMiddle = () => page.evaluate(() => {
      const hive = window.__hive!
      hive.step(6)
      const stage = document.querySelector('canvas')!.getBoundingClientRect()
      const panel = document.querySelector('.scan')!.getBoundingClientRect()
      const beside = panel.top - stage.top < 100
      const free = { x: beside ? panel.left - stage.left : stage.width, y: beside ? stage.height : panel.top - stage.top }
      const label = document.querySelector('.labels .main')!.getBoundingClientRect()
      const { $pinia } = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
      return {
        beside, hit: hive.pick(free.x / 2, free.y / 2) === $pinia._s.get('cell').currentId,
        off: Math.round(Math.abs(label.x + label.width / 2 - stage.left - free.x / 2) / 15),
        labelInside: label.bottom <= stage.top + free.y && label.right <= stage.left + free.x + 1,
      }
    })
    const good = { beside: screen === 'desktop', hit: true, off: 0, labelInside: true }
    await tapCell(page)
    await patient(page.locator('.scan .tunnel').first()).toBeVisible()
    await patient.poll(inTheMiddle).toEqual(good)
    // The panel is open already when the next cell comes: the picture is not shifted once more.
    const title = await page.locator('.scan h2').textContent()
    await page.locator('.scan .tunnel').first().click()
    await patient(page.locator('.scan h2')).not.toHaveText(title!)
    await patient.poll(inTheMiddle).toEqual(good)
  })
}

for (const [device, width, height] of [['iPhone', 393, 760], ['small phone', 320, 568], ['phone on its side', 852, 393],
  ['iPad', 820, 1180], ['iPad on its side', 1180, 820]] as const) {
  test.describe(device, () => {
    test.use({ viewport: { width, height }, hasTouch: true, isMobile: true })

    test('nothing overlaps or leaves the screen, and everything can be tapped', async ({ page }) => {
      await openStage(page)
      // A running canvas clipped to round corners costs Safari an extra pass per frame.
      await expect(page.locator('.graph-stage')).toHaveCSS('border-radius', '0px')
      const problems = () => page.evaluate(() => {
        const out: string[] = []
        const shown = (selector: string) => [...document.querySelectorAll(selector)].filter(e => e.checkVisibility())
          .map(e => ({ selector, box: e.getBoundingClientRect() }))
        const parts = ['.field', '.hits li:first-child', '.message.on', '.dock', '.legend', '.scan', '.rail', '.topbar'].flatMap(shown)
        parts.forEach((a, i) => {
          const { left, right, top, bottom } = a.box
          if (left < -1 || top < -1 || right > innerWidth + 1 || bottom > innerHeight + 1) out.push(`${a.selector} leaves the screen`)
          for (const b of parts.slice(i + 1)) {
            if (left < b.box.right - 1 && b.box.left < right - 1 && top < b.box.bottom - 1 && b.box.top < bottom - 1) out.push(`${a.selector} on ${b.selector}`)
          }
        })
        for (const b of ['.dock button', '.hits button', '.scan button', '[role=search] button'].flatMap(shown)) {
          if (b.box.width < 43.5 || b.box.height < 43.5) out.push(`${b.selector} is ${b.box.width}x${b.box.height}`)
        }
        const text = document.querySelector('.scan .body')
        if (text && text.scrollWidth > text.clientWidth) out.push('panel scrolls sideways')
        if (document.documentElement.scrollWidth > innerWidth) out.push('page scrolls sideways')
        return out
      })
      const check = (what: string) => patient.poll(problems, { message: what }).toEqual([])
      await check('overview')
      const legend = page.locator('[data-test=graph-legend]')
      await legend.click()
      await expect(page.locator('.legend')).toBeVisible()
      await check('legend')
      await page.locator('[data-test=hive-search]').fill('a')
      await patient(page.locator('[data-test=hive-hit]').first()).toBeVisible()
      await expect(page.locator('.legend')).toHaveCount(0)
      await check('hits')
      await page.locator('[data-test=hive-hit]').first().click()
      await patient(page.locator('.scan h2')).toBeVisible()
      await check('cell')
    })
  })
}
