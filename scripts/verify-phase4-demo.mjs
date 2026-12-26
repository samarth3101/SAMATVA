import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import zlib from 'node:zlib'
import { chromium } from 'playwright-core'

const BASE_URL = process.env.SAMATVA_BASE_URL || 'http://127.0.0.1:3000'
const SEED_PW = process.env.SAMATVA_SEED_PASSWORD || 'SamatvaLocal#2026'
const DB_URL = process.env.SUPABASE_DB_URL || ''
const ASHA_ORG = '10000000-0000-4000-a000-000000000001'

function findChromium() {
  if (process.env.CHROME_EXECUTABLE && existsSync(process.env.CHROME_EXECUTABLE)) {
    return process.env.CHROME_EXECUTABLE
  }
  const cacheDir = path.join(os.homedir(), 'Library', 'Caches', 'ms-playwright')
  if (existsSync(cacheDir)) {
    for (const d of readdirSync(cacheDir).filter((x) => x.startsWith('chromium-')).sort().reverse()) {
      for (const candidate of [
        path.join(cacheDir, d, 'chrome-mac-arm64', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'),
        path.join(cacheDir, d, 'chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'),
      ]) {
        if (existsSync(candidate)) return candidate
      }
    }
  }
  return '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
}

// Pure-Node PNG generator producing distinct solid-color valid PNG buffers (no external packages).
const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()
function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii')
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0)
  return Buffer.concat([len, typeBuf, data, crc])
}
function makeSolidPng(r, g, b, size = 32) {
  const sig = Buffer.from('89504e470d0a1a0a', 'hex')
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 2 // RGB
  const row = Buffer.alloc(1 + size * 3)
  row[0] = 0
  for (let x = 0; x < size; x++) {
    row[1 + x * 3] = r
    row[2 + x * 3] = g
    row[3 + x * 3] = b
  }
  const raw = Buffer.concat(Array.from({ length: size }, () => row))
  return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', zlib.deflateSync(raw)), pngChunk('IEND', Buffer.alloc(0))])
}

function psql(sql) {
  if (!DB_URL) return null
  return execFileSync('psql', [DB_URL, '-t', '-A', '-v', 'ON_ERROR_STOP=1', '-c', sql], {
    encoding: 'utf8',
  }).trim()
}

async function login(page, email, nextPath) {
  await page.goto(`${BASE_URL}/login?next=${encodeURIComponent(nextPath)}`, { waitUntil: 'networkidle' })
  await page.fill('#signin-email', email)
  await page.fill('#signin-password', SEED_PW)
  await Promise.all([
    page.waitForURL((u) => u.pathname === nextPath, { timeout: 15_000 }),
    page.click('button[type="submit"]'),
  ])
  await page.waitForLoadState('networkidle')
}

async function attachGuards(page, stats) {
  await page.route('**/*', (route) => {
    if (route.request().url().includes('sarvam.ai')) {
      stats.blockedSarvam += 1
      return route.abort('blockedbyclient')
    }
    return route.continue()
  })
  page.on('pageerror', (err) => stats.pageErrors.push(err.message))
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const text = msg.text()
      if (!text.includes('favicon') && !text.includes('502') && !text.includes('500')) stats.consoleErrors.push(text)
    }
  })
}

