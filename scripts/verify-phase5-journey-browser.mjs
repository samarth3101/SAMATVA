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

async function login(page, email, nextPath = '/home') {
  await page.goto(`${BASE_URL}/login?next=${encodeURIComponent(nextPath)}`, { waitUntil: 'networkidle' })
  await page.fill('#signin-email', email)
  await page.fill('#signin-password', SEED_PW)
  await Promise.all([
    page.waitForURL((u) => u.pathname === nextPath, { timeout: 15_000 }),
    page.click('button[type="submit"]'),
  ])
  await page.waitForLoadState('networkidle')
}

const browser = await chromium.launch({ executablePath: findChromium(), headless: true })
const errors = []
const sarvamHits = []

try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (r) => {
    if (r.url().includes('sarvam.ai')) sarvamHits.push(r.url())
  })

  // 1. Start at Home with a real typed request: "30 notebooks" -> Review -> View in Explore (MUST preserve qty 30!)
  await login(page, 'buyer1@samatva.local', '/home')
  await page.fill('#p6-home-input', '30 notebooks')
  await page.getByRole('button', { name: /^Review$/i }).click()
  const homeLine = page.locator('[data-draft-line^="goods-sku-"]').first()
  await homeLine.waitFor({ timeout: 8_000 })
  assert.equal((await homeLine.locator('.p6-qty-input').inputValue()).trim(), '30', 'Home composer must preserve qty 30')
  await Promise.all([
    page.waitForURL((u) => u.pathname === '/explore' && u.searchParams.get('qty') === '30', { timeout: 10_000 }),
    homeLine.getByRole('button', { name: /View in Explore/i }).click(),
  ])
  await page.waitForLoadState('networkidle')
  await page.getByText(/Requested 30 × A5 ruled notebook/i).waitFor({ timeout: 8_000 })
  await page.locator('article:has-text("A5 ruled notebook")').first().waitFor({ timeout: 8_000 })
  console.log('PASS · Home -> Composer Review -> Explore matched A5 ruled notebook with preserved qty 30')

  // 2. Navigate to Market basket -> Proposal -> Read summary (NO crash!) -> Apply (keeps 30, NOT capped to 20!) -> Quote!
  await page.goto(`${BASE_URL}/market`, { waitUntil: 'networkidle' })

  // Select English explicitly and submit typed ask
  await page.locator('select').filter({ hasText: 'English' }).selectOption('en-IN')
  await page.getByLabel('Describe a meal or correction').fill('30 notebook')
  await page.getByRole('button', { name: 'Build basket' }).click()
  await page.locator('.proposal-card').waitFor({ timeout: 8_000 })

  // Verify line-specific quantity = 30
  const propLine = page.locator('.proposal-card .proposal-list .line', { hasText: 'A5 ruled notebook' })
  assert.equal((await propLine.locator('.step b').textContent())?.trim(), '30', 'Proposal must show exact qty 30')

  // Click Read summary -> MUST NOT crash with undefined[0], must show localized notebook name & × 30!
  await page.getByRole('button', { name: 'Play spoken summary' }).click()
  await page.locator('.proposal-card .notice').waitFor({ timeout: 8_000 })
  const rbText = (await page.locator('.proposal-card .notice').textContent()) || ''
  assert.match(rbText, /A5 ruled notebook.*× 30/, `Expected dynamic readback with qty 30, got: ${rbText}`)

  // Apply proposed basket -> tile MUST show 30 (NOT silently capped to 20!)
  await page.getByRole('button', { name: 'Apply proposed basket' }).click()
  const nbTile = page.locator('article', { hasText: 'A5 ruled notebook' }).first()
  const tileQty = (await nbTile.locator('.step b').textContent())?.trim()
  assert.equal(tileQty, '30', `Tile silently capped qty! Expected 30, got ${tileQty}`)

  // Verify notebook tile SVG does NOT contain "TEA"!
  const nbSvgText = (await nbTile.locator('svg.produce').textContent()) || ''
  assert.ok(!/TEA/i.test(nbSvgText), `Notebook tile SVG must NOT say TEA! Got: ${nbSvgText}`)
  console.log('PASS · Market: "30 notebook" -> dynamic readback -> Apply keeps 30 -> SVG is notebook (no TEA)')

  // 3. Verify "2 rice" + follow-up "add 1 oil" preserves dynamic rice line and never flags rice unsupported!
  await page.locator('select').filter({ hasText: 'English' }).selectOption('en-IN')
  await page.getByLabel('Describe a meal or correction').fill('2 rice')
  await page.getByRole('button', { name: 'Build basket' }).click()
  await page.locator('.proposal-card').waitFor({ timeout: 8_000 })
  const riceCardText = (await page.locator('.proposal-card').textContent()) || ''
  assert.match(riceCardText, /Basmati rice/i)
  assert.ok(!/Unsupported in catalogue:.*Rice/i.test(riceCardText), `Rice must NOT be flagged unsupported when SKU 12 exists: ${riceCardText}`)

  await page.getByLabel('Describe a meal or correction').fill('add 1 oil')
  await page.getByRole('button', { name: 'Build basket' }).click()
  await page.waitForTimeout(450)
  const mergedRiceLine = page.locator('.proposal-card .proposal-list .line', { hasText: 'Basmati rice' })
  const mergedOilLine = page.locator('.proposal-card .proposal-list .line', { hasText: 'Sunflower oil' })
  assert.equal((await mergedRiceLine.locator('.step b').textContent())?.trim(), '2', 'Follow-up must preserve rice qty 2')
  assert.equal((await mergedOilLine.locator('.step b').textContent())?.trim(), '1', 'Follow-up must add oil qty 1')
  console.log('PASS · Follow-up edit "2 rice" -> "add 1 oil" preserved rice (2) and added oil (1) with zero false unsupported warning')

  await ctx.close()
  assert.equal(sarvamHits.length, 0)
  assert.equal(errors.length, 0, errors.join('\n'))
} finally {
  await browser.close()
}
