import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync } from 'node:fs'
import path from 'node:path'

// Copy only release inputs. Keep local environment files and generated output out.
export function copyAppWithoutEnv(dest) {
  mkdirSync(dest, { recursive: true })
  for (const entry of [
    'app', 'lib', 'public', 'vendor', 'scripts', 'supabase/migrations',
    'package.json', 'package-lock.json', 'tsconfig.json', 'next.config.ts', 'proxy.ts',
  ]) {
    cpSync(entry, path.join(dest, entry), { recursive: true })
  }
  const modules = path.resolve('node_modules')
  const target = path.join(dest, 'node_modules')
  if (process.platform === 'darwin') {
    try {
      execFileSync('cp', ['-Rc', modules, target])
      return
    } catch {
      if (existsSync(target)) throw Error('Incomplete dependency clone')
    }
  }
  cpSync(modules, target, { recursive: true })
}
