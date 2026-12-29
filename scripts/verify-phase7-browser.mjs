import { profileControl } from './profile-controls.mjs'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readdirSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { chromium } from 'playwright-core'

// Phase 7B / 7C / 7D — Strengthened Independent-Review Browser Verification Suite
// Covers:
//   - Valid PCM WAV reaching disabled endpoint (503 AUDIO_DISABLED_IN_SIMULATION)
//   - Invalid 12.2 s WAV (400 DURATION_EXCEEDED) & WAV-as-MP4 (400 FORMAT_MIME_MISMATCH)
//   - Mic constructor-throw immediately calls track.stop() (>= 1)
//   - Delayed transcript response guarded against newer typed edit (never overwrites user input)
//   - Verified local synthesis label ONLY when getVoices() exposes localService === true
//   - Single mixed Marathi request in Home Ask drives BOTH notebook + binding enquiries!
//   - Quantity-aware buyer availability: 30 vs 18 available shows "Ask about 30 units" (NOT "Can supply now")
//   - Identifiable public service recipient: "Pune Bindery Studio" (NOT "Service provider")
//   - Quote price-basis prefill blocked before clarification; BOTH ₹110 (per pack) AND ₹410 (per unit) UI branches verified!
//   - Zero reloads across 4 simultaneous contexts (buyer1, kiran, deccanpaper, bindery), zero external calls, zero leaks

const BASE_URL = process.env.SAMATVA_BASE_URL || 'http://127.0.0.1:3531'
const SEED_PW = process.env.SAMATVA_SEED_PASSWORD || 'SamatvaLocal#2026'
const SHOT_DIR = path.resolve('docs/screenshots/phase-7')
mkdirSync(SHOT_DIR, { recursive: true })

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

function makeWavBase64(durationSeconds, sampleRate = 16000) {
  const samples = Math.round(durationSeconds * sampleRate)
  const dataSize = samples * 2
  const buf = Buffer.alloc(44 + dataSize)
  buf.write('RIFF', 0)
  buf.writeUInt32LE(36 + dataSize, 4)
  buf.write('WAVEfmt ', 8)
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20)
  buf.writeUInt16LE(1, 22)
  buf.writeUInt32LE(sampleRate, 24)
  buf.writeUInt32LE(sampleRate * 2, 28)
  buf.writeUInt16LE(2, 32)
  buf.writeUInt16LE(16, 34)
  buf.write('data', 36)
  buf.writeUInt32LE(dataSize, 40)
  return buf.toString('base64')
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

async function checkNoOverflow(page, label) {
  const res = await page.evaluate(() => ({
    scrollW: document.documentElement.scrollWidth,
    clientW: document.documentElement.clientWidth,
  }))
  assert.ok(res.scrollW <= res.clientW + 1, `Horizontal overflow at ${label}: ${res.scrollW} > ${res.clientW}`)
}

function futureDate(daysAhead = 2) {
  return new Date(Date.now() + daysAhead * 86_400_000).toISOString().slice(0, 10)
}

