import { profileControl } from './profile-controls.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { chromium } from 'playwright-core'

const BASE_URL = process.env.SAMATVA_BASE_URL || 'http://127.0.0.1:3528'
const DB_URL = process.env.SAMATVA_TEST_DB_URL || process.env.SUPABASE_DB_URL || ''
const SEED_PW = process.env.SAMATVA_SEED_PASSWORD || 'SamatvaLocal#2026'

assert.ok(DB_URL && !DB_URL.includes(':54322'), `Refusing to run against dev DB or missing DB_URL: ${DB_URL}`)

function psql(sql) {
  return execFileSync('psql', [DB_URL, '-t', '-A', '-v', 'ON_ERROR_STOP=1', '-c', sql], {
    encoding: 'utf8',
  }).trim()
}

function findChromium() {
  if (process.env.CHROME_EXECUTABLE && existsSync(process.env.CHROME_EXECUTABLE)) {
    return process.env.CHROME_EXECUTABLE
  }
  const cacheDir = path.join(os.homedir(), 'Library', 'Caches', 'ms-playwright')
  if (existsSync(cacheDir)) {
    for (const d of readdirSync(cacheDir).filter((x) => x.startsWith('chromium-')).sort().reverse()) {
      for (const c of [
        path.join(cacheDir, d, 'chrome-mac-arm64', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'),
        path.join(cacheDir, d, 'chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'),
      ]) {
        if (existsSync(c)) return c
      }
    }
  }
  return undefined
}

async function login(page, email, nextPath = '/home') {
  await page.goto(`${BASE_URL}/login?next=${encodeURIComponent(nextPath)}`, { waitUntil: 'networkidle' })
  await page.fill('#signin-email', email)
  await page.fill('#signin-password', SEED_PW)
  await Promise.all([
    page.waitForURL((u) => u.pathname.startsWith(nextPath.split('?')[0]), { timeout: 15_000 }),
    page.click('button[type="submit"]'),
  ])
  await page.waitForLoadState('networkidle')
}

function futureDate(days = 2) {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)
}

const browser = await chromium.launch({ headless: true, executablePath: findChromium() })
const pageErrors = []
const sarvamHits = []

function guard(page, label) {
  page.on('pageerror', (e) => pageErrors.push(`${label}: ${e.message}`))
  page.on('request', (r) => {
    if (r.url().includes('sarvam.ai')) sarvamHits.push(`${label}: ${r.url()}`)
  })
}

