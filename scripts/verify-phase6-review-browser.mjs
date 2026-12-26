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
const SHOT_DIR = path.resolve('docs/screenshots/phase-6')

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
  // ── Finding 1: Dropped response on POST /api/services/enquiries + retry = EXACTLY 1 row in Postgres! ──
  const bCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await bCtx.newPage()
  guard(page, 'buyer-review')

  // Stub speechSynthesis using Object.defineProperty (Chromium makes window.speechSynthesis getter-only!)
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
  // Wait for English
  const dateStr = futureDate(2)

  // Drop ONLY the response after letting the first service POST commit upstream!
  let svcPosts = 0
  await page.route('**/api/services/enquiries', async (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    svcPosts += 1
    if (svcPosts === 1) {
      const upstream = await route.fetch()
      assert.equal(upstream.status(), 201, `Expected first service POST to commit 201, got ${upstream.status()}`)
      await route.abort('failed')
      return
    }
    return route.continue()
  })

  await page.fill('#p6-home-input', 'binding for two reports')
  await page.getByRole('button', { name: /^Review$/i }).click()
  await page.locator('[data-draft-line^="service-"]').waitFor({ timeout: 8_000 })
  await page.locator('.p6-review-panel input[type="date"]').fill(dateStr)
  await page.locator('input[placeholder*="Kothrud"]').fill('Kothrud, Pune')

  await page.getByRole('button', { name: /Request quote/i }).click()
  await page.getByText(/Failed to send|Retry/i).waitFor({ timeout: 8_000 })
  const countAfterDrop = Number(psql('SELECT count(*) FROM public.service_enquiries;'))
  assert.equal(countAfterDrop, 1, `First upstream commit must have written 1 row, got ${countAfterDrop}`)

  // Retry once -> MUST replay original enquiry (total rows STAY 1!)
  const [replayRes] = await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/services/enquiries') && r.request().method() === 'POST'),
    page.getByRole('button', { name: /Request quote/i }).click(),
  ])
  const replayJson = await replayRes.json()
  assert.equal(replayRes.status(), 201, `Replay returned ${replayRes.status()}`)
  assert.equal(replayJson.enquiry?.idempotent_replay, true, 'Expected idempotent_replay: true on retry')
  const countAfterRetry = Number(psql('SELECT count(*) FROM public.service_enquiries;'))
  assert.equal(countAfterRetry, 1, `Duplicate service enquiry created! Expected 1, got ${countAfterRetry}`)

  // Conflicting reuse of the same idempotency key with a different date MUST fail with 409!
  const svcIdemKey = replayRes.request().postDataJSON()?.idempotencyKey
  const svcListingId = replayRes.request().postDataJSON()?.serviceListingId
  assert.ok(svcIdemKey && svcListingId, 'Expected idempotencyKey and serviceListingId in service POST payload')
  const conflictStatus = await page.evaluate(async ({ listingId, key, altDate }) => {
    const r = await fetch('/api/services/enquiries', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        serviceListingId: listingId,
        requestedDate: altDate,
        serviceArea: 'Kothrud, Pune',
        scopeNote: 'Conflicting reuse test',
        idempotencyKey: key,
      }),
    })
    return { status: r.status, body: await r.json().catch(() => ({})) }
  }, { listingId: svcListingId, key: svcIdemKey, altDate: futureDate(4) })
  assert.equal(conflictStatus.status, 409, `Expected 409 conflict on mismatched key reuse, got ${conflictStatus.status}: ${JSON.stringify(conflictStatus.body)}`)
  assert.equal(conflictStatus.body.code, 'IDEMPOTENCY_PAYLOAD_MISMATCH')
  const countAfterConflict = Number(psql('SELECT count(*) FROM public.service_enquiries;'))
  assert.equal(countAfterConflict, 1, 'Conflicting idempotency reuse must not create a second row')
  await page.unroute('**/api/services/enquiries')
  console.log('PASS · Finding 1: Dropped response + retry = 1 row (idempotent_replay: true); conflicting key reuse rejected 409')

  // ── Finding 2: Local qty edit 30->28 then correction "Change notebooks to 24" (NO 409!), Explore handoff & Back, 404 isolation, Discard! ──
  await page.fill('#p6-home-input', '30 notebooks and binding for two reports')
  await page.getByRole('button', { name: /^Review$/i }).click()
  await page.locator('[data-draft-line^="goods-"]').waitFor({ timeout: 8_000 })
  await page.locator('.p6-review-panel input[type="date"]').fill(dateStr)
  await page.locator('input[placeholder*="Kothrud"]').fill('Kothrud, Pune')

  // Local edit to 28
  await page.locator('[data-draft-line^="goods-"] .p6-qty-input').fill('28')
  // Immediately follow with correction -> MUST NOT return 409 STALE_VERSION!
  await page.locator('.p6-correction-form input[type="text"]').fill('Change notebooks to 24')
  const [corrRes] = await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url().includes('/api/requests/resolve') &&
        r.request().method() === 'POST' &&
        (r.request().postData() || '').includes('Change notebooks to 24'),
    ),
    page.getByRole('button', { name: /^Update$/i }).click(),
  ])
  assert.equal(corrRes.status(), 200, `Correction after local edit failed with ${corrRes.status()}`)
  const corrJson = await corrRes.json()
  assert.equal(corrJson?.draft?.lines?.find((l) => l.kind === 'goods')?.count, 24, `Server returned wrong qty: ${JSON.stringify(corrJson?.draft?.lines)}`)
  await page.waitForFunction(
    () => document.querySelector('[data-draft-line^="goods-"] .p6-qty-input')?.value === '24',
    { timeout: 5_000 },
  )

  const savedDraftUrl = page.url()
  const draftUuid = new URL(savedDraftUrl).searchParams.get('draft')
  assert.ok(draftUuid, `Expected opaque ?draft=<uuid> in URL, got ${savedDraftUrl}`)

  // Reload restores draft cleanly
  await page.reload({ waitUntil: 'networkidle' })
  assert.equal(await page.locator('[data-draft-line^="goods-"] .p6-qty-input').inputValue(), '24', 'Reload must restore qty 24')

  // View in Explore carries qty, date AND Kothrud, Pune into enquiry dialog!
  await Promise.all([
    page.waitForURL((u) => u.pathname === '/explore' && u.searchParams.get('draft') === draftUuid),
    page.getByRole('button', { name: 'View in Explore' }).click(),
  ])
  await page.waitForLoadState('networkidle')
  await page.locator('article', { hasText: 'A5 ruled notebook' }).first().getByRole('button', { name: 'Enquire' }).click()
  const dlg = page.locator('section[role="dialog"]')
  assert.equal(await dlg.getByLabel(/Quantity/i).inputValue(), '24')
  assert.equal(await dlg.getByLabel(/Needed by date/i).inputValue(), dateStr)
  assert.equal(await dlg.getByLabel(/Shop pickup area/i).inputValue(), 'Kothrud, Pune')
  await dlg.getByRole('button', { name: 'Cancel' }).click()

  // Back to draft restores /home?draft=<uuid>
  await Promise.all([
    page.waitForURL((u) => u.pathname === '/home' && u.searchParams.get('draft') === draftUuid),
    page.getByRole('link', { name: 'Back to draft' }).click(),
  ])
  assert.equal(await page.locator('[data-draft-line^="goods-"] .p6-qty-input').inputValue(), '24')

  // Another user gets 404 reading buyer's draft
  const kCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const kPage = await kCtx.newPage()
  guard(kPage, 'kiran-isolation')
  await login(kPage, 'kiran@samatva.local', '/home')
  const kReadStatus = await kPage.evaluate(async (id) => {
    const r = await fetch(`/api/requests/draft?id=${encodeURIComponent(id)}`)
    return r.status
  }, draftUuid)
  assert.equal(kReadStatus, 404, `Other user must get 404 reading draft, got ${kReadStatus}`)

  // Explicit Discard deletes draft & clears URL
  await page.getByRole('button', { name: /^Clear$/i }).click()
  await page.waitForFunction(() => !window.location.search.includes('draft='), { timeout: 5_000 })
  await page.reload({ waitUntil: 'networkidle' })
  assert.equal(await page.locator('.p6-review-panel').count(), 0, 'Discarded draft must not return on reload')
  console.log('PASS · Finding 2: Local edit + correction (no 409), reload restore, Explore date/area handoff, Back, 404 isolation, Discard')

  // ── Finding 3: SKU 0 paneer send, 25 kg basmati shop lookup, speech cancel on edit & fresh rebuild ──
  await page.fill('#p6-home-input', '200 g paneer')
  await page.getByRole('button', { name: /^Review$/i }).click()
  await page.locator('[data-draft-line="goods-sku-0"]').waitFor({ timeout: 8_000 })
  await page.locator('.p6-review-panel input[type="date"]').fill(dateStr)
  await page.locator('input[placeholder*="Kothrud"]').fill('Kothrud, Pune')
  await page.locator('[data-draft-line="goods-sku-0"] .p6-chip').first().click()
  const [pRes] = await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/enquiries') && r.request().method() === 'POST'),
    page.locator('[data-draft-line="goods-sku-0"]').getByRole('button', { name: /^Ask /i }).click(),
  ])
  assert.equal(pRes.status(), 201, `SKU 0 paneer enquiry must return 201, got ${pRes.status()}`)

  await page.fill('#p6-home-input', '25 kg basmati')
  await page.getByRole('button', { name: /^Review$/i }).click()
  await page.getByRole('button', { name: /Confirm 5 × 5 kg/i }).click()
  await page.locator('[data-draft-line="goods-sku-12"]').getByText(/Sahyadri Kitchen/i).waitFor({ timeout: 8_000 })

  // Speech cancellation + rebuilt spoken string check
  await page.fill('#p6-home-input', '30 notebooks')
  await page.getByRole('button', { name: /^Review$/i }).click()
  await page.locator('[data-draft-line="goods-sku-10"]').waitFor({ timeout: 8_000 })
  await page.evaluate(() => { window.__speech = { cancels: 0, spoken: [] } })
  await page.getByRole('button', { name: /Read summary/i }).click()
  const cancelsBefore = await page.evaluate(() => window.__speech.cancels)
  await page.locator('[data-draft-line="goods-sku-10"] .p6-qty-input').fill('28')
  const cancelsAfter = await page.evaluate(() => window.__speech.cancels)
  assert.ok(cancelsAfter > cancelsBefore, `Expected speechSynthesis.cancel() on edit (${cancelsBefore} -> ${cancelsAfter})`)
  await page.getByRole('button', { name: /Read summary/i }).click()
  const lastSpoken = await page.evaluate(() => window.__speech.spoken.at(-1) || '')
  assert.match(lastSpoken, /28/, `Rebuilt readback must say 28, got "${lastSpoken}"`)
  assert.doesNotMatch(lastSpoken, /\b30\b/, `Rebuilt readback must not repeat stale 30, got "${lastSpoken}"`)
  console.log('PASS · Finding 3: SKU 0 paneer 201, basmati confirmation kept Sahyadri Kitchen offer, immediate speech cancel & 28 readback')

  // ── Finding 4: Separate Marathi corrections ("वह्या २४ करा" then "बाइंडिंग नको") ──
  await (await profileControl(page, 'Language')).selectOption('mr-IN')
  await page.getByText('तुम्हाला काय हवे आहे?').first().waitFor({ timeout: 6_000 })
  await page.fill('#p6-home-input', 'मला शनिवारी ३० ए५ वह्या हव्या आहेत आणि दोन प्रोजेक्ट्सचं स्पायरल बाइंडिंग करून घ्यायचं आहे.')
  await page.getByRole('button', { name: 'तपासा', exact: true }).click()
  await page.locator('[data-draft-line^="goods-"]').waitFor({ timeout: 8_000 })
  await page.locator('[data-draft-line^="service-"]').waitFor({ timeout: 8_000 })

  await page.locator('.p6-correction-form input[type="text"]').fill('वह्या २४ करा')
  await page.getByRole('button', { name: 'बदला', exact: true }).click()
  await page.getByText(/24 केले|२४ केले/).waitFor({ timeout: 8_000 })
  assert.equal(await page.locator('[data-draft-line^="goods-"] .p6-qty-input').inputValue(), '24')
  assert.equal(await page.locator('[data-draft-line^="service-"]').count(), 1, 'Marathi qty edit must preserve binding!')

  await page.locator('.p6-correction-form input[type="text"]').fill('बाइंडिंग नको')
  await page.getByRole('button', { name: 'बदला', exact: true }).click()
  await page.getByText(/बाइंडिंग विनंती काढली/).waitFor({ timeout: 8_000 })
  assert.equal(await page.locator('[data-draft-line^="service-"]').count(), 0)
  assert.equal(await page.locator('[data-draft-line^="goods-"] .p6-qty-input').inputValue(), '24')
  await (await profileControl(page, 'Language')).selectOption('en-IN')
  await page.getByText('What do you need today?').first().waitFor({ timeout: 6_000 })
  console.log('PASS · Finding 4: Separate Marathi corrections preserved binding (24+2) then removed binding (24 only)')

  // ── Finding 5: Personal task scoping + monotonic reversed preference ordering! ──
  // Give Kiran an open shop task (buyer's paneer enquiry) while Kiran asks in Personal mode
  await kPage.fill('#p6-home-input', 'What needs my approval?')
  await Promise.all([
    kPage.waitForResponse((r) => r.url().includes('/api/requests/resolve')),
    kPage.getByRole('button', { name: /^Review$/i }).click(),
  ])
  await kPage.getByText(/No approvals are waiting in this workspace/i).waitFor({ timeout: 6_000 })

  // Delayed out-of-order HTTP preference race in Chromium:
  // Hold back `hi-IN`, let `en-IN` commit first, release `hi-IN`, reload -> MUST stay `en-IN`!
  let releaseDelayed = null
  let delayedHits = 0
  await page.route('**/api/workspaces/preference', async (route) => {
    const body = route.request().postDataJSON()
    if (body?.language === 'hi-IN' && delayedHits === 0) {
      delayedHits += 1
      await new Promise((resolve) => { releaseDelayed = resolve })
      return route.continue()
    }
    return route.continue()
  })
  await (await profileControl(page, 'Language')).selectOption('hi-IN')
  await page.waitForTimeout(150)
  const [newerLangRes] = await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/workspaces/preference') && r.request().postDataJSON()?.language === 'en-IN'),
    (await profileControl(page, 'Language')).selectOption('en-IN'),
  ])
  assert.equal(newerLangRes.status(), 200)
  if (releaseDelayed) {
    const [staleLangRes] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/workspaces/preference') && r.request().postDataJSON()?.language === 'hi-IN'),
      (async () => releaseDelayed())(),
    ])
    const staleJson = await staleLangRes.json()
    assert.equal(staleJson.staleIgnored, true, `Delayed hi-IN must be ignored: ${JSON.stringify(staleJson)}`)
  }
  await page.unroute('**/api/workspaces/preference')
  await page.reload({ waitUntil: 'networkidle' })
  assert.equal(await (await profileControl(page, 'Language')).inputValue(), 'en-IN', 'Reload must stay on latest en-IN after delayed hi-IN')

  // Post-reload preference change MUST persist (proves prefSeqRef seeded from profiles.preference_version!)
  const [postReloadMr] = await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/workspaces/preference') && r.status() === 200),
    (await profileControl(page, 'Language')).selectOption('mr-IN'),
  ])
  const postReloadJson = await postReloadMr.json()
  assert.equal(postReloadJson.staleIgnored, false, 'First preference click after reload must NOT be ignored as stale')
  await page.reload({ waitUntil: 'networkidle' })
  assert.equal(await (await profileControl(page, 'Language')).inputValue(), 'mr-IN', 'Post-reload preference change must persist')
  await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/workspaces/preference') && r.status() === 200),
    (await profileControl(page, 'Language')).selectOption('en-IN'),
  ])

  // Direct API proof of monotonic preference ordering (clientSeq 500 commits, stale clientSeq 499 returns staleIgnored: true)
  const prefCheck = await kPage.evaluate(async () => {
    const post = (lang, clientSeq) =>
      fetch('/api/workspaces/preference', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ organizationId: null, actingMode: 'personal', language: lang, clientSeq }),
      }).then((r) => r.json())
    const newer = await post('en-IN', 500)
    const stale = await post('hi-IN', 499)
    return { newer, stale }
  })
  assert.equal(prefCheck.newer.language, 'en-IN')
  assert.equal(prefCheck.stale.staleIgnored, true, `Stale write must be ignored: ${JSON.stringify(prefCheck)}`)
  assert.equal(prefCheck.stale.language, 'en-IN', `Stale write must not revert language: ${JSON.stringify(prefCheck)}`)
  console.log('PASS · Finding 5: Personal task scoping, delayed out-of-order hi-IN->en-IN race, post-reload seed, and stale clientSeq ignored')

  // Capture crisp 320px English header screenshot + verify zero overflow & clean right-edge spacing
  await page.setViewportSize({ width: 320, height: 740 })
  await page.goto(`${BASE_URL}/home`, { waitUntil: 'networkidle' })
  await profileControl(page, 'Language')
  const hdrMetrics = await page.evaluate(() => {
    const overflow = document.documentElement.scrollWidth > window.innerWidth + 1
    const ws = document.querySelector('.p6-select-pill')?.getBoundingClientRect()
    const lg = document.querySelector('.p6-lang-pill')?.getBoundingClientRect()
    const avatar = document.querySelector('.sam-header-avatar').getBoundingClientRect()
    return { overflow, avatarRight: avatar.right, wsRight: ws.right, lgRight: lg.right,
      visible: ws.width > 0 && lg.width > 0 && ws.left >= 0 && lg.left >= 0 && ws.bottom <= lg.top }
  })
  assert.equal(hdrMetrics.overflow, false, `320px horizontal overflow: ${JSON.stringify(hdrMetrics)}`)
  assert.ok(hdrMetrics.lgRight <= 320, `320px language selector clipped right edge: ${JSON.stringify(hdrMetrics)}`)
  assert.ok(hdrMetrics.visible && hdrMetrics.wsRight <= 320 && hdrMetrics.avatarRight <= 320,
    `320px profile controls clipped or overlapping: ${JSON.stringify(hdrMetrics)}`)
  await page.keyboard.press('Escape')
  await page.screenshot({ path: path.join(SHOT_DIR, 'home-320.png'), fullPage: false })
  console.log(`PASS · Finding 6: 320px header clean (wsRight=${Math.round(hdrMetrics.wsRight)}, lgRight=${Math.round(hdrMetrics.lgRight)} <= 320)`)

  await kCtx.close()
  await bCtx.close()

  assert.equal(pageErrors.length, 0, `Page errors: ${pageErrors.join('\n')}`)
  assert.equal(sarvamHits.length, 0, `Sarvam calls: ${sarvamHits.join('\n')}`)
  console.log('\nALL Phase 6 independent review browser probes PASSED!')
} finally {
  await browser.close()
}
