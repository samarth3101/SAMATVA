import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'

const baseURL = process.env.SAMATVA_BASE_URL || 'http://localhost:3000'
const browser = await chromium.launch({ executablePath: process.env.CHROME_EXECUTABLE || undefined })
const errors = []
try {
  for (const width of [1440, 390, 320, 844]) {
    const context = await browser.newContext({
      baseURL,
      viewport: { width, height: width === 844 ? 390 : 850 },
      isMobile: width < 500,
      hasTouch: width < 500,
      reducedMotion: width === 320 ? 'reduce' : 'no-preference',
    })
    const page = await context.newPage()
    page.setDefaultTimeout(7000)
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('request', (r) => {
      const url = new URL(r.url())
      if (
        url.pathname.startsWith('/api/') ||
        r.method() !== 'GET' ||
        url.hostname !== new URL(baseURL).hostname
      )
        errors.push(url.pathname)
    })
    const press = async (loc) => (width < 500 ? loc.tap() : loc.click())
    const button = (name) => page.getByRole('button', { name, exact: true })
    const click = (name) => press(button(name))
    const fits = async () =>
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
        'Overflow at ' + width,
      )
    const expect = async (t) => page.getByText(t, { exact: true }).first().waitFor()
    await page.goto('/', { waitUntil: 'networkidle' })
    await press(page.getByRole('link', { name: 'Explore SAMATVA World' }))
    await page.waitForURL('**/world')
    await expect('School reopening')
    await fits()
    for (const label of ['Send enquiry', 'Request stock', 'Send quote', 'Approve purchase', 'Receive 10'])
      await click(label)
    await expect('Send replacements')
    await click('Kiran Stationery')
    await expect('₹60')
    await expect('28')
    await click('Meera')
    assert.equal(await page.getByText('₹60', { exact: true }).count(), 0)
    await page.reload({ waitUntil: 'networkidle' })
    await expect('Send replacements')
    const other = await context.newPage()
    await other.goto('/world', { waitUntil: 'networkidle' })
    assert.equal(await other.getByRole('button', { name: 'Send enquiry' }).count(), 1)
    await other.close()
    for (const label of [
      'Send replacements',
      'Confirm replacements',
      'Send pickup offer',
      'Confirm pickup',
      'Reserve stock',
      'Complete pickup',
    ])
      await click(label)
    await expect('Next scenario')
    await click('Directory')
    await page.getByRole('searchbox').fill('Kiran Stationery')
    await press(page.locator('.sw-scroll button').first())
    await expect('See listings')
    await click('See listings')
    await expect('Kiran Stationery')
    await page.getByRole('searchbox').fill('वही')
    await fits()
    assert.equal(await page.locator('.sw-offer').count(), 20)
    await click('All sellers')
    await click('Services · 500')
    await page.getByRole('searchbox').fill('binding')
    assert.ok((await page.locator('.sw-offer').count()) > 0)
    await click('Market day')
    await press(page.getByRole('button', { name: /09:00/ }))
    await fits()
    await click('Catalogue')
    await page.getByRole('searchbox').fill('vahi')
    assert.match(await page.locator('.sw-offer').first().innerText(), /6 available/)
    await click('Plans')
    await expect('Paid · planned')
    await fits()
    await click('Reset')
    await click('Reset World')
    await expect('Send enquiry')
    await page.reload({ waitUntil: 'networkidle' })
    await expect('Send enquiry')
    await context.close()
    console.log(
      'PASS · World, offline roles, reload, tab isolation, stock, catalogue, plans, reset at',
      width,
    )
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
