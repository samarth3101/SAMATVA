import path from 'node:path'
import assert from 'node:assert/strict'
import { browser, pageErrors, external, fresh, login, BASE_URL } from './isolated-browser.mjs'

async function choosePhoto(page, label) {
  const dialog = page.locator('dialog.sam-photo')
  const jpg = await page.evaluate((label) => {
    const canvas = document.createElement('canvas')
    canvas.width = 780
    canvas.height = 170
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = 'white'
    ctx.fillRect(0, 0, 780, 170)
    ctx.font = '52px Arial'
    ctx.fillStyle = 'black'
    ctx.fillText(label, 46, 106)
    return canvas.toDataURL('image/jpeg').split(',')[1]
  }, label)
  await dialog
    .locator('input[type=file]')
    .setInputFiles({ name: 'item.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(jpg, 'base64') })
  return dialog
}

async function read(page, label, lang = 'eng') {
  const dialog = await choosePhoto(page, label)
  await dialog.getByLabel('Printed language').selectOption(lang)
  await dialog.getByText('Read on device').click()
  await dialog.locator('textarea,[role=alert]').first().waitFor({ timeout: 50000 })
  assert.equal(await dialog.locator('[role=alert]').count(), 0, await dialog.innerText())
  const text = await dialog.locator('textarea').inputValue()
  if (lang === 'eng') assert.equal(text, label.replace(' 500 ml', ''))
  else assert.equal(text, label)
  if (process.env.SAMATVA_SHOTS)
    await page.screenshot({
      path: path.join(process.env.SAMATVA_SHOTS, 'photo-' + lang + '-' + page.viewportSize().width + '.png'),
    })
  assert.equal(await dialog.getByText(/Send photo to Sarvam/).count(), 0)
  assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().x >= 0))
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  return dialog
}

