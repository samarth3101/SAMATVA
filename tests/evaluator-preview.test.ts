import test from 'node:test'
import assert from 'node:assert/strict'
import { evaluatorGuestsEnabled, evaluatorPreviewEnabled } from '../lib/evaluator-preview.ts'

test('one-click sign-in requires an offline, explicitly enabled disposable tour', () => {
  const tour = {
    SAMATVA_EVALUATOR_PREVIEW: '1',
    SAMATVA_DISABLE_SARVAM: '1',
    NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:60321',
    SAMATVA_SEED_PASSWORD: 'fixture-only',
  }
  const previous = { ...process.env }
  try {
    Object.assign(process.env, tour)
    assert.equal(evaluatorPreviewEnabled(), true)
    for (const key of Object.keys(tour)) {
      delete process.env[key]
      assert.equal(evaluatorPreviewEnabled(), false, key)
      Object.assign(process.env, tour)
    }
    for (const url of ['http://127.0.0.1:54321', 'https://example.invalid']) {
      process.env.NEXT_PUBLIC_SUPABASE_URL = url
      assert.equal(evaluatorPreviewEnabled(), false)
    }
  } finally {
    for (const key of Object.keys(tour)) {
      if (previous[key] === undefined) delete process.env[key]
      else process.env[key] = previous[key]
    }
  }
})

test('guest entry is pinned to one isolated project with live calls disabled', () => {
  const previous = { ...process.env }
  const project = 'abcdefghijklmnopqrst'
  try {
    delete process.env.SAMATVA_EVALUATOR_PREVIEW
    process.env.SAMATVA_DISABLE_SARVAM = '1'
    process.env.NEXT_PUBLIC_SUPABASE_URL = `https://${project}.supabase.co`
    delete process.env.SAMATVA_EVALUATOR_PROJECT
    assert.equal(evaluatorGuestsEnabled(), false)
    process.env.SAMATVA_EVALUATOR_PROJECT = project
    assert.equal(evaluatorGuestsEnabled(), true)
    assert.equal(evaluatorPreviewEnabled(), false)
    process.env.SAMATVA_DISABLE_SARVAM = '0'
    assert.equal(evaluatorGuestsEnabled(), false)
    process.env.SAMATVA_DISABLE_SARVAM = '1'
    for (const url of ['http://127.0.0.1:54321', 'https://other.supabase.co', `https://${project}.supabase.co.example.org`]) {
      process.env.NEXT_PUBLIC_SUPABASE_URL = url
      assert.equal(evaluatorGuestsEnabled(), false)
    }
  } finally {
    process.env = previous
  }
})
