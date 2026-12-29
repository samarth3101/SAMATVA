import { reviewHome } from './home-review.mjs'
import { profileControl } from './profile-controls.mjs'
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright-core'
import { findChromium } from './chromium.mjs'

const BASE_URL = process.env.SAMATVA_BASE_URL || 'http://127.0.0.1:3528'
const SEED_PW = process.env.SAMATVA_SEED_PASSWORD || 'SamatvaLocal#2026'
const SHOT_DIR = path.resolve('docs/screenshots/phase-6')
mkdirSync(SHOT_DIR, { recursive: true })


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

async function checkNoOverflow(page, label) {
  const res = await page.evaluate(() => ({
    scrollW: document.documentElement.scrollWidth,
    clientW: document.documentElement.clientWidth,
  }))
  assert.ok(
    res.scrollW <= res.clientW + 1,
    `Horizontal overflow at ${label}: scrollWidth=${res.scrollW} > clientWidth=${res.clientW}`,
  )
}

function futureDate(daysAhead = 2) {
  const d = new Date(Date.now() + daysAhead * 86_400_000)
  return d.toISOString().slice(0, 10)
}

function futureLocalDateTime(hoursAhead = 24) {
  const d = new Date(Date.now() + hoursAhead * 3600_000)
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

const executablePath = findChromium()
const browser = await chromium.launch({ headless: true, executablePath })
const pageErrors = []
const sarvamHits = []
const privatePayloadLeaks = []

function guard(page, label) {
  page.on('pageerror', (e) => pageErrors.push(`${label}: ${e.message}`))
  page.on('request', (r) => {
    if (r.url().includes('sarvam.ai')) sarvamHits.push(`${label}: ${r.url()}`)
  })
}

try {
  // ── Check 01 & 13: New personal user /home at 320, 390, 430, 768, 1440 px + EN/HI/MR ──
  const mobCtx = await browser.newContext({ viewport: { width: 390, height: 844 } })
  const mob = await mobCtx.newPage()
  guard(mob, 'mobile-buyer')
  // Deterministic local voice. An OS without a Marathi voice shows text instead.
  await mob.addInitScript(() => {
    Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: {
      getVoices: () => [{ lang: 'mr-IN', name: 'Synthetic Marathi', localService: true }],
      speak: utterance => { window.lastSummary = utterance.text; utterance.onstart?.() },
      cancel: () => { window.lastSummary = null },
    } })
    window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text } }
  })
  await login(mob, 'buyer1@samatva.local', '/home')
  await checkNoOverflow(mob, 'home-390-en')
  await mob.screenshot({ path: path.join(SHOT_DIR, 'home-390.png'), fullPage: false })

  // Verify floating island 5 entries >= 44px & central Ask opens shared composer
  const islandBtns = await mob.evaluate(() =>
    Array.from(document.querySelectorAll('.sam-island a, .sam-island button')).map((el) => {
      const r = el.getBoundingClientRect()
      return { label: el.getAttribute('aria-label') || el.textContent?.trim(), w: r.width, h: r.height }
    }),
  )
  assert.equal(islandBtns.length, 5, 'Floating island must have 5 positions')
  for (const b of islandBtns) {
    assert.ok(b.w >= 44 && b.h >= 44, `Island target too small: ${JSON.stringify(b)}`)
  }
  console.log('PASS · Check 01: /home 390px + 5 floating-island targets >= 44px')

  // 320px narrow check
  await mob.setViewportSize({ width: 320, height: 740 })
  await mob.waitForTimeout(150)
  await checkNoOverflow(mob, 'home-320-en')
  await mob.screenshot({ path: path.join(SHOT_DIR, 'home-320.png'), fullPage: false })

  // Check 11: Speak disabled honesty + Personal /scan guard
  await mob.getByRole('button', { name: /Speak/i }).first().click()
  await mob.getByText(/sample mode|microphone/i).first().waitFor({ timeout: 5_000 })
  await mob.goto(`${BASE_URL}/scan`, { waitUntil: 'networkidle' })
  await mob.getByText(/Personal photos stay out of merchant storage/i).waitFor({ timeout: 5_000 })
  await mob.setViewportSize({ width: 390, height: 844 })
  await mob.screenshot({ path: path.join(SHOT_DIR, 'scan-personal-390.png'), fullPage: false })
  console.log('PASS · Check 11: Honest mic simulation state + personal /scan privacy guard')

  // Language switches EN -> MR -> HI on /home
  await mob.goto(`${BASE_URL}/home`, { waitUntil: 'networkidle' })
  await (await profileControl(mob, 'Language')).selectOption('mr-IN')
  await mob.getByText('तुम्हाला काय हवे आहे?').first().waitFor({ timeout: 6_000 })
  await checkNoOverflow(mob, 'home-390-mr')
  await mob.screenshot({ path: path.join(SHOT_DIR, 'home-mr-390.png'), fullPage: false })

  // ── Check 02 & 03: Marathi school-project request -> split lines -> scoped correction -> read summary ──
  const projectSentence = 'मला शनिवारी ३० ए५ वह्या हव्या आहेत आणि दोन प्रोजेक्ट्सचं स्पायरल बाइंडिंग करून घ्यायचं आहे.'
  await reviewHome(mob, projectSentence, { recover: true })
  await mob.locator('[data-draft-line^="goods-"]').first().waitFor({ timeout: 8_000 })
  await mob.locator('[data-draft-line^="service-"]').first().waitFor({ timeout: 8_000 })
  assert.equal(await mob.locator('[data-draft-line^="goods-"] .p6-qty-input').inputValue(), '30')
  await checkNoOverflow(mob, 'mixed-review-390')
  await mob.screenshot({ path: path.join(SHOT_DIR, 'mixed-review-390.png'), fullPage: false })

  // Scoped correction: change notebooks to 24 and remove binding
  await mob.locator('.p6-correction-form input[type="text"]').fill('Change notebooks to 24 and remove binding')
  await mob.getByRole('button', { name: /बदला|Update/i }).click()
  await mob.getByText(/Changed.*24|24 केले|२४ केले/i).waitFor({ timeout: 8_000 })
  assert.equal(await mob.locator('[data-draft-line^="service-"]').count(), 0, 'Binding line must be removed')
  assert.equal(await mob.locator('[data-draft-line^="goods-"] .p6-qty-input').inputValue(), '24')
  await mob.getByRole('button', { name: /सारांश ऐका|Read summary/i }).click()
  assert.match(await mob.evaluate(() => window.lastSummary), /24|२४/)
  await mob.getByRole('button', { name: /थांबा|Stop/i }).click()
  assert.equal(await mob.evaluate(() => window.lastSummary), null)
  console.log('PASS · Check 02 & 03: Marathi school project split, scoped edit 30->24, binding removed, safe readback')

  await Promise.all([
    mob.waitForResponse((r) => r.url().includes('/api/workspaces/preference') && r.request().postDataJSON()?.language === 'hi-IN' && r.status() === 200),
    (await profileControl(mob, 'Language')).selectOption('hi-IN'),
  ])
  await mob.getByText('आपको क्या चाहिए?').first().waitFor({ timeout: 6_000 })
  await checkNoOverflow(mob, 'home-390-hi')
  await mob.screenshot({ path: path.join(SHOT_DIR, 'home-hi-390.png'), fullPage: false })
  await Promise.all([
    mob.waitForResponse((r) => r.url().includes('/api/workspaces/preference') && r.request().postDataJSON()?.language === 'en-IN' && r.status() === 200),
    (await profileControl(mob, 'Language')).selectOption('en-IN'),
  ])
  await mob.getByText('What do you need today?').first().waitFor({ timeout: 6_000 })
  await mob.setViewportSize({ width: 430, height: 932 })
  await checkNoOverflow(mob, 'home-430-en')
  await mobCtx.close()

  // ── Check 04 & Desktop 1440 home screenshot ──
  const deskBuyerCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const deskBuyer = await deskBuyerCtx.newPage()
  guard(deskBuyer, 'buyer-1440')
  await login(deskBuyer, 'buyer1@samatva.local', '/home')
  await checkNoOverflow(deskBuyer, 'home-1440')
  await deskBuyer.screenshot({ path: path.join(SHOT_DIR, 'home-1440.png'), fullPage: false })

  // Check 04 through live /api/requests/resolve UI composer
  for (const [q, expected] of [
    ['2 notebook cartons', /carton of 12/i],
    ['2 A5 ruled notebook', /Which pack/i],
    ['2 x 50 kg cement', /OPC 53|सीमेंट/i],
    ['25 kg basmati', /5 × 5 kg/i],
    ['दोन वह्या', /2/],
    ['३० वह्या', /30/],
  ]) {
    const body = await reviewHome(deskBuyer, q)
    await deskBuyer.locator('.p6-review-panel').waitFor({ timeout: 8_000 })
    const txt = `${await deskBuyer.locator('.p6-review-panel').textContent() || ''} ${JSON.stringify(body.draft.lines)} ${JSON.stringify(body.draft.questions)}`
    assert.match(txt, expected, `Composer check 04 failed for "${q}": ${txt}`)
  }
  await deskBuyer.getByRole('button', { name: /Clear/i }).click()
  console.log('PASS · Check 04: All 6 multilingual pack/conversion composer checks passed')

  // ── Check 07: Full 3-context trade + separate binding service + privacy payload checks + screenshots ──
  const kiranCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const deccanCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const bindCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const kiran = await kiranCtx.newPage()
  const deccan = await deccanCtx.newPage()
  const bindery = await bindCtx.newPage()
  guard(kiran, 'kiran')
  guard(deccan, 'deccan')
  guard(bindery, 'bindery')

  // Network payload privacy guards
  deskBuyer.on('response', async (res) => {
    if (res.url().includes('/api/procurement/state') || res.url().includes('/api/enquiries')) {
      const body = await res.text().catch(() => '')
      if (/Deccan Paper|DP-P6-001|wholesale_offers/i.test(body)) {
        privatePayloadLeaks.push(`Buyer leaked private B2B data from ${res.url()}`)
      }
    }
  })
  deccan.on('response', async (res) => {
    if (res.url().includes('/api/procurement/state')) {
      const body = await res.text().catch(() => '')
      if (/Meera Deshmukh|buyer1@samatva|135000/i.test(body)) {
        privatePayloadLeaks.push(`Supplier leaked buyer PII/retail price from ${res.url()}`)
      }
    }
  })

  await Promise.all([
    login(kiran, 'kiran@samatva.local', '/procurement'),
    login(deccan, 'deccanpaper@samatva.local', '/procurement'),
    login(bindery, 'bindery@samatva.local', '/procurement'),
  ])

  // Buyer sends 30 A5 notebooks enquiry + binding service enquiry via Explore
  await deskBuyer.goto(`${BASE_URL}/explore?q=notebook`, { waitUntil: 'networkidle' })
  await deskBuyer.locator('article', { hasText: 'A5 ruled notebook' }).first().getByRole('button', { name: 'Enquire' }).click()
  await deskBuyer.locator('section[role="dialog"]').getByLabel(/Quantity/i).fill('30')
  await deskBuyer.locator('section[role="dialog"]').getByLabel(/Needed by date/i).fill(futureDate(2))
  await deskBuyer.locator('section[role="dialog"]').getByLabel(/Shop pickup area/i).fill('Kothrud, Pune')
  await deskBuyer.getByRole('button', { name: 'Send availability enquiry' }).click()
  await deskBuyer.locator('.sam-alert.ok').waitFor({ timeout: 10_000 })

  await deskBuyer.goto(`${BASE_URL}/explore?tab=services`, { waitUntil: 'networkidle' })
  await deskBuyer.getByRole('button', { name: 'Request service quote' }).first().click()
  await deskBuyer.locator('section[role="dialog"]').getByLabel(/Preferred date/i).fill(futureDate(2))
  await deskBuyer.locator('section[role="dialog"]').getByLabel(/Service area/i).fill('Kothrud, Pune')
  await deskBuyer.locator('section[role="dialog"]').getByLabel(/Scope details/i).fill('Spiral binding for 2 reports')
  await deskBuyer.getByRole('button', { name: 'Send service enquiry' }).click()
  await deskBuyer.locator('.sam-alert.ok').waitFor({ timeout: 10_000 })

  await deskBuyer.goto(`${BASE_URL}/procurement`, { waitUntil: 'networkidle' })

  // Retailer sees 12 short live, captures screenshot, sends private procurement request
  await kiran.getByText(/12 short/).first().waitFor({ timeout: 12_000 })
  await kiran.screenshot({ path: path.join(SHOT_DIR, 'retailer-shortage-1440.png'), fullPage: false })
  const kEnq = kiran.locator('article').filter({ hasText: '30 × A5 ruled notebook' }).first()
  await kEnq.getByLabel(/Restock quantity/i).fill('12')
  await kEnq.getByLabel(/Pack \/ carton size/i).fill('6')
  await kEnq.getByLabel(/Required due date/i).fill(futureDate(2))
  await kEnq.getByRole('button', { name: 'Send private procurement request' }).click()
  await kiran.locator('.sam-alert.ok').waitFor({ timeout: 10_000 })

  // Supplier receives private restock request live, submits 2x6@₹30 + ₹50 = ₹410
  await deccan.getByText(/12 × A5 ruled notebook/).first().waitFor({ timeout: 12_000 })
  const dReq = deccan.locator('article').filter({ hasText: '12 × A5 ruled notebook' }).first()
  await dReq.getByLabel(/Packs \/ cartons/i).fill('2')
  await dReq.getByLabel(/Units per pack/i).fill('6')
  await dReq.getByLabel(/Wholesale unit rate/i).fill('30')
  await dReq.getByLabel(/Delivery fee/i).fill('50')
  await dReq.getByLabel(/Arrival window/i).fill('Friday 3–5 pm')
  await dReq.getByLabel(/Quote expiry/i).fill(futureLocalDateTime(24))
  await dReq.getByRole('button', { name: /Submit quote \(₹410 delivered\)/i }).click()
  await deccan.locator('.sam-alert.ok').waitFor({ timeout: 10_000 })
  await deccan.screenshot({ path: path.join(SHOT_DIR, 'supplier-terms-1440.png'), fullPage: false })

  // Retailer approves ₹410 PO, confirms 12 received, offers ₹1,350 pickup
  await kiran.getByRole('button', { name: 'Approve ₹410 purchase order' }).first().waitFor({ timeout: 12_000 })
  await kiran.getByRole('button', { name: 'Approve ₹410 purchase order' }).first().click()
  await kiran.getByText(/Accepted PO quantity:/).first().waitFor({ timeout: 12_000 })
  const kReq = kiran.locator('article').filter({ hasText: '12 × A5 ruled notebook' }).first()
  await kReq.getByLabel(/Supplier invoice/i).fill('DP-P6-001')
  await kReq.getByLabel(/Physically received units/i).fill('12')
  await kReq.getByRole('button', { name: 'Confirm 12 received' }).click()
  await kiran.getByText(/Ready to cover/i).first().waitFor({ timeout: 12_000 })
  await kEnq.getByLabel(/Pickup window for customer/i).fill('Saturday 10 am – 1 pm')
  await kEnq.getByRole('button', { name: /Offer retail pickup terms \(₹1,?350\)/i }).click()

  // Buyer receives ₹1,350 offer live, captures screenshot, accepts explicitly!
  await deskBuyer.getByRole('button', { name: /Accept ₹1,?350 pickup offer/i }).first().waitFor({ timeout: 12_000 })
  await deskBuyer.screenshot({ path: path.join(SHOT_DIR, 'buyer-approval-1440.png'), fullPage: false })
  await deskBuyer.getByRole('button', { name: /Accept ₹1,?350 pickup offer/i }).first().click()
  await deskBuyer.getByText(/customer confirmed/i).first().waitFor({ timeout: 12_000 })

  // Separate binding service quote + buyer decline (leaves notebook order intact!)
  await bindery.getByText(/Spiral binding for 2 reports/).first().waitFor({ timeout: 12_000 })
  const bCard = bindery.locator('article').filter({ hasText: 'Spiral binding for 2 reports' }).first()
  await bCard.getByLabel(/Quoted price/i).fill('120')
  await bCard.getByLabel(/Proposed slot/i).fill('Saturday 11 am')
  await bCard.getByLabel(/Quote expiry/i).fill(futureLocalDateTime(24))
  await bCard.getByRole('button', { name: 'Send service quote' }).click()
  await deskBuyer.getByText(/₹120.*Saturday 11 am/i).first().waitFor({ timeout: 12_000 })
  await deskBuyer.screenshot({ path: path.join(SHOT_DIR, 'service-decision-1440.png'), fullPage: false })
  await deskBuyer.locator('#services').getByRole('button', { name: 'Decline' }).first().click()
  await deskBuyer.locator('#services').getByText(/Declined/i).first().waitFor({ timeout: 10_000 })

  // Activity prioritized buckets screenshot
  await deskBuyer.goto(`${BASE_URL}/activity`, { waitUntil: 'networkidle' })
  await checkNoOverflow(deskBuyer, 'activity-1440')
  await deskBuyer.screenshot({ path: path.join(SHOT_DIR, 'activity-1440.png'), fullPage: false })
  await deskBuyer.setViewportSize({ width: 768, height: 1024 })
  await checkNoOverflow(deskBuyer, 'activity-768')
  console.log('PASS · Check 07: Full 3-context trade + ₹410 PO + ₹1,350 offer + independent service decline + Activity')

  // Release the finished trade sessions before opening another business context.
  await Promise.all([kiranCtx.close(), deccanCtx.close(), bindCtx.close(), deskBuyerCtx.close()])

  // ── Check 10: Hybrid org switcher (Kothrud BuildSupply Selling <-> Supplying) ──
  const hybCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const hyb = await hybCtx.newPage()
  guard(hyb, 'hybrid-build')
  await login(hyb, 'buildsupply@samatva.local', '/home')
  const workspace = 'Switch workspace and role'
  const options = await (await profileControl(hyb, workspace)).locator('option').evaluateAll(nodes =>
    nodes.map(option => ({ value: option.value, label: option.textContent })),
  )
  const selling = options.find(o => o.value.startsWith('sell_retail:'))
  const supplying = options.find(o => o.value.startsWith('sell_wholesale:'))
  assert.match(selling?.label ?? '', /Selling/i)
  assert.match(supplying?.label ?? '', /Supplying/i)
  assert.equal(selling.value.split(':')[1], supplying.value.split(':')[1])
  for (const [option, route] of [[selling, '/merchant'], [supplying, '/supplier']]) {
    const [mode, org] = option.value.split(':')
    const select = await profileControl(hyb, workspace)
    const [saved] = await Promise.all([
      hyb.waitForResponse(r => r.url().endsWith('/api/workspaces/preference') &&
        r.request().postDataJSON()?.actingMode === mode),
      hyb.waitForURL(url => url.pathname === route && url.searchParams.get('org') === org),
      select.selectOption(option.value),
    ])
    assert.equal(saved.status(), 200)
    assert.equal((await saved.json()).actingMode, mode)
    assert.equal(await (await profileControl(hyb, workspace)).inputValue(), option.value)
  }
  console.log('PASS · Check 10: Hybrid workspace exposes Selling & Supplying separately with visible identity')

  await hybCtx.close()

  assert.equal(pageErrors.length, 0, `Page errors detected:\n${pageErrors.join('\n')}`)
  assert.equal(sarvamHits.length, 0, `Sarvam network calls detected:\n${sarvamHits.join('\n')}`)
  assert.equal(privatePayloadLeaks.length, 0, `Privacy leaks detected:\n${privatePayloadLeaks.join('\n')}`)
  console.log('\nALL Phase 6 browser acceptance checks PASSED (0 page errors, 0 Sarvam calls, 0 payload leaks)!')
} finally {
  await browser.close()
}
