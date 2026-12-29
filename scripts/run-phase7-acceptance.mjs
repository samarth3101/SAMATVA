import { once } from 'node:events'
import { execFileSync, spawn } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

// Isolated offline acceptance runner for SAMATVA Phase 7 (migrations 0001–0034).
// Hardened per independent review:
//   1. Builds & runs Next.js from a SEPARATE temp copy with NO .env.local copied!
//   2. Async child execution + detached process group so the 10-min watchdog ACTUALLY kills blocked children!
//   3. Populated upgrade test: 0001–0016 -> seed real order + draft -> apply 0017 through 0034 -> verify preservation & RLS.
//   4. Fresh 0001–0034 -> verify-phase7-db.mjs (populates provider_reservations, provider_attempt_events, provider_doc_jobs)
//      -> PG17 backup/restore verification run AGAINST THAT POPULATED PROVIDER LEDGER (NO reset before restore!).
//   5. Fresh 0001–0034 -> isolated build (no .env.local) -> strengthened 4-role browser/audio/quote suite.
//   6. Strictly refuses to touch development stack SAMATVA / port 54322.

const PROJECT_ID = 'SAMATVA_P7'
const PORTS = { api: 57321, db: 57322, studio: 57323, inbucket: 57324, shadow: 57320, analytics: 57327, pooler: 57329 }
const APP_PORT = 3531
const BASE_URL = `http://127.0.0.1:${APP_PORT}`
const WATCHDOG_MS = 10 * 60 * 1000
const REPO_ROOT = process.cwd()

const tmpWorkdir = path.join(os.tmpdir(), `samatva-p7-${process.pid}`)
const buildDir = path.join(os.tmpdir(), `samatva-p7-app-${process.pid}`)
let activeChild = null
let serverProc = null
let startedStack = false
let cleanedUp = false

function killGroup(proc, sig = 'SIGTERM') {
  if (!proc || !proc.pid) return
  try {
    process.kill(-proc.pid, sig)
  } catch {
    try { proc.kill(sig) } catch {}
  }
}

function cleanup() {
  if (cleanedUp) return
  cleanedUp = true
  if (activeChild) killGroup(activeChild, 'SIGKILL')
  if (serverProc) killGroup(serverProc, 'SIGTERM')
  if (startedStack) {
    try {
      execFileSync('npx', ['supabase', 'stop', '--workdir', tmpWorkdir, '--no-backup'], { stdio: 'ignore' })
    } catch {}
  }
  try { rmSync(tmpWorkdir, { recursive: true, force: true }) } catch {}
  try { rmSync(buildDir, { recursive: true, force: true }) } catch {}
}

const watchdog = setTimeout(() => {
  console.error('\nWATCHDOG TIMEOUT: Phase 7 runner exceeded 10 minutes — killing process group and cleaning up.')
  cleanup()
  process.exit(124)
}, WATCHDOG_MS)
watchdog.unref()

process.on('SIGINT', () => { cleanup(); process.exit(130) })
process.on('SIGTERM', () => { cleanup(); process.exit(143) })

function runAsync(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      stdio: opts.capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
      env: opts.env ?? process.env,
      cwd: opts.cwd ?? REPO_ROOT,
      detached: true,
    })
    activeChild = child
    let stdout = ''
    let stderr = ''
    if (opts.capture) {
      child.stdout?.on('data', (c) => { stdout += c })
      child.stderr?.on('data', (c) => { stderr += c })
    }
    child.on('error', (err) => {
      if (activeChild === child) activeChild = null
      reject(err)
    })
    child.on('exit', (code, signal) => {
      if (activeChild === child) activeChild = null
      if (code === 0) resolve(stdout.trim())
      else reject(new Error(`${cmd} ${args.join(' ')} exited with code=${code} signal=${signal}\n${stderr}`))
    })
  })
}

