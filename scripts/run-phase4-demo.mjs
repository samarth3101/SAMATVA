#!/usr/bin/env node
/**
 * Repeatable isolated Phase 4 demonstration runner (Finding 7).
 * - Creates a fresh disposable local Supabase project (`SAMATVA_DEMO`, ports 55321-55324).
 * - Applies migrations through the current version + supabase/seed.sql (explicit Asia/Kolkata slot dates).
 * - Verifies clean starting preconditions (asha_oil=0:0:0, ST-118=0, open IST slots).
 * - Builds and serves the app temporarily on http://127.0.0.1:3526 with SAMATVA_DISABLE_SARVAM=1.
 * - Runs scripts/verify-phase4-demo.mjs (or holds open when `--hold` is passed).
 * - ALWAYS stops the temporary preview server and removes SAMATVA_DEMO on exit / SIGINT / SIGTERM.
 *
 * NEVER touches the development database (`SAMATVA` on 54322) or `.env.local`.
 */
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { copyAppWithoutEnv } from './isolated-build.mjs'
import os from 'node:os'
import path from 'node:path'

const HOLD = process.argv.includes('--hold')
const PORT = Number(process.env.SAMATVA_DEMO_PORT || '3526')
const BASE_URL = `http://127.0.0.1:${PORT}`
const ROOT = process.cwd()
const WORKDIR = path.join(os.tmpdir(), `samatva-demo-${Date.now()}`)

let serverProc = null
let supabaseStarted = false
let cleanedUp = false

function cleanup() {
  if (cleanedUp) return
  cleanedUp = true
  if (serverProc && !serverProc.killed) {
    try {
      serverProc.kill('SIGTERM')
    } catch {
      // ignore
    }
  }
  if (supabaseStarted) {
    try {
      execFileSync('npx', ['supabase', 'stop', '--workdir', WORKDIR, '--no-backup'], {
        stdio: 'inherit',
      })
    } catch {
      // best effort cleanup
    }
  }
  try {
    rmSync(WORKDIR, { recursive: true, force: true })
  } catch {
    // best effort
  }
}

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    cleanup()
    process.exit(130)
  })
}

function psql(dbUrl, sql) {
  return execFileSync('psql', [dbUrl, '-t', '-A', '-v', 'ON_ERROR_STOP=1', '-c', sql], {
    encoding: 'utf8',
  }).trim()
}