try {
  const dateStr = futureDate(2)

  // ── Blocker 1: Dropped service POST -> RELOAD -> retry MUST leave 1 row; mixed line independence + Explore dismiss/reload ──
  const bCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await bCtx.newPage()
  guard(page, 'buyer-recheck')

  await page.addInitScript(() => {
    window.__speech = { cancels: 0, spoken: [] }
    Object.defineProperty(window, 'speechSynthesis', {
      configurable: true,
      value: {
        cancel() { window.__speech.cancels += 1 },
        speak(u) { window.__speech.spoken.push(String(u?.text ?? '')) },
        getVoices() { return [{ name: 'Synthetic Local EN', lang: 'en-IN', localService: true }] },
      },
    })
    Object.defineProperty(window, 'SpeechSynthesisUtterance', {
      configurable: true,
      value: function (text) {
        this.text = text
        this.lang = 'en-IN'
      },
    })
  })

  await login(page, 'buyer1@samatva.local', '/home')

  let svcDrops = 0
  let firstSvcKey = null
  let retrySvcKey = null
  await page.route('**/api/services/enquiries', async (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    const payload = route.request().postDataJSON()
    if (svcDrops === 0) {
      svcDrops += 1
      firstSvcKey = payload?.idempotencyKey
      const upstream = await route.fetch()
      assert.equal(upstream.status(), 201, `Upstream service POST expected 201, got ${upstream.status()}`)
      await route.abort('failed')
      return
    }
    retrySvcKey = payload?.idempotencyKey
    return route.continue()
  })

  await page.fill('#p6-home-input', 'binding for two reports')
  await page.getByRole('button', { name: /^Review$/i }).click()
  await page.locator('[data-draft-line^="service-"]').waitFor({ timeout: 8_000 })
  await page.locator('.p6-review-panel input[type="date"]').fill(dateStr)
  await page.locator('input[placeholder*="Kothrud"]').fill('Kothrud, Pune')
  await page.waitForTimeout(450) // allow debounced draft save

  await page.getByRole('button', { name: /Request quote/i }).click()
  await page.getByText(/Connection lost|Retry safely/i).waitFor({ timeout: 8_000 })
  assert.equal(Number(psql('SELECT count(*) FROM public.service_enquiries;')), 1, 'Expected 1 committed service row after drop')

  const draftUrlAfterDrop = page.url()
  assert.ok(draftUrlAfterDrop.includes('draft='), `Expected draft URL before reload, got ${draftUrlAfterDrop}`)

  // RELOAD the same Home URL and retry the restored service request!
  await page.reload({ waitUntil: 'networkidle' })
  await page.locator('[data-draft-line^="service-"]').waitFor({ timeout: 8_000 })
  const [svcRetryRes] = await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/services/enquiries') && r.request().method() === 'POST'),
    page.getByRole('button', { name: /Request quote/i }).click(),
  ])
  const svcRetryBody = await svcRetryRes.json()
  assert.equal(retrySvcKey, firstSvcKey, `Reload must reuse persisted idempotency key (${firstSvcKey} vs ${retrySvcKey})`)
  assert.equal(svcRetryBody.enquiry?.idempotent_replay, true, `Expected idempotent_replay: true after reload`)
  assert.equal(Number(psql('SELECT count(*) FROM public.service_enquiries;')), 1, 'Reload + retry MUST NOT duplicate service enquiry!')
  await page.unroute('**/api/services/enquiries')
  console.log('PASS · Blocker 1a: Home dropped service POST -> reload -> retry reused key & kept 1 DB row')

  // Blocker 1b: Mixed request with 1 successful goods line + 1 dropped service line -> reload keeps goods sent & service uncertain!
  let mixDrop = 0
  await page.route('**/api/services/enquiries', async (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    if (mixDrop === 0) {
      mixDrop += 1
      const upstream = await route.fetch()
      assert.equal(upstream.status(), 201)
      await route.abort('failed')
      return
    }
    return route.continue()
  })
  await page.fill('#p6-home-input', '30 notebooks and binding for two reports')
  await page.getByRole('button', { name: /^Review$/i }).click()
  await page.locator('[data-draft-line="goods-sku-10"]').waitFor({ timeout: 8_000 })
  await page.locator('.p6-review-panel input[type="date"]').fill(dateStr)
  await page.locator('input[placeholder*="Kothrud"]').fill('Kothrud, Pune')
  await page.locator('[data-draft-line="goods-sku-10"] .p6-chip').first().click()
  await page.waitForTimeout(450)
  const [gRes] = await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/enquiries') && r.request().method() === 'POST'),
    page.locator('[data-draft-line="goods-sku-10"]').getByRole('button', { name: /^Ask /i }).click(),
  ])
  assert.equal(gRes.status(), 201)
  await page.locator('[data-draft-line="goods-sku-10"]').getByText(/Sent to/i).waitFor({ timeout: 8_000 })
  await page.waitForTimeout(250)
  await page.locator('[data-draft-line^="service-"]').getByRole('button', { name: /Request quote/i }).click()
  await page.locator('[data-draft-line^="service-"]').getByText(/Connection lost|Retry safely/i).waitFor({ timeout: 8_000 })
  await page.reload({ waitUntil: 'networkidle' })
  await page.locator('[data-draft-line="goods-sku-10"]').getByText(/Sent to/i).waitFor({ timeout: 8_000 })
  const [mixRetry] = await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/services/enquiries') && r.request().method() === 'POST'),
    page.locator('[data-draft-line^="service-"]').getByRole('button', { name: /Request quote/i }).click(),
  ])
  assert.equal((await mixRetry.json()).enquiry?.idempotent_replay, true)
  assert.equal(Number(psql('SELECT count(*) FROM public.service_enquiries;')), 2, 'Expected exactly 2 total service rows (1 from 1a + 1 from 1b)')
  await page.unroute('**/api/services/enquiries')
  console.log('PASS · Blocker 1b: Mixed goods (sent) + service (uncertain) survived reload independently & replayed cleanly')

  // Blocker 1c: Explore modal drop -> dismiss modal -> reopen -> retry keeps 1 row!
  await page.goto(`${BASE_URL}/explore?tab=services`, { waitUntil: 'networkidle' })
  let expDrop = 0
  await page.route('**/api/services/enquiries', async (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    if (expDrop === 0) {
      expDrop += 1
      const upstream = await route.fetch()
      assert.equal(upstream.status(), 201)
      await route.abort('failed')
      return
    }
    return route.continue()
  })
  await page.locator('article', { hasText: 'Document spiral binding' }).first().getByRole('button', { name: 'Request service quote' }).click()
  const expDlg = page.locator('section[role="dialog"]')
  await expDlg.getByLabel(/Preferred date/i).fill(dateStr)
  await expDlg.getByLabel(/Service area/i).fill('Baner, Pune')
  await expDlg.getByLabel(/Scope/i).fill('Explore drop test')
  await expDlg.getByRole('button', { name: /Send service enquiry/i }).click()
  await page.getByText(/Connection lost|Retry safely|Failed/i).waitFor({ timeout: 8_000 })
  await expDlg.getByRole('button', { name: 'Cancel' }).click()
  await page.locator('article', { hasText: 'Document spiral binding' }).first().getByRole('button', { name: 'Request service quote' }).click()
  await expDlg.getByLabel(/Preferred date/i).fill(dateStr)
  await expDlg.getByLabel(/Service area/i).fill('Baner, Pune')
  await expDlg.getByLabel(/Scope/i).fill('Explore drop test')
  const [expRetry] = await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/services/enquiries') && r.request().method() === 'POST'),
    expDlg.getByRole('button', { name: /Send service enquiry/i }).click(),
  ])
  assert.equal((await expRetry.json()).enquiry?.idempotent_replay, true)
  assert.equal(Number(psql('SELECT count(*) FROM public.service_enquiries;')), 3, 'Expected exactly 3 total service rows after Explore modal dismiss + retry')
  await page.unroute('**/api/services/enquiries')
  console.log('PASS · Blocker 1c: Explore modal drop -> dismiss -> reopen -> retry replayed cleanly (3 rows total)')

  // ── Blocker 2: Two-tab edit conflict (24 vs 28) -> View in Explore MUST BE BLOCKED with both origins shown ──
  await page.goto(`${BASE_URL}/home`, { waitUntil: 'networkidle' })
  await page.fill('#p6-home-input', '30 notebooks')
  await page.getByRole('button', { name: /^Review$/i }).click()
  await page.locator('[data-draft-line="goods-sku-10"]').waitFor({ timeout: 8_000 })
  await page.waitForFunction(() => window.location.search.includes('draft='), { timeout: 6_000 })
  const sharedDraftUrl = page.url()

  const tabB = await bCtx.newPage()
  guard(tabB, 'buyer-tabB')
  await tabB.goto(sharedDraftUrl, { waitUntil: 'networkidle' })
  await tabB.locator('[data-draft-line="goods-sku-10"]').waitFor({ timeout: 8_000 })

  // Tab A saves 24 -> 201
  const [saveARes] = await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/requests/draft') && r.request().method() === 'POST'),
    page.locator('[data-draft-line="goods-sku-10"] .p6-qty-input').fill('24'),
  ])
  assert.equal(saveARes.status(), 201, `Tab A save expected 201, got ${saveARes.status()}`)

  // Tab B edits to 28 -> 409
  const [saveBRes] = await Promise.all([
    tabB.waitForResponse((r) => r.url().includes('/api/requests/draft') && r.request().method() === 'POST'),
    tabB.locator('[data-draft-line="goods-sku-10"] .p6-qty-input').fill('28'),
  ])
  assert.equal(saveBRes.status(), 409, `Tab B conflicting save expected 409, got ${saveBRes.status()}`)
  const conflictAlert = tabB.locator('[role="alert"]').filter({ hasText: /conflict/i }).first()
  await conflictAlert.waitFor({ timeout: 6_000 })
  const conflictText = await conflictAlert.textContent()
  assert.match(conflictText || '', /28/, `Conflict banner must preserve Tab B count 28: ${conflictText}`)
  assert.match(conflictText || '', /24/, `Conflict banner must show saved count 24: ${conflictText}`)

  // Clicking View in Explore in Tab B MUST NOT navigate to /explore with stale count 24!
  await tabB.getByRole('button', { name: 'View in Explore' }).click()
  await tabB.waitForTimeout(500)
  assert.equal(new URL(tabB.url()).pathname, '/home', `Conflicted Tab B MUST stay on /home, got ${tabB.url()}`)
  await tabB.close()
  await bCtx.close()
  console.log('PASS · Blocker 2: Two-tab conflict (Tab A=24, Tab B=28 -> 409) showed both counts & blocked Explore navigation')

  // ── Blocker 3: ST-118 invoice lookup from BOTH Asha Kirana (merchant) & Sahyadri Traders (supplier) ──
  const ashaOrgId = psql("SELECT id FROM public.organizations WHERE slug = 'asha-kirana' LIMIT 1;")
  const sahOrgId = psql("SELECT id FROM public.organizations WHERE slug = 'sahyadri-traders' LIMIT 1;")
  const ashaCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const ashaPage = await ashaCtx.newPage()
  guard(ashaPage, 'asha-invoice')
  await login(ashaPage, 'asha@samatva.local', '/home')

  // Create a real shared ST-118 invoice (12 billed, 10 received -> ₹2,400 total, 2 short @ ₹200) if missing!
  let stInvId = psql("SELECT id FROM public.supplier_invoices WHERE invoice_number = 'ST-118' LIMIT 1;")
  if (!stInvId) {
    const receiptRes = await ashaPage.evaluate(async ({ shopOrgId, supplierOrgId }) => {
      const r = await fetch('/api/merchant/receipts/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          shopOrgId,
          supplierOrgId,
          supplierName: 'Sahyadri Traders',
          poNumber: 'PO-REC-118',
          invoiceNumber: 'ST-118',
          orderTotalPaise: 240000,
          invoiceTotalPaise: 240000,
          orderLines: [{ sku: 7, qty: 12, ratePaise: 20000 }],
          invoiceLines: [{ sku: 7, qty: 12, ratePaise: 20000 }],
          counts: [{ sku: 7, physicalQty: 10 }],
          countComplete: true,
          approveChanges: false,
          shareWithSupplier: true,
          documentIds: [],
          idempotencyKey: `rec-st118-${Date.now()}`,
        }),
      })
      return { status: r.status, body: await r.json().catch(() => ({})) }
    }, { shopOrgId: ashaOrgId, supplierOrgId: sahOrgId })
    assert.equal(receiptRes.status, 201, `Creating synthetic ST-118 failed: ${JSON.stringify(receiptRes)}`)
    stInvId = psql("SELECT id FROM public.supplier_invoices WHERE invoice_number = 'ST-118' LIMIT 1;")
  }
  assert.ok(stInvId, 'Expected ST-118 invoice in disposable DB')

  // Merchant: Asha Kirana -> opens /merchant?org=...&tab=2&focus=... with ST-118 highlighted
  await Promise.all([
    ashaPage.waitForResponse((r) => r.url().includes('/api/workspaces/preference') && r.status() === 200),
    (await profileControl(ashaPage, 'Switch workspace and role')).selectOption(`sell_retail:${ashaOrgId}`),
  ])
  await ashaPage.waitForURL((u) => u.pathname === '/merchant', { timeout: 10_000 })
  await ashaPage.goto(`${BASE_URL}/home`, { waitUntil: 'networkidle' })
  await ashaPage.fill('#p6-home-input', 'check ST-118 balance')
  await ashaPage.getByRole('button', { name: /^Review$/i }).click()
  await ashaPage.getByRole('link', { name: /Review invoice/i }).click()
  await ashaPage.waitForURL((u) => u.pathname === '/merchant' && u.searchParams.get('tab') === '2', { timeout: 10_000 })
  await ashaPage.locator('[data-focused="true"]', { hasText: 'ST-118' }).first().waitFor({ timeout: 8_000 })
  await ashaCtx.close()

  // Supplier: Sahyadri Traders -> MUST open /supplier?org=...&tab=invoices&focus=... (NO Access restricted!)
  const sahCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const sahPage = await sahCtx.newPage()
  guard(sahPage, 'sahyadri-invoice')
  await login(sahPage, 'sahyadri@samatva.local', '/home')
  await Promise.all([
    sahPage.waitForResponse((r) => r.url().includes('/api/workspaces/preference') && r.status() === 200),
    (await profileControl(sahPage, 'Switch workspace and role')).selectOption(`sell_wholesale:${sahOrgId}`),
  ])
  await sahPage.waitForURL((u) => u.pathname === '/supplier', { timeout: 10_000 })
  await sahPage.goto(`${BASE_URL}/home`, { waitUntil: 'networkidle' })
  await sahPage.fill('#p6-home-input', 'check ST-118 balance')
  await sahPage.getByRole('button', { name: /^Review$/i }).click()
  await sahPage.getByRole('link', { name: /Review invoice/i }).click()
  await sahPage.waitForURL((u) => u.pathname === '/supplier' && u.searchParams.get('org') === sahOrgId, { timeout: 10_000 })
  const sahText = await sahPage.locator('main').textContent()
  assert.doesNotMatch(sahText || '', /No shop access|ACCESS RESTRICTED/i, 'Supplier Review invoice MUST NOT hit Access restricted!')
  await sahPage.locator('[data-focused="true"]', { hasText: 'ST-118' }).first().waitFor({ timeout: 8_000 })
  await sahCtx.close()
  console.log('PASS · Blocker 3: ST-118 routed Asha -> /merchant (tab=2 focused) and Sahyadri -> /supplier (focused, no Access restricted)')

  // ── Blocker 4: Previously saved Marathi -> hold Selling POST across nav to /merchant (must stay MR!) -> Supplying -> release Selling -> Home MUST stay Supplying! ──
  const hybCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const hybPage = await hybCtx.newPage()
  guard(hybPage, 'hybrid-pref')
  await login(hybPage, 'buildsupply@samatva.local', '/home')
  const buildOrgId = psql("SELECT id FROM public.organizations WHERE slug = 'kothrud-buildsupply' LIMIT 1;")

  // Save Marathi on Home and reload
  await Promise.all([
    hybPage.waitForResponse((r) => r.url().includes('/api/workspaces/preference') && r.status() === 200),
    (await profileControl(hybPage, 'Language')).selectOption('mr-IN'),
  ])
  await hybPage.reload({ waitUntil: 'networkidle' })
  assert.equal(await (await profileControl(hybPage, 'Language')).inputValue(), 'mr-IN')

  // Hold the Selling preference POST while navigating /home -> /merchant -> /supplier,
  // then release the held request using ctx.route (persists cleanly across navigations).
  let releaseSelling = null
  let sellingReqs = 0
  let delayedResultPromise = null
  await hybCtx.route('**/api/workspaces/preference', async (route) => {
    const body = route.request().postDataJSON()
    if (body?.actingMode === 'sell_retail') {
      sellingReqs += 1
      if (sellingReqs === 1) {
        const held = new Promise((resolve) => { releaseSelling = resolve })
        await held
        try {
          const resp = await route.fetch({ timeout: 10_000 })
          const status = resp.status()
          const json = await resp.json().catch(() => ({}))
          if (delayedResultPromise) delayedResultPromise({ status, json })
          await route.fulfill({ response: resp }).catch(() => {})
        } catch (err) {
          if (delayedResultPromise) delayedResultPromise({ error: String(err) })
          await route.abort('failed').catch(() => {})
        }
        return
      }
      return route.continue().catch(() => {})
    }
    return route.continue().catch(() => {})
  })

  try {
    console.log('  [B4] switching to sell_retail (held)...')
    await (await profileControl(hybPage, 'Switch workspace and role')).selectOption(`sell_retail:${buildOrgId}`)
    await hybPage.waitForURL((u) => u.pathname === '/merchant', { timeout: 10_000 })
    await (await profileControl(hybPage, 'Language')).waitFor({ timeout: 8_000 })
    const merchantLang = await (await profileControl(hybPage, 'Language')).inputValue()
    console.log(`  [B4] on /merchant, lang=${merchantLang}`)
    assert.equal(merchantLang, 'mr-IN', `/merchant fell back to ${merchantLang} instead of saved mr-IN!`)

    // Select Supplying and wait for it to commit BEFORE releasing delayed Selling
    console.log('  [B4] switching to sell_wholesale...')
    const [supPrefRes] = await Promise.all([
      hybPage.waitForResponse(
        (r) => r.url().includes('/api/workspaces/preference') && r.request().postDataJSON()?.actingMode === 'sell_wholesale',
        { timeout: 10_000 },
      ),
      (await profileControl(hybPage, 'Switch workspace and role')).selectOption(`sell_wholesale:${buildOrgId}`),
    ])
    assert.equal(supPrefRes.status(), 200)
    await hybPage.waitForURL((u) => u.pathname === '/supplier', { timeout: 10_000 })
    const supLang = await (await profileControl(hybPage, 'Language')).inputValue()
    console.log(`  [B4] on /supplier, lang=${supLang}`)
    assert.equal(supLang, 'mr-IN', `/supplier fell back to ${supLang} instead of saved mr-IN!`)

    // Release delayed Selling request -> MUST be ignored and MUST NOT trigger a retry!
    if (releaseSelling) {
      const done = new Promise((resolve) => { delayedResultPromise = resolve })
      const release = releaseSelling
      releaseSelling = null
      console.log('  [B4] releasing delayed sell_retail...')
      release()
      const delayed = await Promise.race([
        done,
        new Promise((_, reject) => setTimeout(() => reject(new Error('Delayed sell_retail did not settle in 12s')), 12_000)),
      ])
      console.log(`  [B4] delayed sell_retail settled: ${JSON.stringify(delayed)}`)
      assert.equal(delayed.json?.staleIgnored, true, `Delayed Selling must return staleIgnored: true, got ${JSON.stringify(delayed)}`)
    }
    await hybPage.waitForTimeout(600)
    assert.equal(sellingReqs, 1, `Delayed Selling MUST NOT retry! Observed ${sellingReqs} Selling requests`)
  } finally {
    if (releaseSelling) {
      const release = releaseSelling
      releaseSelling = null
      release()
    }
    await hybCtx.unrouteAll({ behavior: 'ignoreErrors' }).catch(() => {})
  }

  // Reopen /home -> MUST be in Supplying (sell_wholesale), NOT Selling!
  await hybPage.goto(`${BASE_URL}/home`, { waitUntil: 'domcontentloaded' })
  await (await profileControl(hybPage, 'Switch workspace and role')).waitFor({ timeout: 8_000 })
  assert.equal(
    await (await profileControl(hybPage, 'Switch workspace and role')).inputValue(),
    `sell_wholesale:${buildOrgId}`,
    'Home reopened in Selling instead of Supplying after delayed cross-page race!',
  )
  await hybCtx.close()
  console.log('PASS · Blocker 4: Saved mr-IN persisted on /merchant & /supplier; delayed Selling ignored with 0 retries; Home reopened in Supplying')

  // ── Quote handoff + dedicated readback check ──
  const kiranOrgId = psql("SELECT id FROM public.organizations WHERE slug = 'kiran-stationery' LIMIT 1;")
  const paperOrgId = psql("SELECT id FROM public.organizations WHERE slug = 'deccan-paper-co' LIMIT 1;")
  const kCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const kPage = await kCtx.newPage()
  guard(kPage, 'kiran-restock')
  await login(kPage, 'kiran@samatva.local', '/home')
  const reqRes = await kPage.evaluate(async ({ retailerOrgId, supplierOrgId, dueDate }) => {
    const r = await fetch('/api/procurement', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        retailerOrgId,
        supplierOrgId,
        sku: 10,
        requestedQty: 12,
        cartonSize: 6,
        dueDate,
        note: 'Recheck prefill test',
        send: true,
      }),
    })
    return { status: r.status, body: await r.json().catch(() => ({})) }
  }, { retailerOrgId: kiranOrgId, supplierOrgId: paperOrgId, dueDate: dateStr })
  assert.equal(reqRes.status, 201, `Creating restock request failed: ${JSON.stringify(reqRes)}`)
  await kCtx.close()

  const supCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const supPage = await supCtx.newPage()
  guard(supPage, 'quote-readback')
  await supPage.addInitScript(() => {
    window.__speech = { cancels: 0, spoken: [] }
    Object.defineProperty(window, 'speechSynthesis', {
      configurable: true,
      value: {
        cancel() { window.__speech.cancels += 1 },
        speak(u) { window.__speech.spoken.push(String(u?.text ?? '')) },
        getVoices() { return [{ name: 'Synthetic Local EN', lang: 'en-IN', localService: true }] },
      },
    })
    Object.defineProperty(window, 'SpeechSynthesisUtterance', {
      configurable: true,
      value: function (text) { this.text = text; this.lang = 'en-IN' },
    })
  })
  await login(supPage, 'deccanpaper@samatva.local', '/home')
  await supPage.fill('#p6-home-input', 'Quote ₹30 each, two packs of six, ₹50 delivery')
  await supPage.getByRole('button', { name: /^Review$/i }).click()
  await supPage.getByText(/Draft wholesale quote/i).waitFor({ timeout: 8_000 })
  // Before choosing basis, Trade prefill MUST be locked and readback must ask for clarification!
  assert.equal(await supPage.getByRole('button', { name: /Prefill Restock #/i }).count(), 0, 'Prefill must be blocked before price basis is selected')
  assert.equal(await supPage.getByRole('link', { name: /Prefill Restock #/i }).count(), 0, 'Prefill link must be blocked before price basis is selected')
  await supPage.getByRole('button', { name: /Per unit · 12 × ₹30 \+ ₹50 = ₹410/i }).click()
  await supPage.waitForTimeout(350)
  // Follow the prefill link -> flushes draft & opens focused restock request with 2, 6, 30, 50 prefilled without auto-sending!
  await supPage.getByRole('button', { name: /Prefill Restock #/i }).first().click()
  await supPage.waitForURL((u) => u.pathname === '/procurement' && u.searchParams.has('draftQuote'), { timeout: 10_000 })
  await supPage.locator('input').first().waitFor({ timeout: 8_000 })
  const prefillInputs = await supPage.locator('input').evaluateAll((els) => els.map((e) => e.value))
  assert.ok(prefillInputs.includes('2') && prefillInputs.includes('6') && prefillInputs.includes('30') && prefillInputs.includes('50'),
    `Expected prefilled 2, 6, 30, 50 inputs on /procurement, got: ${JSON.stringify(prefillInputs)}`)
  await supCtx.close()
  console.log('PASS · Quote handoff & clarification guard: Blocked prefill until Per unit chosen, then prefilled 2/6/30/50 on /procurement')

  // ── Recovery hardening: unversioned updates rejected (DB + API), both conflict choices, second concurrent edit, failed pending-state save ──
  const recCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const recA = await recCtx.newPage()
  guard(recA, 'recovery-A')
  await login(recA, 'buyer2@samatva.local', '/home')
  await recA.fill('#p6-home-input', '30 notebooks')
  await recA.getByRole('button', { name: /^Review$/i }).click()
  await recA.waitForURL(/draft=/, { timeout: 8_000 })
  const recDraftId = new URL(recA.url()).searchParams.get('draft')
  assert.ok(recDraftId)

  // 1) API boundaries reject unversioned updates on existing drafts (409 STALE_VERSION)
  const unvApi = await recA.evaluate(async (id) => {
    const cur = await fetch(`/api/requests/draft?id=${encodeURIComponent(id)}`).then((r) => r.json())
    const dPost = await fetch('/api/requests/draft', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ draftId: id, expectedRevision: null, draft: cur.draft.draft_json }),
    })
    const rPost = await fetch('/api/requests/resolve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: 'Change notebooks to 25',
        draftId: id,
        expectedServerRevision: null,
        previousDraft: cur.draft.draft_json,
        persist: true,
      }),
    })
    return {
      draftStatus: dPost.status,
      draftCode: (await dPost.json().catch(() => ({}))).code,
      resolveStatus: rPost.status,
      resolveCode: (await rPost.json().catch(() => ({}))).code,
    }
  }, recDraftId)
  assert.equal(unvApi.draftStatus, 409)
  assert.equal(unvApi.draftCode, 'STALE_VERSION')
  assert.equal(unvApi.resolveStatus, 409)
  assert.equal(unvApi.resolveCode, 'STALE_VERSION')

  // 2) Direct Postgres RPC rejects p_expected_revision = NULL on existing draft
  const recOwnerId = psql(`SELECT user_id FROM public.request_drafts WHERE id = '${recDraftId}';`)
  assert.ok(recOwnerId, 'Expected draft owner ID')
  const rpcErr = psql(`
    BEGIN;
    SET LOCAL role TO authenticated;
    SELECT set_config('request.jwt.claims', '{"sub":"${recOwnerId}","role":"authenticated"}', true);
    DO $$
    BEGIN
      PERFORM public.save_request_draft('${recDraftId}'::uuid, NULL, 'personal', 'en-IN', '{"ok":true}'::jsonb, NULL);
      RAISE EXCEPTION 'UNEXPECTED_SUCCESS';
    EXCEPTION WHEN others THEN
      IF SQLERRM NOT LIKE '%STALE_VERSION%' THEN RAISE; END IF;
    END $$;
    ROLLBACK;
    SELECT 'OK';
  `)
  assert.ok(rpcErr.includes('OK'), `Direct RPC null-revision guard failed: ${rpcErr}`)

  // 3) Second concurrent change (21) while B reviews 24 -> Keep my edit returns 409 and refreshes to 21; then Use saved version loads 21
  const recB = await recCtx.newPage()
  guard(recB, 'recovery-B')
  await recB.goto(recA.url(), { waitUntil: 'networkidle' })
  await Promise.all([
    recA.waitForResponse((r) => r.url().endsWith('/api/requests/draft') && r.request().method() === 'POST' && r.status() === 201),
    recA.locator('.p6-qty-input').first().fill('24'),
  ])
  await Promise.all([
    recB.waitForResponse((r) => r.url().endsWith('/api/requests/draft') && r.request().method() === 'POST' && r.status() === 409),
    recB.locator('.p6-qty-input').first().fill('28'),
  ])
  await recB.locator('[role="alert"]').filter({ hasText: /24/ }).first().waitFor({ timeout: 6_000 })
  await Promise.all([
    recA.waitForResponse((r) => r.url().endsWith('/api/requests/draft') && r.request().method() === 'POST' && r.status() === 201),
    recA.locator('.p6-qty-input').first().fill('21'),
  ])
  await Promise.all([
    recB.waitForResponse((r) => r.url().endsWith('/api/requests/draft') && r.request().method() === 'POST' && r.status() === 409),
    recB.getByRole('button', { name: 'Keep my edit' }).click(),
  ])
  await recB.locator('[role="alert"]').filter({ hasText: /21/ }).first().waitFor({ timeout: 6_000 })
  await recB.getByRole('button', { name: 'Use saved version' }).click()
  assert.equal(await recB.locator('.p6-qty-input').first().inputValue(), '21')
  await recB.close()

  // 4) Failed pending-state save stops BEFORE firing POST /api/services/enquiries (0 new rows!)
  const svcBefore = Number(psql('SELECT count(*) FROM public.service_enquiries;'))
  let svcFired = 0
  await recA.fill('#p6-home-input', 'binding for two reports')
  await recA.getByRole('button', { name: /^Review$/i }).click()
  await recA.locator('[data-draft-line^="service-"]').waitFor({ timeout: 8_000 })
  await recA.locator('.p6-review-panel input[type="date"]').fill(dateStr)
  await recA.locator('input[placeholder*="Kothrud"]').fill('Baner, Pune')
  await recA.waitForTimeout(450)
  await recA.route('**/api/requests/draft', (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"Simulated save failure"}' }))
  await recA.route('**/api/services/enquiries', async (r) => {
    svcFired += 1
    return r.continue()
  })
  await recA.getByRole('button', { name: /Request quote/i }).click()
  await recA.getByText(/Could not save the retry key before sending/i).waitFor({ timeout: 6_000 })
  assert.equal(svcFired, 0, 'Service POST must NOT fire when saving pending op key failed!')
  assert.equal(Number(psql('SELECT count(*) FROM public.service_enquiries;')), svcBefore)
  await recA.unrouteAll({ behavior: 'ignoreErrors' })
  await recCtx.close()
  console.log('PASS · Recovery hardening: unversioned DB/API 409, second concurrent edit 21->409->Use saved, failed pending save sent 0 requests')

  assert.equal(pageErrors.length, 0, `Page errors: ${pageErrors.join('\n')}`)
  assert.equal(sarvamHits.length, 0, `Sarvam hits: ${sarvamHits.join('\n')}`)
  console.log('\nALL Phase 6 recheck browser regressions PASSED!')
} finally {
  await browser.close()
}