function sql(container, query) {
  return execFileSync(
    'docker',
    ['exec', '-i', container, 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-t', '-A'],
    { input: query, encoding: 'utf8' },
  ).trim()
}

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

function copyAppWithoutEnv(dest) {
  mkdirSync(dest, { recursive: true })
  const skip = new Set(['node_modules', '.next', '.git', '.env', '.env.local', '.env.development', '.env.production', 'docs'])
  for (const entry of readdirSync(REPO_ROOT)) {
    if (/\.(mp4|mov|webm|m4v)(?:\.|$)/i.test(entry) || skip.has(entry) || entry.startsWith('.env')) continue
    cpSync(path.join(REPO_ROOT, entry), path.join(dest, entry), { recursive: true })
  }
  // APFS clone node_modules (fast, isolated, avoids Turbopack symlink root error!)
  try {
    execFileSync('cp', ['-Rc', path.join(REPO_ROOT, 'node_modules'), path.join(dest, 'node_modules')])
  } catch {
    cpSync(path.join(REPO_ROOT, 'node_modules'), path.join(dest, 'node_modules'), { recursive: true })
  }
  // Verify NO .env.local exists inside isolated build copy!
  if (existsSync(path.join(dest, '.env.local'))) {
    throw new Error('SECURITY_CHECK_FAILED: .env.local must not exist inside isolated build copy.')
  }
}

async function main() {
  const envDb = process.env.SUPABASE_DB_URL || ''
  if (envDb.includes(':54322') || process.env.SAMATVA_ALLOW_DEV_DB === '1') {
    throw new Error('Refusing to run Phase 7 disposable runner against dev DB port 54322.')
  }
  const running = execFileSync('docker', ['ps', '--format', '{{.Names}}'], { encoding: 'utf8' })
  if (running.includes(`_${PROJECT_ID}`)) {
    throw new Error(`Disposable project ${PROJECT_ID} is already running. Stop it before retrying.`)
  }

  const migDest = path.join(tmpWorkdir, 'supabase/migrations')
  mkdirSync(migDest, { recursive: true })
  const allMigs = readdirSync('supabase/migrations').filter((f) => f.endsWith('.sql')).sort()
  const pre0017 = allMigs.filter(f => f < '0017_')
  const post0016 = allMigs.filter(f => f >= '0017_')
  for (const migration of ['0022_activity_sent_quotes', '0023_market_reads', '0024_capacity', '0025_discovery', '0026_operations', '0027_market_snapshots', '0028_seek_packs', '0029_evaluator_boundaries', '0030_session_policy_reads', '0031_sample_activity', '0032_sample_boundary', '0033_sample_basket', '0034_sample_delivery']) {
    if (!post0016.includes(migration + '.sql')) throw new Error('Missing migration ' + migration)
  }

  for (const f of pre0017) cpSync(path.join('supabase/migrations', f), path.join(migDest, f))
  cpSync('supabase/seed.sql', path.join(tmpWorkdir, 'supabase/seed.sql'))
  if (existsSync('supabase/templates')) {
    cpSync('supabase/templates', path.join(tmpWorkdir, 'supabase/templates'), { recursive: true })
  }

  let cfgJsonc = readFileSync('supabase/config.jsonc', 'utf8')
  cfgJsonc = cfgJsonc
    .replace(/"enable_anonymous_sign_ins"\s*:\s*false/, '"enable_anonymous_sign_ins": true')
    .replace(/"project_id"\s*:\s*"[^"]+"/, `"project_id": "${PROJECT_ID}"`)
    .replace(/"port"\s*:\s*54321/, `"port": ${PORTS.api}`)
    .replace(/"port"\s*:\s*54322/, `"port": ${PORTS.db}`)
    .replace(/"shadow_port"\s*:\s*54320/, `"shadow_port": ${PORTS.shadow}`)
    .replace(/"port"\s*:\s*54329/, `"port": ${PORTS.pooler}`)
    .replace(/"port"\s*:\s*54323/, `"port": ${PORTS.studio}`)
    .replace(/"port"\s*:\s*54324/, `"port": ${PORTS.inbucket}`)
    .replace(/"smtp_port"\s*:\s*54325/, '"smtp_port": 57325')
    .replace(/"pop3_port"\s*:\s*54326/, '"pop3_port": 57326')
    .replace(/"inspector_port"\s*:\s*8083/, '"inspector_port": 8383')
    .replace(/"port"\s*:\s*54327/, `"port": ${PORTS.analytics}`)
    .replace(/127\.0\.0\.1:3000/g, `127.0.0.1:${APP_PORT}`)
    .replace(/localhost:3000/g, `localhost:${APP_PORT}`)
  writeFileSync(path.join(tmpWorkdir, 'supabase/config.jsonc'), cfgJsonc, 'utf8')

  console.log(`Starting isolated ${PROJECT_ID} at 0001–0016 for populated upgrade verification...`)
  startedStack = true
  await runAsync('npx', ['supabase', 'start', '--workdir', tmpWorkdir, '--exclude', 'studio,edge-runtime,logflare,vector'], { capture: true })

  const statusRaw = await runAsync('npx', ['supabase', 'status', '--workdir', tmpWorkdir, '-o', 'json'], { capture: true })
  const cfg = JSON.parse(statusRaw)
  const apiUrl = cfg.API_URL || `http://127.0.0.1:${PORTS.api}`
  const dbUrl = cfg.DB_URL || `postgresql://postgres:postgres@127.0.0.1:${PORTS.db}/postgres`
  const anonKey = cfg.ANON_KEY || cfg.PUBLISHABLE_KEY
  const container = `supabase_db_${PROJECT_ID}`

  const safeEnv = {
    ...process.env,
    SAMATVA_DISABLE_SARVAM: '1',
    SAMATVA_EVALUATOR_PROJECT: '',
    SAMATVA_EVALUATOR_PREVIEW: '0',
    SAMATVA_PROVIDER_SERVER_SECRET: 'synthetic-phase7-test-server-proof-32ch',
    NEXT_PUBLIC_SUPABASE_URL: apiUrl,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: anonKey,
    NEXT_PUBLIC_SITE_URL: BASE_URL,
    SUPABASE_DB_URL: dbUrl,
    SAMATVA_BASE_URL: BASE_URL,
    SAMATVA_TEST_SUPABASE_URL: apiUrl,
    SAMATVA_TEST_DB_URL: dbUrl,
    SAMATVA_TEST_ANON_KEY: anonKey,
    SAMATVA_TEST_DB_CONTAINER: container,
    SAMATVA_DB_CONTAINER: container,
    MAILPIT_URL: `http://127.0.0.1:${PORTS.inbucket}`,
  }
  delete safeEnv.SARVAM_API_KEY

  // Populate real Phase 6 business records (draft + order + stock check) BEFORE applying 0017 & 0018!
  const buyerUid = sql(container, "select id from auth.users where email = 'buyer1@samatva.local'")
  sql(
    container,
    `insert into public.request_drafts (id, user_id, acting_mode, language, revision, draft_json)
     values (
       '99999999-0016-4016-8016-000000000001',
       '${buyerUid}',
       'personal',
       'mr-IN',
       2,
       '{"id":"99999999-0016-4016-8016-000000000001","revision":2,"scope":{"workspaceId":null,"actingAs":"personal"},"language":"mr-IN","source":"typed","originalText":"30 notebooks","intent":"commerce_request","lines":[],"exclusions":[],"sharedDate":null,"sharedLocation":null,"questions":[],"nextActions":[],"changes":[],"quoteDraft":null}'::jsonb
     );
     insert into public.orders (
       buyer_user_id, shop_org_id, fulfilment_mode, status, subtotal_paise, fee_paise, total_paise, buyer_note
     )
     values (
       '${buyerUid}', '10000000-0000-4000-a000-000000000001', 'pickup', 'Requested', 11000, 0, 11000, 'pre-upgrade-0016-order'
     );`,
  )

  const preStockSku0 = sql(container, "select on_hand from public.stock_balances where shop_org_id = '10000000-0000-4000-a000-000000000001' and sku = 0")
  safeEnv.EXPECTED_PRE_STOCK_SKU0 = preStockSku0

  console.log('\n=== Step 1: Applying forward migrations 0017 through 0034 onto populated 0016 database ===')
  for (const f of post0016) cpSync(path.join('supabase/migrations', f), path.join(migDest, f))
  await runAsync('npx', ['supabase', 'migration', 'up', '--local', '--workdir', tmpWorkdir])
  await runAsync('node', ['scripts/verify-phase7-db.mjs', '--upgrade-check'], { env: safeEnv })

  console.log('\n=== Step 2: Fresh replay 0001–0034 + Phase 7 DB/metering/doc-job-locking suite ===')
  await runAsync('npx', ['supabase', 'db', 'reset', '--workdir', tmpWorkdir])
  await runAsync('node', ['scripts/verify-phase7-db.mjs'], { env: safeEnv })

  console.log('\n=== Step 3: PG17 backup & restore of NONEMPTY provider ledger (NO reset before restore!) ===')
  sql(container, readFileSync('scripts/market-restore-fixture.sql', 'utf8'))
  await runAsync('node', ['scripts/verify-restore.mjs'], { env: safeEnv })

  await runAsync('node', ['scripts/verify-sample-db.mjs'], { env: safeEnv })

  console.log('\n=== Step 4: Isolated production build (NO .env.local!) + 4-role Phase 7 browser suite ===')
  await runAsync('npx', ['supabase', 'db', 'reset', '--workdir', tmpWorkdir])
  console.log(sql(container, readFileSync('scripts/measure-activity-quotes.sql', 'utf8')))
  console.log(sql(container, readFileSync('scripts/check-market.sql', 'utf8')))
  copyAppWithoutEnv(buildDir)
  await runAsync('./node_modules/.bin/next', ['build'], { env: safeEnv, cwd: buildDir })

  await runAsync('node', ['scripts/check-customer-build.mjs', buildDir], { env: safeEnv })
  // Exercise both sign-in policies against the same isolated app build.
  const startServer = async (env) => {
    serverProc = spawn('./node_modules/.bin/next', ['start', '-H', '127.0.0.1', '-p', String(APP_PORT)], {
      stdio: 'inherit', env, cwd: buildDir, detached: true,
    })
    await waitForServer(BASE_URL)
  }
  const guestEnv = { ...safeEnv, SAMATVA_EVALUATOR_PROJECT: 'acceptance' }
  await startServer(guestEnv)
  await runAsync('node', ['scripts/verify-evaluator.mjs', BASE_URL], { env: guestEnv })
  const stopped = once(serverProc, 'exit')
  killGroup(serverProc)
  await stopped
  await startServer(safeEnv)
  await runAsync('node', ['scripts/verify-bookings.mjs'], { env: safeEnv })
  await runAsync('node', ['scripts/verify-ui-handoff.mjs'], { env: safeEnv })
  await runAsync('node', ['scripts/verify-phase8-browser.mjs'], { env: safeEnv })
  await runAsync('node', ['scripts/verify-phase8-business.mjs'], { env: safeEnv })
  await runAsync('node', ['scripts/verify-phase7-mic-lifecycle.mjs'], { env: safeEnv })
  await runAsync('node', ['scripts/verify-phase7-browser.mjs'], { env: safeEnv })

  await runAsync('node', ['scripts/world-lab.mjs', '--test'], { env: safeEnv })
  console.log('\nALL Phase 7, 8, World and marketplace acceptance suites PASSED cleanly (build copy had NO .env.local)!')
}

main()
  .catch((err) => {
    console.error('\nPhase 7 acceptance runner FAILED:', err)
    process.exitCode = 1
  })
  .finally(() => {
    clearTimeout(watchdog)
    cleanup()
    try {
      const leftovers = execFileSync('docker', ['ps', '--format', '{{.Names}}'], { encoding: 'utf8' })
      if (leftovers.includes(`_${PROJECT_ID}`)) {
        console.warn(`WARNING: Leftover containers for ${PROJECT_ID} detected!`)
      } else {
        console.log(`Cleanup confirmed: zero containers remaining for ${PROJECT_ID}.`)
      }
    } catch {}
  })
