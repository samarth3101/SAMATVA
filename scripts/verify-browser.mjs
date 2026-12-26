import assert from 'node:assert/strict'
import { existsSync, readdirSync } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { chromium } from 'playwright-core'

const BASE_URL = process.env.SAMATVA_BASE_URL || 'http://127.0.0.1:3000'
const ALT_LOCALHOST_URL = BASE_URL.replace('127.0.0.1', 'localhost')
const MAILPIT_URL = process.env.MAILPIT_URL || 'http://127.0.0.1:54324'
const SEED_PW = process.env.SAMATVA_SEED_PASSWORD || 'SamatvaLocal#2026'
const RAVI_ORG = '10000000-0000-4000-a000-000000000002'

function findChromium() {
  if (process.env.CHROME_EXECUTABLE && existsSync(process.env.CHROME_EXECUTABLE)) {
    return process.env.CHROME_EXECUTABLE
  }
  const cacheDir = path.join(os.homedir(), 'Library', 'Caches', 'ms-playwright')
  if (existsSync(cacheDir)) {
    const dirs = readdirSync(cacheDir)
      .filter((d) => d.startsWith('chromium-'))
      .sort()
      .reverse()
    for (const d of dirs) {
      const base = path.join(cacheDir, d)
      for (const candidate of [
        path.join(base, 'chrome-mac-arm64', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'),
        path.join(base, 'chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'),
      ]) {
        if (existsSync(candidate)) return candidate
      }
    }
  }
  const systemChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  if (existsSync(systemChrome)) return systemChrome
  throw new Error('No Chromium executable found.')
}

async function waitForMailLink(toEmail, subjectPart, timeoutMs = 12_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const res = await fetch(`${MAILPIT_URL}/api/v1/messages`)
    if (res.ok) {
      const json = await res.json()
      const hit = (json.messages || []).find(
        (m) =>
          (m.To || []).some((t) => t.Address?.toLowerCase() === toEmail.toLowerCase()) &&
          (m.Subject || '').toLowerCase().includes(subjectPart.toLowerCase()),
      )
      if (hit) {
        const msgRes = await fetch(`${MAILPIT_URL}/api/v1/message/${hit.ID}`)
        const detail = await msgRes.json()
        const match = (detail.HTML || detail.Text || '').match(/https?:\/\/[^/]+\/auth\/v1\/verify[^\s"'<>]+/)
        if (match) return match[0].replace(/&amp;/g, '&')
      }
    }
    await new Promise((r) => setTimeout(r, 300))
  }
  throw new Error(`Timed out waiting for ${subjectPart} email to ${toEmail}`)
}

async function attachGuards(page, stats) {
  await page.route('**/*', (route) => {
    const url = route.request().url()
    if (url.includes('sarvam.ai')) {
      stats.blockedSarvam += 1
      return route.abort('blockedbyclient')
    }
    return route.continue()
  })
  page.on('pageerror', (err) => stats.pageErrors.push(err.message))
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const text = msg.text()
      if (!text.includes('favicon') && !text.includes('502')) stats.consoleErrors.push(text)
    }
  })
}

async function login(page, email, nextPath, password = SEED_PW) {
  await page.goto(`${BASE_URL}/login?next=${encodeURIComponent(nextPath)}`, { waitUntil: 'networkidle' })
  await page.fill('#signin-email', email)
  await page.fill('#signin-password', password)
  await Promise.all([
    page.waitForURL((u) => u.pathname === nextPath.split('?')[0], { timeout: 15_000 }),
    page.click('button[type="submit"]'),
  ])
  await page.waitForLoadState('networkidle')
}

