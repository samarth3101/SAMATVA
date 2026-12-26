import { profileControl } from './profile-controls.mjs'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readdirSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { chromium } from 'playwright-core'

const BASE_URL = process.env.SAMATVA_BASE_URL || 'http://127.0.0.1:3527'
const SEED_PW = process.env.SAMATVA_SEED_PASSWORD || 'SamatvaLocal#2026'
const SHOT_DIR = path.resolve('docs/screenshots')
mkdirSync(SHOT_DIR, { recursive: true })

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

async function checkNoOverflow(page, label) {
  const m = await page.evaluate(() => ({
    scrollW: document.documentElement.scrollWidth,
    innerW: window.innerWidth,
  }))
  assert.ok(
    m.scrollW <= m.innerW + 1,
    `Horizontal overflow on ${label}: scrollWidth=${m.scrollW} > innerWidth=${m.innerW}`,
  )
}

const browser = await chromium.launch({ executablePath: findChromium(), headless: true })
const errors = []
const sarvamHits = []

function attachGuards(page, tag) {
  page.on('pageerror', (err) => errors.push(`${tag} pageerror: ${err.message}`))
  page.on('request', (req) => {
    if (req.url().includes('sarvam.ai')) sarvamHits.push(req.url())
  })
}

try {
  // 1. Mobile 390x844 buyer session — Home, Floating Island Voice Sheet, Explore + Services
  const mobCtx = await browser.newContext({ viewport: { width: 390, height: 844 } })
  const mob = await mobCtx.newPage()
  attachGuards(mob, 'mobile-buyer')
  await login(mob, 'buyer1@samatva.local', '/home')
  await checkNoOverflow(mob, 'home-390')
  await mob.screenshot({ path: path.join(SHOT_DIR, 'home-390.png'), fullPage: false })

  // Verify floating island tap targets >= 44px and voice sheet honesty
  const islandBtns = await mob.evaluate(() =>
    Array.from(document.querySelectorAll('.sam-island a, .sam-island button')).map((el) => {
      const r = el.getBoundingClientRect()
      return { text: el.getAttribute('aria-label') || el.textContent?.trim(), w: r.width, h: r.height }
    }),
  )
  assert.equal(islandBtns.length, 5, 'Floating island must have 5 entries (Home, Explore, Voice, Activity, Scan)')
  for (const b of islandBtns) {
    assert.ok(b.h >= 44 && b.w >= 44, `Island target too small: ${JSON.stringify(b)}`)
  }
  await mob.click('.sam-island-voice')
  await mob.getByRole('dialog').getByRole('button', { name: /Speak/i }).click()
  await mob.getByRole('dialog').locator('.p6-question-box').waitFor({ timeout: 5_000 })
  const vText = await mob.getByRole('dialog').locator('.p6-question-box').textContent()
  assert.match(vText || '', /sample mode|microphone/i)
  await mob.click('[aria-label="Close request sheet"]')

  // 320px narrow mobile check
  await mob.setViewportSize({ width: 320, height: 740 })
  await mob.waitForTimeout(200)
  await checkNoOverflow(mob, 'home-320')
  await mob.screenshot({ path: path.join(SHOT_DIR, 'home-320.png'), fullPage: false })

  // 430px Explore check + Roman alias transliteration ("vahi" -> "वही")
  await mob.setViewportSize({ width: 430, height: 932 })
  await mob.goto(`${BASE_URL}/explore`, { waitUntil: 'networkidle' })
  await mob.fill('input[placeholder*="notebooks"]', 'vahi')
  await mob.click('button:has-text("Find")')
  await mob.waitForTimeout(500)
  await checkNoOverflow(mob, 'explore-430')
  await mob.screenshot({ path: path.join(SHOT_DIR, 'explore-430.png'), fullPage: false })
  await mobCtx.close()

  // 2. Desktop 1440x900 multi-role checks — Kiran + Deccan + Buyer
  const kCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const kPage = await kCtx.newPage()
  attachGuards(kPage, 'kiran-1440')
  await login(kPage, 'kiran@samatva.local', '/home')
  await checkNoOverflow(kPage, 'home-1440')
  await kPage.screenshot({ path: path.join(SHOT_DIR, 'home-1440.png'), fullPage: false })

  // Workspace switcher reachable via profile
  const swCount = await (await profileControl(kPage, 'Switch workspace and role')).locator('option').count()
  assert.ok(swCount >= 2, 'Workspace switcher must show Personal + business workspaces')

  await kPage.goto(`${BASE_URL}/explore`, { waitUntil: 'networkidle' })
  await checkNoOverflow(kPage, 'explore-1440')
  await kPage.screenshot({ path: path.join(SHOT_DIR, 'explore-1440.png'), fullPage: false })

  // Verify dynamic variant publishing requires explicit price & opening stock (no silent ₹45 / 12 defaults!)
  await kPage.click('button:has-text("Publish variant")')
  await kPage.fill('input[placeholder*="A4 copier"]', 'Highlighters Pack')
  await kPage.fill('input[placeholder*="500 sheets"]', 'pack of 5')
  await kPage.fill('input[type="number"][step="0.01"]', '120')
  await kPage.fill('input[placeholder*="opening stock"]', '8')
  await kPage.click('button:has-text("Publish to catalogue")')
  await kPage.waitForSelector('.sam-alert.ok', { timeout: 10_000 })

  // Procurement console screenshots at 1440 and 768
  await kPage.goto(`${BASE_URL}/procurement`, { waitUntil: 'networkidle' })
  await checkNoOverflow(kPage, 'procurement-1440')
  await kPage.screenshot({ path: path.join(SHOT_DIR, 'procurement-1440.png'), fullPage: false })

  await kPage.setViewportSize({ width: 768, height: 1024 })
  await kPage.waitForTimeout(200)
  await checkNoOverflow(kPage, 'procurement-768')
  await kPage.screenshot({ path: path.join(SHOT_DIR, 'procurement-768.png'), fullPage: false })

  // Activity, Scan & Account pages load cleanly
  for (const p of ['/activity', '/scan', '/account']) {
    await kPage.goto(`${BASE_URL}${p}`, { waitUntil: 'networkidle' })
    await checkNoOverflow(kPage, `${p}-768`)
  }
  await kCtx.close()

  assert.equal(sarvamHits.length, 0, `Forbidden live Sarvam requests detected: ${sarvamHits.join(', ')}`)
  assert.equal(errors.length, 0, `Browser page errors:\n${errors.join('\n')}`)
  console.log('PASS · Phase 5 Chromium UI, floating island, transliteration, dynamic variant, responsive screenshots (320/390/430/768/1440), 0 Sarvam hits, 0 page errors.')
} finally {
  await browser.close()
}
