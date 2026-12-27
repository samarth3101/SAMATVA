import test from 'node:test'
import assert from 'node:assert/strict'
import { trialFor } from '../lib/provider-scope.ts'
import { runLanguageTrial } from '../lib/language-trial.ts'
import { evaluatorGuestsEnabled } from '../lib/evaluator-preview.ts'
import type { ReservationStore } from '../lib/provider-executor.ts'

const user = { id: '00000000-0000-4000-8000-000000000001' }
const shop = '00000000-0000-4000-8000-000000000002'
const project = 'abcdefghijklmnopqrst'
const binding = { user: user.id, shop, project, expires: '2099-01-01T00:00:00.000Z' }
const env = {
  VERCEL_ENV: 'production', SAMATVA_DISABLE_SARVAM: '0',
  SARVAM_API_KEY: 'test', SAMATVA_TRIAL_ACTIVATED: '1', SARVAM_TRIAL_MANIFEST_ID: 'phase7-v1',
  SAMATVA_PROVIDER_SERVER_SECRET: 'x'.repeat(32), SAMATVA_TRIAL_SCOPE: JSON.stringify(binding),
  NEXT_PUBLIC_SUPABASE_URL: 'https://' + project + '.supabase.co', SAMATVA_EVALUATOR_PROJECT: project,
}

test('live trial isolates the single operator and preserves public demo access', () => {
  const saved = { ...process.env }
  try {
    Object.assign(process.env, env)
    delete process.env.SAMATVA_EVALUATOR_PREVIEW
    assert.equal(evaluatorGuestsEnabled(), true)
    assert.equal(trialFor({ ...user, is_anonymous: true }), null)
    assert.equal(trialFor({ id: shop }), null)
    const slot = trialFor(user)!
    const slots = (['A', 'B1', 'B2', 'C1', 'C2', 'D1', 'D2'] as const).map(slot)
    assert.equal(slots.reduce((sum,s) => sum + s.reserveMicroInr, 0), 5000000)
    for (const s of slots) {
      assert.equal(s.allowedUserId, user.id)
      assert.equal(s.allowedWorkspaceOrgId, s.stage === 'document_extract' ? shop : null)
      assert.equal(s.maxAttempts, 1)
    }
    for (const key of Object.keys(env).filter(k => k !== 'SAMATVA_EVALUATOR_PROJECT')) {
      delete process.env[key]
      assert.equal(trialFor(user), null, key)
      Object.assign(process.env, env)
    }
    process.env.SAMATVA_TRIAL_SCOPE = JSON.stringify({ ...binding, expires: '2000-01-01T00:00:00.000Z' })
    assert.equal(trialFor(user), null)
    assert.equal(evaluatorGuestsEnabled(), true)
    Object.assign(process.env, env, { SAMATVA_DISABLE_SARVAM: '1' })
    assert.equal(trialFor(user), null)
  } finally {
    process.env = saved
  }
})

test('language calls meter before dispatch, reject changed amounts and never retry', async () => {
  const saved = { ...process.env }
  try {
    Object.assign(process.env, env)
    const events: string[] = []
    const store: ReservationStore = {
      async reserve(p) {
        events.push('reserve:' + p.stage)
        return { reservationId: 'fixture', reused: false, dispatchPermitted: true, status: 'reserved',
          resultLabel: 'unavailable', safeResultJson: null, reservedMicroInr: 500000, estimatedMicroInr: 200000 }
      },
      async markDispatchStarted() { events.push('dispatch') },
      async finalize(p) { events.push(p.status) },
    }
    const input = { mode: 'translate', text: 'Total ₹300', sourceLang: 'en-IN', targetLang: 'mr-IN' } as const
    const slot = trialFor(user)!
    const deps = { userId: user.id, workspaceOrgId: null, actingMode: 'personal', store, manifest: slot('D1'),
      transport: async () => { events.push('http'); return Response.json({ translated_text: 'एकूण ₹३०' }) } }
    assert.equal((await runLanguageTrial({ ...input, text: 'x'.repeat(101) }, deps)).status, 400)
    assert.equal((await runLanguageTrial(input, { ...deps, userId: shop })).status, 503)
    assert.deepEqual(events, [])
    assert.equal((await runLanguageTrial(input, deps)).status, 503)
    assert.deepEqual(events.slice(0,3), ['reserve:translate', 'dispatch', 'http'])
    assert.equal(events.filter(x => x === 'http').length, 1)
    const reply = await runLanguageTrial({ mode: 'transliterate', query: 'pune', language: 'mr-IN', targetScript: 'Devanagari' }, {
      ...deps, manifest: slot('D2'), transport: async r => {
        assert.equal(r.url, 'https://api.sarvam.ai/transliterate')
        return Response.json({ transliterated_text: 'पुणे' })
      },
    })
    assert.equal((await reply.json()).transliteratedText, 'पुणे')
    assert.equal(events.at(-1), 'succeeded')
  } finally {
    process.env = saved
  }
})
