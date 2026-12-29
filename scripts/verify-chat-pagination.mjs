// Exercise the same timestamp across the page boundary on the disposable acceptance stack only.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { browser, fresh, login, BASE_URL } from './isolated-browser.mjs'

const thread = randomBytes(16).toString('hex')
const sql = input => execFileSync('docker',
  ['exec', '-i', 'supabase_db_SAMATVA_P7', 'psql', '-X', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-Atq'],
  { input, encoding: 'utf8' }).trim()
const filter = `user_id = (select id from auth.users where email='buyer1@samatva.local')
  and draft_json->'samChat'->>'thread' = '${thread}'`
try {
  const page = await fresh()
  await login(page, 'buyer1@samatva.local')
  const response = await page.request.post(BASE_URL + '/api/requests/resolve', {
    headers: { origin: BASE_URL },
    data: { text: 'hello', persist: true, samThread: thread },
  })
  assert.equal(response.status(), 200)
  const ids = sql(`insert into public.request_drafts (user_id, draft_json, created_at)
    select user_id, draft_json, created_at from public.request_drafts cross join generate_series(1, 26)
    where ${filter};
    select id from public.request_drafts where ${filter} order by id asc;`).split('\n')
  assert.equal(ids.length, 27)
  const url = new URL('/api/requests/history?mode=personal&thread=' + thread, BASE_URL)
  const first = await page.request.get(url.href)
  assert.match(first.headers()['cache-control'], /no-store/)
  const recent = await first.json()
  assert.deepEqual(recent.turns.map(t => t.id), ids.slice(2))
  url.searchParams.set('before', recent.before)
  const previous = await (await page.request.get(url.href)).json()
  assert.deepEqual(previous.turns.map(t => t.id), ids.slice(0, 2))
  assert.equal(previous.before, null)
  url.searchParams.set('before', recent.before + ',invalid')
  assert.equal((await page.request.get(url.href)).status(), 400)
  console.log('PASS · 27 simultaneous chat turns across two pages without duplicates or gaps')
} finally {
  await browser.close()
  sql(`delete from public.request_drafts where ${filter}`)
}
