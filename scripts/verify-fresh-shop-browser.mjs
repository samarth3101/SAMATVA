import assert from 'node:assert/strict'
import { existsSync, readdirSync } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { chromium } from 'playwright-core'

const BASE_URL = process.env.SAMATVA_BASE_URL || 'http://127.0.0.1:3000'
const MAILPIT_URL = process.env.MAILPIT_URL || 'http://127.0.0.1:54324'

function findChromium() {
  const cacheDir = path.join(os.homedir(), 'Library', 'Caches', 'ms-playwright')
  if (existsSync(cacheDir)) {
    for (const d of readdirSync(cacheDir).filter((x) => x.startsWith('chromium-')).sort().reverse()) {
      const candidate = path.join(cacheDir, d, 'chrome-mac-arm64', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing')
      if (existsSync(candidate)) return candidate
    }
  }
  return '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
}

async function waitForConfirm(email) {
  const deadline = Date.now() + 12_000
  while (Date.now() < deadline) {
    const res = await fetch(`${MAILPIT_URL}/api/v1/messages`)
    if (res.ok) {
      const json = await res.json()
      const hit = (json.messages || []).find(
        (m) => (m.To || []).some((t) => t.Address?.toLowerCase() === email.toLowerCase()),
      )
      if (hit) {
        const msg = await (await fetch(`${MAILPIT_URL}/api/v1/message/${hit.ID}`)).json()
        const match = (msg.HTML || msg.Text || '').match(/https?:\/\/[^/]+\/auth\/v1\/verify[^\s"'<>]+/)
        if (match) return match[0].replace(/&amp;/g, '&')
      }
    }
    await new Promise((r) => setTimeout(r, 300))
  }
  throw new Error(`Timed out waiting for confirmation email to ${email}`)
}

async function registerAndConfirm(page, name, email, pw) {
  await page.goto(`${BASE_URL}/register`, { waitUntil: 'networkidle' })
  await page.fill('#signup-name', name)
  await page.fill('#signup-email', email)
  await page.fill('#signup-password', pw)
  await page.click('button[type="submit"]')
  await page.getByText(/Check the local Mailpit inbox/i).waitFor({ timeout: 10_000 })
  const url = await waitForConfirm(email)
  await page.goto(url, { waitUntil: 'networkidle' })
  assert.equal(new URL(page.url()).pathname, '/home')
  await page.locator('.sam-action-grid').waitFor({ timeout: 10_000 })
  assert.equal(await page.locator('.sam-header-avatar').getAttribute('title'), name)
  assert.equal(await page.locator('.sam-action-grid a').count(), 6)
}

async function main() {
  const browser = await chromium.launch({ executablePath: findChromium(), headless: true })
  const suffix = Date.now()
  const shopName = `Unseeded Kirana ${suffix}`
  const supName = `Unseeded Foods ${suffix}`
  const pw = `FreshUi${suffix % 10000}`

  try {
    const shopCtx = await browser.newContext({ viewport: { width: 1280, height: 850 } })
    const supCtx = await browser.newContext({ viewport: { width: 1280, height: 850 } })
    const buyerCtx = await browser.newContext({ viewport: { width: 1280, height: 850 } })

    const shopPage = await shopCtx.newPage()
    const supPage = await supCtx.newPage()
    const buyerPage = await buyerCtx.newPage()

    // 1. Register 3 completely fresh accounts with zero seed data
    await Promise.all([
      registerAndConfirm(shopPage, 'New Retailer', `ui-shop-${suffix}@samatva.local`, pw),
      registerAndConfirm(supPage, 'New Wholesaler', `ui-sup-${suffix}@samatva.local`, pw),
      registerAndConfirm(buyerPage, 'New Shopper', `ui-buy-${suffix}@samatva.local`, pw),
    ])

    // 2. Create brand-new shop & brand-new supplier workspaces via multi-capability /onboarding (Phase 5A)
    await shopPage.goto(`${BASE_URL}/onboarding`, { waitUntil: 'networkidle' })
    await shopPage.fill('#org-name', shopName)
    await shopPage.fill('#org-locality', 'Bavdhan, Pune')
    await shopPage.click('button[type="submit"]')
    await shopPage.getByRole('heading', { name: shopName }).waitFor({ timeout: 12_000 })

    await supPage.goto(`${BASE_URL}/onboarding`, { waitUntil: 'networkidle' })
    await supPage.getByLabel(/Sell retail to customers/).uncheck()
    await supPage.getByLabel(/Procure from suppliers/).uncheck()
    await supPage.getByLabel(/Sell wholesale \/ distribute/).check()
    await supPage.fill('#org-name', supName)
    await supPage.fill('#org-locality', 'Pune')
    await supPage.click('button[type="submit"]')
    await supPage.getByRole('heading', { name: supName }).waitFor({ timeout: 12_000 })
    console.log('PASS · Brand-new shop and supplier workspaces created via /onboarding')

    // 3. Set retail price for Sunflower oil (SKU 7) in Orders & stock
    const oilPriceInput = shopPage.getByLabel('Retail price in rupees for Sunflower oil')
    await oilPriceInput.fill('148')
    await shopPage.getByRole('button', { name: 'Save' }).first().click()
    await shopPage.getByText(/Updated retail price for Sunflower oil/i).waitFor({ timeout: 10_000 })

    // 4. Create today's shared delivery run & request mutual supplier link
    await shopPage.getByRole('tab', { name: /Slots & team/i }).click()
    await shopPage.getByRole('button', { name: /Create run/i }).click()
    await shopPage.getByText(/Created delivery run/i).waitFor({ timeout: 10_000 })

    await shopPage.getByLabel(/Find supplier by name/i).fill(supName)
    await shopPage.getByRole('button', { name: /Search suppliers/i }).click()
    await shopPage.getByRole('button', { name: /Request link/i }).waitFor({ timeout: 10_000 })
    await shopPage.getByRole('button', { name: /Request link/i }).click()
    await shopPage.getByText(/Awaiting supplier approval/i).waitFor({ timeout: 10_000 })

    // 5. Supplier approves incoming link request (live or on refresh)
    await supPage.getByRole('button', { name: /Approve link/i }).waitFor({ timeout: 12_000 })
    await supPage.getByRole('button', { name: /Approve link/i }).click()
    await supPage.getByText(/updated to active/i).waitFor({ timeout: 10_000 })
    console.log('PASS · Mutually approved supplier link activated across unseeded shop & supplier')

    // 6. Shop receives 5 of 6 oil bottles with explicit sharing & creates shortage claim
    await shopPage.getByRole('tab', { name: /Check delivery/i }).click()
    await shopPage.getByLabel('Linked supplier (optional)').selectOption({ label: `${supName} (Pune)` })
    const orderSheet = shopPage.locator('section.sheet').nth(0)
    const invoiceSheet = shopPage.locator('section.sheet').nth(1)
    await shopPage.getByLabel('Order number').fill('UN-PO-1')
    await orderSheet.getByLabel('Total (₹)').fill('900')
    await shopPage.getByLabel('Order pack 1').selectOption('7')
    await shopPage.getByLabel('Order qty 1').fill('6')
    await shopPage.getByLabel('Order rate 1').fill('150')
    await shopPage.getByLabel('Invoice number').fill('UN-INV-1')
    await invoiceSheet.getByLabel('Total (₹)').fill('900')
    await shopPage.getByLabel('Invoice pack 1').selectOption('7')
    await shopPage.getByLabel('Invoice qty 1').fill('6')
    await shopPage.getByLabel('Invoice rate 1').fill('150')
    await shopPage.getByLabel('Physical count row 1').fill('5')
    await shopPage.getByText(/Explicitly share resulting claim/i).locator('input[type="checkbox"]').check()
    await shopPage.getByText(/I checked both documents and physically counted/i).locator('input[type="checkbox"]').check()
    await shopPage.getByRole('button', { name: /Confirm receipt & update stock/i }).click()
    await shopPage.getByText(/shortage claim created/i).waitFor({ timeout: 12_000 })

    // Supplier sees claim & acknowledges
    await supPage.getByText(/UN-INV-1/).first().waitFor({ timeout: 12_000 })
    await supPage.getByRole('button', { name: /Acknowledge shortage/i }).first().click()
    await supPage.getByText(/Acknowledged 1 packs/i).waitFor({ timeout: 10_000 })
    console.log('PASS · Unseeded shop received stock & supplier acknowledged shared shortage live')

    // 7. Buyer orders 1 oil bottle from the brand-new shop's shared delivery run
    await buyerPage.goto(`${BASE_URL}/market`, { waitUntil: 'networkidle' })
    await buyerPage.getByRole('button', { name: 'Add Sunflower oil' }).click()
    await buyerPage.getByRole('button', { name: new RegExp(shopName) }).waitFor({ timeout: 10_000 })
    await buyerPage.getByRole('button', { name: new RegExp(shopName) }).click()
    await buyerPage.getByRole('button', { name: /Request order/i }).click()
    await buyerPage.getByText(new RegExp(`requested at ${shopName}`, 'i')).waitFor({ timeout: 10_000 })

    await shopPage.getByRole('tab', { name: /Orders & stock/i }).click()
    await shopPage.getByRole('button', { name: /Accept & reserve/i }).first().waitFor({ timeout: 12_000 })
    await shopPage.getByRole('button', { name: /Accept & reserve/i }).first().click()
    await buyerPage.locator('.conn-chip', { hasText: 'Accepted' }).first().waitFor({ timeout: 12_000 })
    console.log('PASS · Complete unseeded workflow verified in Chromium (Finding 6)')

    await Promise.all([shopCtx.close(), supCtx.close(), buyerCtx.close()])
  } finally {
    await browser.close()
  }
}

main().catch((err) => {
  console.error('FRESH-SHOP BROWSER TEST FAILED:', err)
  process.exit(1)
})
