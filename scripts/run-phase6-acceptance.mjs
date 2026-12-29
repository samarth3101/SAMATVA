import { copyAppWithoutEnv } from './isolated-build.mjs'
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

// Isolated offline runner for Phase 6 acceptance tests and Phase 5 regressions on the current schema.
// Refuses to touch the development stack (project SAMATVA / port 54322).
const PROJECT_ID = 'SAMATVA_P6'
const PORTS = { api: 56321, db: 56322, studio: 56323, inbucket: 56324, shadow: 56320, analytics: 56327, pooler: 56329 }
const APP_PORT = 3528
const BASE_URL = `http://127.0.0.1:${APP_PORT}`

const tmpWorkdir = path.join(os.tmpdir(), `samatva-p6-${process.pid}`)
const buildDir = path.join(tmpWorkdir, 'app-build')
let serverProc = null
let startedStack = false

function cleanup() {
  if (serverProc && !serverProc.killed) {
    try {
      serverProc.kill('SIGTERM')
    } catch {}
  }
  if (startedStack) {
    try {
      execFileSync('npx', ['supabase', 'stop', '--workdir', tmpWorkdir, '--no-backup'], {
        stdio: 'ignore',
      })
    } catch {}
  }
  try {
    rmSync(tmpWorkdir, { recursive: true, force: true })
  } catch {}
}

process.on('SIGINT', () => {
  cleanup()
  process.exit(130)
})
process.on('SIGTERM', () => {
  cleanup()
  process.exit(143)
})

function waitForServer(url, timeoutMs = 45_000) {
  return new Promise((resolve, reject) => {
    const start = Date.now()
    const tick = async () => {
      try {
        const res = await fetch(`${url}/api/health`)
        if (res.ok || res.status === 503) return resolve()
      } catch {}
      if (Date.now() - start > timeoutMs) return reject(new Error(`Server did not respond at ${url}`))
      setTimeout(tick, 300)
    }
    tick()
  })
}

