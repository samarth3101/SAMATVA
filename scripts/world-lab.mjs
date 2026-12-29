// Only this disposable, loopback-only app mounts the engineering UI and its API.
// The customer build leaves _world as private folders, regardless of its runtime environment.
import { spawn, execFileSync } from 'node:child_process'
import { constants, cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { once } from 'node:events'

const test = process.argv.includes('--test')
const port = test ? '3548' : '3547'
const base = 'http://127.0.0.1:' + port
const cwd = mkdtempSync(join(tmpdir(), 'samatva-world-'))
const env = {
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  TMPDIR: tmpdir(),
  SAMATVA_DISABLE_SARVAM: '1',
  NEXT_TELEMETRY_DISABLED: '1',
  SAMATVA_BASE_URL: base,
  CHROME_EXECUTABLE: process.env.CHROME_EXECUTABLE,
}
let child
const cleanup = () => rmSync(cwd, { recursive: true, force: true })
const stop = () => child?.kill('SIGTERM')
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, stop)
try {
  for (const file of [
    'app/_world',
    'app/api/_world',
    'app/components/design-primitives.tsx',
    'app/tokens.css',
    'app/style.css',
    'app/design-system.css',
    'public/brand',
    'public/design/pune.png',
    'lib',
    'package.json',
    'tsconfig.json',
    'next.config.ts',
  ]) {
    cpSync(file, join(cwd, file.replace('/_world', '/world')), { recursive: true })
  }
  writeFileSync(
    join(cwd, 'app/layout.tsx'),
    `
    import '@fontsource/dm-sans/latin-400.css'
    import '@fontsource/dm-sans/latin-600.css'
    import '@fontsource/dm-sans/latin-700.css'
    import '@fontsource/fraunces/latin-300.css'
    import './tokens.css'
    import './style.css'
    import './design-system.css'
    export default function Layout({children}: {children: React.ReactNode}) {
      return <html lang="en"><body>{children}</body></html>
    }
  `,
  )
  cpSync('node_modules', join(cwd, 'node_modules'), {
    recursive: true,
    mode: constants.COPYFILE_FICLONE,
    verbatimSymlinks: true,
  })
  const next = join(cwd, 'node_modules/next/dist/bin/next')
  execFileSync(process.execPath, [next, 'build'], { cwd, env, stdio: 'inherit' })
  child = spawn(process.execPath, [next, 'start', '-p', port, '-H', '127.0.0.1'], {
    cwd,
    env,
    stdio: 'inherit',
  })
  const exited = once(child, 'exit')
  for (let i = 0; i < 80; i++) {
    await sleep(200)
    if (child.exitCode !== null || child.signalCode) throw Error('World could not start')
    if ((await fetch(base + '/world').catch(() => null))?.ok) break
    if (i === 79) throw Error('World did not become ready')
  }
  console.log('Engineering only · ' + base + '/world#sam')
  if (test) {
    for (const file of ['verify-world.mjs', 'verify-world-sam.mjs']) {
      execFileSync(process.execPath, ['scripts/' + file], { env, stdio: 'inherit' })
    }
  } else {
    const [code] = await exited
    if (code) process.exitCode = code
  }
} finally {
  if (child && child.exitCode === null && !child.signalCode) {
    stop()
    await once(child, 'exit')
  }
  cleanup()
}
