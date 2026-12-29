import assert from 'node:assert/strict'

// Exercise the same Home submission for both the chat and saved-draft suites.
// Compact chat intentionally keeps the current URL. Only recovery tests open
// the authenticated permalink using the opaque ID returned by the server.
export async function reviewHome(page, text, { recover = false } = {}) {
  if (await page.locator('.sam-dismiss').isVisible()) await page.locator('.sam-dismiss').click()
  if (new URL(page.url()).searchParams.has('draft')) {
    await page.goto(new URL('/home', page.url()).href, { waitUntil: 'networkidle' })
  }
  const input = page.locator('#p6-home-input')
  await input.fill(text)
  const url = page.url()
  const [response] = await Promise.all([
    page.waitForResponse(r => new URL(r.url()).pathname === '/api/requests/resolve' &&
      r.request().method() === 'POST' && r.request().postDataJSON().text === text),
    input.press('Enter'),
  ])
  assert.equal(response.status(), 200, 'Home resolution failed')
  const result = await response.json()
  await page.locator('.sam-current .sam-reply').waitFor({ timeout: 10000 })
  assert.equal(page.url(), url, 'Sending in Ask Sam should not navigate')
  const summary = page.locator('.sam-current details:not([open]) > summary')
  if (await summary.count()) await summary.click()
  if (recover) {
    assert.match(result.persistedId ?? '', /^[0-9a-f-]{36}$/i, 'Expected a persisted draft')
    await page.goto(new URL('/home?draft=' + result.persistedId, url).href, { waitUntil: 'networkidle' })
    await page.locator('.p6-review-panel').waitFor({ timeout: 8000 })
  }
  return result
}
