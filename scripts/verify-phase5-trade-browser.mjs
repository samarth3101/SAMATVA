import assert from 'node:assert/strict'
import { existsSync, readdirSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { chromium } from 'playwright-core'

const BASE_URL = process.env.SAMATVA_BASE_URL || 'http://127.0.0.1:3527'
const SEED_PW = process.env.SAMATVA_SEED_PASSWORD || 'SamatvaLocal#2026'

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

async function login(page, email, nextPath = '/procurement') {
  await page.goto(`${BASE_URL}/login?next=${encodeURIComponent(nextPath)}`, { waitUntil: 'networkidle' })
  await page.fill('#signin-email', email)
  await page.fill('#signin-password', SEED_PW)
  await Promise.all([
    page.waitForURL((u) => u.pathname === nextPath, { timeout: 15_000 }),
    page.click('button[type="submit"]'),
  ])
  await page.waitForLoadState('networkidle')
}

function futureDate(days = 2) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(
    new Date(Date.now() + days * 86400_000),
  )
}

function futureLocalDateTime(hours = 24) {
  const d = new Date(Date.now() + hours * 3600_000)
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

const browser = await chromium.launch({ executablePath: findChromium(), headless: true })
const errors = []
const sarvamHits = []

function guard(page, tag) {
  page.on('pageerror', (e) => errors.push(`${tag}: ${e.message}`))
  page.on('request', (r) => {
    if (r.url().includes('sarvam.ai')) sarvamHits.push(r.url())
  })
}

try {
  // ── 1. Three simultaneous browser contexts — ZERO manual reloads on Trade desk! ──
  const buyerCtx = await browser.newContext({ viewport: { width: 1280, height: 860 } })
  const kiranCtx = await browser.newContext({ viewport: { width: 1280, height: 860 } })
  const deccanCtx = await browser.newContext({ viewport: { width: 1280, height: 860 } })

  const buyer = await buyerCtx.newPage()
  const kiran = await kiranCtx.newPage()
  const deccan = await deccanCtx.newPage()
  guard(buyer, 'buyer')
  guard(kiran, 'kiran')
  guard(deccan, 'deccan')

  await Promise.all([
    login(buyer, 'buyer1@samatva.local', '/procurement'),
    login(kiran, 'kiran@samatva.local', '/procurement'),
    login(deccan, 'deccanpaper@samatva.local', '/procurement'),
  ])

  // Confirm all 3 show Live sync pill!
  await Promise.all([
    buyer.getByText('Live sync').waitFor({ timeout: 10_000 }),
    kiran.getByText('Live sync').waitFor({ timeout: 10_000 }),
    deccan.getByText('Live sync').waitFor({ timeout: 10_000 }),
  ])
  console.log('PASS · Trade 3-context: buyer, Kiran Stationery & Deccan Paper all connected to Live sync')

  // Buyer sends a pickup enquiry for 30 A5 ruled notebooks via API from /explore
  const enqPage = await buyerCtx.newPage()
  guard(enqPage, 'buyer-explore')
  await enqPage.goto(`${BASE_URL}/explore`, { waitUntil: 'networkidle' })
  await enqPage.getByRole('link', { name: 'Stationery & office' }).click()
  await enqPage.locator('article:has-text("A5 ruled notebook")').first().getByRole('button', { name: 'Enquire' }).click()
  await enqPage.locator('section[role="dialog"]').getByText('SHOP PICKUP ONLY').waitFor()
  await enqPage.locator('section[role="dialog"]').getByLabel(/Quantity/i).fill('30')
  await enqPage.locator('section[role="dialog"]').getByLabel(/Needed by date/i).fill(futureDate(2))
  await enqPage.locator('section[role="dialog"]').getByLabel(/Shop pickup area/i).fill('Kothrud, Pune')
  await enqPage.getByRole('button', { name: 'Send availability enquiry' }).click()
  await enqPage.locator('.sam-alert.ok').waitFor({ timeout: 10_000 })
  await enqPage.close()

  // Kiran sees enquiry LIVE WITHOUT reload -> 18 available · 12 short!
  await kiran.getByText(/30 × A5 ruled notebook/).first().waitFor({ timeout: 12_000 })
  await kiran.getByText(/12 short/).first().waitFor({ timeout: 8_000 })

  // Enter EXPLICIT quantity, carton size (6-unit pack!), due date — ZERO defaults used!
  const kEnqCard = kiran.locator('article').filter({ hasText: '30 × A5 ruled notebook' }).first()
  await kEnqCard.getByLabel(/Restock quantity/i).fill('12')
  await kEnqCard.getByLabel(/Pack \/ carton size/i).fill('6')
  await kEnqCard.getByLabel(/Required due date/i).fill(futureDate(2))
  await kEnqCard.getByRole('button', { name: 'Send private procurement request' }).click()
  await kiran.locator('.sam-alert.ok').waitFor({ timeout: 10_000 })

  // Deccan sees restock request LIVE WITHOUT reload & verifies ZERO buyer PII or retail price leaks!
  await deccan.getByText(/Restock #301/).first().waitFor({ timeout: 12_000 })
  const deccanText = await deccan.textContent('main')
  assert.ok(!/Meera Deshmukh|buyer1|₹1,350|1350|Kothrud, Pune/.test(deccanText || ''), 'Supplier view must NEVER expose buyer PII or retail price!')
  console.log('PASS · Trade 3-context: live B2C enquiry -> shortage -> private B2B request with zero PII leak')

  // Deccan submits 6-unit pack quote WITH nonzero ₹50 delivery fee! (2 × 6 @ ₹30 + ₹50 = ₹410)
  const dReqCard = deccan.locator('article').filter({ hasText: 'Restock #301' }).first()
  await dReqCard.getByLabel(/Packs \/ cartons/i).fill('2')
  await dReqCard.getByLabel(/Units per pack/i).fill('6')
  await dReqCard.getByLabel(/Wholesale unit rate/i).fill('30')
  await dReqCard.getByLabel(/Delivery fee/i).fill('50')
  await dReqCard.getByLabel(/Arrival window/i).fill('Friday 3–5 pm')
  await dReqCard.getByLabel(/Quote expiry/i).fill(futureLocalDateTime(24))
  await dReqCard.getByRole('button', { name: /Submit quote \(₹410 delivered\)/i }).click()
  await deccan.locator('.sam-alert.ok').waitFor({ timeout: 10_000 })

  // Kiran sees itemized quote LIVE WITHOUT reload, approves PO (stock stays 18!)
  await kiran.getByText(/Goods ₹360 \+ Delivery ₹50 = ₹410/).first().waitFor({ timeout: 12_000 })
  await kiran.getByRole('button', { name: 'Approve ₹410 purchase order' }).first().click()
  await kiran.getByText(/Accepted PO quantity:/).first().waitFor({ timeout: 12_000 })

  // Verify buyer STILL sees ZERO wholesale quote text!
  const buyerBefore = await buyer.textContent('main')
  assert.ok(!/₹410|₹360|Deccan Paper/.test(buyerBefore || ''), 'Buyer must NEVER see wholesale costs or supplier!')

  // Kiran records explicit receipt (blank fields, explicit invoice + count 12, unchecked sharing!)
  const kReqCard = kiran.locator('article').filter({ hasText: 'Restock #301' }).first()
  await kReqCard.getByLabel(/Supplier invoice/i).fill('DP-3CTX-001')
  await kReqCard.getByLabel(/Physically received units/i).fill('12')
  const shareCb = kReqCard.locator('input[type="checkbox"]')
  assert.equal(await shareCb.isChecked(), false, 'Claim sharing MUST default unchecked!')
  await kReqCard.getByRole('button', { name: 'Confirm 12 received' }).click()

  // Buyer receives LIVE Realtime `ready_to_offer` update WITHOUT reload!
  await buyer.getByText(/ready to offer/i).first().waitFor({ timeout: 12_000 })
  console.log('PASS · Trade 3-context: 6-unit pack + ₹50 fee quoted, PO approved, received 12, buyer got live ready_to_offer!')

  // Kiran sends retail-only pickup offer (₹1350), buyer explicitly confirms!
  const kEnqReady = kiran.locator('article').filter({ hasText: '30 × A5 ruled notebook' }).first()
  await kEnqReady.getByLabel(/Pickup window for customer/i).fill('Saturday 10 am – 1 pm')
  await kEnqReady.getByRole('button', { name: /Offer retail pickup terms \(₹1,?350\)/i }).click()

  await buyer.getByText(/Retail pickup offer:.*₹1,?350/).first().waitFor({ timeout: 12_000 })
  await buyer.getByRole('button', { name: /Accept ₹1,?350 pickup offer/i }).first().click()
  await buyer.getByText(/customer confirmed/i).first().waitFor({ timeout: 12_000 })
  console.log('PASS · Trade 3-context: live retail-only pickup offer & explicit buyer confirmation without reloads!')

  // ── 2. Recheck all 9 Phase 4 Fix 1 pack cases through the actual Chromium /market proposal UI! ──
  const marketPage = await buyerCtx.newPage()
  guard(marketPage, 'buyer-market-9cases')
  await marketPage.goto(`${BASE_URL}/market`, { waitUntil: 'networkidle' })
  const packCases = [
    ['en-IN', '3 bottles of 1L oil', /Sunflower oil/i, '3'],
    ['en-IN', '2 packs of 1 L oil', /Sunflower oil/i, '2'],
    ['en-IN', '2 x 1 L oil', /Sunflower oil/i, '2'],
    ['en-IN', 'two 1 litre bottles of oil', /Sunflower oil/i, '2'],
    ['en-IN', '2 x 125 g tea', /Tea · small/i, '2'],
    ['mr-IN', 'दोन पॅकेट पनीर', /Paneer/i, '2'],
    ['en-IN', '2 litres oil', /Sunflower oil/i, '2'],
    ['en-IN', '500 g paneer', /Paneer/i, 'clarif'],
    ['en-IN', '200g paneer 1L oil', /Sunflower oil/i, '1'],
  ]
  for (const [lang, text, itemRe, expectQty] of packCases) {
    await marketPage.locator('select').filter({ hasText: 'English' }).selectOption(lang)
    await marketPage.getByLabel('Describe a meal or correction').fill(text)
    await marketPage.getByRole('button', { name: 'Build basket' }).click()
    await marketPage.locator('.proposal-card').waitFor({ timeout: 8_000 })
    const propText = (await marketPage.locator('.proposal-card').textContent()) || ''
    assert.ok(itemRe.test(propText), `UI proposal missing ${itemRe} for "${text}": ${propText}`)
    if (expectQty === 'clarif') {
      assert.match(propText, /Confirm pack size|200 g|clarif|check/i, `UI missing clarification for "${text}": ${propText}`)
    } else {
      assert.ok(propText.includes(expectQty), `UI missing qty ${expectQty} for "${text}": ${propText}`)
    }
    const discard = marketPage.getByRole('button', { name: 'Discard proposal' })
    if (await discard.isVisible()) {
      await discard.click()
      await marketPage.locator('.proposal-card').waitFor({ state: 'hidden', timeout: 5_000 })
    }
  }
  await marketPage.close()
  console.log('PASS · All 9 pack count vs unit size cases verified through Chromium /market proposal UI!')

  await buyerCtx.close()
  await kiranCtx.close()
  await deccanCtx.close()

  assert.equal(sarvamHits.length, 0, `Forbidden Sarvam calls: ${sarvamHits.join(', ')}`)
  assert.equal(errors.length, 0, `Browser errors:\n${errors.join('\n')}`)
  console.log('PASS · Complete Phase 5 review browser verification (0 Sarvam calls, 0 page errors).')
} finally {
  await browser.close()
}
