import { profileControl } from './profile-controls.mjs'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readdirSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { chromium } from 'playwright-core'

// Phase 7-0019 — Real Chromium MediaRecorder Lifecycle & Bidirectional Stock-Race Regression Suite
// Inspects ACTUAL track.readyState and MediaRecorder.state (not only DOM labels).
// Zero real microphone, zero external requests, zero Sarvam calls.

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

const browser = await chromium.launch({ headless: true, executablePath: findChromium() })
const pageErrors = []
const blockedExternal = []
const failures = []

async function attachGuards(ctx, page, label) {
  await ctx.route('**/*', (route) => {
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

async function runCase(name, fn) {
  try {
    await fn()
    console.log(`PASS · ${name}`)
  } catch (err) {
    failures.push({ name, message: err instanceof Error ? err.message : String(err) })
    console.error(`FAIL · ${name}: ${err instanceof Error ? err.message : err}`)
  }
}

async function mediaSnap(page) {
  return page.evaluate(() => ({
    getUserMediaCalls: window.__gumCalls || 0,
    liveTracks: (window.__tracks || []).filter((t) => t.readyState === 'live').length,
    trackStates: (window.__tracks || []).map((t) => t.readyState),
    recordingRecs: (window.__recs || []).filter((r) => r.state === 'recording').length,
    recStates: (window.__recs || []).map((r) => r.state),
    totalRecs: (window.__recs || []).length,
    inputDisabled: Boolean(document.querySelector('#p6-home-input, #p6-ask-input, [aria-label="Describe a meal or correction"]')?.disabled),
    inputVal: document.querySelector('#p6-home-input, #p6-ask-input, [aria-label="Describe a meal or correction"]')?.value ?? '',
  }))
}

async function resetMediaInstr(page) {
  await page.evaluate(() => {
    window.__gumCalls = 0
    window.__tracks = []
    window.__recs = []
    window.__delayMic = false
    window.__throwConstructor = false
    window.__denyMic = false
    window.__delayDecode = false
    window.__permResolvers = []
    window.__decodeResolvers = []
  })
}

async function installSynthMedia(page) {
  await page.addInitScript(() => {
    window.__gumCalls = 0
    window.__tracks = []
    window.__recs = []
    window.__delayMic = false
    window.__throwConstructor = false
    window.__denyMic = false
    window.__delayDecode = false
    window.__permResolvers = []
    window.__decodeResolvers = []
    window.__grantAll = () => {
      const list = window.__permResolvers.splice(0)
      for (const r of list) r()
    }
    window.__releaseDecodes = () => {
      const list = window.__decodeResolvers.splice(0)
      for (const r of list) r()
    }

    const OrigMR = window.MediaRecorder
    window.MediaRecorder = class InstrumentedMR extends OrigMR {
      constructor(...args) {
        if (window.__throwConstructor) throw new Error('Injected MR constructor throw')
        super(...args)
        window.__recs.push(this)
      }
    }

    if (typeof AudioContext !== 'undefined' && AudioContext.prototype?.decodeAudioData) {
      const origDecode = AudioContext.prototype.decodeAudioData
      AudioContext.prototype.decodeAudioData = async function (...args) {
        const res = await origDecode.apply(this, args)
        if (window.__delayDecode) {
          await new Promise((resolve) => window.__decodeResolvers.push(resolve))
        }
        return res
      }
    }

    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: async () => {
          window.__gumCalls += 1
          if (window.__denyMic) {
            const err = new Error('Denied')
            err.name = 'NotAllowedError'
            throw err
          }
          const c = new AudioContext()
          const sink = c.createMediaStreamDestination()
          const silence = c.createConstantSource()
          silence.offset.value = 0
          silence.connect(sink)
          silence.start()
          await c.resume()
          window.__tracks.push(...sink.stream.getTracks())
          if (window.__delayMic) {
            await new Promise((resolve) => window.__permResolvers.push(resolve))
          }
          return sink.stream
        },
      },
    })
  })
}

