import assert from 'node:assert/strict'
import { existsSync, readdirSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { chromium } from 'playwright-core'

// UI regressions run before any fixture-changing suites in the isolated Phase 7 stack.
const BASE_URL = 'http://127.0.0.1:3531'
assert.equal(process.env.SAMATVA_BASE_URL, BASE_URL)
assert.equal(process.env.SAMATVA_DISABLE_SARVAM, '1')
assert.ok(!process.env.SARVAM_API_KEY)
const SEED_PW = process.env.SAMATVA_SEED_PASSWORD || 'SamatvaLocal#2026'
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
  assert.equal(await page.locator('a[href="/sample"], .sam-evaluator').count(), 0,
    'Regular sign-in must not expose a demo or shared evaluator account')
  assert.equal(await page.locator('.sam-login > .sam-brand-link').getAttribute('href'), '/')
  assert.equal(await page.locator('.sam-auth-header, .sam-auth-aside').count(), 0)
  await page.fill('#signin-email', email)
  await page.fill('#signin-password', SEED_PW)
  await Promise.all([
    page.waitForURL((u) => u.pathname.startsWith(nextPath.split('?')[0]), { timeout: 15_000 }),
    page.click('button[type="submit"]'),
  ])
  await page.waitForLoadState('networkidle')
}

const browser = await chromium.launch({ headless: true, executablePath: findChromium() })
const pageErrors = []
const external = []
async function fresh() {
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } })
  page.setDefaultTimeout(7000)
  page.on('pageerror', e => pageErrors.push(e.message))
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    if (['127.0.0.1', 'localhost'].includes(url.hostname)) return route.continue()
    external.push(url.hostname)
    return route.abort()
  })
  return page
}

export { browser, pageErrors, external, fresh, login, BASE_URL }
