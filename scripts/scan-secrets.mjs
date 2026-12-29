import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

// Scans repository source files (excluding .env.local, node_modules, .next, .git)
// for accidental credential patterns, service_role leakage into client code, or live API keys.
const files = execFileSync(
  'find',
  [
    '.',
    '-type', 'f',
    '-not', '-path', './.git/*',
    '-not', '-path', './node_modules/*',
    '-not', '-path', './.next/*',
    '-not', '-path', './.env.local',
    '-not', '-path', './package-lock.json',
    '-not', '-name', '*.png',
    '-not', '-name', '*.mp4',
    '-not', '-name', '*.mp4.sb-*',
    '-not', '-name', '*.svg',
    '-not', '-name', '*.ico',
    '-not', '-name', '*.tsbuildinfo',
  ],
  { encoding: 'utf8' },
)
  .split('\n')
  .filter(Boolean)

const patterns = [
  { name: 'Sarvam API key header/literal', regex: /api-subscription-key['"]?\s*[:=]\s*['"][A-Za-z0-9_-]{12,}/i },
  { name: 'Hardcoded JWT', regex: /eyJ[A-Za-z0-9_-]{20,}\.eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}/ },
  { name: 'Private key block', regex: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { name: 'AWS access key', regex: /AKIA[0-9A-Z]{16}/ },
]

const findings = []
for (const file of files) {
  if (file.endsWith('scan-secrets.mjs')) continue
  let content = ''
  try {
    content = readFileSync(file, 'utf8')
  } catch {
    continue
  }
  for (const p of patterns) {
    if (p.regex.test(content)) {
      findings.push({ file, check: p.name })
    }
  }
  // Ensure service_role key is NEVER referenced in app/ or lib/ client/request paths
  if ((file.startsWith('./app/') || file.startsWith('./lib/')) && /SERVICE_ROLE_KEY|service_role/i.test(content)) {
    findings.push({ file, check: 'service_role referenced in app/ or lib/' })
  }
}

if (findings.length) {
  console.error('SECRET SCAN FINDINGS:', findings)
  process.exit(1)
}
console.log(`PASS · Scanned ${files.length} files: 0 secret patterns, 0 service_role references in app/ or lib/.`)
