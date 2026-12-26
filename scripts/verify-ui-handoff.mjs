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
  assert.equal(await page.locator('.sam-auth-header').evaluate(el => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)')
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

async function checkFocus(page, trigger, closeName) {
  const dialog = page.getByRole('dialog')
  for (const dismiss of ['keyboard', 'button', 'backdrop']) {
    await trigger.click()
    await dialog.waitFor()
    if (dismiss === 'keyboard') {
      for (const key of ['Tab', 'Shift+Tab']) {
        for (let i = 0; i < 14; i++) {
          assert.ok(await dialog.evaluate(el => el.contains(document.activeElement)), key + ' escaped dialog')
          await page.keyboard.press(key)
        }
      }
      await page.keyboard.press('Escape')
    } else if (dismiss === 'button') {
      await dialog.getByRole('button', { name: closeName }).click()
    } else await page.mouse.click(4, 4)
    await dialog.waitFor({ state: 'hidden' })
    await page.waitForFunction(el => el === document.activeElement, await trigger.elementHandle(), { timeout: 1800 })
  }
}

try {
  const page = await fresh()
  await page.goto(BASE_URL, { waitUntil: 'networkidle' })
  const info = page.locator('.sam-welcome-perspectives')
  assert.equal(await info.getByRole('heading').count(), 3)
  assert.equal(await info.locator('a, button, svg, img').count(), 0)
  assert.equal(await page.locator('#sample-demo, .sam-sample-section, .sam-welcome-shell button').count(), 0)
  assert.equal(await page.getByRole('link', { name: 'Experience' }).getAttribute('href'), '/login?next=/home')
  await login(page, 'buyer1@samatva.local')
  const island = page.locator('.sam-island')
  await island.waitFor()
  const original = await island.elementHandle()
  const ask = island.getByRole('button', { name: 'Ask Sam' })
  for (const path of ['/explore', '/activity', '/home']) {
    if (path === '/activity') {
      await ask.click()
      await page.getByRole('dialog').waitFor()
      assert.equal(await island.getAttribute('data-selected'), '2')
    }
    const tab = island.locator('a[href="' + path + '"]')
    await tab.click()
    await island.locator('a[href="' + path + '"][aria-current="page"]').waitFor()
    await page.getByRole('dialog').waitFor({ state: 'hidden' })
    assert.ok(await original.evaluate(el => el.isConnected && el === document.querySelector('.sam-island')),
      'Island remounted on ' + path)
  }
  await page.emulateMedia({ reducedMotion: 'reduce' })
  assert.ok(await ask.locator('.sam-ask-label').evaluate(el =>
    el.textContent === 'Ask Sam' && el.getAnimations({ subtree: true }).length === 0))
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  console.log('PASS · Persistent island across Explore, Ask Sam, Activity and Home with reduced motion support')
  assert.equal(await page.locator('.sam-dusk-hero-arcs').count(), 0)
  for (const [width, height] of [[1440,960],[1200,820],[1024,768],[402,874],[390,844],[320,740]]) {
    await page.setViewportSize({ width, height })
    const avatar = page.locator('.sam-header-avatar')
    assert.equal(await page.locator('.sam-app-bar button:visible').count(), 1)
    await avatar.click()
    const panel = page.locator('#sam-profile-panel')
    await panel.waitFor()
    const rect = await panel.boundingBox()
    assert.ok(rect.x >= 0 && rect.x + rect.width <= width && rect.y + rect.height <= height)
    await page.keyboard.press('Escape')
    await panel.waitFor({ state: 'hidden' })
    assert.ok(await avatar.evaluate(el => document.activeElement === el))
    const box = await island.boundingBox()
    if (width === 1440 || width === 402) {
      assert.deepEqual(box, width === 1440
        ? { x:472, y:22, width:496, height:62 }
        : { x:20, y:790, width:362, height:64 })
      await checkFocus(page, island.getByRole('button', { name: 'Ask Sam' }), /close request sheet/i)
    }
    const tabs = await island.locator('.sam-tab').evaluateAll(els => els.map(el => el.getBoundingClientRect().toJSON()))
    assert.equal(tabs.length, 5)
    assert.ok(tabs.every(t => t.width >= 44 && t.height >= 44))
    assert.ok(Math.abs(tabs[2].x + tabs[2].width / 2 - width / 2) < 1)
    assert.ok(await page.locator('.request-entry[data-resting=true] form').evaluate(el =>
      el.clientHeight <= 64 && el.scrollWidth <= el.clientWidth + 1), 'Idle input should stay on one row at ' + width)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  }
  console.log('PASS · Welcome page, six layout sizes and Ask focus')
  // Personal Home stays minimal: exactly 6 primary actions (3x2 grid) below the hero
  assert.equal(await page.locator('.sam-home-lower, .sam-map-card').count(), 0, 'Personal Home must not render lower/map sections')
  const homeBody = await page.locator('main').innerText()
  for (const removed of [/In progress/i, /View all/i, /caught up/i, /Browse products/i, /Grocery basket/i, /Around you/i, /Explore directory/i, /Illustrative map/i]) {
    assert.doesNotMatch(homeBody, removed, `Removed Home text still visible: ${removed}`)
  }
  const homeActions = await page.locator('.sam-action-grid a').evaluateAll(els => els.map(el => ({
    href: el.getAttribute('href'),
    title: el.querySelector('strong')?.textContent?.trim(),
  })))
  assert.deepEqual(homeActions, [
    { href: '/explore', title: 'Buy goods' },
    { href: '/explore?tab=services', title: 'Find services' },
    { href: '/onboarding', title: 'My business' },
    { href: '/explore?tab=businesses', title: 'Discover businesses' },
    { href: '/procurement', title: 'My requests' },
    { href: '/activity', title: 'Track orders' },
  ])
  console.log('PASS · Personal Home renders exact 6-card 3x2 grid')

  // Directory map pins and listing links continue to work on Explore
  await page.goto(`${BASE_URL}/explore`, { waitUntil: 'networkidle' })
  const pin = page.locator('a[href*="#shop-"]').first()
  const hash = new URL(await pin.getAttribute('href'), BASE_URL).hash
  await pin.click()
  await page.locator(hash + '[data-picked=true]:focus').waitFor()
  assert.equal(new URL(page.url()).hash, hash)
  assert.ok(await page.locator(hash).evaluate(el => el.getBoundingClientRect().top < innerHeight))
  const serviceRow = page.locator('.sam-map-list-row[href*="#service-"]').first()
  const serviceHash = new URL(await serviceRow.getAttribute('href'), BASE_URL).hash
  await serviceRow.click()
  await page.locator(serviceHash + '[data-picked=true]:focus').waitFor()
  await page.goBack()
  await page.locator(hash + '[data-picked=true]:focus').waitFor()
  await page.goBack()
  await island.waitFor()
  await page.close()

  const service = await fresh()
  await login(service, 'bindery@samatva.local')
  await service.locator('.sam-action-grid a', { hasText: 'My business' }).click()
  await service.locator('#services:focus').waitFor()
  assert.equal(new URL(service.url()).hash, '#services')
  assert.equal(new URL(service.url()).searchParams.get('mode'), 'service_provider')
  console.log('PASS · Selected shop and service desk open the correct destinations')
  await service.close()

  const seller = await fresh()
  await login(seller, 'asha@samatva.local', '/merchant')
  await seller.getByRole('tab', { name: /Check delivery/i }).click()
  const rows = seller.locator('.paper-row')
  for (const row of [rows.first(), rows.last()]) {
    await row.locator('select').selectOption('7')
    await row.locator('input').first().fill('12')
  }
  await seller.getByRole('button', { name: /Add row/i }).last().click()
  const sel = rows.last().locator('select')
  await sel.selectOption('8')
  await rows.last().locator('input').first().fill('1')
  assert.match(await seller.locator('.receipt-deltas').innerText(), /Extra on bill.*Tea/i)
  assert.equal(await seller.locator('.sam-pack-compare').count(), 0)
  await sel.selectOption('10')
  await seller.locator('.count').filter({ hasText: /notebook/i }).waitFor()
  assert.deepEqual(pageErrors, [])
  assert.deepEqual(external, [])
  console.log('PASS · Unrelated pack stays separate and notebook count renders without a page error')
} finally {
  await browser.close()
}