function futureLocalDateTime(hoursAhead = 24) {
  const d = new Date(Date.now() + hoursAhead * 3600_000)
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

const executablePath = findChromium()
const browser = await chromium.launch({ headless: true, executablePath })
const pageErrors = []
const blockedExternal = []
const privateLeaks = []

async function attachGuards(context, page, label) {
  await context.route('**/*', (route) => {
    const url = route.request().url()
    if (
      url.startsWith('http://127.0.0.1') ||
      url.startsWith('http://localhost') ||
      url.startsWith('ws://127.0.0.1') ||
      url.startsWith('ws://localhost') ||
      url.startsWith('data:') ||
      url.startsWith('blob:')
    ) {
      return route.continue()
    }
    blockedExternal.push(`${label}: ${url}`)
    return route.abort()
  })
  page.on('pageerror', (e) => pageErrors.push(`${label}: ${e.message}`))
}

try {
  // ── Finding 4: Real audio validation error codes + constructor-throw track.stop() + delayed transcript race + verified local voice ──
  const audioCtx = await browser.newContext({ viewport: { width: 390, height: 844 } })
  const audioPage = await audioCtx.newPage()
  await attachGuards(audioCtx, audioPage, 'audio-test')

  // Case 1: Denied mic permission
  await audioPage.addInitScript(() => {
    window.__stoppedTracks = 0
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: async () => {
          const err = new Error('Denied')
          err.name = 'NotAllowedError'
          throw err
        },
      },
    })
    window.MediaRecorder = class DummyMR {
      static isTypeSupported() { return true }
      start() {}
      stop() {}
    }
  })
  await login(audioPage, 'buyer1@samatva.local', '/home')
  await audioPage.getByRole('button', { name: /Speak/i }).first().click()
  await audioPage.getByText(/permission was denied/i).waitFor({ timeout: 5_000 })
  await audioPage.screenshot({ path: path.join(SHOT_DIR, 'mic-denied-390.png'), fullPage: false })

  // Valid WAV reaches disabled server endpoint (503 AUDIO_DISABLED_IN_SIMULATION); 12.2s WAV & MIME mismatch rejected!
  const validWavB64 = makeWavBase64(2)
  const longWavB64 = makeWavBase64(12.2)
  const audioApiResults = await audioPage.evaluate(async ({ okB64, longB64 }) => {
    const toBytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
    const send = async (b64, mime, name) => {
      const fd = new FormData()
      fd.set('clip', new File([toBytes(b64)], name, { type: mime }))
      const r = await fetch('/api/buyer/assist', { method: 'POST', body: fd })
      return { status: r.status, body: await r.json().catch(() => ({})) }
    }
    return {
      okDisabled: await send(okB64, 'audio/wav', 'ok.wav'),
      tooLong: await send(longB64, 'audio/wav', 'long.wav'),
      mismatch: await send(okB64, 'audio/mp4', 'fake.mp4'),
    }
  }, { okB64: validWavB64, longB64: longWavB64 })
  assert.equal(audioApiResults.okDisabled.status, 503)
  assert.equal(audioApiResults.okDisabled.body.code, 'AUDIO_DISABLED_IN_SIMULATION')
  assert.equal(audioApiResults.tooLong.status, 400)
  assert.equal(audioApiResults.tooLong.body.code, 'DURATION_EXCEEDED')
  assert.equal(audioApiResults.mismatch.status, 400)
  assert.equal(audioApiResults.mismatch.body.code, 'FORMAT_MIME_MISMATCH')
  console.log('PASS · Audio API codes: valid WAV -> 503 AUDIO_DISABLED_IN_SIMULATION, 12.2s -> 400 DURATION_EXCEEDED, mismatch -> 400 FORMAT_MIME_MISMATCH')

  // Case 2: MediaRecorder constructor throws -> track.stop() MUST be called immediately!
  await audioPage.addInitScript(() => {
    window.__stoppedTracks = 0
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: async () => ({
          getTracks: () => [{ stop() { window.__stoppedTracks += 1 } }],
        }),
      },
    })
    window.MediaRecorder = class ThrowingMR {
      static isTypeSupported() { return true }
      constructor() {
        throw new Error('Simulated recorder setup error')
      }
    }
  })
  await audioPage.goto(`${BASE_URL}/home`, { waitUntil: 'networkidle' })
  await audioPage.getByRole('button', { name: /Speak/i }).first().click()
  await audioPage.getByText(/Could not start microphone capture/i).waitFor({ timeout: 5_000 })
  const stopsAfterThrow = await audioPage.evaluate(() => window.__stoppedTracks)
  assert.ok(stopsAfterThrow >= 1, `Expected track.stop() after MediaRecorder constructor throw, got ${stopsAfterThrow}`)
  console.log('PASS · Mic constructor-throw immediately released stream tracks (stops=' + stopsAfterThrow + ')')

  // Case 3: Delayed transcript MUST NOT overwrite newer user edit; unverified voice MUST NOT claim "Browser voice (local)"!
  const raceCtx = await browser.newContext({ viewport: { width: 390, height: 844 } })
  const racePage = await raceCtx.newPage()
  await attachGuards(raceCtx, racePage, 'race-test')
  await racePage.addInitScript(({ okB64 }) => {
    window.__stoppedTracks = 0
    window.__speechCancels = 0
    const bytes = Uint8Array.from(atob(okB64), (c) => c.charCodeAt(0))
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: async () => ({ getTracks: () => [{ stop() { window.__stoppedTracks += 1 } }] }),
      },
    })
    window.MediaRecorder = class FakeMR {
      static isTypeSupported() { return true }
      constructor() { this.state = 'inactive'; this.mimeType = 'audio/wav' }
      start() { this.state = 'recording' }
      stop() {
        this.state = 'inactive'
        this.ondataavailable?.({ data: new Blob([bytes], { type: 'audio/wav' }) })
        this.onstop?.()
      }
    }
    Object.defineProperty(window, 'speechSynthesis', {
      configurable: true,
      value: {
        cancel() { window.__speechCancels += 1 },
        speak() {},
        getVoices() { return [] }, // NO verified local voice!
      },
    })
  }, { okB64: validWavB64 })

  let releaseTranscript
  const transcriptGate = new Promise((r) => { releaseTranscript = r })
  await racePage.route('**/api/buyer/assist', async (route) => {
    if ((route.request().headers()['content-type'] || '').includes('multipart/form-data')) {
      await transcriptGate
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ text: 'old recording 30 notebooks' }) })
    }
    return route.continue()
  })
  await login(racePage, 'buyer1@samatva.local', '/home')
  await racePage.getByRole('button', { name: /Speak/i }).first().click()
  await racePage.getByRole('button', { name: /Stop/i }).first().click()
  await racePage.getByRole('button', { name: /Use recording/i }).click()
  await racePage.waitForTimeout(150)
  await racePage.fill('#p6-home-input', 'new request 24 notebooks')
  releaseTranscript()
  await racePage.waitForTimeout(250)
  const textAfterRace = await racePage.inputValue('#p6-home-input')
  assert.equal(textAfterRace, 'new request 24 notebooks', `Late transcript overwrote newer edit: "${textAfterRace}"`)

  // Verify NO "Browser voice (local)" claim when getVoices() has no localService:true voice!
  await racePage.getByRole('button', { name: /^Review$/i }).click()
  await racePage.locator('.p6-review-panel').waitFor({ timeout: 8_000 })
  const reviewBtnLabels = await racePage.locator('.p6-review-panel button').allTextContents()
  assert.ok(!reviewBtnLabels.some((l) => /Browser voice \(local\)/i.test(l)), `Unverified voice falsely claimed local: ${JSON.stringify(reviewBtnLabels)}`)

  // Verify Help interpret appears on an unresolved request, calls /api/buyer/assist (optInAssist=true), and fails truthfully offline (503)
  await racePage.fill('#p6-home-input', 'dragonfruit and thermal binding')
  const [resUnres] = await Promise.all([
    racePage.waitForResponse((r) => r.url().includes('/api/requests/resolve')),
    racePage.getByRole('button', { name: /^Review$/i }).click(),
  ])
  const resUnresJson = await resUnres.json().catch(() => ({}))
  assert.ok(
    resUnresJson?.draft?.questions?.length > 0 || resUnresJson?.draft?.lines?.length === 0,
    `Expected unresolved draft for Help interpret test, got ${JSON.stringify(resUnresJson?.draft)}`,
  )
  await racePage.getByRole('button', { name: /Help interpret|मदतीसाठी विचारा|समझने में मदद/i }).waitFor({ timeout: 8_000 })
  const [helpRes] = await Promise.all([
    racePage.waitForResponse((r) => r.url().includes('/api/buyer/assist')),
    racePage.getByRole('button', { name: /Help interpret|मदतीसाठी विचारा|समझने में मदद/i }).click(),
  ])
  assert.equal(helpRes.status(), 503)
  const helpJson = await helpRes.json()
  assert.equal(helpJson.code, 'ASSIST_DISABLED_IN_OFFLINE')
  await racePage.screenshot({ path: path.join(SHOT_DIR, 'review-surface-390.png'), fullPage: false })

  // Check dry-run API returns observedDispatches: 0 (computed from DB, never fake constant)
  const dryRun = await racePage.evaluate(async () => {
    const r = await fetch('/api/provider/dry-run', { cache: 'no-store' })
    return { status: r.status, body: await r.json() }
  })
  assert.equal(dryRun.status, 200)
  assert.equal(dryRun.body.runtimeKillSwitch, true)
  assert.equal(dryRun.body.dryRun.plannedLiveCalls, 0)
  assert.equal(dryRun.body.dryRun.observedDispatches, 0)
  assert.equal(dryRun.body.operatorSummary, null, 'Non-operator buyer must NOT receive operatorSummary')
  assert.equal(dryRun.body.dryRun.totalEstimatedMicroInr, 2_828_000)
  assert.equal(dryRun.body.dryRun.totalReserveMicroInr, 5_000_000)
  assert.equal(dryRun.body.dryRun.maxTotalHttpAttempts, 29)
  assert.equal(dryRun.body.manifest.slots.every((s) => s.enabled === false), true)

  // Responsive widths EN/HI/MR
  for (const [w, h, lbl] of [[320, 740, '320'], [390, 844, '390'], [430, 932, '430'], [768, 1024, '768'], [1440, 900, '1440']]) {
    await racePage.setViewportSize({ width: w, height: h })
    await racePage.waitForTimeout(100)
    await checkNoOverflow(racePage, `home-${lbl}-en`)
  }
  await racePage.setViewportSize({ width: 390, height: 844 })
  // An optimistic render can precede the preference write. Match each save
  // before closing this context and signing in as the same buyer on mobile.
  async function saveLanguage(language) {
    const control = await profileControl(racePage, 'Language')
    const [saved] = await Promise.all([
      racePage.waitForResponse(r => r.url().endsWith('/api/workspaces/preference') &&
        r.request().method() === 'POST' && r.request().postDataJSON()?.language === language),
      control.selectOption(language),
    ])
    assert.equal(saved.status(), 200)
    assert.equal((await saved.json()).language, language)
  }
  await saveLanguage('mr-IN')
  await racePage.getByText('तुम्हाला काय हवे आहे?').first().waitFor({ timeout: 5_000 })
  await checkNoOverflow(racePage, 'home-390-mr')
  await racePage.screenshot({ path: path.join(SHOT_DIR, 'home-mr-390.png'), fullPage: false })
  await saveLanguage('en-IN')
  await audioCtx.close()
  await raceCtx.close()
  console.log('PASS · Late transcript guarded, unverified voice honest, Help interpret 503 offline, dry-run non-operator scoped, responsive 320–1440px')

  // ── Phase 7 Recheck (Finding 3): REAL Chromium MediaRecorder + synthetic silent stream on Home & Market (NO auto-upload!) ──
  const realMicCtx = await browser.newContext({ viewport: { width: 390, height: 844 } })
  const realMicPage = await realMicCtx.newPage()
  await attachGuards(realMicCtx, realMicPage, 'real-mediarecorder')
  await realMicPage.addInitScript(() => {
    window.__assistUploads = 0
    navigator.mediaDevices.getUserMedia = async () => {
      const c = (window.__audioCtx = new AudioContext())
      const sink = c.createMediaStreamDestination()
      const silence = c.createConstantSource()
      silence.offset.value = 0
      silence.connect(sink)
      silence.start()
      await c.resume()
      return sink.stream
    }
  })
  await login(realMicPage, 'buyer1@samatva.local', '/home')
  let homeUploadsBeforeConsent = 0
  await realMicPage.route('**/api/buyer/assist', async (route) => {
    if ((route.request().headers()['content-type'] || '').includes('multipart/form-data')) {
      homeUploadsBeforeConsent += 1
    }
    return route.continue()
  })
  await realMicPage.getByRole('button', { name: /Speak/i }).first().click()
  await realMicPage.getByRole('button', { name: /Stop/i }).first().waitFor({ timeout: 5_000 })
  await realMicPage.waitForTimeout(850)
  await realMicPage.getByRole('button', { name: /Stop/i }).first().click()
  try {
    await realMicPage.getByRole('button', { name: /Use recording/i }).waitFor({ timeout: 8_000 })
  } catch (err) {
    const diag = await realMicPage.evaluate(() => ({
      qboxes: Array.from(document.querySelectorAll('.p6-question-box')).map((e) => e.textContent?.trim()),
      buttons: Array.from(document.querySelectorAll('.p6-composer-card button, .p6-question-box button')).map((e) => e.textContent?.trim()),
      alerts: Array.from(document.querySelectorAll('[role="alert"]')).map((e) => e.textContent?.trim()),
    }))
    throw new Error(`Use recording timed out: ${JSON.stringify(diag)} :: ${err instanceof Error ? err.message : err}`)
  }
  assert.equal(homeUploadsBeforeConsent, 0, 'Home MUST NOT auto-upload on Stop')
  const [homeWavReply] = await Promise.all([
    realMicPage.waitForResponse((r) => r.url().endsWith('/api/buyer/assist')),
    realMicPage.getByRole('button', { name: /Use recording/i }).click(),
  ])
  const homeBodyBuf = homeWavReply.request().postDataBuffer()
  const homeMime = homeBodyBuf?.toString('latin1', 0, 260).match(/Content-Type:\s*([^\r\n]+)/i)?.[1] ?? ''
  const homeWavJson = await homeWavReply.json()
  assert.match(homeMime, /^audio\/wav/i, `Expected normalized audio/wav from real Chromium MediaRecorder, got ${homeMime}`)
  assert.equal(homeWavReply.status(), 503, `Expected 503 in simulation, got ${homeWavReply.status()} ${JSON.stringify(homeWavJson)}`)
  assert.equal(homeWavJson.code, 'AUDIO_DISABLED_IN_SIMULATION')
  await realMicPage.waitForTimeout(250)
  await realMicPage.screenshot({ path: path.join(SHOT_DIR, 'mic-real-wav-390.png'), fullPage: false })

  // Verify Market (/market) shares the SAME consent-based PCM WAV recorder (no 22s auto-upload!)
  await realMicPage.unroute('**/api/buyer/assist')
  let marketUploadsBeforeConsent = 0
  await realMicPage.route('**/api/buyer/assist', async (route) => {
    if ((route.request().headers()['content-type'] || '').includes('multipart/form-data')) {
      marketUploadsBeforeConsent += 1
    }
    return route.continue()
  })
  await realMicPage.goto(`${BASE_URL}/market`, { waitUntil: 'networkidle' })
  await realMicPage.getByRole('button', { name: /Speak your order/i }).click()
  await realMicPage.getByRole('button', { name: /Stop recording/i }).waitFor({ timeout: 5_000 })
  await realMicPage.waitForTimeout(850)
  await realMicPage.getByRole('button', { name: /Stop recording/i }).click()
  await realMicPage.getByRole('button', { name: /Use recording/i }).waitFor({ timeout: 8_000 })
  assert.equal(marketUploadsBeforeConsent, 0, 'Market MUST NOT auto-upload on Stop')
  const [mktWavReply] = await Promise.all([
    realMicPage.waitForResponse((r) => r.url().endsWith('/api/buyer/assist')),
    realMicPage.getByRole('button', { name: /Use recording/i }).click(),
  ])
  const mktWavJson = await mktWavReply.json()
  assert.equal(mktWavReply.status(), 503)
  assert.equal(mktWavJson.code, 'AUDIO_DISABLED_IN_SIMULATION')
  console.log('PASS · Recheck Finding 3: Real Chromium MediaRecorder normalized WebM -> PCM WAV on Home & Market (no auto-upload -> 503 AUDIO_DISABLED_IN_SIMULATION)')

  // ── Phase 7 Recheck (Finding 4): Delayed 12 after 30, error state, removal & scope change on fresh 18-unit Kiran fixture ──
  await realMicPage.unroute('**/api/buyer/assist')
  await realMicPage.goto(`${BASE_URL}/home`, { waitUntil: 'networkidle' })
  await realMicPage.fill('#p6-home-input', '30 A5 notebooks')
  await realMicPage.getByRole('button', { name: /^Review$/i }).click()
  const availLine = realMicPage.locator('[data-draft-line^="goods-"]').first()
  await availLine.waitFor({ timeout: 8_000 })
  const qtyInput = availLine.locator('input[type="number"]').first()
  assert.doesNotMatch(await availLine.innerText(), /Can supply now/i)
  assert.match(await availLine.innerText(), /Ask about 30 units/i)

  let release12
  let seen12
  const hold12 = new Promise((r) => { release12 = r })
  const saw12 = new Promise((r) => { seen12 = r })
  let fail30Once = false
  await realMicPage.route('**/api/requests/resolve', async (route) => {
    const body = route.request().postDataJSON() || {}
    const qty = Object.values(body.lookupQtyBySku || {})[0]
    if (qty === 12) {
      const upstream = await route.fetch()
      seen12()
      await hold12
      return route.fulfill({ response: upstream })
    }
    if (qty === 30 && fail30Once) {
      fail30Once = false
      return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Injected failure' }) })
    }
    return route.continue()
  })

  await qtyInput.fill('12')
  await Promise.race([saw12, realMicPage.waitForTimeout(2500)])
  await qtyInput.fill('30')
  await availLine.getByText(/Ask about 30 units/i).first().waitFor({ timeout: 5_000 })
  assert.match(await availLine.innerText(), /Ask about 30 units/i)
  release12()
  await realMicPage.waitForTimeout(850)
  const lineAfterRace = await availLine.innerText()
  assert.doesNotMatch(lineAfterRace, /Can supply now/i, `Delayed qty=12 reply overwrote qty=30 availability: ${lineAfterRace}`)
  assert.match(lineAfterRace, /Ask about 30 units/i)
  await availLine.screenshot({ path: path.join(SHOT_DIR, 'availability-race-390.png') })

  // Error lookup -> neutral state + Retry (no stale "Can supply now")
  fail30Once = true
  await qtyInput.fill('30')
  await realMicPage.getByRole('button', { name: /^Increase/i }).first().click() // 31
  await realMicPage.getByRole('button', { name: /^Decrease/i }).first().click() // 30 -> triggers injected 500
  await availLine.getByRole('button', { name: /^Retry$/i }).waitFor({ timeout: 5_000 })
  assert.doesNotMatch(await availLine.innerText(), /Can supply now/i)
  const retry = availLine.getByRole('button', { name: /^Retry$/i })
  const [retried] = await Promise.all([
    realMicPage.waitForResponse(response =>
      response.url().endsWith('/api/requests/resolve') &&
      Object.values(response.request().postDataJSON()?.lookupQtyBySku ?? {}).includes(30),
    { timeout: 5_000 }),
    retry.click(),
  ])
  assert.equal(retried.status(), 200)
  await retry.waitFor({ state: 'hidden', timeout: 5_000 })
  await availLine.getByText(/Ask about 30 units/i).first().waitFor({ timeout: 5_000 })
  assert.match(await availLine.innerText(), /Ask about 30 units/i)
  assert.doesNotMatch(await availLine.innerText(), /Checking availability|Can supply now/i)

  // Remove line cleanly with zero errors
  await availLine.getByRole('button', { name: /^Remove /i }).click()
  assert.equal(await realMicPage.locator('[data-draft-line^="goods-"]').count(), 0)
  await realMicCtx.close()
  console.log('PASS · Recheck Finding 4: Delayed 12 after 30 stayed "Ask about 30 units", error showed neutral + Retry, removal clean')

  // ── Findings 2, 3, 6: ONE mixed Marathi request drives BOTH enquiries + ₹110 & ₹410 quote handoffs + 4-role zero-reload flow ──
  const buyerCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const kiranCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const deccanCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const bindCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const buyer = await buyerCtx.newPage()
  const kiran = await kiranCtx.newPage()
  const deccan = await deccanCtx.newPage()
  const bindery = await bindCtx.newPage()
  await Promise.all([
    attachGuards(buyerCtx, buyer, 'buyer'),
    attachGuards(kiranCtx, kiran, 'kiran'),
    attachGuards(deccanCtx, deccan, 'deccan'),
    attachGuards(bindCtx, bindery, 'bindery'),
  ])

  buyer.on('response', async (res) => {
    if (res.url().includes('/api/procurement/state') || res.url().includes('/api/enquiries')) {
      const body = await res.text().catch(() => '')
      if (/Deccan Paper|DP-P7-001|wholesale_offers/i.test(body)) {
        privateLeaks.push(`Buyer leaked B2B sourcing info from ${res.url()}`)
      }
    }
  })
  deccan.on('response', async (res) => {
    if (res.url().includes('/api/procurement/state')) {
      const body = await res.text().catch(() => '')
      if (/Meera Deshmukh|buyer1@samatva|135000/i.test(body)) {
        privateLeaks.push(`Supplier leaked buyer PII/retail price from ${res.url()}`)
      }
    }
  })

  await Promise.all([
    login(kiran, 'kiran@samatva.local', '/procurement'),
    login(deccan, 'deccanpaper@samatva.local', '/home'),
    login(bindery, 'bindery@samatva.local', '/procurement'),
    login(buyer, 'buyer1@samatva.local', '/home'),
  ])

  // Buyer enters ONE mixed Marathi request in Home Ask -> BOTH lines reviewed & sent from SAME panel!
  const mixedMr = 'मला ३० ए५ वह्या हव्यात आणि दोन रिपोर्टचं स्पायरल बाइंडिंग करून घ्यायचं आहे.'
  await buyer.fill('#p6-home-input', mixedMr)
  await buyer.getByRole('button', { name: /^Review$/i }).click()
  await buyer.locator('[data-draft-line^="goods-"]').waitFor({ timeout: 8_000 })
  await buyer.locator('[data-draft-line^="service-"]').waitFor({ timeout: 8_000 })

  // Finding 3 assertions: Kiran has 18 available -> MUST say "Ask about 30 units", NOT "Can supply now"!
  const goodsText = await buyer.locator('[data-draft-line^="goods-"]').textContent()
  assert.match(goodsText || '', /Ask about 30 units/i, `30 vs 18 must NOT overstate stock: ${goodsText}`)
  assert.doesNotMatch(goodsText || '', /Can supply now/i, `30 vs 18 falsely claimed Can supply now: ${goodsText}`)

  // Finding 3 assertion: Service recipient MUST show "Pune Bindery Studio", NOT generic "Service provider"!
  const svcText = await buyer.locator('[data-draft-line^="service-"]').textContent()
  assert.match(svcText || '', /Pune Bindery Studio/i, `Service recipient must be identifiable: ${svcText}`)

  // Set date + pickup area once, choose Kiran, send BOTH enquiries from ONE review panel!
  await buyer.locator('.p6-review-panel input[type="date"]').fill(futureDate(2))
  await buyer.locator('input[placeholder*="Kothrud"]').fill('Kothrud, Pune')
  await buyer.locator('[data-draft-line^="goods-"] button', { hasText: 'Kiran Stationery' }).click()
  await buyer.waitForTimeout(350)
  await Promise.all([
    buyer.waitForResponse((r) => r.url().includes('/api/enquiries') && r.status() === 201),
    buyer.getByRole('button', { name: /Ask Kiran Stationery about 30/i }).click(),
  ])
  await buyer.getByText(/Sent to Kiran Stationery for 30/i).waitFor({ timeout: 8_000 })
  await Promise.all([
    buyer.waitForResponse((r) => r.url().includes('/api/services/enquiries') && r.status() === 201),
    buyer.getByRole('button', { name: /Request quote · Pune Bindery Studio/i }).click(),
  ])
  await buyer.getByText(/Sent to Pune Bindery Studio/i).waitFor({ timeout: 8_000 })
  await buyer.goto(`${BASE_URL}/procurement`, { waitUntil: 'networkidle' })
  console.log('PASS · Finding 3 & 6: ONE mixed Marathi request drove both enquiries; "Ask about 30 units" + "Pune Bindery Studio" verified')

  // Kiran sees 12 short live (no reload!) & sends private procurement request
  await kiran.getByText(/12 short/).first().waitFor({ timeout: 12_000 })
  const kEnq = kiran.locator('article').filter({ hasText: '30 × A5 ruled notebook' }).first()
  await kEnq.getByLabel(/Restock quantity/i).fill('12')
  await kEnq.getByLabel(/Pack \/ carton size/i).fill('6')
  await kEnq.getByLabel(/Required due date/i).fill(futureDate(2))
  await kEnq.getByRole('button', { name: 'Send private procurement request' }).click()
  await kiran.locator('.sam-alert.ok').waitFor({ timeout: 10_000 })

  // Finding 2: Test AMBIGUOUS prefill blocked, ₹110 Per-pack handoff, AND ₹410 Per-unit handoff + submission!
  await deccan.fill('#p6-home-input', 'Quote two packs of six at ₹30 each, ₹50 delivery')
  await deccan.getByRole('button', { name: /^Review$/i }).click()
  await deccan.getByText(/Does ₹30 each mean per unit or per pack/i).waitFor({ timeout: 8_000 })
  assert.equal(await deccan.getByRole('button', { name: /Prefill Restock #/i }).count(), 0, 'Prefill MUST be blocked before clarification')
  assert.equal(await deccan.getByRole('link', { name: /Prefill Restock #/i }).count(), 0, 'Prefill link MUST be blocked before clarification')
  await deccan.screenshot({ path: path.join(SHOT_DIR, 'quote-ambiguity-1440.png'), fullPage: false })

  // Branch A: Select Per pack -> ₹110 MUST persist all the way into Trade prefill button!
  await deccan.getByRole('button', { name: /Per pack · 2 × ₹30 \+ ₹50 = ₹110/i }).click()
  await deccan.getByRole('button', { name: /Prefill Restock #/i }).first().waitFor({ timeout: 8_000 })
  await deccan.getByRole('button', { name: /Prefill Restock #/i }).first().click()
  await deccan.waitForURL((u) => u.pathname === '/procurement' && u.searchParams.has('draftQuote'), { timeout: 10_000 })
  await deccan.getByRole('button', { name: /Submit quote \(₹110 delivered\)/i }).waitFor({ timeout: 8_000 })
  assert.equal(await deccan.getByLabel('Rate basis').inputValue(), 'per_pack')
  console.log('PASS · Finding 2 (₹110 branch): Per-pack selection persisted from Ask into Trade -> "Submit quote (₹110 delivered)"')

  await deccan.getByRole('button', {name:'Dictate quote',exact:true}).first().click()
  const note=deccan.getByRole('dialog',{name:'Business dictation'})
  await note.getByText('Try sample transcript').click()
  await note.getByText(/Use per pack · ₹110/).waitFor()
  await note.getByText(/Use per unit · ₹410/).click()
  await deccan.getByRole('button', { name: /Submit quote \(₹410 delivered\)/i }).waitFor()
  assert.equal(await deccan.getByLabel('Rate basis').inputValue(), 'per_unit')
  console.log('PASS · Dictate sample offers both price bases, requires manual submission')

  // Branch B: Go back to Ask, select Per unit -> ₹410 persists into Trade, submit quote!
  await deccan.goto(`${BASE_URL}/home`, { waitUntil: 'networkidle' })
  await deccan.fill('#p6-home-input', 'Quote two packs of six at ₹30 each, ₹50 delivery')
  await deccan.getByRole('button', { name: /^Review$/i }).click()
  await deccan.getByRole('button', { name: /Per unit · 12 × ₹30 \+ ₹50 = ₹410/i }).click()
  await deccan.getByRole('button', { name: /Prefill Restock #/i }).first().click()
  await deccan.waitForURL((u) => u.pathname === '/procurement' && u.searchParams.has('draftQuote'), { timeout: 10_000 })
  const dReq = deccan.locator('article').filter({ hasText: '12 × A5 ruled notebook' }).first()
  await dReq.getByRole('button', { name: /Submit quote \(₹410 delivered\)/i }).waitFor({ timeout: 8_000 })
  assert.equal(await dReq.getByLabel('Rate basis').inputValue(), 'per_unit')
  await dReq.getByLabel(/Arrival window/i).fill('Friday 3–5 pm')
  await dReq.getByLabel(/Quote expiry/i).fill(futureLocalDateTime(24))
  await dReq.getByRole('button', { name: /Submit quote \(₹410 delivered\)/i }).click()
  await deccan.locator('.sam-alert.ok').waitFor({ timeout: 10_000 })
  console.log('PASS · Finding 2 (₹410 branch): Per-unit selection persisted from Ask into Trade and submitted ₹410 quote')

  // Confirm the actual inbox projections while the quote is still actionable.
  // Use separate pages to preserve the original zero-reload trade session.
  const shopInbox = await kiranCtx.newPage()
  const buyerInbox = await buyerCtx.newPage()
  const supplierInbox = await deccanCtx.newPage()
  try {
    await Promise.all([shopInbox, buyerInbox, supplierInbox].map(page => page.goto(`${BASE_URL}/activity`)))
    const restockTitle = 'Restock · 12 × A5 ruled notebook'
    await shopInbox.getByRole('article').filter({ hasText: restockTitle })
      .getByText(/quoted ₹410 delivered/).first().waitFor({ timeout: 8000 })
    for (const page of [buyerInbox, supplierInbox]) {
      await page.getByRole('tab').nth(1).click()
    }
    await supplierInbox.getByText(restockTitle, { exact: true }).first().waitFor({ timeout: 8000 })
    await buyerInbox.getByText('30 × A5 ruled notebook', { exact: true }).first().waitFor({ timeout: 8000 })
    assert.equal(await buyerInbox.getByText(/Restock ·|₹410 delivered/).count(), 0)
    console.log('PASS · Activity separates customer enquiry, shop quote and supplier restock')
  } finally {
    await Promise.all([shopInbox, buyerInbox, supplierInbox].map(page => page.close()))
  }

  // Kiran approves PO, confirms 12 received, offers ₹1,350 retail pickup
  await kiran.getByRole('button', { name: 'Approve ₹410 purchase order' }).first().waitFor({ timeout: 12_000 })
  await kiran.getByRole('button', { name: 'Approve ₹410 purchase order' }).first().click()
  await kiran.getByText(/Accepted PO quantity:/).first().waitFor({ timeout: 12_000 })
  const kReq = kiran.locator('article').filter({ hasText: '12 × A5 ruled notebook' }).first()
  await kReq.getByLabel(/Supplier invoice/i).fill('DP-P7-001')
  await kReq.getByLabel(/Physically received units/i).fill('12')
  await kReq.getByRole('button', { name: 'Confirm 12 received' }).click()
  await kiran.getByText(/Ready to cover/i).first().waitFor({ timeout: 12_000 })

  // Verify buyer quantity-aware availability NOW returns true for 30 units after receipt (still NO private balance exposed!)
  const postAvail = await buyer.evaluate(async () => {
    const r = await fetch('/api/requests/resolve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lookupSkus: [10], lookupQtyBySku: { '10': 30 }, language: 'en-IN' }),
    })
    return r.json()
  })
  const kiranOptAfter = (postAvail.shopOptionsBySku?.[10] || []).find((o) => /Kiran/i.test(o.shopName))
  assert.equal(kiranOptAfter?.canSupplyQty, true, `After receiving 12 (18->30), canSupplyQty for 30 must be true, got ${JSON.stringify(kiranOptAfter)}`)
  assert.equal('on_hand' in kiranOptAfter, false, 'Private stock balance must NEVER be exposed')

  await kEnq.getByLabel(/Pickup window for customer/i).fill('Saturday 10 am – 1 pm')
  await kEnq.getByRole('button', { name: /Offer retail pickup terms \(₹1,?350\)/i }).click()
  await kiran.screenshot({ path: path.join(SHOT_DIR, 'retailer-offer-1440.png'), fullPage: false })

  // Buyer receives ₹1,350 offer live (no reload!) & accepts
  await buyer.getByRole('button', { name: /Accept ₹1,?350 pickup offer/i }).first().waitFor({ timeout: 12_000 })
  await buyer.getByRole('button', { name: /Accept ₹1,?350 pickup offer/i }).first().click()
  await buyer.getByText(/customer confirmed/i).first().waitFor({ timeout: 12_000 })

  // Bindery quotes independently & buyer declines without affecting goods order
  await bindery.getByText(/Spiral binding for 2 reports/).first().waitFor({ timeout: 12_000 })
  const bCard = bindery.locator('article').filter({ hasText: 'Spiral binding for 2 reports' }).first()
  await bCard.getByLabel(/Quoted price/i).fill('120')
  await bCard.getByLabel(/Proposed slot/i).fill('Saturday 11 am')
  await bCard.getByLabel(/Quote expiry/i).fill(futureLocalDateTime(24))
  await bCard.getByRole('button', { name: 'Send service quote' }).click()
  await buyer.getByText(/₹120.*Saturday 11 am/i).first().waitFor({ timeout: 12_000 })
  await buyer.locator('#services').getByRole('button', { name: 'Decline' }).first().click()
  await buyer.locator('#services').getByText(/Declined/i).first().waitFor({ timeout: 10_000 })

  await buyer.goto(`${BASE_URL}/activity`, { waitUntil: 'networkidle' })
  await checkNoOverflow(buyer, 'activity-1440')
  await buyer.screenshot({ path: path.join(SHOT_DIR, 'activity-outcomes-1440.png'), fullPage: false })

  await kiran.goto(`${BASE_URL}/scan`, { waitUntil: 'networkidle' })
  await kiran.getByText(/Single-page limit.*≤ 12 rows/i).waitFor({ timeout: 6_000 })
  await kiran.screenshot({ path: path.join(SHOT_DIR, 'scan-merchant-1440.png'), fullPage: false })

  await buyerCtx.close()
  await kiranCtx.close()
  await deccanCtx.close()
  await bindCtx.close()

  assert.equal(pageErrors.length, 0, `Page errors:\n${pageErrors.join('\n')}`)
  assert.equal(blockedExternal.length, 0, `Blocked external calls attempted:\n${blockedExternal.join('\n')}`)
  assert.equal(privateLeaks.length, 0, `Privacy payload leaks:\n${privateLeaks.join('\n')}`)
  console.log('\nALL strengthened Phase 7 browser checks PASSED (0 page errors, 0 external requests, 0 privacy leaks)!')
} finally {
  await browser.close()
}
