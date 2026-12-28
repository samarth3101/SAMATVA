import assert from 'node:assert/strict'
import { browser, pageErrors, external, fresh, login, BASE_URL } from './isolated-browser.mjs'

const button = (page, name) => page.getByRole('button', { name, exact: true })
async function fits(page) {
  assert.ok(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth <= innerWidth + 1 &&
        Array.from(document.querySelectorAll('dialog[open]')).every((d) => d.scrollWidth <= d.clientWidth + 1),
    ),
  )
}
async function verifySummaryVoice(page) {
  await page.evaluate(() => {
    const voices = [
      { name: 'Veena', lang: 'en-IN', localService: false },
      { name: 'Default', lang: 'en-IN', localService: true },
      { name: 'Samantha', lang: 'en-US', localService: true },
    ]
    Object.defineProperty(window, 'SpeechSynthesisUtterance', {
      value: class {
        constructor(text) {
          this.text = text
        }
      },
    })
    Object.defineProperty(window, 'speechSynthesis', {
      value: {
        getVoices: () => voices,
        cancel() {},
        speak(utterance) {
          window.testSummary = [utterance.voice.name, utterance.rate, utterance.volume]
          utterance.onstart()
        },
      },
    })
  })
  await page.route('**/api/requests/resolve', (route) =>
    route.continue({ postData: JSON.stringify({ ...route.request().postDataJSON(), persist: false }) }),
  )
  await page.locator('.ask-plane #p6-ask-input').press('Enter')
  await page.locator('.sam-review-controls > summary').click()
  await page.getByRole('button', { name: /Read summary/ }).click()
  await page.locator('.sam-readback [data-mode="speaking"]').waitFor()
  assert.deepEqual(await page.evaluate(() => window.testSummary), ['Samantha', 0.93, 0.84])
  await button(page, 'Stop').click()
  await page.locator('.sam-readback').waitFor({ state: 'detached' })
}
async function verifyConnector(page) {
  await page.goto(BASE_URL + '/merchant', { waitUntil: 'networkidle' })
  const brief = page.locator('.sam-brief')
  await brief.getByText('Business brief', { exact: true }).click()
  await brief.getByText('Connect Cowork', { exact: true }).click()
  await button(brief, 'Create read-only key').click()
  const key = await brief.locator('textarea').inputValue()
  assert.ok(/^[a-f0-9]{64}$/.test(key))
  const invoke = (method, params) =>
    page.request.post(BASE_URL + '/api/cowork', {
      headers: { authorization: 'Bearer ' + key },
      data: { jsonrpc: '2.0', id: 1, method, params },
    })
  await fits(page)
  assert.equal((await invoke('initialize', {})).status(), 200)
  const tools = (await (await invoke('tools/list', {})).json()).result.tools
  assert.equal(tools.length, 3)
  for (const { name } of tools) {
    const result = (await (await invoke('tools/call', { name, arguments: {} })).json()).result
    const report = JSON.parse(result.content[0].text)
    assert.equal(report.supplier, false)
    assert.ok(
      Object.keys(report).every((k) =>
        ['asOf', 'supplier', 'enquiries', 'quotes', 'outstanding', 'restocking', 'demand'].includes(k),
      ),
    )
  }
  assert.ok(
    (await (await invoke('tools/call', { name: 'weekly_demand', arguments: { org: 'other' } })).json()).error,
  )
  await button(brief, 'Revoke access').click()
  await brief.locator('textarea').waitFor({ state: 'detached' })
  assert.equal((await invoke('tools/list', {})).status(), 401)
}
try {
  for (const width of [1440, 320]) {
    const page = await fresh()
    await page.setViewportSize({ width, height: width === 320 ? 680 : 900 })
    await login(page, 'buyer1@samatva.local')
    const audioFiles = []
    page.on('request', request => {
      const path = new URL(request.url()).pathname
      if (path.startsWith('/voice/')) audioFiles.push(path)
    })
    await button(page, 'Ask Sam').click()
    const voice = page.locator('.sam-welcome-orb .sam-orb')
    const bar = page.locator('.ask-plane .p6-composer-card')
    const water = page.locator('.sam-welcome-orb .sam-droplet')
    await button(page, 'Stop greeting').waitFor()
    await page.evaluate(() =>
      Promise.all(
        document
          .getAnimations()
          .filter((a) => a.effect?.getTiming().iterations === 1)
          .map((a) => a.finished.catch(() => {})),
      ),
    )
    const before = await bar.boundingBox()
    assert.equal(await water.getAttribute('data-mode'), 'speaking')
    assert.equal(await water.locator('*').count(), 0, 'The bubble should have no internal graphics')
    const frame = () => water.evaluate((el) => getComputedStyle(el).transform)
    const initial = await frame()
    await page.waitForTimeout(160)
    assert.ok(initial !== (await frame()), 'Speech should move the bubble')
    await voice.click()
    await button(page, 'Play greeting').waitFor()
    assert.equal(await water.getAttribute('data-mode'), 'idle')
    assert.deepEqual(await bar.boundingBox(), before)
    await voice.click()
    await button(page, 'Stop greeting').waitFor()
    assert.deepEqual(await bar.boundingBox(), before)
    assert.equal(await page.locator('.sam-conversation').count(), 0)
    const controls = page.locator('.ask-tools > :is(button,a)')
    assert.deepEqual(await controls.allTextContents(), ['Activity'])
    assert.equal(audioFiles[0], '/voice/sam-en-IN.wav')
    assert.equal(audioFiles.at(-1), '/voice/question-en-IN.wav')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.waitForTimeout(100)
    assert.equal(await water.evaluate((el) => el.getAnimations().length), 0)
    const still = await frame()
    await page.waitForTimeout(160)
    assert.ok(still === (await frame()), 'Reduced motion should hold a still frame')
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.locator('.ask-plane #p6-ask-input').fill('30 A5 notebooks')
    await button(page, 'Play greeting').waitFor()
    assert.deepEqual(await bar.boundingBox(), before)
    assert.ok(await voice.isVisible())
    await fits(page)
    if (width === 1440) {
      await verifySummaryVoice(page)
      await page.goto(BASE_URL + '/home', { waitUntil: 'networkidle' })
      const cfg = { org_id: 'demo', workspace_id: 'demo', app_id: 'demo' }
      await page.route('**/api/assist', (route) => route.fulfill({ json: { available: true, agent: cfg } }))
      let requests = 0
      await page.route('**/api/conversation/**', (route) => {
        requests++
        assert.equal(route.request().headers()['x-api-key'], 'samatva-session')
        return route.fulfill({ status: 403, json: { error: 'Disabled' } })
      })
      await button(page, 'Ask Sam').click()
      await button(page, 'Voice chat').click()
      await button(page, 'Start voice').click()
      await page.getByText(/Voice unavailable/).waitFor()
      assert.equal(requests, 1)
      await button(page, 'Close voice').click()
    }
    await page.close()
    const merchant = await fresh()
    await merchant.setViewportSize({ width, height: width === 320 ? 680 : 900 })
    await login(merchant, 'kiran@samatva.local', '/explore?tab=businesses')
    await button(merchant, 'Create promotion').click()
    const dialog = merchant.locator('dialog[open]')
    await dialog.getByLabel('Caption language').selectOption('hi-IN')
    assert.match(await dialog.locator('textarea').inputValue(), /दुकान/)
    await dialog.locator('textarea').fill('Check our new stock')
    const link = await dialog.getByRole('link', { name: /Download subtitles/ }).getAttribute('href')
    assert.ok(decodeURIComponent(link).includes('Check our new stock'))
    await fits(merchant)
    await button(merchant, 'Close promotion').click()
    await verifyConnector(merchant)
    await merchant.close()
    console.log(
      'PASS · voice playback, stationary composer, reduced motion, local promotion, manager brief, scoped connector and revocation at',
      width,
    )
  }
  assert.deepEqual(pageErrors, [])
  assert.deepEqual(external, [])
} finally {
  await browser.close()
}