async function main() {
  // Refuse dirty fixtures early (e.g. if verify-db-and-transactions.mjs mutated Asha's stock on the same DB!)
  if (DB_URL) {
    const oil = psql(
      `SELECT on_hand || ':' || reserved || ':' || held FROM public.stock_balances WHERE shop_org_id = '${ASHA_ORG}' AND sku = 7;`,
    )
    const st118 = psql(
      `SELECT count(*) FROM public.supplier_invoices WHERE shop_org_id = '${ASHA_ORG}' AND invoice_key = 'st118';`,
    )
    if (oil !== '0:0:0' || st118 !== '0') {
      throw new Error(
        `DIRTY_DEMO_FIXTURE: Demo requires Asha Sunflower oil = 0:0:0 and unused ST-118 (got oil=${oil}, ST-118=${st118}). Run transaction tests on a separate disposable DB, or run: SAMATVA_DISABLE_SARVAM=1 node scripts/run-phase4-demo.mjs`,
      )
    }
  }

  const startMs = Date.now()
  const stats = { blockedSarvam: 0, pageErrors: [], consoleErrors: [] }
  const browser = await chromium.launch({ executablePath: findChromium(), headless: true })

  // Distinct visibly different synthetic images (blue order, red invoice, amber discarded bill)
  const BLUE_ORDER_PNG = makeSolidPng(25, 95, 200)
  const RED_INVOICE_PNG = makeSolidPng(205, 50, 40)
  const AMBER_DISCARD_PNG = makeSolidPng(215, 145, 25)

  try {
    const buyerCtx = await browser.newContext({ viewport: { width: 1280, height: 860 } })
    const merchantCtx = await browser.newContext({ viewport: { width: 1280, height: 860 } })
    const supplierCtx = await browser.newContext({ viewport: { width: 1280, height: 860 } })
    const buyerPage = await buyerCtx.newPage()
    const merchantPage = await merchantCtx.newPage()
    const supplierPage = await supplierCtx.newPage()
    for (const p of [buyerPage, merchantPage, supplierPage]) await attachGuards(p, stats)

    // Finding 6: Install a stub Audio tracker to verify pause & no late playback on cancellation
    await buyerPage.addInitScript(() => {
      window.__audioEvents = []
      class StubAudio {
        constructor(src) {
          this.src = src
          this.currentTime = 0
          window.__audioEvents.push('create')
        }
        play() {
          window.__audioEvents.push('play')
          return Promise.resolve()
        }
        pause() {
          window.__audioEvents.push('pause')
        }
      }
      window.Audio = StubAudio
    })

    await Promise.all([
      login(buyerPage, 'buyer1@samatva.local', '/market'),
      login(merchantPage, 'asha@samatva.local', '/merchant'),
      login(supplierPage, 'sahyadri@samatva.local', '/supplier'),
    ])
    for (const p of [buyerPage, merchantPage, supplierPage]) {
      await p.getByText('Live sync').waitFor({ timeout: 12_000 })
    }
    console.log('PASS · Step 0: Buyer, Asha Kirana, and Sahyadri Traders signed in with Live sync')

    // ── STEP 1 (Findings 4 & 6): Language preservation, pack matching, scoped negation, summary invalidation ──
    const reqInput = buyerPage.getByLabel('Describe a meal or correction')

    // 1a. All 3 example buttons from empty basket (honours EN on Fresh salad!)
    await buyerPage.getByRole('button', { name: 'Fresh salad (EN)' }).click()
    await buyerPage.getByRole('heading', { name: 'Check before applying' }).waitFor({ timeout: 10_000 })
    assert.equal(await buyerPage.getByLabel('Request language').inputValue(), 'en-IN', 'English salad MUST stay en-IN')
    // Finding 6: Play summary, then remove Coriander AND verify old summary disappears immediately!
    await buyerPage.getByRole('button', { name: 'Play spoken summary' }).click()
    await buyerPage.getByText(/Simulated read-aloud/i).waitFor({ timeout: 8_000 })
    await buyerPage.getByRole('button', { name: 'Proposal remove Coriander' }).click()
    assert.equal(await buyerPage.getByText(/Simulated read-aloud/i).count(), 0, 'Summary MUST clear when last unit removed')
    // Play summary again, then increase qty AND verify summary disappears immediately!
    await buyerPage.getByRole('button', { name: 'Play spoken summary' }).click()
    await buyerPage.getByText(/Simulated read-aloud/i).waitFor({ timeout: 8_000 })
    await buyerPage.getByRole('button', { name: 'Proposal add Tomatoes' }).click()
    assert.equal(await buyerPage.getByText(/Simulated read-aloud/i).count(), 0, 'Summary MUST clear when qty changes')

    // Finding 6 (delayed readback cancellation): delay speak response, edit Tomatoes qty, release response ->
    // no stale text, NO stuck disabled controls, AND a second readback succeeds without reload!
    let releaseDelayedSpeak = null
    let speakCalls = 0
    await buyerPage.route('**/api/buyer/assist', async (route) => {
      const body = route.request().postDataJSON()
      if (body?.action === 'speak' && speakCalls === 0) {
        speakCalls += 1
        await new Promise((resolve) => { releaseDelayedSpeak = resolve })
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            audio: 'AAAA',
            text: 'STALE AUDIO TEXT',
            lang: 'en-IN',
            providerMode: 'simulated',
            providerLabel: 'STALE_DELAYED_READBACK',
          }),
        })
      }
      return route.continue()
    })
    await buyerPage.getByRole('button', { name: 'Play spoken summary' }).click()
    await buyerPage.waitForFunction(() => true)
    await buyerPage.waitForTimeout(150)
    await buyerPage.getByRole('button', { name: 'Proposal add Tomatoes' }).click()
    if (releaseDelayedSpeak) releaseDelayedSpeak()
    await buyerPage.waitForTimeout(150)
    assert.equal(await buyerPage.getByText(/STALE_DELAYED_READBACK/i).count(), 0, 'Delayed cancelled readback must never render')
    assert.equal(await buyerPage.getByRole('button', { name: 'Play spoken summary' }).isEnabled(), true, 'Read summary button must NOT stay stuck disabled')
    assert.equal(await buyerPage.getByRole('button', { name: 'Fresh salad (EN)' }).isEnabled(), true, 'Example buttons must NOT stay stuck disabled')
    assert.equal(await buyerPage.getByRole('button', { name: 'Discard proposal' }).isEnabled(), true, 'Discard button must remain enabled')
    const audioEvs = await buyerPage.evaluate(() => window.__audioEvents || [])
    assert.equal(audioEvs.includes('play'), false, `Cancelled delayed readback must NOT call audio.play(): ${JSON.stringify(audioEvs)}`)
    await buyerPage.unroute('**/api/buyer/assist')
    // Second successful readback without reloading!
    await buyerPage.getByRole('button', { name: 'Play spoken summary' }).click()
    await buyerPage.getByText(/Simulated read-aloud/i).waitFor({ timeout: 8_000 })
    await buyerPage.getByRole('button', { name: 'Discard proposal' }).click()

    await buyerPage.getByRole('button', { name: 'Aloo matar (HI)' }).click()
    await buyerPage.getByRole('heading', { name: 'Check before applying' }).waitFor({ timeout: 10_000 })
    assert.equal(await buyerPage.getByLabel('Request language').inputValue(), 'hi-IN')
    await buyerPage.getByRole('button', { name: 'Discard proposal' }).click()

    // 1b. Strict pack matching, quantity, scoped negation & unsupported items
    await buyerPage.getByLabel('Request language').selectOption('en-IN')
    await reqInput.fill('125 g tea')
    await buyerPage.getByRole('button', { name: 'Build basket' }).click()
    await buyerPage.getByRole('heading', { name: 'Check before applying' }).waitFor({ timeout: 10_000 })
    const teaText = await buyerPage.locator('.proposal-card').textContent()
    assert.ok(teaText?.includes('125 g') && !teaText?.includes('250 g'), `Expected ONLY 125 g tea, got: ${teaText}`)
    await buyerPage.getByRole('button', { name: 'Discard proposal' }).click()

    await buyerPage.getByLabel('Request language').selectOption('en-IN')
    await reqInput.fill('2 litres sunflower oil')
    await buyerPage.getByRole('button', { name: 'Build basket' }).click()
    await buyerPage.locator('.proposal-card .step b').first().waitFor({ timeout: 10_000 })
    assert.equal(await buyerPage.locator('.proposal-card .step b').first().textContent(), '2', 'Expected 2 × 1 L oil')
    await buyerPage.getByRole('button', { name: 'Discard proposal' }).click()

    await buyerPage.getByLabel('Request language').selectOption('en-IN')
    await reqInput.fill('Paneer without onions')
    await buyerPage.getByRole('button', { name: 'Build basket' }).click()
    await buyerPage.getByText(/Excluded: Onions \(500 g\)/i).waitFor({ timeout: 10_000 })
    const scopedTxt = await buyerPage.locator('.proposal-card').textContent()
    assert.ok(scopedTxt?.includes('Paneer'), 'Paneer MUST stay kept on "Paneer without onions"')
    await buyerPage.getByRole('button', { name: 'Discard proposal' }).click()

    await buyerPage.getByLabel('Request language').selectOption('en-IN')
    await reqInput.fill('paneer and yogurt')
    await buyerPage.getByRole('button', { name: 'Build basket' }).click()
    await buyerPage.getByText(/Unsupported in catalogue:.*Yogurt/i).waitFor({ timeout: 10_000 })
    await buyerPage.getByRole('button', { name: 'Discard proposal' }).click()

    // Dec 25 recheck UI cases: leading/contrast negation, half-litre, 500 g paneer, segment isolation, comma unknown & unpunctuated speech
    for (const [prompt, lang] of [
      ['बिना प्याज के पनीर', 'hi-IN'],
      ['without onions, paneer', 'en-IN'],
      ['पनीर पाहिजे पण कांदा नको', 'mr-IN'],
    ]) {
      await buyerPage.getByLabel('Request language').selectOption(lang)
      await reqInput.fill(prompt)
      await buyerPage.getByRole('button', { name: 'Build basket' }).click()
      await buyerPage.getByText(/Excluded: Onions \(500 g\)/i).waitFor({ timeout: 10_000 })
      const txt = (await buyerPage.locator('.proposal-card').textContent()) || ''
      assert.ok(txt.includes('Paneer'), `${prompt} must keep Paneer in proposal`)
      await buyerPage.getByRole('button', { name: 'Discard proposal' }).click()
    }
    await buyerPage.getByLabel('Request language').selectOption('mr-IN')
    await reqInput.fill('अर्धा लिटर तेल')
    await buyerPage.getByRole('button', { name: 'Build basket' }).click()
    await buyerPage.getByText(/Confirm pack size first/i).waitFor({ timeout: 10_000 })
    await buyerPage.getByRole('button', { name: 'Discard proposal' }).click()

    await buyerPage.getByLabel('Request language').selectOption('en-IN')
    await reqInput.fill('500 g paneer')
    await buyerPage.getByRole('button', { name: 'Build basket' }).click()
    await buyerPage.getByText(/Confirm pack size first/i).waitFor({ timeout: 10_000 })
    assert.match((await buyerPage.locator('.proposal-card').textContent()) || '', /200 g/)
    await buyerPage.getByRole('button', { name: 'Discard proposal' }).click()

    await buyerPage.getByLabel('Request language').selectOption('en-IN')
    await reqInput.fill('tea 125 g and 250 g paneer')
    await buyerPage.getByRole('button', { name: 'Build basket' }).click()
    await buyerPage.getByText(/Confirm pack size first/i).waitFor({ timeout: 10_000 })
    const mixTxt = (await buyerPage.locator('.proposal-card').textContent()) || ''
    assert.ok(mixTxt.includes('125 g') && !mixTxt.includes('250 g'), `Must NOT propose 250 g tea: ${mixTxt}`)
    await buyerPage.getByRole('button', { name: 'Discard proposal' }).click()

    await buyerPage.getByLabel('Request language').selectOption('en-IN')
    await reqInput.fill('paneer, dragonfruit')
    await buyerPage.getByRole('button', { name: 'Build basket' }).click()
    await buyerPage.getByText(/Unsupported in catalogue:.*dragonfruit/i).waitFor({ timeout: 10_000 })
    await buyerPage.getByRole('button', { name: 'Discard proposal' }).click()

    // Unpunctuated Marathi spoken demo + follow-up exclusion + manual Allow control
    await buyerPage.getByLabel('Request language').selectOption('mr-IN')
    await reqInput.fill('आज दोघांसाठी पनीरची भाजी करायची आहे कांदे घरी आहेत एक लिटर सूर्यफूल तेल पण हवंय')
    await buyerPage.getByRole('button', { name: 'Build basket' }).click()
    await buyerPage.getByText(/Excluded: Onions \(500 g\)/i).waitFor({ timeout: 10_000 })
    const unpunctTxt = (await buyerPage.locator('.proposal-card').textContent()) || ''
    assert.ok(unpunctTxt.includes('Paneer') && unpunctTxt.includes('Sunflower oil'), `Unpunctuated Marathi demo dropped items: ${unpunctTxt}`)
    await reqInput.fill('कोथिंबीर नको')
    await buyerPage.getByRole('button', { name: 'Build basket' }).click()
    await buyerPage.getByText(/Excluded: Coriander \(1 bunch\)/i).waitFor({ timeout: 10_000 })
    await buyerPage.getByText(/Excluded: Onions \(500 g\)/i).waitFor()
    await buyerPage.getByRole('button', { name: 'Allow Onions' }).click()
    assert.equal(await buyerPage.getByText(/Excluded: Onions \(500 g\)/i).count(), 0, 'Manual Allow Onions must remove exclusion pill')
    await buyerPage.getByRole('button', { name: 'Discard proposal' }).click()

    // 1c. 90-second demo Marathi request, correction preserving exclusions, loose guard, unsupported & error fallback
    await buyerPage.getByRole('button', { name: 'Paneer bhaji + oil (no onions)' }).click()
    await buyerPage.getByRole('heading', { name: 'Check before applying' }).waitFor({ timeout: 10_000 })
    await buyerPage.getByText(/Simulated provider · zero credits/i).first().waitFor()
    await buyerPage.getByText(/Excluded: Onions \(500 g\)/i).waitFor()
    const proposalText1 = await buyerPage.locator('.proposal-card').textContent()
    assert.ok(proposalText1?.includes('Sunflower oil'), 'Proposal must include Sunflower oil 1 L')

    await reqInput.fill('कोथिंबीर नको')
    await buyerPage.getByRole('button', { name: 'Build basket' }).click()
    await buyerPage.getByText(/Excluded: Coriander \(1 bunch\)/i).waitFor({ timeout: 10_000 })
    await buyerPage.getByText(/Excluded: Onions \(500 g\)/i).waitFor()

    await reqInput.fill('दोन टोमॅटो')
    await buyerPage.getByRole('button', { name: 'Build basket' }).click()
    await buyerPage.getByText(/Confirm pack size first/i).waitFor({ timeout: 10_000 })

    await reqInput.fill('दूध हवंय')
    await buyerPage.getByRole('button', { name: 'Build basket' }).click()
    await buyerPage.getByText(/Unsupported in catalogue: Milk/i).waitFor({ timeout: 10_000 })

    await buyerPage.route('**/api/buyer/assist', (route) =>
      route.fulfill({ status: 502, contentType: 'application/json', body: JSON.stringify({ error: 'Simulated provider outage. Edit basket manually.' }) }),
    )
    await reqInput.fill('अजून काही')
    await buyerPage.getByRole('button', { name: 'Build basket' }).click()
    await buyerPage.getByText(/Simulated provider outage/i).waitFor({ timeout: 10_000 })
    await buyerPage.unroute('**/api/buyer/assist')

    await buyerPage.getByRole('button', { name: 'Discard proposal' }).click()
    await buyerPage.getByRole('button', { name: 'Paneer bhaji + oil (no onions)' }).click()
    await buyerPage.getByRole('button', { name: /Apply proposed basket/i }).click()
    await buyerPage.getByText(/Applied 5 pack line/i).waitFor({ timeout: 10_000 })
    console.log('PASS · Step 1 (Findings 4 & 6): Language, pack size, oil qty, scoped negation, yogurt flag, summary invalidation & error fallback')

    // ── STEP 2 (Finding 2): Asha ineligible; Ravi Stores pinned at ₹361 / 3–5 pm ──
    const ashaQuoteBtn = buyerPage.locator('button.quote', { hasText: 'Asha Kirana' })
    await ashaQuoteBtn.waitFor({ timeout: 10_000 })
    assert.equal(await ashaQuoteBtn.isDisabled(), true, 'Asha Kirana must be disabled before oil receipt')
    assert.match((await ashaQuoteBtn.textContent()) || '', /Short on Sunflower oil \(1 L\)/i)
    const pickedBefore = buyerPage.locator('button.quote[aria-pressed="true"]')
    await pickedBefore.waitFor({ timeout: 10_000 })
    const pickedBeforeTxt = (await pickedBefore.textContent()) || ''
    assert.match(pickedBeforeTxt, /Ravi Stores.*3–5 pm.*₹361/, `Expected Ravi Stores pinned at ₹361 / 3–5 pm, got: ${pickedBeforeTxt}`)
    const reqBtnBefore = (await buyerPage.getByRole('button', { name: /Request order/i }).textContent()) || ''
    assert.match(reqBtnBefore, /₹361/, `Expected Request order · ₹361 before Asha receipt, got: ${reqBtnBefore}`)
    console.log('PASS · Step 2 (Finding 2): Asha disabled (missing 1 L oil); Ravi Stores pinned at ₹361, 3–5 pm IST')

    // ── STEP 3 (Findings 1, 3, 5): Discarded upload isolation, distinct preview restore, sequential typing, unshared privacy, retry ──
    await merchantPage.getByRole('tab', { name: /Check delivery/i }).click()
    const orderSheet = merchantPage.locator('section.sheet').nth(0)
    const invoiceSheet = merchantPage.locator('section.sheet').nth(1)

    // 3a. Upload failure surfaces clearly without claiming saved image (Finding 3)
    await merchantPage.getByLabel('Invoice upload').setInputFiles({
      name: 'fail-once.png',
      mimeType: 'image/png',
      buffer: AMBER_DISCARD_PNG,
    })
    await merchantPage.route('**/api/merchant/documents/extract', (route) =>
      route.fulfill({
        status: 502,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Private storage upload failed.', code: 'STORAGE_UPLOAD_FAILED' }),
      }),
    )
    await merchantPage.getByRole('button', { name: /Read invoice \(simulated\)/i }).click()
    await invoiceSheet.getByText(/Upload failed · not saved/i).waitFor({ timeout: 10_000 })
    await merchantPage.unroute('**/api/merchant/documents/extract')

    // 3b-manual (Finding 3 Case 1): Attach photo, SKIP Read invoice, type INV-MANUAL-ONLY, save, reload, resume -> image MUST survive!
    await merchantPage.getByRole('button', { name: /Start blank/i }).click()
    await merchantPage.getByLabel('Invoice upload').setInputFiles({
      name: 'manual-only.png',
      mimeType: 'image/png',
      buffer: AMBER_DISCARD_PNG,
    })
    await invoiceSheet.getByText(/Image attached · manual review/i).waitFor({ timeout: 10_000 })
    await merchantPage.getByLabel('Invoice number').fill('INV-MANUAL-ONLY')
    await merchantPage.getByRole('button', { name: /Save draft & count later/i }).click()
    await merchantPage.getByText(/Saved draft/i).waitFor({ timeout: 10_000 })
    await merchantPage.reload({ waitUntil: 'networkidle' })
    await merchantPage.getByRole('tab', { name: /Check delivery/i }).click()
    await merchantPage.getByRole('button', { name: 'Resume' }).first().click()
    assert.equal(await merchantPage.getByLabel('Invoice number').inputValue(), 'INV-MANUAL-ONLY')
    await merchantPage.waitForFunction(
      () => {
        const img = document.querySelectorAll('section.sheet')[1]?.querySelector('img')
        return Boolean(img && img.src.includes('/storage/v1/object/sign/supplier-docs/') && img.complete && img.naturalWidth > 0)
      },
      { timeout: 12_000 },
    )
    await merchantPage.getByRole('button', { name: 'Discard' }).first().click()
    await merchantPage.getByText(/Draft discarded/i).waitFor({ timeout: 10_000 })

    // 3b. Upload discarded amber bill -> save draft -> reload -> resume -> discard (Finding 1)
    await merchantPage.getByLabel('Invoice upload').setInputFiles({
      name: 'whatsapp-bill.png',
      mimeType: 'image/png',
      buffer: AMBER_DISCARD_PNG,
    })
    await merchantPage.getByRole('button', { name: /Read invoice \(simulated\)/i }).click()
    await merchantPage.getByText(/Auto-OCR is disabled in simulated mode/i).first().waitFor({ timeout: 10_000 })
    await merchantPage.getByRole('button', { name: /Save draft & count later/i }).click()
    await merchantPage.getByText(/Saved draft/i).waitFor({ timeout: 10_000 })
    await merchantPage.reload({ waitUntil: 'networkidle' })
    await merchantPage.getByRole('tab', { name: /Check delivery/i }).click()
    await merchantPage.getByRole('button', { name: 'Resume' }).first().click()
    await merchantPage.getByText(/Image saved · manual review/i).first().waitFor({ timeout: 10_000 })
    await merchantPage.getByRole('button', { name: 'Discard' }).first().click()
    await merchantPage.getByText(/Draft discarded/i).waitFor({ timeout: 10_000 })

    // 3c. Two visibly different files (blue order, red invoice) -> save draft -> load example -> resume -> private previews restored (Finding 3)
    await merchantPage.getByLabel('Order upload').setInputFiles({
      name: 'order-blue.png',
      mimeType: 'image/png',
      buffer: BLUE_ORDER_PNG,
    })
    await merchantPage.getByRole('button', { name: /Read order \(simulated\)/i }).click()
    await orderSheet.getByText(/Image saved · manual review/i).waitFor({ timeout: 10_000 })
    await merchantPage.getByLabel('Invoice upload').setInputFiles({
      name: 'invoice-red.png',
      mimeType: 'image/png',
      buffer: RED_INVOICE_PNG,
    })
    await merchantPage.getByRole('button', { name: /Read invoice \(simulated\)/i }).click()
    await invoiceSheet.getByText(/Image saved · manual review/i).waitFor({ timeout: 10_000 })
    await merchantPage.getByRole('button', { name: /Save draft & count later/i }).click()
    await merchantPage.getByText(/Saved draft/i).waitFor({ timeout: 10_000 })

    // Switch away to sample example (/order-mr.png + /invoice-en.png)
    await merchantPage.getByRole('button', { name: /Load PO-025/i }).click()
    assert.match((await invoiceSheet.locator('img').getAttribute('src')) || '', /\/invoice-en\.png/)

    // Resume saved draft: assert private signed URLs (NOT example PNGs!) and distinct colors!
    await merchantPage.getByRole('button', { name: 'Resume' }).first().click()
    await merchantPage.waitForFunction(
      () => {
        const imgs = Array.from(document.querySelectorAll('section.sheet img'))
        return imgs.length === 2 && imgs.every((img) => img.src.includes('/storage/v1/object/sign/supplier-docs/') && img.complete && img.naturalWidth > 0)
      },
      { timeout: 12_000 },
    )
    const [ordSrc, invSrc] = await merchantPage.locator('section.sheet img').evaluateAll((els) => els.map((e) => e.getAttribute('src') || ''))
    assert.notEqual(ordSrc, invSrc, 'Order and Invoice sheets MUST load distinct private signed URLs')
    assert.ok(!ordSrc.includes('/order-mr.png') && !invSrc.includes('/invoice-en.png'), 'Resumed draft must NEVER display stale example images')
    // Verify distinct downloaded image bytes (avoids cross-origin canvas taint) AND exact DB path match per sheet!
    const [ordImgRes, invImgRes] = await Promise.all([fetch(ordSrc), fetch(invSrc)])
    assert.equal(ordImgRes.status, 200, 'Order signed preview URL must return HTTP 200')
    assert.equal(invImgRes.status, 200, 'Invoice signed preview URL must return HTTP 200')
    const [ordBytes, invBytes] = await Promise.all([
      ordImgRes.arrayBuffer().then((b) => Buffer.from(b)),
      invImgRes.arrayBuffer().then((b) => Buffer.from(b)),
    ])
    assert.ok(ordBytes.length > 0 && invBytes.length > 0)
    assert.equal(ordBytes.equals(invBytes), false, 'Order (blue) and Invoice (red) previews MUST have distinct image bytes')
    if (DB_URL) {
      const ordPath = psql(`SELECT storage_path FROM public.supplier_documents WHERE original_filename = 'order-blue.png' ORDER BY created_at DESC LIMIT 1;`)
      const invPath = psql(`SELECT storage_path FROM public.supplier_documents WHERE original_filename = 'invoice-red.png' ORDER BY created_at DESC LIMIT 1;`)
      assert.ok(ordPath && ordSrc.includes(ordPath), `Order sheet must render order-blue.png (${ordPath}), got: ${ordSrc}`)
      assert.ok(invPath && invSrc.includes(invPath), `Invoice sheet must render invoice-red.png (${invPath}), got: ${invSrc}`)
    }

    // Finding 3 Case 2: Fail Invoice preview ONCE while DELAYING Order preview;
    // click Retry preview on Invoice BEFORE releasing Order preview -> BOTH photos render, 0 spinners, 0 retry buttons!
    await merchantPage.getByRole('button', { name: /Start blank/i }).click()
    let releaseOrderPreview = null
    let failedInvOnce = false
    const ordDocIdDb = DB_URL
      ? psql(`SELECT id FROM public.supplier_documents WHERE original_filename = 'order-blue.png' ORDER BY created_at DESC LIMIT 1;`)
      : ''
    const invDocIdDb = DB_URL
      ? psql(`SELECT id FROM public.supplier_documents WHERE original_filename = 'invoice-red.png' ORDER BY created_at DESC LIMIT 1;`)
      : ''
    await merchantPage.route('**/api/merchant/documents/preview', async (route) => {
      const body = route.request().postDataJSON()
      if (ordDocIdDb && body?.documentId === ordDocIdDb && !releaseOrderPreview) {
        await new Promise((resolve) => { releaseOrderPreview = resolve })
        return route.continue()
      }
      if (invDocIdDb && body?.documentId === invDocIdDb && !failedInvOnce) {
        failedInvOnce = true
        return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Preview temporarily unavailable.' }) })
      }
      return route.continue()
    })
    await merchantPage.getByRole('button', { name: 'Resume' }).first().click()
    await invoiceSheet.getByRole('button', { name: 'Retry preview' }).waitFor({ timeout: 10_000 })
    // Retry Invoice BEFORE releasing Order!
    await invoiceSheet.getByRole('button', { name: 'Retry preview' }).click()
    await merchantPage.waitForFunction(
      () => {
        const img = document.querySelectorAll('section.sheet')[1]?.querySelector('img')
        return Boolean(img && img.src.includes('/storage/v1/object/sign/supplier-docs/') && img.complete && img.naturalWidth > 0)
      },
      { timeout: 10_000 },
    )
    if (releaseOrderPreview) releaseOrderPreview()
    await merchantPage.waitForFunction(
      () => {
        const imgs = Array.from(document.querySelectorAll('section.sheet img'))
        return imgs.length === 2 && imgs.every((img) => img.src.includes('/storage/v1/object/sign/supplier-docs/') && img.complete && img.naturalWidth > 0)
      },
      { timeout: 12_000 },
    )
    await merchantPage.unroute('**/api/merchant/documents/preview')
    assert.equal(await merchantPage.getByText(/Loading private preview/i).count(), 0, 'Zero loading indicators must remain after both previews settle')
    assert.equal(await merchantPage.getByRole('button', { name: 'Retry preview' }).count(), 0, 'Zero retry buttons must remain after both previews settle')
    await merchantPage.getByRole('button', { name: 'Discard' }).first().click()
    await merchantPage.getByText(/Draft discarded/i).waitFor({ timeout: 10_000 })
    console.log('PASS · Step 3a–c (Findings 1 & 3): Manual-only photo restore, upload guard, discarded isolation, independent per-sheet previews & Retry preview')

    // 3d. Finding 5: Start blank, sequential typing + backspace + multiple edits on BOTH sheets -> save draft returns 201 & status <= 80 chars!
    await merchantPage.getByRole('button', { name: /Start blank/i }).click()
    const ordRef = merchantPage.getByLabel('Order number')
    const invRef = merchantPage.getByLabel('Invoice number')
    await ordRef.pressSequentially('PO-12345678')
    await ordRef.press('Backspace')
    await ordRef.pressSequentially('8')
    await orderSheet.getByLabel('Total (₹)').pressSequentially('500')
    await invRef.pressSequentially('INV-12345678')
    await invRef.press('Backspace')
    await invRef.press('Backspace')
    await invRef.pressSequentially('78')
    await invoiceSheet.getByLabel('Total (₹)').pressSequentially('500')
    await merchantPage.getByLabel('Order pack 1').selectOption('6')
    await merchantPage.getByLabel('Invoice pack 1').selectOption('6')
    const statusTexts = await merchantPage.locator('section.sheet .stamp').allTextContents()
    for (const s of statusTexts) assert.ok(s.length <= 80, `Sheet status exceeded 80 chars: "${s}" (${s.length})`)
    const draftResPromise = merchantPage.waitForResponse((r) => r.url().includes('/api/merchant/receipts/draft') && r.request().method() === 'POST')
    await merchantPage.getByRole('button', { name: /Save draft & count later/i }).click()
    const draftRes = await draftResPromise
    assert.equal(draftRes.status(), 201, `Sequential typing draft save MUST return 201, got ${draftRes.status()}`)
    const draftPayload = draftRes.request().postDataJSON()
    assert.ok(draftPayload.orderPageStatus.length <= 80 && draftPayload.invoicePageStatus.length <= 80)
    await merchantPage.getByRole('button', { name: 'Discard' }).first().click()
    await merchantPage.getByText(/Draft discarded/i).waitFor({ timeout: 10_000 })
    console.log('PASS · Step 3d (Finding 5): Sequential typing + backspace + multi-field edits save draft with HTTP 201')

    // 3e. Unshared shortage claim stays private AND sends empty documentIds (Finding 1)
    await merchantPage.getByRole('button', { name: /Start blank/i }).click()
    await merchantPage.getByLabel('Linked supplier (optional)').selectOption({ label: 'Sahyadri Traders (Pune)' })
    await merchantPage.getByLabel('Order number').fill('PO-P4-PRIV')
    await orderSheet.getByLabel('Total (₹)').fill('50')
    await merchantPage.getByLabel('Order pack 1').selectOption('6')
    await merchantPage.getByLabel('Order qty 1').fill('1')
    await merchantPage.getByLabel('Order rate 1').fill('50')
    await merchantPage.getByLabel('Invoice number').fill('ST-P4-PRIV')
    await invoiceSheet.getByLabel('Total (₹)').fill('50')
    await merchantPage.getByLabel('Invoice pack 1').selectOption('6')
    await merchantPage.getByLabel('Invoice qty 1').fill('1')
    await merchantPage.getByLabel('Invoice rate 1').fill('50')
    await merchantPage.getByLabel('Physical count row 1').fill('0')
    const shareBox = merchantPage.getByText(/Explicitly share resulting claim/i).locator('input[type="checkbox"]')
    assert.equal(await shareBox.isChecked(), false, 'Sharing must default unchecked')
    await merchantPage.getByText(/I checked both documents and physically counted/i).locator('input[type="checkbox"]').check()
    const privConfirmPromise = merchantPage.waitForResponse((r) => r.url().includes('/api/merchant/receipts/confirm') && r.request().method() === 'POST')
    await merchantPage.getByRole('button', { name: /Confirm receipt & update stock/i }).click()
    const privConfirmRes = await privConfirmPromise
    assert.equal(privConfirmRes.status(), 201)
    assert.deepEqual(privConfirmRes.request().postDataJSON().documentIds, [], 'Blank order after discard MUST send empty documentIds')
    await merchantPage.getByText(/ST-P4-PRIV/).first().waitFor({ timeout: 10_000 })
    await supplierPage.getByRole('button', { name: /Refresh/i }).click()
    await supplierPage.waitForTimeout(600)
    assert.equal(await supplierPage.getByText(/ST-P4-PRIV/).count(), 0, 'Unshared claim must remain hidden from supplier')

    // 3f. Verify in Postgres (when SUPABASE_DB_URL set) that discarded whatsapp-bill.png is NEVER linked to PO-P4-PRIV!
    if (DB_URL) {
      const joinRow = psql(
        `SELECT sd.original_filename || '|' || sd.review_status || '|' || coalesce(po.po_number, 'NONE')
         FROM public.supplier_documents sd
         LEFT JOIN public.purchase_orders po ON po.id = sd.po_id
         WHERE sd.original_filename = 'whatsapp-bill.png';`,
      )
      assert.equal(joinRow, 'whatsapp-bill.png|discarded|NONE', `Discarded doc leaked to PO: ${joinRow}`)
      const privDocs = psql(
        `SELECT count(*) FROM public.supplier_documents sd
         JOIN public.purchase_orders po ON po.id = sd.po_id
         WHERE po.po_number = 'PO-P4-PRIV';`,
      )
      assert.equal(privDocs, '0', 'PO-P4-PRIV must have ZERO linked documents')
      console.log('PASS · Step 3f (Finding 1 DB): whatsapp-bill.png stayed discarded with po_id=NULL; PO-P4-PRIV has 0 docs')
    }

    // 3g. Confirm PO-025 / ST-118 with duplicate retry idempotency
    await merchantPage.getByRole('tab', { name: /Check delivery/i }).click()
    await merchantPage.getByRole('button', { name: /Load PO-025/i }).click()
    await merchantPage.getByText(/Approve variant/i).first().locator('input[type="checkbox"]').check()
    await merchantPage.getByText(/Approve variant/i).nth(1).locator('input[type="checkbox"]').check()
    await merchantPage.getByText(/I approve order\/invoice differences/i).locator('input[type="checkbox"]').check()
    await merchantPage.getByText(/Explicitly share resulting claim/i).locator('input[type="checkbox"]').check()
    await merchantPage.getByText(/I checked both documents and physically counted/i).locator('input[type="checkbox"]').check()

    let failedOnce = false
    const keys = []
    await merchantPage.route('**/api/merchant/receipts/confirm', async (route) => {
      keys.push(route.request().postDataJSON().idempotencyKey)
      if (!failedOnce) {
        failedOnce = true
        await route.fetch()
        return route.fulfill({ status: 502, contentType: 'application/json', body: JSON.stringify({ error: 'Dropped response' }) })
      }
      return route.continue()
    })
    const confirmBtn = merchantPage.getByRole('button', { name: /Confirm receipt & update stock/i })
    await confirmBtn.click()
    await merchantPage.getByText(/Dropped response/i).waitFor({ timeout: 10_000 })
    await confirmBtn.click()
    await merchantPage.getByText(/shortage claim created/i).waitFor({ timeout: 12_000 })
    await merchantPage.unroute('**/api/merchant/receipts/confirm')
    assert.equal(keys.length, 2)
    assert.equal(keys[0], keys[1], 'Duplicate retry must reuse identical idempotency key')
    console.log('PASS · Step 3g: PO-025/ST-118 confirmed once (retry safe)')

    // ── STEP 4 (Finding 2): Asha recovers live WITHOUT changing pinned Ravi Stores until explicitly clicked! ──
    await buyerPage.getByText(/This shop can now fill your basket/i).waitFor({ timeout: 14_000 })
    const stillPinnedTxt = (await buyerPage.locator('button.quote[aria-pressed="true"]').textContent()) || ''
    assert.match(stillPinnedTxt, /Ravi Stores.*3–5 pm.*₹361/, `Seller SILENTLY switched before selection! Got: ${stillPinnedTxt}`)
    const reqBtnStillRavi = (await buyerPage.getByRole('button', { name: /Request order/i }).textContent()) || ''
    assert.match(reqBtnStillRavi, /₹361/, `Order button changed before explicit selection! Got: ${reqBtnStillRavi}`)

    // NOW explicitly select Asha Kirana and assert quote + POST payload switch!
    await buyerPage.getByRole('button', { name: 'Select Asha Kirana' }).click()
    const pickedAshaTxt = (await buyerPage.locator('button.quote[aria-pressed="true"]').textContent()) || ''
    assert.match(pickedAshaTxt, /Asha Kirana.*2–4 pm.*₹322/, `Expected Asha Kirana at ₹322 / 2–4 pm after selection, got: ${pickedAshaTxt}`)
    const reqBtnAsha = (await buyerPage.getByRole('button', { name: /Request order/i }).textContent()) || ''
    assert.match(reqBtnAsha, /₹322/, `Expected Request order · ₹322 after explicit selection, got: ${reqBtnAsha}`)

    const orderReqPromise = buyerPage.waitForRequest((r) => r.url().includes('/api/buyer/orders') && r.method() === 'POST')
    await buyerPage.getByRole('button', { name: /Request order/i }).click()
    const orderReq = await orderReqPromise
    assert.equal(orderReq.postDataJSON().shopOrgId, ASHA_ORG, 'Actual order payload must target explicitly selected Asha Kirana')
    await buyerPage.getByText(/requested at Asha Kirana/i).waitFor({ timeout: 10_000 })

    async function waitOilRow(expectedCells, label) {
      const deadline = Date.now() + 12_000
      let lastCells = []
      while (Date.now() < deadline) {
        const tds = await merchantPage
          .locator('table')
          .first()
          .locator('tbody tr', { hasText: 'Sunflower oil' })
          .locator('td')
          .allTextContents()
        lastCells = tds.map((s) => s.trim())
        if (expectedCells.every((val, i) => lastCells[i] === val)) return lastCells
        await merchantPage.waitForTimeout(250)
      }
      const dbRow = psql(`select on_hand||':'||reserved||':'||held from public.stock_balances where shop_org_id='${ASHA_ORG}' and sku=7`)
      throw new Error(`Timed out waiting for oil row (${label}): UI=${JSON.stringify(lastCells)} DB="${dbRow}"`)
    }

    await merchantPage.getByRole('tab', { name: /Orders & stock/i }).click()
    await merchantPage.getByRole('button', { name: /Accept & reserve/i }).first().click()
    await buyerPage.locator('.conn-chip', { hasText: 'Accepted' }).first().waitFor({ timeout: 12_000 })
    const oilRowAccepted = await waitOilRow(['10', '1', '0', '9'], 'after accept')
    assert.deepEqual(oilRowAccepted.slice(0, 4), ['10', '1', '0', '9'])

    await merchantPage.getByRole('button', { name: /Mark ready/i }).first().click()
    await buyerPage.locator('.conn-chip', { hasText: 'Ready' }).first().waitFor({ timeout: 12_000 })
    await merchantPage.getByRole('button', { name: /Complete handoff/i }).first().click()
    await buyerPage.locator('.conn-chip', { hasText: 'Completed' }).first().waitFor({ timeout: 12_000 })
    const oilRowDone = await waitOilRow(['9', '0', '0', '9'], 'after handoff')
    assert.deepEqual(oilRowDone.slice(0, 4), ['9', '0', '0', '9'])
    console.log('PASS · Step 4 (Finding 2): Ravi Stores stayed pinned at ₹361 until Select Asha Kirana; payload matched ₹322 Asha; oil 10->9->9')

    // ── STEP 5: Supplier acknowledges 2 (zero stock change) -> Mixed 14 arrival -> 23 oil, ₹1,800 bill separate from ₹300 claim ──
    await supplierPage.getByText(/ST-118/).first().waitFor({ timeout: 12_000 })
    await supplierPage.getByRole('button', { name: /Acknowledge shortage/i }).first().click()
    await supplierPage.getByText(/Acknowledged 2 packs/i).waitFor({ timeout: 10_000 })
    await merchantPage.getByRole('button', { name: /Refresh/i }).click()
    const oilAfterPromise = await waitOilRow(['9', '0', '0', '9'], 'after supplier promise')
    assert.deepEqual(oilAfterPromise.slice(0, 4), ['9', '0', '0', '9'])

    await merchantPage.getByRole('tab', { name: /Supplier claims/i }).click()
    const st118Card = merchantPage.locator('section.panel', { hasText: 'ST-118' }).last()
    await st118Card.getByText(/Supplier response/i).waitFor({ timeout: 10_000 })
    await st118Card.getByText('Arrived with a new purchase?').click()
    await st118Card.getByLabel('New PO #').fill('PO-026')
    await st118Card.getByLabel('New Invoice #').fill('ST-119')
    await st118Card.getByLabel('New qty billed').fill('12')
    await st118Card.getByLabel('New rate (₹)').fill('150')
    await st118Card.getByLabel('Total unloaded').fill('14')
    await st118Card.getByRole('button', { name: /Confirm both allocations/i }).click()
    await merchantPage.getByText(/Available: 23/i).waitFor({ timeout: 12_000 })

    const invRow119 = await merchantPage.locator('table').first().locator('tbody tr', { hasText: 'ST-119' }).textContent()
    assert.match(invRow119 || '', /₹1,800/, `Expected ST-119 newly billed ₹1,800, got: ${invRow119}`)
    await merchantPage.getByText(/Resolved ₹300 \(2 replaced\)/i).first().waitFor({ timeout: 10_000 })
    await merchantPage.getByRole('tab', { name: /Orders & stock/i }).click()
    const oilFinal = await merchantPage.locator('table').first().locator('tbody tr', { hasText: 'Sunflower oil' }).textContent()
    assert.match(oilFinal || '', /23.*0.*0.*23/, `Expected final oil 23/0/0/23, got: ${oilFinal}`)
    console.log('PASS · Step 5: Promise left oil at 9; mixed 14-bottle arrival finished at 23 oil, ₹1,800 ST-119 separate from ₹300 resolved ST-118 claim')

    for (const [label, p] of [['buyer', buyerPage], ['merchant', merchantPage], ['supplier', supplierPage]]) {
      await p.setViewportSize({ width: 390, height: 844 })
      assert.equal(await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2), false, `${label} overflowed at 390px`)
    }
    assert.equal(stats.blockedSarvam, 0, 'Must make ZERO Sarvam requests')
    assert.deepEqual(stats.pageErrors, [], `Page errors: ${stats.pageErrors.join('; ')}`)
    assert.deepEqual(stats.consoleErrors, [], `Console errors: ${stats.consoleErrors.join('; ')}`)
    const elapsedSec = ((Date.now() - startMs) / 1000).toFixed(1)
    console.log(`\nALL PHASE 4 DEMO + STABILIZATION REGRESSIONS PASSED in ${elapsedSec}s (0 Sarvam calls, 0 page errors, 0 console errors)`)

    await Promise.all([buyerCtx.close(), merchantCtx.close(), supplierCtx.close()])
  } finally {
    await browser.close()
  }
}

main().catch((err) => {
  console.error('PHASE 4 DEMO FAILED:', err)
  process.exit(1)
})