try {
  const calls = []
  const probe = await fresh()
  const status = { action: 'status', target: { kind: 'product', workspace: null } }
  const request = (data, origin = BASE_URL) =>
    probe.request.post(BASE_URL + '/api/assist', { data, headers: { origin } })
  assert.equal((await request(status)).status(), 401)
  await login(probe, 'buyer1@samatva.local')
  assert.equal((await request(status, 'https://example.org')).status(), 403)
  assert.deepEqual(await (await request(status)).json(), { available: false })
  assert.equal((await request({ ...status, authorized: true })).status(), 400)
  assert.equal((await request({ action: 'read', target: status.target, jpeg: 'YQ==' })).status(), 403)
  assert.equal(
    (await request({ action: 'check', target: { kind: 'check', workspace: null }, text: 'fixture' })).status(),
    403,
  )
  await probe.close()
  for (const width of [1440, 320]) {
    const page = await fresh()
    page.on('request', (req) => {
      if (req.url().endsWith('/api/assist')) calls.push(req.postDataJSON())
    })
    page.on('pageerror', (e) => console.log(e.message))
    await page.setViewportSize({ width, height: width === 320 ? 640 : 900 })
    await login(page, 'buyer1@samatva.local')
    await page.getByRole('button', { name: 'Ask Sam', exact: true }).click()
    const input = page.locator('.ask-plane #p6-ask-input')
    await input.fill('2 pens')
    const camera = page.locator('.ask-plane .sam-attach')
    await camera.click()
    await page
      .locator('dialog input[type=file]')
      .setInputFiles({ name: 'bad.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('bad') })
    await page.locator('dialog [role=alert]').waitFor()
    await page.getByRole('button', { name: 'Close photo review' }).click()
    assert.equal(await input.inputValue(), '2 pens')
    await camera.click()
    const dialog = await read(page, '3 notebooks')
    await dialog.locator('textarea').fill('4 notebooks')
    await dialog.getByText('Add to message').click()
    assert.equal(await input.inputValue(), '2 pens, 4 notebooks')
    await page.route('**/api/requests/resolve', (route) =>
      route.continue({
        postData: JSON.stringify({ ...route.request().postDataJSON(), persist: false }),
      }),
    )
    await input.press('Enter')
    await page.locator('.sam-review-controls > summary').click()
    await page.getByText('Check wording', { exact: true }).click()
    await page.locator('.sam-wording p').waitFor()
    assert.equal(await page.getByText(/Send wording to Prism/).count(), 0)
    await page.goto(BASE_URL + '/explore', { waitUntil: 'networkidle' })
    await page.getByRole('button', { name: 'Search by photo' }).click()
    const label = await read(page, 'Notebook')
    await label.locator('button.photo-action').click()
    assert.equal(await page.locator('input[type=search]').first().inputValue(), 'Notebook')
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await page.getByRole('button', { name: 'Search by photo' }).click()
    const regional = width === 320 ? await read(page, 'तांदूळ', 'mar') : await read(page, 'चावल', 'hin')
    await regional.getByRole('button', { name: 'Close photo review' }).click()
    assert.equal(await page.locator('input[type=search]').first().inputValue(), 'Notebook')
    await page.close()
    console.log('PASS · Ask Sam OCR, correction, check and photo search at', width)
  }
  const merchant = await fresh()
  merchant.on('request', (req) => {
    if (req.url().endsWith('/api/assist')) calls.push(req.postDataJSON())
  })
  await login(merchant, 'kiran@samatva.local', '/explore')
  await merchant.getByRole('button', { name: 'Publish variant' }).click()
  await merchant.getByText('Read label', { exact: true }).click()
  const label = await read(merchant, 'Oil 500 ml')
  await merchant.setViewportSize({ width: 390, height: 844 })
  assert.ok(await label.evaluate((el) => el.scrollWidth <= el.clientWidth))
  await label.getByText('Fill product details').click()
  assert.equal(await merchant.getByLabel('Product / variant name').inputValue(), 'Oil')
  assert.equal(await merchant.getByLabel('Unit label').inputValue(), '500 ml')
  assert.equal(await merchant.getByLabel(/Retail price/).inputValue(), '')
  assert.ok(calls.length && calls.every((c) => c.action === 'status' && !c.jpeg && !c.text))
  console.log('PASS · Label prefill only, no private data sent to cloud')

  // Intercept only in this isolated context. Never enable a real provider or use credentials.
  const tester = await fresh()
  const sent = []
  await tester.route('**/api/assist', async (route) => {
    const body = route.request().postDataJSON()
    if (body.action === 'status') return route.fulfill({ json: { available: true } })
    sent.push(body)
    return route.fulfill({
      json:
        body.action === 'read'
          ? { text: '3 notebooks', unit: '', aliases: [], category: '' }
          : { check: 'clarify_pack' },
    })
  })
  await tester.route('**/api/requests/resolve', (route) =>
    route.continue({
      postData: JSON.stringify({ ...route.request().postDataJSON(), persist: false }),
    }),
  )
  await login(tester, 'buyer1@samatva.local')
  await tester.getByRole('button', { name: 'Ask Sam', exact: true }).click()
  await tester.locator('.ask-plane .sam-attach').click()
  const review = await choosePhoto(tester, '3 notebooks')
  const send = review.getByText('Send photo to Sarvam for reading')
  await send.waitFor()
  assert.equal(sent.length, 0)
  await send.click()
  await review.getByText('Add to message').click()
  assert.equal(sent.length, 1)
  assert.equal(sent[0].target.kind, 'list')
  assert.match(sent[0].jpeg, /^\/9j/)
  await review.waitFor({ state: 'hidden' })
  const submitted = tester.locator('.ask-plane #p6-ask-input')
  assert.equal(await submitted.inputValue(), '3 notebooks')
  const [resolution] = await Promise.all([
    tester.waitForResponse(r => r.url().endsWith('/api/requests/resolve'), { timeout: 15000 }),
    submitted.press('Enter'),
  ])
  assert.equal(resolution.status(), 200)
  await tester.locator('.sam-review-controls > summary').click()
  await tester.getByText('Check wording', { exact: true }).click()
  const check = tester.getByText('Send wording to Prism for a second check')
  await check.waitFor()
  assert.equal(sent.length, 1)
  await check.click()
  await tester.getByText(/Prism · Check how many/).waitFor()
  assert.deepEqual(sent[1], { action: 'check', target: { kind: 'check', workspace: null }, text: '3 notebooks' })
  assert.equal(sent.length, 2)
  console.log('PASS · Simulated operator opted into separate vision and wording checks')
  assert.deepEqual(pageErrors, [])
  assert.deepEqual(external, [])
} finally {
  await browser.close()
}
