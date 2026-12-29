// Exercise a production build with real HTTP cookies against a disposable local stack.
// There is intentionally no option to supply a remote URL, key or database.
import { chromium } from 'playwright-core'
import { createServerClient } from '@supabase/ssr'
import { setTimeout as wait } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { api, lab, monitorEvery, sampleSql, sql } from './market-lab.mjs'
import { randomUUID } from 'node:crypto'
import { execFileSync, spawn } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:net'
import { once } from 'node:events'

const dir = mkdtempSync(join(tmpdir(), 'samatva-web-'))
const stack = join(dir, 'lab')
const quick = process.env.QUICK === '1'
let server, key
function cleanup() {
  server?.kill('SIGTERM')
  if (key) lab(stack, 'stop')
  rmSync(dir, { recursive: true, force: true })
}
process.once('exit', cleanup)
process.once('SIGINT', () => process.exit(130))
process.once('SIGTERM', () => process.exit(143))

async function start() {
  key = lab(stack, 'start')
  sql(readFileSync('scripts/market-fixtures.sql', 'utf8'))
  sql('create extension if not exists pg_cron;')
  sql(readFileSync('supabase/operations/market-worker.sql', 'utf8'))
  for (const item of [
    'app',
    'lib',
    'public',
    'vendor',
    'package.json',
    'package-lock.json',
    'next.config.ts',
    'tsconfig.json',
    'proxy.ts',
  ])
    cpSync(item, join(dir, item), { recursive: true })
  try {
    execFileSync('cp', ['-Rc', 'node_modules', join(dir, 'node_modules')])
  } catch {
    cpSync('node_modules', join(dir, 'node_modules'), { recursive: true })
  }
  const socket = createServer().listen(0, '127.0.0.1')
  await once(socket, 'listening')
  const port = String(socket.address().port)
  const app = 'http://127.0.0.1:' + port
  const env = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    TMPDIR: tmpdir(),
    NODE_ENV: 'production',
    NEXT_TELEMETRY_DISABLED: '1',
    NEXT_PUBLIC_SUPABASE_URL: api,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: key,
    SAMATVA_DISABLE_SARVAM: '1',
    NEXT_PUBLIC_SITE_URL: app,
    RATE_LIMIT_SALT: randomUUID(),
  }
  const opts = { cwd: dir, env, stdio: 'inherit' }
  const next = join(dir, 'node_modules/next/dist/bin/next')
  try {
    execFileSync(process.execPath, [next, 'build'], { ...opts, timeout: 300000 })
  } finally {
    await new Promise((done) => socket.close(done))
  }
  server = spawn(process.execPath, [next, 'start', '-H', '127.0.0.1', '-p', port], opts)
  for (let i = 0; i < 100; i++) {
    assert.equal(server.exitCode, null, 'Next exited during startup')
    try {
      const r = await fetch(app + '/login', { signal: AbortSignal.timeout(2000), redirect: 'manual' })
      await r.body?.cancel()
      if (r.ok) return app
    } catch {}
    await wait(250)
  }
  throw Error('Server never became ready')
}

