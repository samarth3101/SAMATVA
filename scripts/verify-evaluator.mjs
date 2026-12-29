import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

// Run only on an isolated demo. Creates three anonymous buyers and synthetic chat drafts.
const base = new URL(process.argv[2])
assert.ok(
  base.protocol === 'https:' || ['http://127.0.0.1:3542', 'http://127.0.0.1:3531'].includes(base.origin),
)
const browser = await chromium.launch({ executablePath: process.env.CHROME_EXECUTABLE })
const errors = []
let historyUrl, firstOrder
try {
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
    [320, 720],
  ]) {
    const page = await browser.newPage({
      baseURL: base.origin,
      viewport: { width, height },
      isMobile: width < 600,
      hasTouch: width < 600,
    })
    page.setDefaultTimeout(15000)
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('response', (r) => {
      if (r.status() >= 500) errors.push(r.status() + ' ' + new URL(r.url()).pathname)
    })
    const fits = async () => {
      // Check the settled content after web fonts and finite route transitions.
      await page.evaluate(async () => {
        await document.fonts.ready
        await Promise.allSettled(document.getAnimations().filter(a =>
          Number(a.effect?.getComputedTiming().endTime) < 1600 && a.playState === 'running'
        ).map(a => a.finished))
      })
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
      assert.equal(overflow, 0, 'Overflow of ' + overflow + 'px at ' + width + ' on ' + page.url())
    }
    const health = await page.request.get('/api/health')
    assert.equal(health.status(), 200)
    const status = await health.json()
    assert.ok(status.ok && status.connectedConfigured && (process.env.EXPECT_SARVAM_TEXT === '1' ? (!status.sarvamDisabled && status.sarvamTextEnabled && status.sarvamLiveEnabled) : (status.sarvamDisabled && !status.sarvamLiveEnabled)))
    await page.goto('/')
    assert.equal(await page.locator('a[href*="/world"]').count(), 0)
    assert.equal((await page.request.get('/world')).status(), 404)
    assert.equal((await page.request.post('/api/world/plan', { data: {} })).status(), 404)
    await fits()
    await page.getByRole('link', { name: 'Experience' }).click()
    await page.waitForURL((url) => url.pathname === '/login')
    await fits()
    await page.getByRole('button', { name: 'Continue as evaluator' }).click()
    await page.waitForURL('**/home')
    await page.locator('.sam-action-grid a').first().waitFor()
    assert.equal(await page.locator('.sam-action-grid a').count(), 6)
    const sample = async (data) =>
      page.request.post('/api/sample', { data, headers: { origin: base.origin } })
    const empty = await sample({ action: 'list' })
    assert.equal(empty.status(), 200)
    assert.deepEqual((await empty.json()).orders, [])
    if (firstOrder) assert.equal((await sample({ action: 'pay', id: firstOrder })).status(), 409)
    await fits()
    console.log('PASS', width, 'guest sign-in and six home actions')
    await page.reload({ waitUntil: 'networkidle' })
    await page.locator('.sam-header-avatar').click()
    await page.locator('#sam-profile-panel').waitFor()
    assert.equal(await page.locator('a[href*="/world"]').count(), 0)
    await page.keyboard.press('Escape')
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
        page.waitForResponse((r) => r.url().includes('/api/requests/history?')),
        page.getByRole('button', { name: 'Ask Sam', exact: true }).click(),
      ])
      historyUrl = response.url()
      assert.equal((await response.json()).turns[0].message, '30 A5 notebooks')
    }
    let currentId
    const ask = async (message) => {
      await input.fill(message)
      const [reply] = await Promise.all([
        page.waitForResponse((r) => r.url().endsWith('/api/requests/resolve')),
        input.press('Enter'),
      ])
      assert.equal(reply.status(), 200)
      assert.match(reply.headers()['cache-control'], /no-store/)
      const { draft, providerMode, persistedId } = await reply.json()
      currentId = persistedId
      assert.ok(persistedId, 'estimate should be in the guest’s own history')
      assert.equal(providerMode, 'simulated')
      assert.ok(draft.samChat?.estimateOnly, 'Expected guest estimate')
      assert.deepEqual(draft.lines, [])
      assert.deepEqual(draft.nextActions, [])
      const out = dialog.locator('[aria-label="Sample estimate"] .sam-reply')
      await out.filter({ hasText: draft.samChat.reply }).waitFor()
      assert.equal(await out.innerText(), draft.samChat.reply)
      assert.equal(await input.inputValue(), '')
      assert.doesNotMatch(await dialog.innerText(), /SAMATVA World|As provider|Receive missing stock/)
      await fits()
      return draft.samChat.reply
    }
    assert.match(await ask('30 A5 notebooks and 2 bindings in Kothrud under ₹1400'), /₹110 left.*1 quote/)
    assert.match(await ask('under ₹1000'), /₹290 over budget/)
    assert.doesNotMatch(await ask('remove binding'), /Spiral binding/)
    assert.match(await ask('make it 10'), /10 A5 ruled notebook/)
    assert.match(await ask('५ किलो तांदूळ ₹५००'), /5 kg Rice/)
    assert.match(await ask('actually make it 3 kg'), /3 kg Rice/)
    assert.match(await ask('Dinner for 5 under ₹1k'), /₹397 left/)
    assert.match(await ask('Vegetarian dinner for 15 under ₹2000'), /15 people/)
    assert.match(await ask('make it 20 people'), /20 people/)
    assert.match(await ask('Open a café with 18 seats in Baner'), /18 seats/)
    const resized = await ask('make it 24 seats')
    assert.match(resized, /24 Wooden chair/)
    assert.match(resized, /6 Dining table/)
    assert.doesNotMatch(resized, /24 Seat/)
    await ask('1 binding and 1 notebook under ₹500')
    const click = async (name) => page.getByRole('button', { name, exact: true }).click()
    await click('Review sample checkout')
    await click('Switch to delivery (+₹39)')
    await page.getByText('Delivery · ₹39', { exact: true }).waitFor()
    await fits()
    const args = { id: currentId, method: 'delivery', prefer: 'local' }
    const { offer } = await (await sample({ ...args, action: 'preview' })).json()
    const reserve = { ...args, action: 'reserve', items: offer.items, total: offer.total }
    assert.equal((await sample({ ...reserve, total: 1 })).status(), 409)
    await click('Reserve for delivery · 15 min')
    await page.getByRole('button', { name: 'Simulate payment' }).waitFor()
    assert.equal((await sample(reserve)).status(), 200)
    await click('Simulate payment')
    if (width === 1440) {
      await click('Cancel & refund')
      await dialog.getByText(/refunded/).waitFor()
    } else {
      await click('Simulate dispatch')
      await click('Confirm delivery')
      await dialog.getByText(/completed/).waitFor()
    }
    const ledger = await (await sample({ action: 'list' })).json()
    assert.equal(ledger.orders.length, 1)
    firstOrder ??= ledger.orders[0].id
    assert.equal(ledger.orders[0].state, width === 1440 ? 'refunded' : 'completed')
    assert.equal((await sample({ action: 'pay', id: ledger.orders[0].id })).status(), 409)
    if (width === 1440) {
      await ask('rice under ₹1k')
      await page.reload({ waitUntil: 'networkidle' })
      await Promise.all([
        page.waitForResponse((r) => r.url().includes('/api/requests/history?')),
        page.getByRole('button', { name: 'Ask Sam', exact: true }).click(),
      ])
      await input.waitFor()
      assert.match(await ask('actually make it 3 kg'), /3 kg Rice/)
      await click('Review sample checkout')
      await click('Reserve for pickup · 15 min')
      await click('Simulate payment')
      await click('Confirm pickup')
      await dialog.getByText(/completed/).waitFor()
    }
    await fits()
    assert.equal(await dialog.locator('a[href*="/world"]').count(), 0)
    console.log('PASS', width, 'read-only estimates, budget, Marathi, café, meal and conversational edits')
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
      if (path === '/activity') {
        await page.getByRole('tab', { name: /Completed/ }).click()
        await page.getByText('Sample #' + ledger.orders[0].id.slice(0, 6), { exact: false }).waitFor()
      }
      if (path === '/account') {
        await click('Simulate Business subscription')
        await page.getByText(/completed · ₹/).waitFor()
        await fits()
        await click('Cancel sample plan')
        await page.getByText('Simulate Business subscription').waitFor()
        console.log(
          'PASS',
          width,
          'sample checkout, payment, delivery or refund, history, reporting and cancellation',
        )
      }
      if (path === '/bookings') await page.getByText(/Guests can browse/).waitFor()
      if (path === '/market') {
        const name = data.variants[0].name_en
        await page
          .getByRole('button', { name: 'Add ' + name, exact: true })
          .first()
          .click()
        await page
          .getByRole('button', { name: 'Decrease ' + name, exact: true })
          .first()
          .waitFor()
        await page.getByRole('button', { name: /Reserve sample basket/ }).click()
        await click('Simulate payment')
        await click('Cancel & refund')
        await page
          .locator('#basket')
          .getByText(/refunded/)
          .waitFor()
        await fits()
        console.log('PASS', width, 'connected basket follows sample order and refund flow')
        await page
          .getByRole('button', { name: 'Remove ' + name, exact: true })
          .first()
          .click()
      }
      await fits()
    }
    await page.getByText('Sample data only', { exact: true }).first().waitFor()
    await page.getByRole('button', { name: 'Sign out', exact: true }).click()
    await page.waitForURL((url) => url.pathname === '/login')
    await page.goto('/home')
    assert.equal(new URL(page.url()).pathname, '/login')
    assert.equal((await page.request.get('/api/buyer/state')).status(), 401)
    await page.close()
    console.log(
      'PASS',
      width,
      'private simulator excluded, reload, Ask Sam, products, activity, scan, bookings, basket, account and sign-out',
    )
  }
  assert.deepEqual(errors, [])
  console.log('PASS independent guest histories and no page or server errors')
} finally {
  await browser.close()
}