async function main() {
  const execPath = findChromium()
  const stats = { blockedSarvam: 0, consoleErrors: [], pageErrors: [] }
  const browser = await chromium.launch({ executablePath: execPath, headless: true })

  try {
    // 1. Old bookmarks must enter the normal sign-in flow, even on a narrow screen.
    const sampleCtx = await browser.newContext({ viewport: { width: 390, height: 844 } })
    const samplePage = await sampleCtx.newPage()
    await attachGuards(samplePage, stats)
    await samplePage.goto(`${BASE_URL}/sample`, { waitUntil: 'networkidle' })
    await samplePage.locator('#signin-email').waitFor()
    const destination = new URL(samplePage.url())
    assert.equal(destination.pathname, '/login')
    assert.equal(destination.searchParams.get('next'), '/home')
    assert.equal(await samplePage.locator('a[href="/sample"], .sam-evaluator').count(), 0)
    assert.equal(await samplePage.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2), false)
    await sampleCtx.close()
    console.log('PASS · Legacy bookmark leads to Home sign-in (390px)')

    // 2. Finding 2: Real UI signup + Mailpit confirmation + password recovery starting from alternate `localhost` host!
    const authCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } })
    const authPage = await authCtx.newPage()
    await attachGuards(authPage, stats)
    const testEmail = `e2e-auth-${Date.now()}@samatva.local`
    const pw1 = `AlphaPass${Date.now() % 1000}`
    const pw2 = `BetaPass${Date.now() % 1000}`

    await authPage.goto(`${ALT_LOCALHOST_URL}/register`, { waitUntil: 'networkidle' })
    assert.equal(new URL(authPage.url()).host, new URL(BASE_URL).host, 'Should canonicalize localhost -> 127.0.0.1 before auth')
    await authPage.fill('#signup-name', 'E2E Neighbour')
    await authPage.fill('#signup-email', testEmail)
    await authPage.fill('#signup-password', pw1)
    await authPage.click('button[type="submit"]')
    await authPage.getByText(/Check the local Mailpit inbox/i).waitFor({ timeout: 10_000 })

    const confirmUrl = await waitForMailLink(testEmail, 'confirm')
    await authPage.goto(confirmUrl, { waitUntil: 'networkidle' })
    assert.equal(new URL(authPage.url()).host, new URL(BASE_URL).host, 'Callback must stay on canonical host')
    assert.equal(new URL(authPage.url()).pathname, '/home', 'Confirmation must land authenticated on /home')
    await authPage.locator('.sam-action-grid').waitFor({ timeout: 10_000 })
    assert.equal(await authPage.locator('.sam-action-grid a').count(), 6)
    await authPage.goto(`${BASE_URL}/sample`, { waitUntil: 'networkidle' })
    assert.equal(new URL(authPage.url()).pathname, '/home')
    await authPage.goto(`${BASE_URL}/market`, { waitUntil: 'networkidle' })
    await authPage.getByText(/Signed in as E2E Neighbour/i).waitFor({ timeout: 10_000 })

    // Sign out -> verify /market is protected
    await authPage.goto(`${BASE_URL}/account`, { waitUntil: 'networkidle' })
    await Promise.all([
      authPage.waitForURL((u) => u.pathname === '/login', { timeout: 10_000 }),
      authPage.getByRole('button', { name: 'Sign out', exact: true }).click(),
    ])

    // Password recovery flow via UI + Mailpit in the SAME context (no host switching!)
    await authPage.goto(`${BASE_URL}/forgot-password`, { waitUntil: 'networkidle' })
    await authPage.fill('#recover-email', testEmail)
    await authPage.click('button[type="submit"]')
    await authPage.getByText(/recovery link has been sent/i).waitFor({ timeout: 10_000 })

    const resetUrl = await waitForMailLink(testEmail, 'reset')
    await authPage.goto(resetUrl, { waitUntil: 'networkidle' })
    assert.equal(new URL(authPage.url()).host, new URL(BASE_URL).host)
    assert.equal(new URL(authPage.url()).pathname, '/reset-password')
    await authPage.fill('#reset-password', pw2)
    await authPage.click('button[type="submit"]')
    await authPage.getByText(/Password updated/i).waitFor({ timeout: 10_000 })

    // New password works in a SEPARATE context
    const secondCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } })
    const secondPage = await secondCtx.newPage()
    await attachGuards(secondPage, stats)
    await login(secondPage, testEmail, '/market', pw2)
    await secondPage.getByText(/Signed in as E2E Neighbour/i).waitFor({ timeout: 10_000 })
    await secondPage.goto(`${BASE_URL}/account`, { waitUntil: 'networkidle' })
    await Promise.all([
      secondPage.waitForURL((u) => u.pathname === '/login', { timeout: 10_000 }),
      secondPage.getByRole('button', { name: 'Sign out', exact: true }).click(),
    ])
    await secondPage.goto(`${BASE_URL}/market`, { waitUntil: 'networkidle' })
    assert.equal(new URL(secondPage.url()).pathname, '/login', 'Sign-out must protect /market again')
    await Promise.all([authCtx.close(), secondCtx.close()])
    console.log('PASS · Finding 2: UI registration, confirmation, password recovery (canonical host), new-pw login & sign-out')

    // 3. Three independent browser contexts (Buyer + Merchant + Supplier)
    const buyerCtx = await browser.newContext({ viewport: { width: 1280, height: 850 } })
    const merchantCtx = await browser.newContext({ viewport: { width: 1280, height: 850 } })
    const supplierCtx = await browser.newContext({ viewport: { width: 1280, height: 850 } })
    const buyerPage = await buyerCtx.newPage()
    const merchantPage = await merchantCtx.newPage()
    const supplierPage = await supplierCtx.newPage()
    for (const p of [buyerPage, merchantPage, supplierPage]) await attachGuards(p, stats)

    await Promise.all([
      login(buyerPage, 'buyer1@samatva.local', '/market'),
      login(merchantPage, 'asha@samatva.local', '/merchant'),
      login(supplierPage, 'sahyadri@samatva.local', '/supplier'),
    ])

    await merchantPage.getByRole('heading', { name: 'Asha Kirana' }).waitFor({ timeout: 10_000 })
    await supplierPage.getByRole('heading', { name: 'Sahyadri Traders' }).waitFor({ timeout: 10_000 })

    // Cross-tenant UI denials
    const probe = await merchantCtx.newPage()
    await probe.goto(`${BASE_URL}/merchant?org=${RAVI_ORG}`, { waitUntil: 'networkidle' })
    await probe.getByRole('heading', { name: 'No shop access' }).waitFor({ timeout: 10_000 })
    await probe.close()
    const bProbe = await buyerCtx.newPage()
    await bProbe.goto(`${BASE_URL}/merchant`, { waitUntil: 'networkidle' })
    await bProbe.getByRole('heading', { name: 'No shop access' }).waitFor({ timeout: 10_000 })
    await bProbe.close()
    console.log('PASS · Cross-shop & role UI isolation denied')

    for (const p of [buyerPage, merchantPage, supplierPage]) {
      await p.getByText('Live sync').waitFor({ timeout: 12_000 })
    }
    console.log('PASS · All 3 independent contexts connected to private Realtime Broadcast')

    // 4. Finding 3: Buyer leaves cart open while merchant closes & reopens Asha's slot — ZERO buyer interaction!
    await buyerPage.getByRole('button', { name: 'Add Paneer' }).click()
    await buyerPage.getByRole('button', { name: /Asha Kirana/i }).waitFor({ timeout: 10_000 })
    await buyerPage.getByRole('button', { name: /Asha Kirana/i }).click() // Explicitly select Asha!

    await merchantPage.getByRole('tab', { name: /Slots & team/i }).click()
    await merchantPage.getByLabel('Open').first().selectOption('false')
    await merchantPage.getByRole('button', { name: 'Save slot' }).first().click()
    await merchantPage.getByText(/slot \(closed/i).waitFor({ timeout: 10_000 })

    // Buyer sees Asha turn ineligible and alert appear WITHOUT touching the cart!
    await buyerPage.getByText(/is no longer eligible/i).waitFor({ timeout: 12_000 })
    const reqBtnCount = await buyerPage.getByRole('button', { name: /Request order/i }).count()
    assert.equal(reqBtnCount, 0, 'Must not silently keep or fall back to another seller when chosen shop closes')

    // Reopen slot -> Asha becomes eligible again automatically!
    await merchantPage.getByLabel('Open').first().selectOption('true')
    await merchantPage.getByRole('button', { name: 'Save slot' }).first().click()
    await merchantPage.getByText(/slot \(open/i).waitFor({ timeout: 10_000 })
    await buyerPage.waitForFunction(
      () => Array.from(document.querySelectorAll('button.quote')).some((b) => b.textContent?.includes('Asha Kirana') && !b.hasAttribute('disabled')),
      { timeout: 12_000 },
    )
    console.log('PASS · Finding 3: Closed slot disables buyer quote automatically with no silent fallback; reopening re-enables it')

    // 5. Scenario 1 live realtime order loop
    await buyerPage.locator('button.quote', { hasText: 'Asha Kirana' }).click()
    await buyerPage.getByRole('button', { name: 'Add Tomatoes' }).click()
    await buyerPage.getByRole('button', { name: /Request order/i }).waitFor({ timeout: 10_000 })
    await buyerPage.getByRole('button', { name: /Request order/i }).click()
    await buyerPage.getByText(/requested at Asha Kirana/i).waitFor({ timeout: 10_000 })
    await merchantPage.getByRole('tab', { name: /Orders & stock/i }).click()
    await merchantPage.getByRole('button', { name: /Accept & reserve/i }).first().waitFor({ timeout: 12_000 })
    await merchantPage.getByRole('button', { name: /Accept & reserve/i }).first().click()
    await buyerPage.locator('.conn-chip', { hasText: 'Accepted' }).first().waitFor({ timeout: 12_000 })
    console.log('PASS · Scenario 1 live realtime loop verified')

    // 6. Recheck Defect 1: Save draft with incomplete lines (missing rate, unmatched pack, blank qty, blank count, verified zero)
    await merchantPage.getByRole('tab', { name: /Check delivery/i }).click()
    await merchantPage.getByRole('button', { name: /Load PO-025/i }).click()

    // Clear ONLY rate on invoice line 1 (12 tea packs); also test unmatched row, blank qty, blank count, verified zero
    await merchantPage.getByLabel('Invoice rate 1').fill('')
    await merchantPage.getByLabel('Physical count row 1').fill('') // blank count
    await merchantPage.getByLabel('Physical count row 2').fill('0') // verified zero!
    await merchantPage.locator('section.sheet').nth(1).getByRole('button', { name: /Add row/i }).click()
    // Row 3 stays unmatched (-1), blank qty (''), blank rate (''), blank count ('')
    const draftRespPromise = merchantPage.waitForResponse((r) => r.url().includes('/api/merchant/receipts/draft') && r.request().method() === 'POST')
    await merchantPage.getByRole('button', { name: /Save draft & count later/i }).click()
    const draftResp = await draftRespPromise
    const draftReqBody = draftResp.request().postDataJSON()
    assert.equal(draftResp.status(), 201, `Draft save should return 201, got ${draftResp.status()}`)
    assert.equal(draftReqBody.invoiceLines.length, 3, `Draft must send all 3 invoice rows without dropping incomplete rows (got ${draftReqBody.invoiceLines.length})`)
    assert.equal(draftReqBody.invoiceLines[0].sku, 8)
    assert.equal(draftReqBody.invoiceLines[0].qty, 12)
    assert.equal(draftReqBody.invoiceLines[0].ratePaise, null)
    assert.equal(draftReqBody.invoiceLines[1].sku, 7)
    assert.equal(draftReqBody.invoiceLines[2].sku, -1)
    assert.equal(draftReqBody.invoiceLines[2].qty, null)
    assert.equal(draftReqBody.invoiceLines[2].ratePaise, null)
    assert.equal(draftReqBody.counts.length, 3)
    assert.equal(draftReqBody.counts[0].physicalQty, null)
    assert.equal(draftReqBody.counts[1].physicalQty, 0)
    assert.equal(draftReqBody.counts[2].physicalQty, null)

    // Full page reload -> resume draft -> compare EVERY row & field!
    await merchantPage.reload({ waitUntil: 'networkidle' })
    await merchantPage.getByRole('tab', { name: /Check delivery/i }).click()
    await merchantPage.getByRole('button', { name: 'Resume' }).first().click()
    assert.equal(await merchantPage.getByLabel('Invoice pack 1').inputValue(), '8')
    assert.equal(await merchantPage.getByLabel('Invoice qty 1').inputValue(), '12')
    assert.equal(await merchantPage.getByLabel('Invoice rate 1').inputValue(), '')
    assert.equal(await merchantPage.getByLabel('Physical count row 1').inputValue(), '')
    assert.equal(await merchantPage.getByLabel('Invoice pack 2').inputValue(), '7')
    assert.equal(await merchantPage.getByLabel('Invoice qty 2').inputValue(), '12')
    assert.equal(await merchantPage.getByLabel('Invoice rate 2').inputValue(), '150')
    assert.equal(await merchantPage.getByLabel('Physical count row 2').inputValue(), '0')
    assert.equal(await merchantPage.getByLabel('Invoice pack 3').inputValue(), '-1')
    assert.equal(await merchantPage.getByLabel('Invoice qty 3').inputValue(), '')
    assert.equal(await merchantPage.getByLabel('Invoice rate 3').inputValue(), '')
    assert.equal(await merchantPage.getByLabel('Physical count row 3').inputValue(), '')
    assert.equal(await merchantPage.getByRole('button', { name: /Confirm receipt & update stock/i }).isDisabled(), true)
    await merchantPage.getByRole('button', { name: 'Discard' }).first().click()
    await merchantPage.getByText(/Draft discarded/i).waitFor({ timeout: 10_000 })
    console.log('PASS · Recheck Defect 1: Incomplete draft rows preserved (blank rate, unmatched pack, blank qty, blank count, verified 0)')

    // 7. Finding 4 + Recheck Defect 4 + Finding 5 + Scenario 3: default unchecked, edit clears ALL 3 consents incl. sharing!
    await merchantPage.getByRole('button', { name: /Load PO-025/i }).click()

    const shareBox = merchantPage.getByText(/Explicitly share resulting claim/i).locator('input[type="checkbox"]')
    const diffBox = merchantPage.getByText(/I approve order\/invoice differences/i).locator('input[type="checkbox"]')
    const verifyBox = merchantPage.getByText(/I checked both documents and physically counted/i).locator('input[type="checkbox"]')
    assert.equal(await shareBox.isChecked(), false, 'Sharing must default unchecked')
    assert.equal(await diffBox.isChecked(), false, 'Difference approval must default unchecked')
    assert.equal(await verifyBox.isChecked(), false, 'Physical verify must default unchecked')

    await diffBox.check()
    await verifyBox.check()
    await shareBox.check()
    const confirmBtn = merchantPage.getByRole('button', { name: /Confirm receipt & update stock/i })
    assert.equal(await confirmBtn.isEnabled(), true)

    // Edit invoice SKU to unmatched (-1) -> ALL THREE consents MUST clear & Confirm MUST disable!
    await merchantPage.getByLabel('Invoice pack 1').selectOption('-1')
    assert.equal(await diffBox.isChecked(), false, 'Editing invoice SKU must clear difference approval')
    assert.equal(await verifyBox.isChecked(), false, 'Editing invoice SKU must clear physical verification')
    assert.equal(await shareBox.isChecked(), false, 'Editing invoice SKU must clear supplier sharing consent')
    assert.equal(await confirmBtn.isDisabled(), true, 'Confirm must disable on unmatched SKU')

    // Changing recipient supplier MUST also clear supplier sharing consent
    await merchantPage.getByRole('button', { name: /Load PO-025/i }).click()
    await shareBox.check()
    await diffBox.check()
    await verifyBox.check()
    const supSelect = merchantPage.getByLabel('Linked supplier (optional)')
    const supOptions = await supSelect.locator('option').evaluateAll((els) => els.map((e) => e.value).filter(Boolean))
    if (supOptions.length > 1) {
      await supSelect.selectOption(supOptions[1])
      assert.equal(await shareBox.isChecked(), false, 'Changing supplier recipient must clear sharing consent')
      assert.equal(await diffBox.isChecked(), false, 'Changing supplier recipient must clear difference approval')
      assert.equal(await verifyBox.isChecked(), false, 'Changing supplier recipient must clear physical verification')
      await supSelect.selectOption(supOptions[0])
    } else {
      await supSelect.selectOption('')
      assert.equal(await shareBox.count(), 0, 'Clearing supplier recipient must hide sharing consent')
      await supSelect.selectOption(supOptions[0])
      assert.equal(await shareBox.isChecked(), false, 'Re-selecting supplier recipient must keep sharing consent unchecked')
      assert.equal(await diffBox.isChecked(), false, 'Re-selecting supplier recipient must keep difference approval unchecked')
      assert.equal(await verifyBox.isChecked(), false, 'Re-selecting supplier recipient must keep physical verification unchecked')
    }

    // Confirm a corrected receipt WITHOUT re-checking shareBox -> MUST remain private from supplier!
    const orderSheet = merchantPage.locator('section.sheet').nth(0)
    const invoiceSheet = merchantPage.locator('section.sheet').nth(1)
    await merchantPage.getByRole('button', { name: /Start blank/i }).click()
    await merchantPage.getByLabel('Linked supplier (optional)').selectOption(supOptions[0])
    await merchantPage.getByLabel('Order number').fill('PO-PRIV-1')
    await orderSheet.getByLabel('Total (₹)').fill('100')
    await merchantPage.getByLabel('Order pack 1').selectOption('6')
    await merchantPage.getByLabel('Order qty 1').fill('2')
    await merchantPage.getByLabel('Order rate 1').fill('50')
    await merchantPage.getByLabel('Invoice number').fill('ST-PRIV-1')
    await invoiceSheet.getByLabel('Total (₹)').fill('100')
    await merchantPage.getByLabel('Invoice pack 1').selectOption('6')
    await merchantPage.getByLabel('Invoice qty 1').fill('2')
    await merchantPage.getByLabel('Invoice rate 1').fill('50')
    await merchantPage.getByLabel('Physical count row 1').fill('1')
    await shareBox.check()
    // Edit rate back & forth -> sharing MUST clear and stay unchecked on submit
    await merchantPage.getByLabel('Invoice rate 1').fill('51')
    assert.equal(await shareBox.isChecked(), false, 'Editing invoice rate must clear sharing consent')
    await merchantPage.getByLabel('Invoice rate 1').fill('50')
    await verifyBox.check()
    assert.equal(await shareBox.isChecked(), false)
    await confirmBtn.click()
    await merchantPage.getByText(/shortage claim created/i).waitFor({ timeout: 12_000 })
    await merchantPage.getByText(/ST-PRIV-1/).first().waitFor({ timeout: 10_000 })
    await supplierPage.getByRole('button', { name: /Refresh/i }).click()
    await supplierPage.waitForTimeout(800)
    assert.equal(await supplierPage.getByText(/ST-PRIV-1/).count(), 0, 'Unshared receipt after edit must stay strictly private from supplier')
    console.log('PASS · Finding 4 & Recheck Defect 4: All 3 consents (incl. sharing) clear on edit & recipient change; corrected receipt stays private')

    // Reload clean PO-025/ST-118 fixture with isolated browser-suite refs, check explicit consents, simulate LOST response once and confirm key reuse!
    await merchantPage.getByRole('tab', { name: /Check delivery/i }).click()
    await merchantPage.getByRole('button', { name: /Load PO-025/i }).click()
    await merchantPage.getByLabel('Order number').fill('PO-BRW-025')
    await merchantPage.getByLabel('Invoice number').fill('ST-BRW-118')
    await merchantPage.getByText(/Approve variant/i).first().locator('input[type="checkbox"]').check()
    await merchantPage.getByText(/Approve variant/i).nth(1).locator('input[type="checkbox"]').check()
    await merchantPage.getByText(/I approve order\/invoice differences/i).locator('input[type="checkbox"]').check()
    await merchantPage.getByText(/Explicitly share resulting claim/i).locator('input[type="checkbox"]').check()
    await merchantPage.getByText(/I checked both documents and physically counted/i).locator('input[type="checkbox"]').check()

    const capturedKeys = []
    let failedOnce = false
    await merchantPage.route('**/api/merchant/receipts/confirm', async (route) => {
      const body = route.request().postDataJSON()
      capturedKeys.push(body.idempotencyKey)
      if (!failedOnce) {
        failedOnce = true
        // Let server actually commit, then simulate dropped network response!
        await route.fetch()
        return route.fulfill({ status: 502, contentType: 'application/json', body: JSON.stringify({ error: 'Simulated network drop' }) })
      }
      return route.continue()
    })

    await confirmBtn.click()
    await merchantPage.getByText(/Simulated network drop/i).waitFor({ timeout: 10_000 })
    // Retry clicking Confirm without changing fields -> MUST reuse exact same idempotencyKey!
    await confirmBtn.click()
    await merchantPage.getByText(/shortage claim created/i).waitFor({ timeout: 12_000 })
    assert.equal(capturedKeys.length, 2)
    assert.equal(capturedKeys[0], capturedKeys[1], 'Lost-response retry MUST reuse exact same idempotency key')
    await merchantPage.unroute('**/api/merchant/receipts/confirm')
    console.log('PASS · Finding 5: Lost-response retry reused identical idempotencyKey and succeeded once')

    // Supplier sees ST-BRW-118 live -> acknowledges -> Merchant sees update live!
    await supplierPage.getByText(/ST-BRW-118/).first().waitFor({ timeout: 12_000 })
    await supplierPage.getByRole('button', { name: /Acknowledge shortage/i }).first().click()
    await supplierPage.getByText(/Acknowledged 2 packs/i).waitFor({ timeout: 10_000 })
    await merchantPage.getByText(/Supplier response/i).first().waitFor({ timeout: 12_000 })
    console.log('PASS · Scenario 3 live supplier acknowledgement verified')

    // Responsive 390px check
    for (const [label, p] of [['buyer', buyerPage], ['merchant', merchantPage], ['supplier', supplierPage]]) {
      await p.setViewportSize({ width: 390, height: 844 })
      assert.equal(await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2), false, `${label} overflowed at 390px`)
    }
    console.log('PASS · Connected dashboards responsive at 390x844')

    assert.equal(stats.blockedSarvam, 0, 'Must make ZERO requests to sarvam.ai')
    assert.deepEqual(stats.pageErrors, [], `Unexpected page errors: ${stats.pageErrors.join('; ')}`)
    console.log(`PASS · Zero Sarvam requests (0), zero page errors, console errors: ${stats.consoleErrors.length}`)

    await Promise.all([buyerCtx.close(), merchantCtx.close(), supplierCtx.close()])
  } finally {
    await browser.close()
  }
}

main().catch((err) => {
  console.error('BROWSER VERIFICATION FAILED:', err)
  process.exit(1)
})
