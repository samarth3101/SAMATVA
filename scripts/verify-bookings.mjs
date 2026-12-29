import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { browser, pageErrors, external, fresh, login, BASE_URL } from './isolated-browser.mjs'
assert.equal(process.env.SAMATVA_DB_CONTAINER, 'supabase_db_SAMATVA_P7')
const sql = (input) =>
  execFileSync(
    'docker',
    ['exec', '-i', 'supabase_db_SAMATVA_P7', 'psql', '-U', 'postgres', '-XAt', '-v', 'ON_ERROR_STOP=1'],
    { input, encoding: 'utf8' },
  ).trim()
const org = '10000000-0000-4000-a000-000000000001'
const ready = async (page) => page.waitForLoadState('networkidle')
async function command(page, name) {
  const [r] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith('/api/bookings')),
    page.getByRole('button', { name, exact: true }).click(),
  ])
  assert.equal(r.status(), 200, await r.text())
  assert.ok(r.headers()['x-request-id'])
  assert.match(r.headers()['cache-control'], /no-store/)
  await ready(page)
  return (await r.json()).result
}
try {
  const shop = await fresh(),
    buyer = await fresh()
  await Promise.all([login(shop, 'asha@samatva.local'), login(buyer, 'buyer2@samatva.local')])
  await shop.goto(BASE_URL + '/bookings?org=' + org, { waitUntil: 'networkidle' })
  await shop.getByText('Offer availability').click()
  await shop.getByLabel('Resource', { exact: true }).fill('Courtyard double')
  const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10) + 'T12:00'
  await shop.locator('[name=starts]').fill(day(2))
  await shop.locator('[name=ends]').fill(day(3))
  await shop.locator('[name=price]').fill('1250')
  await command(shop, 'Publish availability')
  await shop
    .getByText(/Courtyard double/)
    .first()
    .waitFor()
  await buyer.setViewportSize({ width: 320, height: 720 })
  await buyer.goto(BASE_URL + '/bookings', { waitUntil: 'networkidle' })
  await buyer.getByRole('checkbox').first().check()
  // Lose the response after the server commits, then recover across a reload.
  let saved
  await buyer.route(
    '**/api/bookings',
    async (route) => {
      const response = await route.fetch()
      if (response.status() === 200) saved = (await response.json()).result
      await route.abort('connectionreset')
    },
    { times: 1 },
  )
  await buyer.getByRole('button', { name: 'Hold for ₹1,250', exact: true }).click()
  const check = buyer.getByRole('button', { name: 'Check request' })
  await check.waitFor()
  assert.equal(saved?.status, 'held')
  await buyer.reload({ waitUntil: 'networkidle' })
  await check.waitFor()
  assert.deepEqual(await command(buyer, 'Check request'), saved)
  assert.equal(await buyer.getByRole('button', { name: 'Confirm ₹1,250', exact: true }).count(), 1)
  console.log('PASS · lost response, reload and exact hold recovery')
  await command(buyer, 'Confirm ₹1,250')
  await buyer
    .getByText(/confirmed/)
    .first()
    .waitFor()
  for (const page of [shop, buyer])
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
  // Exercise the production Next server and cookie isolation in addition to
  // the separate 100-session PostgREST benchmark.
  const timings = []
  const endpoints = ['/bookings', '/activity', '/explore', '/api/buyer/state', '/bookings?org=' + org]
  for (let round = 0; round < 6; round++) {
    await Promise.all(
      [buyer, shop].flatMap((page) =>
        endpoints.map(async (path) => {
          const start = performance.now()
          const res = await page.request.get(BASE_URL + path, { timeout: 12000 })
          assert.equal(res.status(), 200, path)
          const text = await res.text()
          assert.match(res.headers()['cache-control'], /no-store|private/)
          if (path === '/api/buyer/state') {
            assert.equal(
              JSON.parse(text).user.id,
              '00000000-0000-4000-a000-0000000000' + (page === buyer ? '02' : '11'),
            )
          } else {
            assert.ok(!res.url().includes('/login'))
            if (path.includes('?org=')) {
              assert.equal(text.includes('Customer bookings'), page === shop)
            }
          }
          timings.push(performance.now() - start)
          await res.dispose()
        }),
      ),
    )
  }
  timings.sort((a, b) => a - b)
  console.log(
    'PASS · 60 Next.js requests, batches of 10 across two signed-in sessions, p95 ms',
    Math.round(timings[56]),
  )
  const lease = JSON.parse(sql('select row_to_json(e) from private.take_events(1) e'))
  sql("update private.market_events set ready=now()-interval '1 second' where id=" + lease.id)
  assert.equal(sql('select private.market_tick()'), '2')
  assert.equal(sql('select private.finish_event(' + lease.id + ",'" + lease.lease + "',true)"), 'f')
  assert.equal(sql('select private.market_tick()'), '0')
  await buyer.getByRole('button', { name: 'History' }).click()
  await buyer.getByText(/held · .*confirmed ·/).waitFor()
  buyer.once('dialog', (dialog) => dialog.accept())
  await command(buyer, 'Cancel booking')
  assert.equal(sql('select count(*) from private.booking_updates'), '2')
  sql('update private.market_events set attempts=5 where delivered is null;select private.market_tick()')
  await shop.reload({ waitUntil: 'networkidle' })
  await command(shop, 'Requeue update')
  assert.equal(sql('select count(*) from private.recovery_log'), '1')
  assert.equal(sql('select private.market_tick()'), '1')
  assert.equal(sql('select count(*) from private.booking_updates'), '3')
  await command(shop, 'Close availability')
  assert.deepEqual(pageErrors, [])
  assert.deepEqual(external, [])
  console.log('PASS · 320/1440 booking, lost lease, duplicate suppression, manager recovery and cancellation')
} finally {
  await browser.close()
}
