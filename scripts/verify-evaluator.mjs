import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

// Run only on an isolated demo. Creates three anonymous buyers and one synthetic draft.
const base = new URL(process.argv[2])
assert.ok(base.protocol === 'https:' || base.origin === 'http://127.0.0.1:3542')
const browser = await chromium.launch({ executablePath: process.env.CHROME_EXECUTABLE })
const errors = []
let historyUrl
try {
  for (const [width, height] of [[1440, 900], [390, 844], [320, 720]]) {
    const page = await browser.newPage({
      baseURL: base.origin, viewport: { width, height }, isMobile: width < 600, hasTouch: width < 600,
    })
    page.setDefaultTimeout(15000)
    page.on('pageerror', e => errors.push(e.message))
    page.on('response', r => {
      if (r.status() >= 500) errors.push(r.status() + ' ' + new URL(r.url()).pathname)
    })
    const fits = async () => assert.ok(await page.evaluate(() =>
      document.documentElement.scrollWidth <= innerWidth), 'Overflow at ' + width + ' on ' + page.url())
    const health = await page.request.get('/api/health')
    assert.equal(health.status(), 200)
    const status = await health.json()
    assert.ok(status.ok && status.connectedConfigured && status.sarvamDisabled && !status.sarvamLiveEnabled)
    await page.goto('/')
    await page.getByRole('link', { name: 'Explore SAMATVA World' }).click()
    await page.waitForURL('**/world')
    await page.getByText('School reopening', { exact: true }).first().waitFor()
    await fits()
    await page.goto('/')
    await page.getByRole('link', { name: 'Experience' }).click()
    await page.waitForURL(url => url.pathname === '/login')
    await fits()
    await page.getByRole('button', { name: 'Continue as evaluator' }).click()
    await page.waitForURL('**/home')
    await page.locator('.sam-action-grid a').first().waitFor()
    assert.equal(await page.locator('.sam-action-grid a').count(), 6)
    await fits()
    console.log('PASS', width, 'guest sign-in and six home actions')
    await page.reload({ waitUntil: 'networkidle' })
    assert.equal(new URL(page.url()).pathname, '/home')
    if (historyUrl) {
      const other = await page.request.get(historyUrl)
      assert.equal(other.status(), 200)
      assert.deepEqual((await other.json()).turns, [])
    }
    await page.getByRole('button', { name: 'Ask Sam', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Ask Sam' })
    const input = dialog.locator('#p6-ask-input')
    await input.waitFor()
    if (!historyUrl) {
      await input.fill('30 A5 notebooks')
      await input.press('Enter')
      await dialog.locator('.sam-reply').first().waitFor()
      await page.reload({ waitUntil: 'networkidle' })
      const [response] = await Promise.all([
        page.waitForResponse(r => r.url().includes('/api/requests/history?')),
        page.getByRole('button', { name: 'Ask Sam', exact: true }).click(),
      ])
      historyUrl = response.url()
      assert.equal((await response.json()).turns[0].message, '30 A5 notebooks')
    }
    await dialog.getByRole('button', { name: /close request sheet/i }).click()
    await page.locator('.sam-action-grid a', { hasText: 'Buy products' }).click()
    await page.getByRole('link', { name: 'Stationery & office' }).click()
    await page.locator('article', { hasText: 'A5 ruled notebook' }).first().waitFor()
    await fits()
    const state = await page.request.get('/api/buyer/state')
    assert.equal(state.status(), 200)
    assert.match(state.headers()['cache-control'], /no-store/)
    const data = await state.json()
    assert.ok(data.variants.length > 0 && data.variants.length <= 24)
    assert.equal(data.orders.length, 0)
    for (const path of ['/activity', '/scan', '/bookings', '/market', '/account']) {
      const r = await page.goto(path, { waitUntil: 'networkidle' })
      assert.equal(r.status(), 200)
      assert.equal(new URL(page.url()).pathname, path)
      if (path === '/bookings') await page.getByText(/Guests can browse/).waitFor()
      if (path === '/market') {
        const name = data.variants[0].name_en
        await page.getByRole('button', { name: 'Add ' + name, exact: true }).first().click()
        await page.getByRole('button', { name: 'Decrease ' + name, exact: true }).first().waitFor()
        await page.getByRole('button', { name: 'Remove ' + name, exact: true }).first().click()
      }
      await fits()
    }
    await page.getByText('Sample data only', { exact: true }).first().waitFor()
    await page.getByRole('button', { name: 'Sign out', exact: true }).click()
    await page.waitForURL(url => url.pathname === '/login')
    await page.goto('/home')
    assert.equal(new URL(page.url()).pathname, '/login')
    assert.equal((await page.request.get('/api/buyer/state')).status(), 401)
    await page.close()
    console.log('PASS', width, 'World, reload, Ask Sam, products, activity, scan, bookings, basket, account and sign-out')
  }
  assert.deepEqual(errors, [])
  console.log('PASS independent guest histories and no page or server errors')
} finally {
  await browser.close()
}