async function main() {
  const groups = [
    ['phase6-browser'],
    ['phase6-recheck-browser', 'draft-recovery'],
    ['phase5-trade-browser'],
    ['phase6-review-browser', 'phase5-browser', 'phase5-journey-browser', 'phase5-integrity-browser'],
    ['browser', 'fresh-shop-browser'],
    ['db-and-transactions'],
    ['phase5-db', 'restore'],
  ]
  const requested = process.env.SAMATVA_ONLY_RECOVERY === '1' ? ['draft-recovery'] : process.argv.slice(2)
  for (const name of requested) assert.ok(groups.flat().includes(name), 'Unknown legacy suite: ' + name)
  const suites = requested.length
    ? groups.map(group => group.filter(name => requested.includes(name))).filter(group => group.length)
    : groups

  // Fail closed if dev DB port or target is accidentally passed
  const envDb = process.env.SUPABASE_DB_URL || ''
  if (envDb.includes(':54322') || process.env.SAMATVA_ALLOW_DEV_DB === '1') {
    throw new Error('Refusing to run disposable acceptance suite against development DB port 54322.')
  }

  // Ensure disposable project is not already running
  const running = execFileSync('docker', ['ps', '--format', '{{.Names}}'], { encoding: 'utf8' })
  if (running.includes(`_${PROJECT_ID}`)) {
    throw new Error(`Disposable project ${PROJECT_ID} is already running. Stop it before retrying.`)
  }

  mkdirSync(path.join(tmpWorkdir, 'supabase'), { recursive: true })
  cpSync('supabase/migrations', path.join(tmpWorkdir, 'supabase/migrations'), { recursive: true })
  cpSync('supabase/seed.sql', path.join(tmpWorkdir, 'supabase/seed.sql'))
  const tplDir = 'supabase/templates'
  if (existsSync(tplDir)) {
    cpSync(tplDir, path.join(tmpWorkdir, 'supabase/templates'), { recursive: true })
  }

  let cfgJsonc = readFileSync('supabase/config.jsonc', 'utf8')
  cfgJsonc = cfgJsonc
    .replace(/"project_id"\s*:\s*"[^"]+"/, `"project_id": "${PROJECT_ID}"`)
    .replace(/"port"\s*:\s*54321/, `"port": ${PORTS.api}`)
    .replace(/"port"\s*:\s*54322/, `"port": ${PORTS.db}`)
    .replace(/"shadow_port"\s*:\s*54320/, `"shadow_port": ${PORTS.shadow}`)
    .replace(/"port"\s*:\s*54329/, `"port": ${PORTS.pooler}`)
    .replace(/"port"\s*:\s*54323/, `"port": ${PORTS.studio}`)
    .replace(/"port"\s*:\s*54324/, `"port": ${PORTS.inbucket}`)
    .replace(/"smtp_port"\s*:\s*54325/, '"smtp_port": 56325')
    .replace(/"pop3_port"\s*:\s*54326/, '"pop3_port": 56326')
    .replace(/"inspector_port"\s*:\s*8083/, '"inspector_port": 8283')
    .replace(/"port"\s*:\s*54327/, `"port": ${PORTS.analytics}`)
    .replace(/127\.0\.0\.1:3000/g, `127.0.0.1:${APP_PORT}`)
    .replace(/localhost:3000/g, `localhost:${APP_PORT}`)
  writeFileSync(path.join(tmpWorkdir, 'supabase/config.jsonc'), cfgJsonc, 'utf8')

  console.log(`Starting isolated ${PROJECT_ID} Supabase stack (current schema)...`)
  startedStack = true
  execFileSync(
    'npx',
    ['supabase', 'start', '--workdir', tmpWorkdir, '--exclude', 'studio,edge-runtime,logflare,vector,postgres-meta,imgproxy'],
    { stdio: ['ignore', 'pipe', 'inherit'] },
  )

  const statusRaw = execFileSync('npx', ['supabase', 'status', '--workdir', tmpWorkdir, '-o', 'json'], {
    encoding: 'utf8',
  })
  const cfg = JSON.parse(statusRaw)
  const apiUrl = cfg.API_URL || `http://127.0.0.1:${PORTS.api}`
  const dbUrl = cfg.DB_URL || `postgresql://postgres:postgres@127.0.0.1:${PORTS.db}/postgres`
  const anonKey = cfg.ANON_KEY || cfg.PUBLISHABLE_KEY

  const safeEnv = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    TMPDIR: os.tmpdir(),
    CHROME_EXECUTABLE: process.env.CHROME_EXECUTABLE,
    NEXT_TELEMETRY_DISABLED: '1',
    SAMATVA_EVALUATOR_PREVIEW: '0',
    MAILPIT_URL: `http://127.0.0.1:${PORTS.inbucket}`,
    SAMATVA_DISABLE_SARVAM: '1',
    NEXT_PUBLIC_SUPABASE_URL: apiUrl,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: anonKey,
    NEXT_PUBLIC_SITE_URL: BASE_URL,
    SUPABASE_DB_URL: dbUrl,
    SAMATVA_BASE_URL: BASE_URL,
    SAMATVA_TEST_SUPABASE_URL: apiUrl,
    SAMATVA_TEST_DB_URL: dbUrl,
    SAMATVA_TEST_ANON_KEY: anonKey,
    SAMATVA_TEST_DB_CONTAINER: `supabase_db_${PROJECT_ID}`,
    SAMATVA_DB_CONTAINER: `supabase_db_${PROJECT_ID}`,
  }
  assert.equal(apiUrl, `http://127.0.0.1:${PORTS.api}`)
  assert.equal(new URL(dbUrl).host, `127.0.0.1:${PORTS.db}`)
  assert.ok(anonKey)
  copyAppWithoutEnv(buildDir)

  console.log('Building production app targeting isolated stack...')
  execFileSync('./node_modules/.bin/next', ['build'], { stdio: 'inherit', env: safeEnv, cwd: buildDir })

  serverProc = spawn('./node_modules/.bin/next', ['start', '-H', '127.0.0.1', '-p', String(APP_PORT)], {
    stdio: 'inherit',
    env: safeEnv,
    cwd: buildDir,
  })
  await waitForServer(BASE_URL)

  const health = await (await fetch(BASE_URL + '/api/health')).json()
  assert.ok(health.ok && health.sarvamDisabled && !health.sarvamLiveEnabled)
  execFileSync(process.execPath, ['scripts/verify-release-http.mjs', BASE_URL], {
    stdio: 'inherit', env: safeEnv, cwd: buildDir, timeout: 120_000,
  })
  // All browser captures and build artifacts stay under the temporary directory.
  const failures = []
  for (const [index, suite] of suites.entries()) {
    if (index) execFileSync('npx', ['supabase', 'db', 'reset', '--workdir', tmpWorkdir], { stdio: 'inherit' })
    for (const name of suite) {
      console.log('Running', name)
      try {
        execFileSync(process.execPath, ['scripts/verify-' + name + '.mjs'], {
          stdio: 'inherit', env: safeEnv, cwd: buildDir, timeout: 300_000,
        })
      } catch (error) {
        console.error('Failed suite', name, error.message)
        failures.push(name)
      }
    }
  }
  assert.deepEqual(failures, [], 'Failed suites: ' + failures.join(', '))
  console.log('All selected legacy checks passed.')
}

main()
  .catch((err) => {
    console.error('\nPhase 6 acceptance runner FAILED:', err)
    process.exitCode = 1
  })
  .finally(() => {
    cleanup()
  })
