import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'

const baseURL = process.env.SAMATVA_BASE_URL || 'http://127.0.0.1:3547'
assert.equal(new URL(baseURL).hostname, '127.0.0.1')
const browser = await chromium.launch({ executablePath: process.env.CHROME_EXECUTABLE || undefined })
try {
  for (const width of [1440, 390, 320]) {
    const page = await browser.newPage({
      baseURL,
      viewport: { width, height: 840 },
      isMobile: width < 500,
      hasTouch: width < 500,
    })
    const errors = [],
      posts = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('request', (r) => {
      const u = new URL(r.url())
      if (u.pathname.startsWith('/api/') || r.method() !== 'GET') {
        if (u.pathname !== '/api/world/plan' || u.origin !== baseURL) errors.push(u.pathname)
        else posts.push(r.postDataJSON())
      }
    })
    page.setDefaultTimeout(7000)
    const button = (name) => page.getByRole('button', { name, exact: true })
    const click = (name) => button(name).first().click()
    const input = page.getByRole('textbox', { name: 'Ask Sam in World' })
    const send = async (text) => {
      await input.fill(text)
      const [r] = await Promise.all([
        page.waitForResponse((r) => r.url().endsWith('/api/world/plan')),
        input.press('Enter'),
      ])
      assert.equal(r.status(), 200)
      await page.getByText(/World database/).waitFor()
      await page
        .locator('.sw-sam button:disabled')
        .filter({ hasText: 'New chat' })
        .waitFor({ state: 'hidden' })
      assert.equal(await input.inputValue(), '')
    }
    const fits = async () =>
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
        'overflow at ' + width,
      )
    await page.goto('/world#sam', { waitUntil: 'networkidle' })
    await page.getByLabel('Keep this chat', { exact: false }).check()
    await send('30 A5 notebooks and 2 bindings in Kothrud under ₹1400')
    assert.deepEqual(Object.keys(posts[0]).sort(), ['lines', 'version'])
    assert.equal(posts[0].lines[1].qty, 2)
    await page.getByLabel('Compare A5 ruled notebook').selectOption('O1')
    await page.getByText(/Source from Deccan Paper/).waitFor()
    await fits()
    await click('Confirm World request')
    await page.getByText(/Quote requested/).waitFor()
    await page.getByLabel(/As provider/).fill('80')
    await click('Offer quote')
    assert.ok(await button('Accept quote').isDisabled())
    await click('Receive missing stock')
    await click('Reserve for pickup')
    await page.reload({ waitUntil: 'networkidle' })
    await page.getByText(/#1 · reserved/).waitFor()
    await click('Complete pickup')
    await click('Catalogue')
    await page.getByRole('searchbox').fill('vahi')
    assert.match(await page.locator('.sw-offer').first().innerText(), /0 available/)
    await click('Ask Sam')
    await click('New chat')
    await send('५ किलो तांदूळ')
    await send('make it 3')
    assert.equal(posts.at(-1).lines[0].qty, 3)
    await send('under ₹10')
    assert.ok(await button('Reserve in World').isDisabled())
    await send('under ₹500')
    await click('Reserve in World')
    await click('Cancel request')
    await page.getByText(/#3 · cancelled/).waitFor()
    await fits()
    await click('Reset')
    await click('Reset World')
    await click('Ask Sam')
    assert.equal(await page.locator('.sw-choice').count(), 0)
    await page.route('**/api/world/plan', (r) => r.abort())
    await input.fill('5kg rice')
    await input.press('Enter')
    await page.getByText('Local catalogue', { exact: true }).waitFor()
    await fits()
    assert.deepEqual(errors, [])
    await page.close()
    console.log(
      'PASS World Sam, budget, quote, restock, collection, cancellation, memory and offline fallback at',
      width,
    )
  }
} finally {
  await browser.close()
}
