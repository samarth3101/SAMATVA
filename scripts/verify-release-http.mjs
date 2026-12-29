import assert from 'node:assert/strict'
import { topics } from '../app/info/topics.ts'

// Read-only. Never send session cookies, test identities or credentials.
const target = new URL(process.argv[2] || 'http://127.0.0.1:3552')
assert.equal(target.href, target.origin + '/', 'Pass the site origin only')
assert.ok(target.protocol === 'https:' || target.hostname === '127.0.0.1')
const base = target.origin
async function check(path, status, privateData = false) {
  const response = await fetch(base + path, { redirect: 'manual', signal: AbortSignal.timeout(12000) })
  assert.equal(response.status, status, path + ' returned HTTP ' + response.status)
  const cache = response.headers.get('cache-control') ?? ''
  if (privateData) {
    assert.match(cache, /\bno-store\b/, path)
    assert.doesNotMatch(cache, /\bpublic\b|s-maxage/, path)
  }
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff', path)
  assert.equal(response.headers.get('x-frame-options'), 'DENY', path)
  return response
}

const health = await (await check('/api/health', 200, true)).json()
assert.ok(health.ok && health.connectedConfigured && health.supabaseReachable && health.authStatus === 'healthy')
assert.ok((process.env.EXPECT_SARVAM_TEXT === '1' ? (!health.sarvamDisabled && health.sarvamTextEnabled && health.sarvamLiveEnabled) : (health.sarvamDisabled && !health.sarvamLiveEnabled)), 'Unexpected provider configuration')
for (const path of ['/login', '/scan']) await (await check(path, 200, true)).text()
for (const path of ['/home', '/activity', '/bookings']) {
  const res = await check(path, 307, true)
  const redirect = new URL(res.headers.get('location'), base)
  assert.equal(redirect.origin, base)
  assert.equal(redirect.pathname, '/login')
  assert.equal(redirect.searchParams.get('next'), path)
  await res.body?.cancel()
}
for (const path of ['/api/buyer/state', '/api/requests/history']) await (await check(path, 401, true)).text()
for (const path of ['/world', '/info/unknown-topic']) await (await check(path, 404)).text()
console.log('PASS · health, provider policy, cache, signed-out access and route boundaries')
const landing = await (await check('/', 200)).text()
const contact = await (await check('/contact', 200)).text()
assert.match(contact, /href="mailto:samarth\.patil3101@gmail\.com/)
await (await check('/legal', 200)).text()
for (const { slug, audience } of topics) {
  const path = '/info/' + slug
  const res = await check(path, 200)
  const html = await res.text()
  assert.match(html, /href="\/contact"/, path)
  assert.match(html, /href="\/#footer"/, path)
  assert.equal(landing.includes('href="' + path + '"'), audience !== 'member', path)
}
console.log('PASS · contact, legal, footer visibility and all ' + topics.length + ' information pages')
