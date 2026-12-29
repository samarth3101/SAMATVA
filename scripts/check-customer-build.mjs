import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

// A disabled navigation item isn't sufficient. Fail the release if the console
// or its controls become routable or get bundled into a customer browser.
const build = join(process.argv[2] ?? '.', '.next')
const routes = JSON.parse(readFileSync(join(build, 'server/app-paths-manifest.json'), 'utf8'))
for (const path of ['/home/page', '/api/requests/resolve/route', '/activity/page', '/explore/page']) {
  assert.ok(routes[path], 'Missing customer route ' + path)
}
for (const path of Object.keys(routes)) {
  assert.doesNotMatch(path, /\/(?:api\/)?_?world(?:\/|$)/i, 'Internal route in customer app: ' + path)
}
const assets = join(build, 'static')
const scripts = readdirSync(assets, { recursive: true }).filter(p => /\.(?:m?js|css)$/.test(p))
assert.ok(scripts.length > 0)
for (const script of scripts) {
  const body = readFileSync(join(assets, script), 'utf8')
  const marker = body.match(/\/api\/world\/plan|SAMATVA World|Try in fictional World|Receive missing stock|samatva\.planner\.|samatva\.transfer\.|\.sw-hero\b/)
  if (marker) throw Error('Internal console marker in public bundle ' + script + ': ' + marker[0])
}
console.log('PASS · Customer build excludes the engineering console and API across', Object.keys(routes).length, 'routes and', scripts.length, 'browser assets')
