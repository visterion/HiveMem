import { test, expect, type Page } from '@playwright/test'

// What the 3D hive may cost, measured with a large made-up world. The limits come from tests
// on a phone and a tablet: see the performance rules of the scene.
test.use({
  viewport: { width: 640, height: 400 },
  launchOptions: { args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] },
})
test.slow()

/** The parts of the scene that the page has no business with. */
interface Inside {
  renderer: { info: { memory: { geometries: number; textures: number }; programs: unknown[] | null } }
  picture: { draw: (...a: unknown[]) => void }
  quality: { scale: number; samples: number; frame: () => boolean }
  bees: { body: { visible: boolean } }
  frame: (now: number) => void
}

async function openWorld(page: Page) {
  await page.route('**/hive-world.html', r => r.fulfill({
    contentType: 'text/html',
    body: '<!doctype html><style>body{margin:0}canvas{display:block;width:100vw;height:100vh}</style><canvas></canvas>',
  }))
  await page.goto('/hive-world.html')
  await page.evaluate(async path => { (await import(path)).openWorld() }, '/tests/e2e/fixtures/hiveWorld.ts')
}

// A freshly started dev server may find the libraries only now and answer with 504 until it has
// prepared them; the browser remembers that answer, so every try gets a new one.
test.beforeAll(async ({ browser, baseURL }) => {
  test.setTimeout(90_000)
  await expect(async () => {
    const context = await browser.newContext({ baseURL })
    try {
      await openWorld(await context.newPage())
    } finally {
      await context.close()
    }
  }).toPass({ timeout: 60_000 })
})

test('1,172 cells: the overview and a cell with guests stay within the budget', async ({ page }) => {
  await openWorld(page)
  const result = await page.evaluate(() => {
    const { hive, data, focusWithGuests } = window.hiveWorld!
    hive.step(1)
    const overview = { ...hive.stats }
    const programs = () => (hive as unknown as Inside).renderer.info.programs!.length
    const before = programs()
    focusWithGuests()
    hive.step(5)
    return {
      amounts: [data.realms.length, data.cells.length, data.tunnels.length],
      overview, cell: { ...hive.stats }, newPrograms: programs() - before,
      names: window.hiveWorld!.labels.map(l => l.text),
    }
  })
  expect(result.amounts).toEqual([17, 1172, 1040])
  expect(result.overview.calls).toBeLessThanOrEqual(25)
  expect(result.overview.vertices).toBeLessThanOrEqual(400_000)
  expect(result.cell.calls).toBeLessThanOrEqual(25)
  expect(result.names).toContain('Outside 6')
  // The shaders of guests were made ready with the data: no pause when the first one flies in.
  expect(result.newPrograms).toBe(0)
})

test('zoomed far out from a cell, the other realms stay', async ({ page }) => {
  await openWorld(page)
  const visible = await page.evaluate(() => {
    const { hive, focusWithGuests } = window.hiveWorld!
    focusWithGuests()
    hive.step(4)
    for (let i = 0; i < 8; i++) hive.zoom(0.6)
    hive.step(5)
    const { nodes } = hive as unknown as { nodes: ({ scale: number } | null)[] }
    return nodes.filter(n => n && n.scale > 0.5).length
  })
  expect(visible).toBeGreaterThan(1120)
})

test('a step in quality never shows an empty frame, and fewer samples leave the canvas alone', async ({ page }) => {
  await openWorld(page)
  const log = await page.evaluate(() => {
    const { hive } = window.hiveWorld!
    const inside = hive as unknown as Inside
    hive.step(0.1)
    let order: string[] = []
    const { picture } = inside
    const draw = picture.draw.bind(picture)
    // Writing the width clears a canvas, even with the same value.
    const width = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'width')!
    Object.defineProperty(document.querySelector('canvas')!, 'width', {
      get() { return width.get!.call(this) },
      set(v) { order.push('size'); width.set!.call(this, v) },
    })
    picture.draw = (...a) => { order.push('draw'); draw(...a) }
    const frame = (step: () => void) => {
      inside.quality.frame = () => { step(); return true }
      order = []
      hive.start() // wakes it; the frame itself is called by hand
      hive.stop()
      inside.frame(performance.now() + 1000)
      hive.stop()
      return order
    }
    return [
      frame(() => { inside.quality.samples = 2 }),
      frame(() => { inside.quality.scale = 0.5 }),
    ]
  })
  expect(log).toEqual([['draw'], ['size', 'draw']])
})

test('reduced motion: no bees, and two frames are the same picture', async ({ page }) => {
  await openWorld(page)
  const result = await page.evaluate(() => {
    const { hive } = window.hiveWorld!
    const canvas = document.querySelector('canvas')!
    const shot = (seconds: number) => { hive.step(seconds); return canvas.toDataURL() }
    const moving = shot(0.5) !== shot(0.5)
    hive.setMotion(true)
    hive.step(20) // what the camera still had of its turn runs out
    return { moving, still: shot(1) === shot(1), bees: (hive as unknown as Inside).bees.body.visible }
  })
  expect(result).toEqual({ moving: true, still: true, bees: false })
})

test('dispose gives the memory of the graphics card back', async ({ page }) => {
  await openWorld(page)
  const memory = await page.evaluate(() => {
    const { hive, focusWithGuests } = window.hiveWorld!
    focusWithGuests()
    hive.step(1)
    const { memory } = (hive as unknown as Inside).renderer.info
    const used = { ...memory }
    hive.dispose()
    const lost = document.querySelector('canvas')!.getContext('webgl2')!.isContextLost()
    return { used, left: { ...memory }, lost }
  })
  expect(memory.used.geometries).toBeGreaterThan(5)
  expect(memory.left.geometries).toBe(0)
  // three keeps one lookup table of its own for shiny materials; it goes with the context.
  expect(memory.left.textures).toBeLessThanOrEqual(1)
  expect(memory.lost).toBe(true)
})