async function run(app) {
  const org = '10000000-0000-4000-a000-000000000001'
  const auth = async (name, i) => {
    const jar = new Map()
    const db = createServerClient(api, key, {
      cookies: { getAll: () => [], setAll: (cs) => cs.forEach((c) => jar.set(c.name, c.value)) },
    })
    const { data, error } = await db.auth.signInWithPassword({
      email: name + '@samatva.local',
      password: 'SamatvaLocal#2026',
    })
    if (error) throw Error(error.message)
    return {
      id: data.user.id,
      token: data.session.access_token,
      headers: {
        cookie: [...jar].map(([k, v]) => k + '=' + v).join('; '),
        origin: app,
        'content-type': 'application/json',
        'x-forwarded-for': '192.0.2.' + i,
      },
    }
  }
  // Simulate separate browser clients on loopback only, using reserved TEST-NET addresses.
  const sessions = []
  for (let j = 1; j <= 100; j += 5)
    sessions.push(...(await Promise.all(Array.from({ length: 5 }, (_, k) => auth('p10-' + (j + k), j + k)))))
  assert.equal(new Set(sessions.map((s) => s.id)).size, 100)
  const shop = await auth('asha', 101)
  const samples = [],
    errors = []
  async function req(s, endpoint, body) {
    const search = endpoint === 'search'
    const res = await fetch(search ? api + '/rest/v1/rpc/pack_page' : app + endpoint, {
      method: body ? 'POST' : 'GET',
      headers: search
        ? { apikey: key, Authorization: 'Bearer ' + s.token, 'content-type': 'application/json' }
        : s.headers,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(10000),
      redirect: 'manual',
    })
    const text = await res.text()
    if (res.status !== 200) throw Error(endpoint + ' status ' + res.status)
    if (!search && !/private|no-store/.test(res.headers.get('cache-control'))) throw Error('Cache')
    let data
    if (search || endpoint.startsWith('/api/')) {
      data = JSON.parse(text)
      if (endpoint.startsWith('/api/buyer/state')) {
        assert.equal(data.user.id, s.id)
        assert.ok(data.variants.length <= 24 && data.orders.length <= 50)
        const visible = new Set(data.variants.map(v => v.sku))
        assert.ok(data.offers.every(o => visible.has(o.sku)))
      }
      if (search) assert.ok(Array.isArray(data.items) && data.items.length <= 24)
    } else if (!text.includes(s.id) || text.includes('NEXT_HTTP_ERROR_FALLBACK') || text.includes('digest":'))
      throw Error(endpoint + ' identity or page error')
    return { data, bytes: Buffer.byteLength(text) }
  }
  const first = await req(sessions[0], '/api/buyer/state')
  assert.equal(first.data.variants.length, 24)
  assert.equal(first.data.next.length, 2)
  const second = await req(sessions[0], '/api/buyer/state?after=' + first.data.next.join(','))
  assert.ok(second.data.variants.length && second.data.variants.every(v => !first.data.variants.some(a => a.sku === v.sku)))
  assert.equal((await fetch(app + '/api/buyer/state?after=invalid', {headers: sessions[0].headers})).status, 400)
  assert.equal((await fetch(app + '/api/buyer/state')).status, 401)
  await req(shop, '/bookings?org=' + org)
  // Exercise page transitions with a live basket before the timed window.
  const browser = await chromium.launch({ executablePath: process.env.CHROME_EXECUTABLE || undefined })
  try {
    for (const width of [1440, 390, 320]) {
      const context = await browser.newContext({ viewport: { width, height: 800 }, isMobile: width < 500 })
      await context.addCookies(sessions[0].headers.cookie.split('; ').map(pair => ({
        url: app, name: pair.slice(0, pair.indexOf('=')), value: pair.slice(pair.indexOf('=') + 1),
      })))
      const page = await context.newPage()
      page.setDefaultTimeout(8000)
      await page.goto(app + '/market', { waitUntil: 'networkidle' })
      const button = name => page.getByRole('button', { name, exact: true }).first()
      const name = first.data.variants[0].name_en
      await button('Add ' + name).click()
      await button('Next products').click()
      await button('First page').waitFor()
      await button('Decrease ' + name).waitFor()
      await button('Refresh').click()
      await page.waitForLoadState('networkidle')
      await button('Add ' + second.data.variants[0].name_en).waitFor()
      await button('First page').click()
      await button('Remove ' + name).waitFor()
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
      await context.close()
    }
    console.log('PASS buyer paging, retained basket and refresh at 1440, 390 and 320')
  } finally {
    await browser.close()
  }
  const start = Date.now() + 86400000
  const cmd = (s, body, op = randomUUID()) => req(s, '/api/bookings', { op, body })
  const slot = (
    await cmd(shop, {
      action: 'publish',
      resource: 'Web ' + start,
      kind: 'stay',
      org,
      units: 120,
      price: 22000,
      starts: new Date(start),
      ends: new Date(start + 86400000),
      cutoff: new Date(start),
    })
  ).data.result.id
  const hold = { action: 'hold', slots: [slot], units: 1, total: 22000 }
  async function lastRoom() {
    const listing = {
      action: 'publish',
      resource: 'Last room ' + start,
      kind: 'stay',
      org,
      units: 1,
      price: 22000,
      starts: new Date(start),
      ends: new Date(start + 86400000),
      cutoff: new Date(start),
    }
    const room = (await cmd(shop, listing)).data.result.id
    const body = { ...hold, slots: [room] }
    async function attempt(s, command, op = randomUUID()) {
      const res = await fetch(app + '/api/bookings', {
        method: 'POST',
        headers: s.headers,
        body: JSON.stringify({ op, body: command }),
        redirect: 'manual',
        signal: AbortSignal.timeout(10000),
      })
      assert.match(res.headers.get('cache-control'), /no-store/)
      const json = await res.json()
      return { s, op, status: res.status, result: json.result }
    }
    const attempts = await Promise.all(sessions.slice(0, 50).map((s) => attempt(s, body)))
    assert.equal(attempts.filter((a) => a.status === 409).length, 49)
    const winner = attempts.find((a) => a.status === 200)
    assert.equal(winner?.result.status, 'held')
    const { s, op, result } = winner
    const other = attempts.find((a) => a.s !== s).s
    const confirm = { action: 'confirm', id: result.id, version: result.version }
    assert.equal((await attempt(other, confirm)).status, 403)
    assert.equal((await attempt(s, { ...body, total: 1 }, op)).status, 409)
    const retries = await Promise.all(Array.from({ length: 8 }, () => cmd(s, body, op)))
    for (const replay of retries) assert.deepEqual(replay.data.result, result)
    const transitions = await Promise.all([attempt(s, confirm), attempt(s, confirm)])
    assert.deepEqual(transitions.map((a) => a.status).sort(), [200, 409])
    const confirmed = transitions.find((a) => a.status === 200).result
    assert.equal(confirmed.status, 'confirmed')
    assert.equal(
      (await cmd(s, { action: 'cancel', id: result.id, version: confirmed.version })).data.result.status,
      'cancelled',
    )
    const replacement = (await cmd(other, body)).data.result
    assert.equal(replacement.status, 'held')
    await cmd(other, { action: 'cancel', id: replacement.id, version: replacement.version })
    await cmd(shop, { action: 'close', id: room })
    console.log('PASS last room, 49 conflicts, 8 replays, version race, isolation and reuse')
  }
  await lastRoom()
  for (const path of ['/home', '/activity', '/explore', '/bookings', '/api/buyer/state']) {
    const r = await req(sessions[0], path)
    console.log('warm', path, r.bytes)
  }
  const minutes = quick ? 0.5 : 15
  const ramp = quick ? 3 : 30
  const summarize = (xs) => {
    const sorted = xs.map((x) => x.ms).sort((a, b) => a - b)
    return {
      n: xs.length,
      p95: sorted[Math.ceil(xs.length * 0.95) - 1],
      p99: sorted[Math.ceil(xs.length * 0.99) - 1],
      errors: xs.filter((x) => x.error).length,
      bytes: xs.reduce((n, x) => n + x.bytes, 0),
    }
  }
  const began = Date.now()
  let peak = 0
  const queries = ['rice', 'vahi', 'वही', 'tea', 'wheat', 'oil', 'poha']
  const journey = [
    ...queries.map(() => 'search'),
    ...Array(3).fill('/activity'),
    '/explore',
    '/explore',
    '/home',
    '/home',
    '/api/buyer/state',
    '/bookings',
    ...Array(4).fill('/api/bookings'),
  ]
  async function session(s, i) {
    await wait(i < 10 ? 0 : ((i - 9) * ramp * 1000) / 90)
    let k = i % 15,
      booking,
      op
    while (Date.now() - began < (ramp + minutes * 60) * 1000) {
      const n = k++ % journey.length
      const path = journey[n]
      let bytes = 0,
        error = false
      const t = performance.now()
      try {
        let r
        if (path !== '/api/bookings')
          r = await req(s, path, path === 'search' ? { p_query: queries[n] } : undefined)
        else if (n === journey.length - 4) {
          op = randomUUID()
          r = await cmd(s, hold, op)
          booking = r.data.result
          assert.equal(booking.status, 'held')
        } else if (n === journey.length - 3) {
          r = await cmd(s, hold, op)
          assert.equal(booking.id, r.data.result.id)
        } else if (n === journey.length - 2) {
          r = await cmd(s, { action: 'confirm', id: booking.id, version: 1 })
          assert.equal(r.data.result.status, 'confirmed')
          booking = r.data.result
        } else {
          r = await cmd(s, { action: 'cancel', id: booking.id, version: booking.version })
          assert.equal(r.data.result.status, 'cancelled')
          booking = null
        }
        bytes = r.bytes
      } catch (e) {
        error = true
        if (errors.length < 6) errors.push([path, e.message.slice(0, 65)])
      }
      if (Date.now() - began >= ramp * 1000)
        samples.push({ path, ms: Math.round(performance.now() - t), bytes, error })
      await wait((quick ? 700 : 2100) + Math.random() * (quick ? 600 : 3200))
    }
    if (booking) await cmd(s, { action: 'cancel', id: booking.id, version: booking.version })
  }
  const pendingQuery = 'select count(*) from private.market_events where delivered is null'
  const queue = () => Number(sql(pendingQuery))
  const stopMonitor = monitorEvery(30000, async () => {
    peak = Math.max(peak, Number(await sampleSql(pendingQuery)))
    console.log('seconds', Math.round((Date.now() - began) / 1000), summarize(samples), peak, errors)
  })
  try {
    await Promise.all(sessions.map(session))
  } finally {
    await stopMonitor()
  }
  for (let i = 0; i < 24 && queue(); i++) await wait(2500)
  console.log('combined', summarize(samples), errors)
  const slow = []
  for (const path of new Set(journey)) {
    const s = summarize(samples.filter((x) => x.path === path))
    console.log(path, s)
    if (!s.n || s.p95 >= (path === '/api/bookings' ? 1000 : 500)) slow.push(path)
  }
  console.log('queue', peak, queue())
  assert.equal(queue(), 0)
  assert.equal(
    sql("select count(*) from private.capacity_bookings where status in ('held','confirmed')"),
    '0',
  )
  assert.equal(
    sql(
      'select count(*) from private.market_events e left join private.booking_updates u on u.event_id=e.id where u.event_id is null',
    ),
    '0',
  )
  assert.equal(errors.length, 0)
  assert.deepEqual(slow, [], 'Latency or coverage failed for ' + slow.join(', '))
  assert.equal(
    sql(
      'select count(*) from private.capacity_bookings b where not exists (select 1 from private.market_events e where e.booking=b.id and e.version=b.version)',
    ),
    '0',
  )
  console.log('PASS end to end')
}
try {
  await run(await start())
} finally {
  // A running Next child or a reserved port would otherwise keep Node alive.
  process.off('exit', cleanup)
  cleanup()
}
