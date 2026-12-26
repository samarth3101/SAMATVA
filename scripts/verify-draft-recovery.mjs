import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { chromium } from 'playwright-core'

// Local synthetic fixtures only. Run inside the disposable Phase 6 runner.
assert.equal(process.env.SAMATVA_DISABLE_SARVAM, '1')
assert.ok(!process.env.SARVAM_API_KEY)
const BASE_URL = process.env.SAMATVA_BASE_URL || 'http://127.0.0.1:3528'
const DB_URL = process.env.SAMATVA_TEST_DB_URL || process.env.SUPABASE_DB_URL || ''
const { readFileSync } = await import('node:fs')
const SEED_PW = process.env.SAMATVA_SEED_PASSWORD ||
  readFileSync('scripts/verify-phase6-recheck-browser.mjs','utf8').match(/const SEED_PW = .*?\|\| '([^']+)'/)?.[1]
assert.ok(SEED_PW,'Set SAMATVA_SEED_PASSWORD for the local synthetic fixture')
const db = new URL(DB_URL)
assert.equal(db.hostname, '127.0.0.1')
assert.ok(
  (db.port === '58322' && BASE_URL === 'http://127.0.0.1:3530' && process.env.SAMATVA_TEST_DB_CONTAINER === 'supabase_db_SAMATVA_V15') ||
  (db.port === '56322' && BASE_URL === 'http://127.0.0.1:3528' && process.env.SAMATVA_TEST_DB_CONTAINER === 'supabase_db_SAMATVA_P6'),
  'Requires isolated verification stack'
)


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
const run = async (name,fn) => {
  try {
    await fn()
    console.log('PASS', name)
  } catch (e) {
    process.exitCode=1
    console.error('FAIL',name,e.message.slice(0,350))
  }
}
const session=async()=>{
  const context=await browser.newContext()
  context.setDefaultTimeout(8000)
  await context.route(/sarvam\.ai/, route=>route.abort())
  const page=await context.newPage()
  await login(page,'buyer2@samatva.local')
  return page
}
const review=async(page,text)=>{
  await page.fill('#p6-home-input',text)
  await page.locator('.p6-composer-card [type=submit]').first().click()
  await page.waitForURL(/draft=/)
}
const saved=page=>page.waitForResponse(r=>r.url().endsWith('/api/requests/draft')&&r.request().method()==='POST')
try{
  await run('No blind overwrite after failed conflict read',async()=>{
    const a=await session()
    await review(a,'30 notebooks')
    const b=await a.context().newPage()
    await b.goto(a.url(),{waitUntil:'networkidle'})
    const edit=async(page,count,expected)=>{
      const [r]=await Promise.all([saved(page),page.locator('.p6-qty-input').first().fill(count)])
      assert.equal(r.status(),expected)
    }
    await edit(a,'24',201)
    await b.route('**/api/requests/draft?*',r=>r.abort('failed'),{times:1})
    await edit(b,'28',409)
    await b.getByRole('alert').first().waitFor()
    await edit(a,'21',201)
    const keep=b.getByRole('button',{name:'Keep my edit'})
    if(await keep.count() && await keep.isEnabled()){
      await Promise.all([saved(b),keep.click()])
      await b.waitForLoadState('networkidle')
    }
    await a.reload({waitUntil:'networkidle'})
    const n=await a.locator('.p6-qty-input').first().inputValue()
    assert.equal(n,'21','Latest saved 21 became '+n+' without comparing the latest revision')
  })
  await run('Preserve uncertain service through goods edit and browser change',async()=>{
    const page=await session()
    await review(page,'30 notebooks and binding for two reports')
    await page.locator('.p6-review-panel input[type=date]').fill(futureDate())
    const stored=page.waitForResponse(r=>r.url().endsWith('/api/requests/draft')&&r.request().postDataJSON()?.draft.sharedLocation==='Pune')
    await page.locator('input[placeholder*="Kothrud"]').fill('Pune')
    assert.equal((await stored).status(),201)
    let key,firstStatus
    const count=()=>Number(psql('select count(*) from public.service_enquiries'))
    const before=count()
    await page.route('**/api/services/enquiries',async r=>{
      key=r.request().postDataJSON().idempotencyKey
      firstStatus=(await r.fetch()).status()
      await r.abort('failed')
    },{times:1})
    const send=p=>p.getByRole('button',{name:/Request quote/i})
    await send(page).click()
    await page.getByText(/Connection lost|Retry safely/i).first().waitFor()
    assert.equal(firstStatus,201)
    assert.equal(count(),before+1)
    await page.locator('.p6-correction-form input').fill('Change notebooks to 24')
    const [edit]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/requests/resolve')),page.locator('.p6-correction-form [type=submit]').click()])
    assert.equal(edit.status(),200)
    const second=await session()
    await second.goto(page.url(),{waitUntil:'networkidle'})
    assert.equal(await second.locator('.p6-qty-input').first().inputValue(),'24')
    if(await send(second).count() && await send(second).isEnabled()){
      const [response]=await Promise.all([second.waitForResponse(r=>r.url().endsWith('/api/services/enquiries')),send(second).click()])
      console.log('Reused original operation ID',key===response.request().postDataJSON().idempotencyKey)
    }
    assert.equal(count(),before+1,'One service request created '+(count()-before)+' rows')
  })
} finally { await browser.close() }
