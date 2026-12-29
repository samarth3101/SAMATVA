// Disposable local-only stack. Never link a remote project or read .env.local.
import { promisify } from 'node:util'
import { execFile, execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
export const api = 'http://127.0.0.1:58321'
const container = 'supabase_db_SAMATVA_P10'
export function sql(query) {
  return execFileSync(
    'docker',
    ['exec', '-i', container, 'psql', '-X', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-At'],
    { input: query, encoding: 'utf8' },
  ).trim()
}
// Keep Docker startup and the worker query off the request timing loop.
const run = promisify(execFile)
export async function sampleSql(query) {
  const { stdout } = await run('docker', [
    'exec', container, 'psql', '-X', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-Atc', query,
  ], { timeout: 30000 })
  return stdout.trim()
}

// Never overlap worker ticks. Drain any outstanding sample and propagate
// monitoring failures before checking results or removing the stack.
export function monitorEvery(ms, sample) {
  let pending
  let failure
  const timer = setInterval(() => {
    if (pending || failure) return
    pending = sample().catch(error => { failure = error }).finally(() => { pending = undefined })
  }, ms)
  return async () => {
    clearInterval(timer)
    await pending
    if (failure) throw failure
  }
}

export function lab(dir, command) {
  const run = (...args) =>
    execFileSync('./node_modules/.bin/supabase', [...args, '--workdir', dir], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'inherit'],
    })
  if (command === 'start') {
    if (
      execFileSync('docker', ['ps', '-a', '--format', '{{.Names}}'], { encoding: 'utf8' }).includes(container)
    )
      throw Error('Existing test stack, stop it first')
    if (existsSync(join(dir, 'supabase'))) throw Error('Use a new temporary directory')
    mkdirSync(join(dir, 'supabase'), { recursive: true })
    for (const name of ['migrations', 'templates', 'seed.sql'])
      if (existsSync('supabase/' + name))
        cpSync('supabase/' + name, join(dir, 'supabase', name), { recursive: true })
    writeFileSync(
      join(dir, 'supabase/config.jsonc'),
      readFileSync('supabase/config.jsonc', 'utf8')
        .replace('"SAMATVA"', '"SAMATVA_P10"')
        .replaceAll('5432', '5832')
        .replaceAll('8083', '8583'),
    )
    try {
      run(
        'start',
        '--exclude',
        'studio,edge-runtime,logflare,vector,postgres-meta,storage-api,imgproxy,realtime,mailpit',
      )
      return lab(dir, 'status')
    } catch (error) {
      lab(dir, 'stop')
      throw error
    }
  }
  if (!readFileSync(join(dir, 'supabase/config.jsonc'), 'utf8').includes('"SAMATVA_P10"'))
    throw Error('Invalid test directory')
  if (command === 'stop') return run('stop', '--no-backup')
  const cfg = JSON.parse(run('status', '-o', 'json'))
  if (cfg.API_URL !== api || !cfg.DB_URL.includes('127.0.0.1:58322/')) throw Error('Wrong local stack')
  return cfg.ANON_KEY || cfg.PUBLISHABLE_KEY
}
