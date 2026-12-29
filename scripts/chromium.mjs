import { existsSync } from 'node:fs'
import { chromium } from 'playwright-core'

// Use the version matching the lockfile. Let Playwright select its headless
// shell when only that binary was installed (for example on Linux CI).
export function findChromium() {
  return process.env.CHROME_EXECUTABLE || (existsSync(chromium.executablePath()) ? chromium.executablePath() : undefined)
}
