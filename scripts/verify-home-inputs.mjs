// Local evaluator preview only. One anonymous browser, synthetic media, no live voice or persisted drafts.
import assert from 'node:assert/strict'
import { chromium, webkit } from 'playwright-core'

const baseURL = new URL(process.argv[2] ?? 'http://127.0.0.1:3552').origin
assert.ok(['http://127.0.0.1:3552', 'http://127.0.0.1:3531'].includes(baseURL))
const browser = process.argv.includes('--webkit')
  ? await webkit.launch()
  : await chromium.launch({ executablePath: process.env.CHROME_EXECUTABLE })
try {
  const page = await browser.newPage({
    baseURL, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce',
  })
  page.setDefaultTimeout(16000)
  const errors = []
  const sent = []
  let uploads = 0
  page.on('pageerror', e => errors.push(e.message))
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const ctx = new AudioContext()
      const sink = ctx.createMediaStreamDestination()
      const silence = ctx.createConstantSource()
      silence.offset.value = 0
      silence.connect(sink)
      silence.start()
      await ctx.resume()
      return sink.stream
    }
  })
  await page.route('**/api/buyer/assist', route => {
    uploads++
    return route.fulfill({ json: { text: '30 A5 notebooks under ₹1,400' } })
  })
  await page.route('**/api/requests/resolve', route => {
    const body = route.request().postDataJSON()
    sent.push(body)
    return route.continue({ postData: JSON.stringify({ ...body, persist: false }) })
  })
  const health = await (await page.request.get('/api/health')).json()
  assert.ok(health.ok && health.sarvamDisabled && !health.sarvamLiveEnabled)
  await page.goto('/login?next=/home', { waitUntil: 'networkidle' })
  await page.getByRole('button', { name: 'Continue as evaluator' }).click()
  await page.waitForURL('**/home')
  await page.waitForLoadState('networkidle')
  const input = page.locator('#p6-home-input')
  const reply = page.locator('.sam-current .sam-reply')
  await page.getByRole('button', { name: 'Speak', exact: true }).click()
  const stop = page.getByRole('button', { name: /Stop/ }).first()
  await stop.waitFor().catch(async error => {
    console.error('Recording did not start', errors, await page.locator('.sam-home-hero-composer').innerText())
    throw error
  })
  await page.getByText(/Elapsed: [1-9]/).waitFor()
  await stop.click()
  const use = page.getByRole('button', { name: 'Use recording' })
  await use.waitFor()
  assert.equal(uploads, 0)
  await use.click()
  await page.waitForFunction(() => document.querySelector('#p6-home-input').value.startsWith('30 A5'))
  assert.equal(uploads, 1)
  assert.equal(sent.length, 0)
  await input.press('Enter')
  await reply.filter({ hasText: '1,290' }).waitFor()
  assert.equal(sent.length, 1)
  assert.equal(sent[0].source, 'transcript')
  await page.locator('.sam-dismiss').click()
  await page.locator('.sam-request-upload').click()
  await page.locator('dialog input[type=file]').setInputFiles('public/invoice-en.png')
  await page.locator('dialog button.photo-action').first().click()
  const review = page.locator('dialog textarea')
  await review.waitFor({ timeout: 50000 })
  assert.match(await review.inputValue(), /invoice/i)
  await review.fill('12 notebooks')
  await page.getByRole('button', { name: 'Add to message' }).click()
  assert.equal(sent.length, 1)
  await page.locator('.sam-home-hero-composer button[type=submit]').click()
  await reply.waitFor()
  assert.equal(sent.length, 2)
  assert.equal(sent[1].source, 'reviewed_document')
  assert.equal(sent[1].text, '12 notebooks')
  assert.equal(sent[1].samThread, sent[0].samThread)
  assert.equal(await page.locator('.sam-home-hero-composer .p6-review-panel').count(), 0)
  assert.deepEqual(errors, [])
  console.log('PASS · Reviewed photo and simulated transcript each send once in Ask Sam')
} finally {
  await browser.close()
}
