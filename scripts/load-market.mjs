import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { api, lab, monitorEvery, sampleSql, sql } from './market-lab.mjs'

const org = '10000000-0000-4000-a000-000000000001'
const dir = mkdtempSync(join(tmpdir(), 'samatva-load-'))
let apikey
async function send(path, body, token) {
  const res = await fetch(api + path, {
    method: 'POST',
    headers: {
      apikey,
      'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(12000),
  })
  const text = await res.text()
  const data = JSON.parse(text)
  if (!res.ok)
    throw Object.assign(Error(path + ' ' + res.status + ' ' + data.message), { status: res.status })
  return { data, bytes: Buffer.byteLength(text) }
}
const rpc = (token, name, body) => send('/rest/v1/rpc/' + name, body, token)
const command = (token, body, op = randomUUID()) => rpc(token, 'capacity_command', { p_op: op, p_body: body })
const login = async (name) =>
  (
    await send('/auth/v1/token?grant_type=password', {
      email: name + '@samatva.local',
      password: 'SamatvaLocal#2026',
    })
  ).data.access_token
const summary = (arr) => {
  const times = arr.map((r) => r.ms).sort((a, b) => a - b)
  const percentile = (p) => Math.round(times[Math.ceil(times.length * p) - 1] || 0)
  return {
    requests: times.length,
    p50: percentile(0.5),
    p95: percentile(0.95),
    p99: percentile(0.99),
    bytes: arr.reduce((a, b) => a + b.bytes, 0),
    errors: arr.filter((r) => r.failed).length,
  }
}
async function main() {
  sql(readFileSync('scripts/check-market.sql', 'utf8'))
  sql(readFileSync('scripts/market-fixtures.sql', 'utf8'))
  const manager = await login('asha')
  const users = []
  for (let i = 0; i < 100; i += 5)
    users.push(...(await Promise.all(Array.from({ length: 5 }, (_, j) => login('p10-' + (i + j + 1))))))
  assert.equal(new Set(users).size, 100)
  const start = Date.now() + 86400000
  const publish = async (name, units) =>
    (
      await command(manager, {
        action: 'publish',
        org,
        resource: name + ' ' + start,
        kind: 'stay',
        units,
        price: 120000,
        starts: new Date(start),
        ends: new Date(start + 86400000),
      })
    ).data.id
  const last = await publish('Last room', 1)
  const hold = { action: 'hold', slots: [last], units: 1, total: 120000 }
  const keys = users.map(() => randomUUID())
  const race = await Promise.allSettled(users.slice(0, 50).map((token, i) => command(token, hold, keys[i])))
  const winners = race.filter((x) => x.status === 'fulfilled')
  assert.equal(winners.length, 1, race.find((x) => x.status === 'rejected')?.reason.message)
  assert.equal(race.filter((x) => x.reason?.status === 409).length, 49)
  const winner = race.indexOf(winners[0])
  const booking = winners[0].value.data
  assert.deepEqual((await command(users[winner], hold, keys[winner])).data, booking)
  await assert.rejects(command(users[winner], { ...hold, units: 2 }, keys[winner]), (e) => e.status === 409)
  const confirm = { action: 'confirm', id: booking.id, version: 1 }
  await assert.rejects(command(users[(winner + 1) % 50], confirm), (e) => e.status === 403)
  await assert.rejects(rpc(users[0], 'capacity_board', { p_org: org }), (e) => e.status === 403)
  sql(
    "update private.capacity_bookings set version=version+1, expires=now()-interval '1 second' where id='" +
      booking.id +
      "'",
  )
  assert.equal((await command(users[winner], { ...confirm, version: 2 })).data.status, 'expired')
  const next = (await command(users[0], hold)).data
  const approved = (await command(users[0], { ...confirm, id: next.id })).data
  assert.equal(approved.status, 'confirmed')
  await assert.rejects(
    command(users[0], { action: 'cancel', id: next.id, version: 1 }),
    (e) => e.status === 409,
  )
  await command(users[0], { action: 'cancel', id: next.id, version: 2 })
  // Block the slot while the hold reaches expiry. Confirmation must recheck
  // the clock after admission and a replacement buyer must be able to book.
  const edge = (await command(users[1], hold)).data
  const locker = promisify(execFile)('docker', [
    'exec',
    'supabase_db_SAMATVA_P10',
    'psql',
    '-XAt',
    '-v',
    'ON_ERROR_STOP=1',
    '-U',
    'postgres',
    '-c',
    "begin;select id from private.capacity_windows where id='" +
      last +
      "' for update;select pg_sleep(2.5);commit",
  ])
  for (let tries = 0; tries < 20; tries++) {
    if (
      sql(
        "select count(*) from pg_stat_activity where wait_event='PgSleep' and query like '%" + last + "%'",
      ) === '1'
    )
      break
    await sleep(50)
  }
  sql(
    "update private.capacity_bookings set version=version+1, expires=now()+interval '1 second' where id='" +
      edge.id +
      "'",
  )
  const [late] = await Promise.all([command(users[1], { ...confirm, id: edge.id, version: 2 }), locker])
  assert.equal(late.data.status, 'expired')
  const replacement = (await command(users[2], hold)).data
  await command(users[2], { action: 'cancel', id: replacement.id, version: 1 })
  assert.equal(
    (await rpc(users[0], 'capacity_board', {})).data.bookings.some((b) => b.id === edge.id),
    false,
  )
  assert.ok(
    (await rpc(manager, 'capacity_board', { p_org: org })).data.bookings.some((b) => b.id === edge.id),
  )
  console.log('PASS expiry during a blocked confirmation, capacity release and booking visibility')
  const cold = performance.now()
  const old = (await rpc(users[0], 'activity_window', {})).data
  assert.deepEqual(old.counts, { waiting: 1, needs_you: 1, completed: 500 })
  assert.equal(old.items.length, 1)
  console.log(
    'PASS 100 signed-in users, 50 concurrent holds, replay, conflict, isolation, expiry, confirm, cancel, oldest task. First activity ms',
    Math.round(performance.now() - cold),
  )
  const seen = new Set()
  let cursor = null
  do {
    const page = (await rpc(users[0], 'activity_window', { p_bucket: 'completed', p_after: cursor })).data
    for (const item of page.items) {
      assert.ok(!seen.has(item.id))
      seen.add(item.id)
    }
    cursor = page.next
  } while (cursor)
  assert.equal(seen.size, 500)
  const scoped = (await rpc(users[0], 'activity_window', { p_scope: org })).data
  assert.equal(scoped.items.length, 0)
  assert.equal((await rpc(users[0], 'discover_packs', { p_query: 'vahi' })).data.items[0].sku, 10)
  for (const category of ['grocery', 'stationery', 'construction', 'restaurant']) {
    const items = (await rpc(users[0], 'discover_packs', { p_category: category })).data.items
    assert.ok(items.length > 0 && items.every((i) => i.category_slug === category), category)
  }
  assert.ok(
    (await rpc(users[0], 'request_services', { p_text: 'spiral binding' })).data.some((s) =>
      s.title.toLowerCase().includes('binding'),
    ),
  )
  assert.equal(
    (await rpc(users[0], 'discover_packs', { p_locality: 'Missing test area' })).data.items.length,
    0,
  )
  const page1 = (await rpc(users[0], 'discover_packs', { p_query: 'rice' })).data
  const page2 = (await rpc(users[0], 'discover_packs', { p_query: 'rice', p_after: page1.next })).data
  assert.equal(new Set([...page1.items, ...page2.items].map((i) => i.sku)).size, 48)
  sql('update public.catalog_variants set is_published=false where sku=10001')
  assert.equal((await rpc(users[0], 'discover_packs', { p_sku: 10001 })).data.items.length, 0)
  assert.equal(sql('select count(*) from public.market_labels where sku=10001'), '0')
  console.log('PASS 500 completed rows paged without duplicates, scope, alias, unpublish and search cursor')
  const slots = await Promise.all(Array.from({ length: 10 }, (_, i) => publish('Group ' + i, 20)))
  const results = []
  const terms = ['', 'rice', 'dal', 'wheat', 'oil', 'paneer', 'वही', 'vahi', 'sugar', 'tea', 'ragi', 'poha']
  const duration = process.env.QUICK === '1' ? 15 : 900
  const begin = Date.now()
  const ramp = duration === 15 ? 1 : 30
  const failed = []
  async function session(token, i) {
    await sleep(i < 10 ? 0 : ((i - 9) * ramp * 1000) / 90)
    let j = i % 17,
      pending = null
    while (Date.now() - begin < (duration + ramp) * 1000) {
      const p = j++ % 20
      const kind = p < 12 ? 'search' : p < 17 ? 'activity' : 'write'
      const at = performance.now()
      let bytes = 0,
        error = false
      try {
        let response
        if (p < 12) response = await rpc(token, 'discover_packs', { p_query: terms[p] })
        else if (p < 17)
          response = await rpc(token, 'activity_window', { p_bucket: p === 15 ? 'completed' : 'needs_you' })
        else if (p === 17 || !pending) {
          const request = { ...hold, slots: [slots[i % 10]] }
          const key = randomUUID()
          response = await command(token, request, key)
          pending = { ...response.data, key, request }
        } else if (p === 18) {
          response = await command(token, pending.request, pending.key)
          assert.equal(response.data.id, pending.id)
        } else {
          response = await command(token, { action: 'cancel', id: pending.id, version: 1 })
          assert.equal(response.data.status, 'cancelled')
          pending = null
        }
        bytes = response.bytes
        if (kind === 'search') assert.ok(response.data.items.length <= 24)
        if (kind === 'activity') assert.equal(response.data.counts.needs_you, 1)
      } catch (e) {
        error = true
        if (failed.length < 3) failed.push(e.message)
      }
      if (Date.now() - begin >= ramp * 1000)
        results.push({ kind, ms: performance.now() - at, bytes, failed: error })
      await sleep(duration === 15 ? 100 + Math.random() * 350 : 1500 + Math.random() * 2500)
    }
    if (pending) await command(token, { action: 'cancel', id: pending.id, version: 1 })
  }
  const monitor = []
  const tick = async () => {
    const sample = JSON.parse(
      await sampleSql(`select json_build_object('locks',(select count(*) from pg_stat_activity where wait_event_type='Lock'),
    'pending',(select count(*) from private.market_events where delivered is null),
    'oldestSeconds',(select coalesce(extract(epoch from now()-min(created)),0) from private.market_events where delivered is null),
    'workers',(select count(*) from pg_stat_activity where usename='authenticator' and state='active'),
    'delivered',private.market_tick())`),
    )
    monitor.push(sample)
  }
  const stopWorker = monitorEvery(10000, tick)
  const log = setInterval(
    () => console.log('elapsed', Math.round((Date.now() - begin) / 1000), summary(results), failed),
    60000,
  )
  try {
    await Promise.all(users.map(session))
  } finally {
    clearInterval(log)
    await stopWorker()
  }
  const stats = Object.fromEntries(
    ['activity', 'search', 'write'].map((k) => [k, summary(results.filter((r) => r.kind === k))]),
  )
  for (let i = 0; i < 100; i++) {
    await tick()
    if (!monitor.at(-1).delivered) break
  }
  const past = (await rpc(manager, 'capacity_board', { p_org: org })).data.bookings
  assert.equal(past.length, 25)
  const anchor = past[23]
  const more = (
    await rpc(manager, 'capacity_board', {
      p_org: org,
      p_booking: anchor.id,
      p_updated: anchor.updated,
      p_open: anchor.live,
    })
  ).data.bookings
  assert.equal(more[0].id, past[24].id)
  assert.ok(more.every((b) => !past.slice(0, 24).some((first) => first.id === b.id)))
  const peaks = Object.fromEntries(
    ['pending', 'oldestSeconds', 'locks', 'workers'].map((k) => [k, Math.max(...monitor.map((s) => s[k]))]),
  )
  console.log(
    JSON.stringify({ duration, ramp, stats, failed, peaks, rps: results.length / duration }, null, 2),
  )
  assert.equal(sql('select count(*) from private.market_events where delivered is null'), '0')
  assert.equal(
    sql(
      'select (select count(*) from private.market_events) - (select count(*) from private.booking_updates)',
    ),
    '0',
  )
  assert.equal(
    sql("select count(*) from private.capacity_bookings where status in ('held','confirmed')"),
    '0',
  )
  assert.equal(
    sql(
      'select count(*) from private.capacity_bookings b where not exists(select 1 from private.market_events e where e.booking=b.id and e.version=b.version)',
    ),
    '0',
  )
  for (const [k, s] of Object.entries(stats))
    assert.ok(
      s.requests > 0 && s.errors / s.requests < 0.01 && s.p95 < (k === 'write' ? 1000 : 500),
      k + ' SLO failed',
    )
  // Existing token must lose its manager scope immediately on revocation.
  sql(
    "update public.memberships set status='revoked' where organization_id='" +
      org +
      "' and user_id='00000000-0000-4000-a000-000000000011'",
  )
  await assert.rejects(rpc(manager, 'market_health', { p_org: org }), (e) => e.status === 403)
  await assert.rejects(command(manager, { action: 'close', id: last }), (e) => e.status === 403)
  // Exercise the actual optional worker and teardown in this disposable database.
  sql('create extension if not exists pg_cron;')
  sql(readFileSync('supabase/operations/market-worker.sql', 'utf8'))
  const scheduled = (await command(users[0], hold)).data
  await command(users[0], { action: 'cancel', id: scheduled.id, version: 1 })
  for (let i = 0; i < 20; i++) {
    if (sql('select count(*) from private.market_events where delivered is null') === '0') break
    await sleep(1000)
  }
  assert.equal(sql("select count(*) from private.booking_updates where booking='" + scheduled.id + "'"), '2')
  assert.equal(sql("select cron.unschedule('samatva-market')"), 't')
  console.log('PASS load, scoped revocation, scheduled worker and recovery')
}
try {
  apikey = lab(dir, 'start')
  await main()
} finally {
  if (apikey) lab(dir, 'stop')
  if (apikey) rmSync(dir, { recursive: true, force: true })
}
