import { test, expect, type Page } from '@playwright/test'

// A web font that arrives late changes the button widths, and these tests click coordinates.
test.beforeEach(({ page }) => page.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort()))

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

// --- against a stubbed HTTP backend, so reply times and failures can be chosen ---

const uuid = (i: number) => `${String(i).padStart(8, '0')}-0000-0000-0000-000000000000`

async function openStubbed(page: Page, rows = 30) {
  const backend = {
    pending: Array.from({ length: rows }, (_, i) => ({
      type: 'tunnel', id: uuid(i), title: `garden/a${i} -[builds_on]-> garden/b${i}`,
      description: 'Same bed.', realm: 'garden', signal: null, from_cell: uuid(100 + i), to_cell: uuid(200 + i),
      created_by: 'queen', created_at: '2026-06-02T03:00:13Z',
    })),
    decided: [] as Array<{ ids: string[]; decision: string }>,
    failing: new Set<string>(),
  }
  await page.addInitScript(() => localStorage.setItem('hivemem_mock', 'false'))
  await page.route(u => u.pathname.startsWith('/api/'), r => r.fulfill({ status: 503, body: '' }))
  await page.route('**/api/config', r => r.fulfill({ json: { authMode: 'legacy' } }))
  await page.route('**/api/tools/call', async r => {
    const { id, params } = JSON.parse(r.request().postData() || '{}')
    if (backend.failing.has(params.name)) return r.fulfill({ status: 500, body: '' })
    let v: unknown = {}
    if (params.name === 'approve_pending') {
      backend.decided.push(params.arguments)
      await new Promise(done => setTimeout(done, 30)) // a fast reply, well inside a double tap
      backend.pending = backend.pending.filter(p => !params.arguments.ids.includes(p.id))
      v = { decision: params.arguments.decision, count: params.arguments.ids.length }
    } else if (params.name === 'pending_approvals') v = backend.pending
    else if (params.name === 'queen_runs') {
      v = { items: [{ id: 'r1', agent: 'queen', trigger: 'scheduled', status: 'done', startedAt: '2026-06-02T03:00:00Z',
        finishedAt: null, durationMs: 1000, llmCalls: 1, costMicros: 1 }], total: 1, costAvailable: true }
    } else if (params.name === 'queen_run_detail') v = { run: { id: 'r1', status: 'done' }, events: [] }
    else if (params.name === 'archivist_log') v = { entries: [] }
    else if (params.name === 'consumption_queue') {
      v = { failedFiles: [], degradedBatches: [], stalledRows: [], stateCounts: {},
        reconciliation: { orphansRestaged: 0, rowsWithoutFile: 0, misplacedFailed: 0 } }
    } else if (params.name === 'wake_up') v = { role: 'admin', identity: 'tester' }
    await r.fulfill({ json: { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify(v) }] } } })
  })
  await page.goto('/queen')
  await expect(page.locator('.prop-card').first()).toBeVisible({ timeout: 15_000 })
  return backend
}
const action = (page: Page, card: number, which: 'accept' | 'reject') =>
  page.locator('.prop-card').nth(card).locator(`[data-act="${which}"]`)

for (const [which, decision] of [['accept', 'committed'], ['reject', 'rejected']] as const) {
  test(`queen: a second click at the same spot does not ${which} the next proposal`, async ({ page }) => {
    const backend = await openStubbed(page)
    const b = (await action(page, 0, which).boundingBox())!
    await page.mouse.click(b.x + 20, b.y + 12)
    await expect(page.locator('.prop-card').first()).toContainText('garden/a1') // the list has moved up
    await page.mouse.click(b.x + 20, b.y + 12)
    await page.waitForTimeout(300)
    expect(backend.decided).toEqual([{ ids: [uuid(0)], decision }])

    // Not blocked for good: after a moment the same spot decides the proposal now shown there.
    await page.waitForTimeout(400)
    await page.mouse.click(b.x + 20, b.y + 12)
    await expect.poll(() => backend.decided.length).toBe(2)
    expect(backend.decided[1]).toEqual({ ids: [uuid(1)], decision })
  })

  test(`queen: focus moves to the same action of the next proposal after ${which}`, async ({ page }) => {
    await openStubbed(page, 2)
    await action(page, 0, which).focus()
    await page.keyboard.press('Enter')
    await expect(page.locator('.prop-card')).toHaveCount(1)
    await expect(action(page, 0, which)).toBeFocused()
    await page.waitForTimeout(600)
    await page.keyboard.press('Enter')
    await expect(page.locator('.prop-card')).toHaveCount(0)
    await expect(page.locator('#queen-panel')).toBeFocused()
  })
}

test('queen: arming, cancelling and changing tabs keep the focus in place and disarm', async ({ page }) => {
  await openStubbed(page)
  const arm = page.locator('[data-test="accept-all"]'), cancel = page.locator('[data-test="accept-all-cancel"]')
  await arm.focus()
  await page.keyboard.press('Enter')
  await expect(cancel).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(arm).toBeFocused()

  await arm.click()
  await page.locator('[data-test="tab-runs"]').click()
  await expect(page.locator('[data-test="tab-runs"]')).toBeFocused()
  await page.locator('[data-test="tab-proposals"]').click()
  await expect(arm).toBeVisible()
  await expect(page.locator('[data-test="accept-all-confirm"]')).toHaveCount(0)
})

test('queen: the run detail traps the focus, and Escape closes it from anywhere', async ({ page }) => {
  await openStubbed(page)
  await page.locator('[data-test="tab-runs"]').click()
  const row = page.locator('.qrow-btn').first()
  await row.click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  for (const key of ['Tab', 'Tab', 'Shift+Tab']) {
    await page.keyboard.press(key)
    expect(await dialog.evaluate(d => d.contains(document.activeElement))).toBe(true)
  }
  await dialog.locator('h2').click() // focus is on no control now
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(row).toBeFocused()
})

test('queen: a failed scan or run request says so and can be retried', async ({ page }) => {
  const backend = await openStubbed(page)
  backend.failing = new Set(['consumption_queue', 'queen_runs'])
  await page.reload()
  await expect(page.locator('.prop-card').first()).toBeVisible()
  for (const tab of ['ingest', 'runs']) {
    await page.locator(`[data-test="tab-${tab}"]`).click()
    await expect(page.locator('#queen-panel [role="alert"]')).toContainText('konnten nicht geladen werden')
    await expect(page.locator('#queen-panel')).not.toContainText(/deaktiviert/)
  }
  backend.failing.clear()
  await page.locator('[data-test="load-retry"]').click()
  await expect(page.locator('.qrow-btn')).toHaveCount(1)
  await expect(page.locator('#queen-panel [role="alert"]')).toHaveCount(0)
})
