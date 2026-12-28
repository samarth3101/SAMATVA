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
    await button(page, 'Ask Sam').click()
    await button(page, 'Voice').click()
    await button(page, 'Try sample conversation').click()
    await button(page, 'Add size and binding').click()
    await fits(page)
    await button(page, 'Use draft').click()
    assert.ok(
      await page.evaluate(() =>
        Array.from(document.querySelectorAll('input,textarea')).some((e) => e.value.includes('30 A5')),
      ),
    )
    if (width === 1440) {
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
      await button(page, 'Voice').click()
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
    console.log('PASS · voice draft, local promotion, manager brief, scoped connector and revocation at', width)
  }
  assert.deepEqual(pageErrors, [])
  assert.deepEqual(external, [])
} finally {
  await browser.close()
}
