import { execFileSync, spawnSync } from 'node:child_process'

const statusArgs = ['supabase', 'status', '-o', 'json']
if (process.env.SAMATVA_SUPABASE_WORKDIR) {
  statusArgs.push('--workdir', process.env.SAMATVA_SUPABASE_WORKDIR)
}
const raw = execFileSync('npx', statusArgs, { encoding: 'utf8' })
const cfg = JSON.parse(raw)
const url = cfg.API_URL || 'http://127.0.0.1:54321'
const anonKey = cfg.ANON_KEY || cfg.PUBLISHABLE_KEY
if (!anonKey) {
  console.error('Local Supabase anon key unavailable. Run `npx supabase start` first.')
  process.exit(1)
}

const result = spawnSync('./node_modules/.bin/next', ['build'], {
  stdio: 'inherit',
  env: {
    ...process.env,
    SAMATVA_DISABLE_SARVAM: '1',
    NEXT_PUBLIC_SUPABASE_URL: url,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: anonKey,
    NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL || 'http://127.0.0.1:3000',
  },
})

process.exit(result.status ?? 1)
