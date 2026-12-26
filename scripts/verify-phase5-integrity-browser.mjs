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
    for (const d of readdirSync(cacheDir)
      .filter((x) => x.startsWith('chromium-'))
      .sort()
      .reverse()) {
      for (const candidate of [
        path.join(
          cacheDir,
          d,
          'chrome-mac-arm64',
          'Google Chrome for Testing.app',
          'Contents',
          'MacOS',
          'Google Chrome for Testing',
        ),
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

assert.equal(process.env.SAMATVA_DISABLE_SARVAM, '1')
assert.ok(['127.0.0.1', 'localhost'].includes(new URL(BASE_URL).hostname))
const db = new URL(process.env.SUPABASE_DB_URL)
assert.ok(['127.0.0.1', 'localhost'].includes(db.hostname) && db.port !== '54322', 'Disposable DB only')
const { execFileSync } = await import('node:child_process')
function query(sql) {
  return execFileSync('psql', [db.href, '-At', '-v', 'ON_ERROR_STOP=1', '-c', sql], {
    encoding: 'utf8',
  }).trim()
}
const kiran = '30000000-0000-4000-a000-000000000001'
const browser = await chromium.launch({ executablePath: findChromium(), headless: true })
try {
  const merchant = await browser.newPage(),
    buyer = await browser.newPage()
  const errors = []
  for (const page of [merchant, buyer]) {
    page.setDefaultTimeout(12000)
    page.on('pageerror', (e) => errors.push(e.message))
    await page.route(/sarvam\.ai/i, (route) => {
      errors.push('external call')
      return route.abort()
    })
  }
  await Promise.all([
    login(merchant, 'kiran@samatva.local', '/explore'),
    login(buyer, 'buyer1@samatva.local'),
  ])
  const name = 'Unreleased Indigo Register'
  await merchant.getByRole('button', { name: 'Publish variant' }).click()
  await merchant.fill('input[placeholder*="A4 copier"]', name)
  await merchant.fill('input[placeholder*="500 sheets"]', '1 volume')
  await merchant.getByLabel(/Optional carton multiplier/).fill('12')
  await merchant.getByLabel(/Save as unpublished draft/).check()
  await merchant.getByRole('button', { name: 'Save private draft' }).click()
  await merchant.getByText(/Saved unpublished draft/).waitFor()
  await buyer.goto(BASE_URL + '/explore?q=Indigo', { waitUntil: 'networkidle' })
  const found = buyer.locator('article').filter({ hasText: name })
  assert.equal(await found.count(), 0)
  await merchant.reload({ waitUntil: 'networkidle' })
  await merchant.getByRole('button', { name: 'Publish variant' }).click()
  await merchant.getByLabel(/Private drafts/).selectOption({ label: name + ' · 1 volume' })
  assert.equal(await merchant.getByLabel(/Optional carton multiplier/).inputValue(), '12')
  await merchant.getByLabel(/Save as unpublished draft/).uncheck()
  await merchant.fill('input[step="0.01"]', '40')
  await merchant.fill('input[placeholder*="opening stock"]', '10')
  await merchant.getByRole('button', { name: 'Publish to catalogue' }).click()
  await merchant.getByText(/Published "Unreleased/).waitFor()
  await buyer.reload({ waitUntil: 'networkidle' })
  assert.equal(await found.count(), 2)
  console.log('PASS · Draft hidden across sessions until explicit publication, including carton')

  for (const [input, increment] of [
    [100, 0],
    [100, 1],
    [101, 0],
    [9999, 0],
  ]) {
    const qty = String(input + increment)
    await buyer.goto(BASE_URL + '/market', { waitUntil: 'networkidle' })
    await buyer.getByLabel('Request language').selectOption('en-IN')
    await buyer.getByLabel('Describe a meal or correction').fill(input + ' notebooks')
    await buyer.getByRole('button', { name: 'Build basket' }).click()
    const line = buyer.locator('.proposal-list .line').filter({ hasText: 'A5 ruled notebook' })
    if (increment) await line.locator('button').last().click()
    assert.equal(await line.locator('.step b').innerText(), qty)
    await buyer.getByRole('button', { name: 'Apply proposed basket' }).click()
    const tile = buyer.locator('.tiles article').filter({ hasText: 'A5 ruled notebook' }).first()
    assert.equal(await tile.locator('.step b').innerText(), qty)
    await tile.locator('a').click()
    await buyer.waitForURL('**/explore?**')
    assert.equal(new URL(buyer.url()).searchParams.get('sku'), '10')
    const target = buyer.locator('article').filter({ hasText: 'A5 ruled notebook' })
    await target.getByRole('button', { name: 'Enquire' }).first().click()
    assert.equal(await target.count(), 1)
    const dialog = buyer.getByRole('dialog')
    assert.equal(await dialog.locator('input[type=number]').inputValue(), qty)
    await dialog
      .locator('input[type=date]')
      .fill(new Date(Date.now() + 172800000).toISOString().slice(0, 10))
    await dialog.getByLabel(/Shop pickup area/).fill('Kothrud')
    const [response] = await Promise.all([
      buyer.waitForResponse((r) => r.url().endsWith('/api/enquiries') && r.request().method() === 'POST'),
      dialog.getByRole('button', { name: 'Send availability enquiry' }).click(),
    ])
    const body = await response.json()
    assert.equal(response.status(), 201, JSON.stringify(body))
    const id = body.enquiry.enquiry_id
    assert.match(id, /^[a-f0-9-]{36}$/)
    assert.equal(
      query(
        "select sku || ':' || requested_qty from public.availability_enquiries where id='" + id + "'",
      ),
      '10:' + qty,
    )
    console.log('PASS · Saved enquiry matches exact SKU and quantity', input, increment, qty)
  }

  async function post(path, payload, status = 200) {
    const response = await buyer.request.post(BASE_URL + path, {
      data: payload,
      headers: { Origin: BASE_URL },
    })
    const data = await response.json()
    assert.equal(response.status(), status, JSON.stringify(data).slice(0, 280))
    return data
  }
  let previous = null,
    excludedSkus = []
  for (const [text, skus] of [
    ['2 rice', [12]],
    ['add 1 oil', [7, 12]],
    ['without rice', [7]],
    ['add 2 cement', [7, 13]],
  ]) {
    const result = await post('/api/buyer/assist', { text, previous, excludedSkus, lang: 'en-IN' })
    previous = result.draft
    excludedSkus = result.excludedSkus
    assert.deepEqual(
      previous.items.map((i) => i.sku),
      skus,
    )
    assert.doesNotMatch(previous.question, /unsupported|not supported|unchanged/i)
  }
  console.log('PASS · Multi-turn corrections agree with the proposed items')
  // Seed through the normal catalogue RPC so every line has an active price and stock.
  const { createClient } = await import('@supabase/supabase-js')
  const api = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL)
  assert.ok(['127.0.0.1', 'localhost'].includes(api.hostname) && api.port !== '54321')
  const shop = createClient(api.href, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { error } = await shop.auth.signInWithPassword({
    email: 'kiran@samatva.local',
    password: SEED_PW,
  })
  assert.equal(error, null)
  const rows = []
  for (let n = 1; n <= 21; n++) {
    const created = await shop.rpc('create_catalog_variant', {
      p_org_id: kiran,
      p_category_slug: 'stationery',
      p_name_en: 'Test line ' + n,
      p_unit_label: 'one pack',
      p_retail_price_paise: 100,
      p_initial_stock: 30,
    })
    assert.equal(created.error, null, created.error?.message)
    rows.push({ sku: created.data.sku, qty: 1 })
  }
  for (const size of [10, 11, 20, 21]) {
    const items = rows.slice(0, size)
    const req = { items, mode: 'pickup' }
    const before = query('select count(*) from public.orders')
    const q = await post('/api/buyer/quotes', req, size === 21 ? 400 : 200)
    if (size <= 20) {
      const offer = q.quotes.find((v) => v.shop_org_id === kiran)
      assert.ok(offer.eligible)
      assert.equal(offer.total_paise, 100 * size)
    }
    const order = {
      ...req,
      shopOrgId: kiran,
      expectedTotalPaise: 100 * size,
      expectedLines: items.map((item) => ({ ...item, unitPricePaise: 100 })),
      idempotencyKey: 'check-' + crypto.randomUUID(),
    }
    const placed = await post('/api/buyer/orders', order, size === 21 ? 400 : 201)
    if (size <= 20) {
      const replay = await post('/api/buyer/orders', order, 201)
      assert.equal(replay.order.order_id, placed.order.order_id)
      const id = placed.order.order_id
      assert.match(id, /^[a-f0-9-]{36}$/)
      assert.equal(
        query("select count(*) from public.order_lines where order_id='" + id + "'"),
        String(size),
      )
    }
    assert.equal(
      Number(query('select count(*) from public.orders')),
      Number(before) + (size <= 20 ? 1 : 0),
    )
    console.log('PASS · Authenticated quote and order boundary', size)
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