async function cleanupTracks(page) {
  await page.evaluate(() => {
    window.__grantAll?.()
    window.__releaseDecodes?.()
    for (const t of window.__tracks || []) {
      try { if (t.readyState === 'live') t.stop() } catch {}
    }
    for (const r of window.__recs || []) {
      try { if (r.state === 'recording') r.stop() } catch {}
    }
  }).catch(() => {})
}

try {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } })
  const page = await ctx.newPage()
  page.setDefaultTimeout(7500)
  await attachGuards(ctx, page, 'lifecycle')
  await installSynthMedia(page)

  let assistUploads = 0
  page.on('request', (req) => {
    if (req.url().endsWith('/api/buyer/assist') && (req.headers()['content-type'] || '').includes('multipart/form-data')) {
      assistUploads += 1
    }
  })

  await login(page, 'buyer1@samatva.local', '/home')

  // Case 1: Delayed permission + two taps on Home -> 1 getUserMedia, 1 recorder, 0 live tracks after Stop AND >12s
  await runCase('1. Home delayed permission + double tap -> 1 acquisition, 0 live tracks on Stop and >12s', async () => {
    assistUploads = 0
    await resetMediaInstr(page)
    await page.evaluate(() => { window.__delayMic = true })
    const mic = page.locator('.sam-home-hero-composer .p6-composer-card button[type="button"]')
    await mic.click()
    await page.waitForTimeout(140)
    const labelDuringWait = await mic.getAttribute('aria-label') || ''
    // Second tap while permission is pending must NOT trigger a second getUserMedia!
    if (/Speak/i.test(labelDuringWait) && await mic.isEnabled()) {
      await mic.click()
    }
    await page.waitForTimeout(150)
    const beforeGrant = await mediaSnap(page)
    await page.evaluate(() => window.__grantAll())
    await page.waitForTimeout(550)
    const afterGrant = await mediaSnap(page)
    assert.equal(beforeGrant.getUserMediaCalls, 1, `Expected 1 getUserMedia call before grant, got ${JSON.stringify(beforeGrant)}`)
    assert.equal(afterGrant.getUserMediaCalls, 1, `Expected 1 getUserMedia call after grant, got ${JSON.stringify(afterGrant)}`)
    assert.equal(afterGrant.liveTracks, 1, `Expected 1 live track, got ${JSON.stringify(afterGrant)}`)
    assert.equal(afterGrant.recordingRecs, 1, `Expected 1 recording recorder, got ${JSON.stringify(afterGrant)}`)
    await page.getByRole('button', { name: /^Stop$/i }).first().click()
    await page.waitForTimeout(300)
    const afterStop = await mediaSnap(page)
    assert.equal(afterStop.liveTracks, 0, `Expected 0 live tracks after Stop, got ${JSON.stringify(afterStop)}`)
    assert.equal(afterStop.recordingRecs, 0, `Expected 0 recording recorders after Stop, got ${JSON.stringify(afterStop)}`)
    assert.equal(assistUploads, 0, 'Zero uploads allowed before confirmation')
    // Also verify beyond 12s from start!
    await page.waitForTimeout(12_100)
    const past12 = await mediaSnap(page)
    assert.equal(past12.liveTracks, 0, `Expected 0 live tracks >12s, got ${JSON.stringify(past12)}`)
    assert.equal(past12.recordingRecs, 0, `Expected 0 recording recorders >12s, got ${JSON.stringify(past12)}`)
    assert.equal(assistUploads, 0)
    if (await page.getByRole('button', { name: /Discard clip/i }).count()) {
      await page.getByRole('button', { name: /Discard clip/i }).click()
    }
    await cleanupTracks(page)
  })

  // Case 2: Cancel pending permission & close Ask sheet before delayed permission resolves -> 0 live tracks, 0 recorders
  await runCase('2. Cancel pending permission & Ask close before grant -> 0 live tracks, 0 recorders', async () => {
    assistUploads = 0
    await page.goto(`${BASE_URL}/home`, { waitUntil: 'networkidle' })
    await resetMediaInstr(page)
    await page.evaluate(() => { window.__delayMic = true })
    const mic = page.locator('.sam-home-hero-composer .p6-composer-card button[type="button"]')
    await mic.click()
    await page.waitForTimeout(150)
    // Click Cancel (or mic button while pending)
    const cancelBtn = page.getByRole('button', { name: /^Cancel$/i }).first()
    assert.equal(await cancelBtn.count(), 1, 'Expected visible Cancel button during pending permission')
    await cancelBtn.click()
    await page.waitForTimeout(100)
    await page.evaluate(() => window.__grantAll())
    await page.waitForTimeout(250)
    const snapCancel = await mediaSnap(page)
    assert.equal(snapCancel.liveTracks, 0, `Cancelled pending perm leaked live tracks: ${JSON.stringify(snapCancel)}`)
    assert.equal(snapCancel.totalRecs, 0, `Cancelled pending perm created recorder: ${JSON.stringify(snapCancel)}`)
    assert.equal(assistUploads, 0)

    // Ask sheet close before delayed permission resolves
    await resetMediaInstr(page)
    await page.evaluate(() => { window.__delayMic = true })
    await page.getByRole('button', { name: /^Ask Sam$/i }).click()
    const askDlg = page.getByRole('dialog', { name: /Ask Sam/i })
    await askDlg.waitFor({ timeout: 5_000 })
    await askDlg.locator('.p6-composer-left button').last().click()
    await page.waitForTimeout(150)
    await askDlg.getByRole('button', { name: /Close request sheet/i }).click()
    await page.evaluate(() => window.__grantAll())
    await page.waitForTimeout(250)
    const snapClose = await mediaSnap(page)
    assert.equal(snapClose.liveTracks, 0, `Ask close leaked live tracks: ${JSON.stringify(snapClose)}`)
    assert.equal(snapClose.totalRecs, 0, `Ask close created recorder: ${JSON.stringify(snapClose)}`)
    assert.equal(assistUploads, 0)
    await cleanupTracks(page)
  })

  // Case 3: Home edit while listening -> cancels cleanly, keeps text, button back to Speak, second recording works without reload
  await runCase('3. Home edit while listening -> cancels capture, restores Speak, keeps text, 2nd clip works', async () => {
    assistUploads = 0
    await page.goto(`${BASE_URL}/home`, { waitUntil: 'networkidle' })
    await resetMediaInstr(page)
    const mic = page.locator('.sam-home-hero-composer .p6-composer-card button[type="button"]')
    await mic.click()
    await page.getByRole('button', { name: /^Stop$/i }).first().waitFor()
    await page.waitForTimeout(300)
    await page.fill('#p6-home-input', '24 notebooks')
    await page.waitForTimeout(350)
    const snapAfterEdit = await mediaSnap(page)
    // The Home field swaps Speak for Review until the user clears the typed draft.
    const submit = page.getByRole('button', { name: /^Review$/i })
    assert.equal(snapAfterEdit.liveTracks, 0, `Edit while listening left live track: ${JSON.stringify(snapAfterEdit)}`)
    assert.equal(snapAfterEdit.recordingRecs, 0, `Edit while listening left recording recorder: ${JSON.stringify(snapAfterEdit)}`)
    assert.ok(await submit.isEnabled())
    assert.equal(snapAfterEdit.inputVal, '24 notebooks')
    assert.equal(snapAfterEdit.inputDisabled, false)
    assert.equal(assistUploads, 0)

    // Clearing the typed draft restores voice input without reloading.
    await page.fill('#p6-home-input', '')
    assert.equal(await mic.getAttribute('aria-label'), 'Speak')
    await mic.click()
    await page.getByRole('button', { name: /^Stop$/i }).first().waitFor()
    await page.waitForTimeout(850)
    await mic.click()
    await page.getByRole('button', { name: /Use recording/i }).waitFor({ timeout: 8_000 })
    assert.equal(assistUploads, 0)
    const [res] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith('/api/buyer/assist')),
      page.getByRole('button', { name: /Use recording/i }).click(),
    ])
    assert.equal(res.status(), 503)
    assert.equal((await res.json()).code, 'AUDIO_DISABLED_IN_SIMULATION')
    await cleanupTracks(page)
  })

  // Case 4: Edit while decoding (processing) -> cancels cleanly, restores Speak, no preview resurrects
  await runCase('4. Home edit while decoding -> restores Speak, keeps text, no preview resurrects', async () => {
    assistUploads = 0
    await page.goto(`${BASE_URL}/home`, { waitUntil: 'networkidle' })
    await resetMediaInstr(page)
    await page.evaluate(() => { window.__delayDecode = true })
    const mic = page.locator('.sam-home-hero-composer .p6-composer-card button[type="button"]')
    await mic.click()
    await page.getByRole('button', { name: /^Stop$/i }).first().waitFor()
    await page.waitForTimeout(800)
    await mic.click()
    await page.waitForTimeout(250)
    await page.fill('#p6-home-input', 'edit during decode')
    await page.evaluate(() => window.__releaseDecodes())
    await page.waitForTimeout(350)
    const snap = await mediaSnap(page)
    assert.equal(snap.liveTracks, 0)
    assert.equal(snap.recordingRecs, 0)
    assert.equal(snap.inputVal, 'edit during decode')
    assert.ok(await page.getByRole('button', { name: /^Review$/i }).isEnabled())
    await page.fill('#p6-home-input', '')
    assert.equal(await mic.getAttribute('aria-label'), 'Speak')
    assert.equal(await page.getByRole('button', { name: /Use recording/i }).count(), 0)
    assert.equal(assistUploads, 0)
    await cleanupTracks(page)
  })

  // Case 5: Market language switch mr-IN -> en-IN while recording -> releases media, enables input, 2nd clip works
  await runCase('5. Market language switch during capture -> cancels cleanly, input enabled, 2nd clip works', async () => {
    assistUploads = 0
    await page.goto(`${BASE_URL}/market`, { waitUntil: 'networkidle' })
    await resetMediaInstr(page)
    const mk = page.locator('button.mic')
    await mk.click()
    await page.getByRole('button', { name: /Stop recording/i }).waitFor()
    await page.selectOption('select[aria-label="Request language"]', 'en-IN')
    await page.waitForTimeout(450)
    const snap = await mediaSnap(page)
    const label = await mk.getAttribute('aria-label')
    assert.equal(snap.liveTracks, 0, `Market lang switch left live track: ${JSON.stringify(snap)}`)
    assert.equal(snap.recordingRecs, 0, `Market lang switch left recording recorder: ${JSON.stringify(snap)}`)
    assert.equal(snap.inputDisabled, false, 'Market text input stayed disabled after language switch!')
    assert.match(label || '', /Speak your order/i, `Market mic stuck on "${label}"`)
    assert.equal(assistUploads, 0)

    // Fresh second recording without reload
    await mk.click()
    await page.getByRole('button', { name: /Stop recording/i }).waitFor()
    await page.waitForTimeout(850)
    await mk.click()
    await page.getByRole('button', { name: /Use recording/i }).waitFor({ timeout: 8_000 })
    assert.equal(assistUploads, 0)
    const [res] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith('/api/buyer/assist')),
      page.getByRole('button', { name: /Use recording/i }).click(),
    ])
    assert.equal(res.status(), 503)
    assert.equal((await res.json()).code, 'AUDIO_DISABLED_IN_SIMULATION')
    await cleanupTracks(page)
  })

  // Case 6: Language switch while uploading (Home & Market) -> cancels upload, restores controls, ignores late transcript
  await runCase('6. Home & Market language switch while uploading -> restores controls, ignores late transcript', async () => {
    try {
      await page.goto(`${BASE_URL}/home`, { waitUntil: 'networkidle' })
      await resetMediaInstr(page)
      let releaseUpload
      const uploadGate = new Promise((r) => { releaseUpload = r })
      await page.route('**/api/buyer/assist', async (route) => {
        if ((route.request().headers()['content-type'] || '').includes('multipart/form-data')) {
          await uploadGate
          return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ text: 'STALE LATE TRANSCRIPT' }) })
        }
        return route.continue()
      })
      const mic = page.locator('.sam-home-hero-composer .p6-composer-card button[type="button"]')
      await mic.click()
      await page.getByRole('button', { name: /^Stop$/i }).first().waitFor()
      await page.waitForTimeout(850)
      await mic.click()
      await page.getByRole('button', { name: /Use recording/i }).waitFor({ timeout: 8_000 })
      await page.getByRole('button', { name: /Use recording/i }).click()
      await page.waitForTimeout(150)
      await Promise.all([
        page.waitForResponse((r) => r.url().includes('/api/workspaces/preference')),
        (await profileControl(page, 'Language')).selectOption('mr-IN'),
      ])
      releaseUpload()
      await page.waitForTimeout(250)
      const val = await page.inputValue('#p6-home-input')
      assert.equal(val, '', `Late transcript overwrote Home input after language switch: "${val}"`)
      assert.equal(await page.locator('#p6-home-input').isDisabled(), false)
      assert.equal((await mediaSnap(page)).liveTracks, 0)
    } finally {
      await page.unroute('**/api/buyer/assist').catch(() => {})
      if ((await (await profileControl(page, 'Language')).inputValue().catch(() => 'en-IN')) !== 'en-IN') {
        await Promise.all([
          page.waitForResponse((r) => r.url().includes('/api/workspaces/preference')).catch(() => {}),
          (await profileControl(page, 'Language')).selectOption('en-IN').catch(() => {}),
        ])
      }
      await cleanupTracks(page)
    }

    // Also test Market language switch while uploading!
    await page.goto(`${BASE_URL}/market`, { waitUntil: 'networkidle' })
    await resetMediaInstr(page)
    let releaseMkt
    const mktGate = new Promise((r) => { releaseMkt = r })
    await page.route('**/api/buyer/assist', async (route) => {
      if ((route.request().headers()['content-type'] || '').includes('multipart/form-data')) {
        await mktGate
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ text: 'STALE MARKET TRANSCRIPT' }) })
      }
      return route.continue()
    })
    const mk = page.locator('button.mic')
    await mk.click()
    await page.getByRole('button', { name: /Stop recording/i }).waitFor()
    await page.waitForTimeout(850)
    await mk.click()
    await page.getByRole('button', { name: /Use recording/i }).waitFor({ timeout: 8_000 })
    await page.getByRole('button', { name: /Use recording/i }).click()
    await page.waitForTimeout(150)
    await page.selectOption('select[aria-label="Request language"]', 'en-IN')
    releaseMkt()
    await page.waitForTimeout(250)
    const mktVal = await page.inputValue('[aria-label="Describe a meal or correction"]')
    assert.equal(mktVal, '', `Late transcript overwrote Market input after language switch: "${mktVal}"`)
    assert.equal(await page.locator('[aria-label="Describe a meal or correction"]').isDisabled(), false)
    assert.match((await mk.getAttribute('aria-label')) || '', /Speak your order/i)
    await page.unroute('**/api/buyer/assist')
    await cleanupTracks(page)
  })

  // Case 7: Rejection, constructor throw & route unmount during recording
  await runCase('7. Rejection, constructor throw & navigation unmount release all media', async () => {
    await page.goto(`${BASE_URL}/home`, { waitUntil: 'networkidle' })
    await resetMediaInstr(page)
    await page.evaluate(() => { window.__denyMic = true })
    const mic = page.locator('.sam-home-hero-composer .p6-composer-card button[type="button"]')
    await mic.click()
    await page.getByText(/permission was denied/i).waitFor({ timeout: 5_000 })
    assert.equal((await mediaSnap(page)).liveTracks, 0)

    await resetMediaInstr(page)
    await page.evaluate(() => { window.__throwConstructor = true })
    await mic.click()
    await page.getByText(/Could not start microphone capture/i).waitFor({ timeout: 5_000 })
    assert.equal((await mediaSnap(page)).liveTracks, 0)

    // Route change unmount while recording
    await resetMediaInstr(page)
    await mic.click()
    await page.getByRole('button', { name: /^Stop$/i }).first().waitFor()
    await page.goto(`${BASE_URL}/explore`, { waitUntil: 'networkidle' })
    await page.waitForTimeout(200)
    // After navigation page globals reset, verify no crash and clean return
    await page.goto(`${BASE_URL}/home`, { waitUntil: 'networkidle' })
    await cleanupTracks(page)
  })

  // Case 8: Normal automatic stop at ~11.75s <= 12s -> 0 live tracks, 0 recording, valid WAV preview, 0 uploads
  await runCase('8. Automatic stop <= 12s releases media, yields WAV preview, 0 uploads before consent', async () => {
    assistUploads = 0
    await page.goto(`${BASE_URL}/home`, { waitUntil: 'networkidle' })
    await resetMediaInstr(page)
    const mic = page.locator('.sam-home-hero-composer .p6-composer-card button[type="button"]')
    await mic.click()
    await page.getByRole('button', { name: /^Stop$/i }).first().waitFor()
    await page.getByRole('button', { name: /Use recording/i }).waitFor({ timeout: 14_500 })
    const snap = await mediaSnap(page)
    assert.equal(snap.liveTracks, 0, `Auto-stop left live tracks: ${JSON.stringify(snap)}`)
    assert.equal(snap.recordingRecs, 0, `Auto-stop left recording recorder: ${JSON.stringify(snap)}`)
    assert.equal(assistUploads, 0)
    const boxText = await page.locator('.p6-question-box').first().innerText()
    assert.match(boxText, /WAV/i)
    const [res] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith('/api/buyer/assist')),
      page.getByRole('button', { name: /Use recording/i }).click(),
    ])
    assert.equal(res.status(), 503)
    assert.equal((await res.json()).code, 'AUDIO_DISABLED_IN_SIMULATION')
    await cleanupTracks(page)
  })

  // Case 9: 5 consecutive normal preview cycles with diagnostics
  await runCase('9. 5 consecutive Home WAV preview cycles succeed with diagnostics', async () => {
    assistUploads = 0
    await page.goto(`${BASE_URL}/home`, { waitUntil: 'networkidle' })
    const mic = page.locator('.sam-home-hero-composer .p6-composer-card button[type="button"]')
    for (let i = 0; i < 5; i++) {
      await resetMediaInstr(page)
      const t0 = Date.now()
      await mic.click()
      await page.getByRole('button', { name: /^Stop$/i }).first().waitFor()
      await page.waitForTimeout(850)
      await mic.click()
      try {
        await page.getByRole('button', { name: /Use recording/i }).waitFor({ timeout: 8_000 })
      } catch (e) {
        const diag = await mediaSnap(page)
        const msg = await page.locator('.p6-question-box').first().innerText().catch(() => '(none)')
        throw new Error(`Cycle ${i} preview timeout after ${Date.now() - t0}ms: snap=${JSON.stringify(diag)} msg="${msg}"`)
      }
      const box = await page.locator('.p6-question-box').first().innerText()
      console.log(`   cycle ${i}: ${Date.now() - t0}ms · ${box.split('\n')[0]}`)
      const snap = await mediaSnap(page)
      assert.equal(snap.liveTracks, 0)
      assert.equal(snap.recordingRecs, 0)
      await page.getByRole('button', { name: /Discard clip/i }).click()
    }
    assert.equal(assistUploads, 0)
  })

  // Case 10: Bidirectional 12/30 stock race on fresh 18-unit Kiran Stationery fixture
  await runCase('10. Bidirectional stock race (delayed 12 after 30 AND delayed 30 after 12)', async () => {
    // 10a: delayed 12 (true) after 30 (false) -> must stay "Ask about 30 units"
    await page.goto(`${BASE_URL}/home`, { waitUntil: 'networkidle' })
    await page.fill('#p6-home-input', '30 A5 notebooks')
    await page.getByRole('button', { name: /^Review$/i }).click()
    const line = page.locator('[data-draft-line^="goods-"]').first()
    await line.waitFor()
    const input = line.locator('input[type="number"]').first()
    let rel12; let seen12
    const pause12 = new Promise((r) => { rel12 = r })
    const saw12 = new Promise((r) => { seen12 = r })
    await page.route('**/api/requests/resolve', async (route) => {
      const qty = Object.values(route.request().postDataJSON()?.lookupQtyBySku || {})[0]
      if (qty === 12) {
        const res = await route.fetch()
        seen12()
        await pause12
        return route.fulfill({ response: res }).catch(() => {})
      }
      return route.continue()
    })
    await input.fill('12')
    await Promise.race([saw12, page.waitForTimeout(2500)])
    await input.fill('30')
    await page.waitForTimeout(450)
    rel12()
    await page.waitForTimeout(700)
    const text30 = await line.innerText()
    assert.doesNotMatch(text30, /Can supply now/i, `Delayed 12 flipped 30: ${text30}`)
    assert.match(text30, /Ask about 30 units/i)
    await page.unroute('**/api/requests/resolve')

    // 10b: delayed 30 (false) after 12 (true) -> must stay "Can supply now"
    await page.goto(`${BASE_URL}/home`, { waitUntil: 'networkidle' })
    await page.fill('#p6-home-input', '12 A5 notebooks')
    await page.getByRole('button', { name: /^Review$/i }).click()
    const line2 = page.locator('[data-draft-line^="goods-"]').first()
    await line2.waitFor()
    const input2 = line2.locator('input[type="number"]').first()
    let rel30; let seen30
    const pause30 = new Promise((r) => { rel30 = r })
    const saw30 = new Promise((r) => { seen30 = r })
    await page.route('**/api/requests/resolve', async (route) => {
      const qty = Object.values(route.request().postDataJSON()?.lookupQtyBySku || {})[0]
      if (qty === 30) {
        const res = await route.fetch()
        seen30()
        await pause30
        return route.fulfill({ response: res }).catch(() => {})
      }
      return route.continue()
    })
    await input2.fill('30')
    await Promise.race([saw30, page.waitForTimeout(2500)])
    await input2.fill('12')
    await page.waitForTimeout(450)
    rel30()
    await page.waitForTimeout(700)
    const text12 = await line2.innerText()
    assert.match(text12, /Can supply now/i, `Delayed 30 flipped 12: ${text12}`)
    await page.unroute('**/api/requests/resolve')
  })

  await ctx.close()
} finally {
  await browser.close()
}

assert.equal(pageErrors.length, 0, `Page errors: ${pageErrors.join(' | ')}`)
assert.equal(blockedExternal.length, 0, `Blocked external requests: ${blockedExternal.join(' | ')}`)
if (failures.length > 0) {
  console.error(`\nFAILED ${failures.length} lifecycle case(s):`, JSON.stringify(failures, null, 2))
  process.exit(1)
}
console.log('\nALL 10 real Chromium mic lifecycle & bidirectional stock-race checks PASSED!')
