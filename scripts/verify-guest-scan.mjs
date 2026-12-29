import assert from 'node:assert/strict'
import { chromium, webkit } from 'playwright-core'

// Uses a synthetic invoice and a fresh browser context. No evaluator account is created.
const baseURL = new URL(process.argv[2] ?? 'http://127.0.0.1:3552').origin
const browser = process.argv.includes('--webkit')
  ? await webkit.launch()
  : await chromium.launch({ executablePath: process.env.CHROME_EXECUTABLE })
try {
  for (const width of [1440, 390]) {
    const context = await browser.newContext({
      baseURL,
      viewport: { width, height: 844 },
      isMobile: width < 600,
      hasTouch: width < 600,
    })
    const posts = []
    context.on('request', (request) => {
      if (request.method() === 'POST')
        posts.push([new URL(request.url()).pathname, request.postDataBuffer()?.length ?? 0])
    })
    const page = await context.newPage()
    await page.clock.install()
    await page.goto('/info/scan-documents')
    await page.getByRole('link', { name: 'Open scanner' }).click()
    await page.getByRole('timer').waitFor()
    const marker = async () => (await context.cookies()).find((c) => c.name === 'samatva-guest-scan')
    const initial = await marker()
    assert.ok(initial?.httpOnly && initial.path === '/scan' && initial.expires === -1)
    await page.locator('input[type=file]').setInputFiles({
      name: 'invalid.png',
      mimeType: 'image/png',
      buffer: Buffer.from('invalid'),
    })
    await page.locator('main').getByRole('alert').waitFor()
    await page.reload()
    await page.getByRole('timer').waitFor()
    assert.equal((await marker()).value, initial.value)

    if (width < 600) await page.locator('input[type=file]').setInputFiles('public/invoice-en.png')
    else await page.getByText('Use sample invoice').click()
    await page.getByText('Scan on device').click()
    const text = page.getByLabel('Scanned text')
    await text.waitFor({ timeout: 50000 })
    assert.match(await text.inputValue(), /invoice/i)
    await text.fill('Edited text')
    assert.equal((await marker()).value, 'used')
    assert.ok(posts.length && posts.every(([path, size]) => path === '/scan/session' && size === 0))
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    if (width < 600) await page.reload()
    else await page.clock.fastForward(121000)
    await page.waitForURL('**/login?next=/scan&scan=ended')
    await page.getByText(/Your guest scan has ended/).waitFor()
    await page.getByRole('link', { name: 'Create account' }).waitFor()
    await context.close()
    console.log('PASS · Guest scanner at ' + width + 'px')
  }
} finally {
  await browser.close()
}