async function waitForServer(url, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${url}/login`, { redirect: 'manual' })
      if (res.status >= 200 && res.status < 500) return
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 400))
  }
  throw new Error(`Temporary server did not become ready at ${url}`)
}

function assertDemoSlotsFree() {
  try {
    const running = execFileSync(
      'docker',
      ['ps', '--filter', 'name=SAMATVA_DEMO', '--format', '{{.Names}}'],
      { encoding: 'utf8' },
    ).trim()
    if (running) {
      throw new Error(
        `Refusing to start: disposable demo container already running (${running.split('\n').join(', ')}). Stop it before starting a new demo.`,
      )
    }
  } catch (e) {
    if (e instanceof Error && e.message.startsWith('Refusing to start')) throw e
  }
  const checkPorts = [PORT, 55321, 55322, 55324]
  for (const p of checkPorts) {
    try {
      const hit = execFileSync('lsof', ['-i', `:${p}`, '-t'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim()
      if (hit) {
        throw new Error(`Refusing to start: port ${p} is already in use by PID ${hit.split('\n')[0]}.`)
      }
    } catch (e) {
      if (e instanceof Error && e.message.startsWith('Refusing to start')) throw e
    }
  }
}

async function main() {
  assertDemoSlotsFree()
  mkdirSync(path.join(WORKDIR, 'supabase'), { recursive: true })
  cpSync(path.join(ROOT, 'supabase', 'migrations'), path.join(WORKDIR, 'supabase', 'migrations'), { recursive: true })
  cpSync(path.join(ROOT, 'supabase', 'seed.sql'), path.join(WORKDIR, 'supabase', 'seed.sql'))
  const tplDir = path.join(ROOT, 'supabase', 'templates')
  if (existsSync(tplDir)) {
    cpSync(tplDir, path.join(WORKDIR, 'supabase', 'templates'), { recursive: true })
  }

  // Port-isolated config.jsonc for SAMATVA_DEMO (never collides with dev SAMATVA on 54321-54324)
  let cfgJsonc = readFileSync(path.join(ROOT, 'supabase', 'config.jsonc'), 'utf8')
  cfgJsonc = cfgJsonc
    .replace(/"project_id"\s*:\s*"[^"]+"/, '"project_id": "SAMATVA_DEMO"')
    .replace(/"port"\s*:\s*54321/, '"port": 55321')
    .replace(/"port"\s*:\s*54322/, '"port": 55322')
    .replace(/"shadow_port"\s*:\s*54320/, '"shadow_port": 55320')
    .replace(/"port"\s*:\s*54329/, '"port": 55329')
    .replace(/"port"\s*:\s*54323/, '"port": 55323')
    .replace(/"port"\s*:\s*54324/, '"port": 55324')
    .replace(/"smtp_port"\s*:\s*54325/, '"smtp_port": 55325')
    .replace(/"pop3_port"\s*:\s*54326/, '"pop3_port": 55326')
    .replace(/"inspector_port"\s*:\s*8083/, '"inspector_port": 8183')
    .replace(/"port"\s*:\s*54327/, '"port": 55327')
    .replace(/127\.0\.0\.1:3000/g, `127.0.0.1:${PORT}`)
    .replace(/localhost:3000/g, `localhost:${PORT}`)
  writeFileSync(path.join(WORKDIR, 'supabase', 'config.jsonc'), cfgJsonc)

  console.log(`Starting isolated SAMATVA_DEMO Supabase stack in ${WORKDIR}...`)
  supabaseStarted = true
  // Capture stdout so local keys/connection URLs are not printed into shared logs.
  execFileSync('npx', ['supabase', 'start', '--workdir', WORKDIR, '--exclude', 'studio,edge-runtime,logflare,vector,postgres-meta,imgproxy'], {
    stdio: ['ignore', 'pipe', 'inherit'],
  })

  const statusRaw = execFileSync('npx', ['supabase', 'status', '--workdir', WORKDIR, '-o', 'json'], {
    encoding: 'utf8',
  })
  const st = JSON.parse(statusRaw)
  const supabaseUrl = st.API_URL
  const anonKey = st.ANON_KEY || st.PUBLISHABLE_KEY
  const dbUrl = st.DB_URL
  assert.ok(supabaseUrl && anonKey && dbUrl, 'Missing disposable Supabase credentials')

  assert.equal(supabaseUrl, 'http://127.0.0.1:55321')
  assert.equal(new URL(dbUrl).host, '127.0.0.1:55322')
  // Verify required starting preconditions before launching walkthrough!
  const oil = psql(
    dbUrl,
    `SELECT on_hand || ':' || reserved || ':' || held FROM public.stock_balances
     WHERE shop_org_id = '10000000-0000-4000-a000-000000000001' AND sku = 7;`,
  )
  const st118 = psql(
    dbUrl,
    `SELECT count(*) FROM public.supplier_invoices
     WHERE shop_org_id = '10000000-0000-4000-a000-000000000001' AND invoice_key = 'st118';`,
  )
  const openSlots = psql(
    dbUrl,
    `SELECT count(*) FROM public.delivery_slots
     WHERE is_open = true AND slot_date >= private.business_date();`,
  )
  assert.equal(oil, '0:0:0', `Demo precondition failed: Asha Sunflower oil must start 0:0:0, got ${oil}`)
  assert.equal(st118, '0', `Demo precondition failed: ST-118 must be unused (0), got ${st118}`)
  assert.ok(Number(openSlots) >= 3, `Demo precondition failed: expected >= 3 open IST slots, got ${openSlots}`)
  console.log(`Preconditions OK · asha_oil=${oil} · ST-118=${st118} · open_ist_slots=${openSlots}`)

  const env = {
    HOME: process.env.HOME,
    PATH: process.env.PATH,
    TMPDIR: os.tmpdir(),
    CHROME_EXECUTABLE: process.env.CHROME_EXECUTABLE,
    NEXT_TELEMETRY_DISABLED: '1',
    SAMATVA_EVALUATOR_PREVIEW: '0',
    SAMATVA_DISABLE_SARVAM: '1',
    SAMATVA_SUPABASE_WORKDIR: WORKDIR,
    NEXT_PUBLIC_SUPABASE_URL: supabaseUrl,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: anonKey,
    NEXT_PUBLIC_SITE_URL: BASE_URL,
    SUPABASE_DB_URL: dbUrl,
    SAMATVA_BASE_URL: BASE_URL,
    MAILPIT_URL: st.MAILPIT_URL || st.INBUCKET_URL || 'http://127.0.0.1:55324',
  }

  console.log(`Building app for ${BASE_URL} (SAMATVA_DISABLE_SARVAM=1)...`)
  const cwd = path.join(WORKDIR, 'app-build')
  copyAppWithoutEnv(cwd)
  execFileSync('./node_modules/.bin/next', ['build'], { env, cwd, stdio: 'inherit' })

  serverProc = spawn(
    './node_modules/.bin/next',
    ['start', '-H', '127.0.0.1', '-p', String(PORT)],
    { env, cwd, stdio: 'inherit' },
  )
  await waitForServer(BASE_URL)
  console.log(`Temporary demo server listening at ${BASE_URL}`)

  if (HOLD) {
    console.log('\nDemo environment READY. Press Ctrl+C to stop server and remove SAMATVA_DEMO.')
    await new Promise(() => {})
  } else {
    execFileSync(process.execPath, ['scripts/verify-phase4-demo.mjs'], { env, cwd, stdio: 'inherit' })
  }
}

main()
  .catch((err) => {
    console.error('RUN PHASE 4 DEMO FAILED:', err)
    process.exitCode = 1
  })
  .finally(() => {
    cleanup()
  })
