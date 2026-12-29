import test from 'node:test'
import assert from 'node:assert/strict'
import { getSiteUrl } from '../lib/config.ts'

test('auth uses only a trusted preview hostname when no explicit site is configured', () => {
  const saved = { ...process.env }
  try {
    delete process.env.NEXT_PUBLIC_SITE_URL
    process.env.VERCEL_ENV = 'preview'
    process.env.VERCEL_URL = 'samatva-test.vercel.app'
    assert.equal(getSiteUrl(), 'https://samatva-test.vercel.app')
    process.env.NEXT_PUBLIC_SITE_URL = 'https://example.org/login'
    assert.equal(getSiteUrl(), 'https://example.org')
    delete process.env.NEXT_PUBLIC_SITE_URL
    process.env.VERCEL_URL = 'samatva-test.vercel.app.evil.example'
    assert.equal(getSiteUrl(), 'http://127.0.0.1:3000')
    process.env.VERCEL_ENV = 'production'
    process.env.VERCEL_URL = 'samatva-test.vercel.app'
    assert.equal(getSiteUrl(), 'http://127.0.0.1:3000')
  } finally {
    for (const name of ['NEXT_PUBLIC_SITE_URL', 'VERCEL_URL', 'VERCEL_ENV']) {
      if (saved[name] === undefined) delete process.env[name]
      else process.env[name] = saved[name]
    }
  }
})
