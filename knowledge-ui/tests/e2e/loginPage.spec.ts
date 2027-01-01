import { readFileSync } from 'node:fs'
import { test, expect, type Page } from '@playwright/test'

// The sign-in page is a string in LoginController.java. It is served to the browser from here,
// so its script and layout are tested without a Java server.
const java = readFileSync('../java-server/src/main/java/com/hivemem/auth/LoginController.java', 'utf8')
const block = (name: string) =>
  java.split(`${name} = """\n`)[1].split('            """;')[0].replace(/^ {12}/gm, '').replace(/\\\\/g, '\\')
const html = block('LOGIN_HTML_HEAD') + block('LOGIN_HTML_TAIL')

async function open(page: Page, query = '') {
  await page.route('**/__login*', (r) => r.fulfill({ contentType: 'text/html; charset=utf-8', body: html }))
  await page.goto('/__login' + query)
}

test.describe('sign-in page, German browser', () => {
  test.use({ locale: 'de-DE' })

  test('shows the error only after a failed attempt', async ({ page }) => {
    await open(page, '?next=%2Fx%3Fq%3Dterror')
    await expect(page.getByLabel('Zugangstoken')).toBeVisible()
    await expect(page.getByRole('alert')).toBeEmpty()

    await open(page, '?error&next=%2Fx')
    await expect(page.getByRole('alert')).toHaveText('Anmeldung fehlgeschlagen. Bitte Token prüfen.')
  })
})

test.describe('sign-in page, English browser', () => {
  test.use({ locale: 'en-US' })

  test('is in English', async ({ page }) => {
    await open(page, '?error')
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    await expect(page.getByLabel('Access token')).toBeFocused()
    await expect(page.getByRole('alert')).toHaveText('Sign-in failed. Please check the token.')
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible()
  })
})

test.describe('sign-in page on a phone on its side', () => {
  test.use({ viewport: { width: 852, height: 393 }, hasTouch: true })

  test('keeps the button on screen in the error state', async ({ page }) => {
    await open(page, '?error')
    await expect(page.getByRole('button')).toBeInViewport({ ratio: 1 })
    expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBeLessThanOrEqual(0)
  })
})
