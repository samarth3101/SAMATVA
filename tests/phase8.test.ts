import test from 'node:test'
import assert from 'node:assert/strict'
import { fromPrint, localCheck, checks, type Check } from '../lib/assist.ts'
import { assistManifest, parseDecision, runAssist } from '../lib/assist-server.ts'
import { trialFor } from '../lib/provider-scope.ts'
import type { ReservationStore } from '../lib/provider-executor.ts'
import type { WorkspaceDTO } from '../lib/types.ts'

const user = { id: '00000000-0000-4000-8000-000000000001' }
const shop = '00000000-0000-4000-8000-000000000002'
const project = 'abcdefghijklmnopqrst'
const workspace: WorkspaceDTO = {
  organization_id: shop,
  kind: 'shop',
  role: 'owner',
  slug: 'local',
  name: 'Shop',
  locality: 'Pune',
}
const photo = { kind: 'product', workspace: null } as const
const listing = { kind: 'listing', workspace: shop } as const
const scope = { user: user.id, shop, project, expires: '2099-01-01T00:00:00.000Z' }
test.beforeEach(() => {
  process.env = {
    ...process.env,
    VERCEL_ENV: 'production',
    SAMATVA_DISABLE_SARVAM: '0',
    SAMATVA_TRIAL_ACTIVATED: '1',
    SARVAM_TRIAL_MANIFEST_ID: 'phase8-v1',
    SARVAM_API_KEY: 'test',
    SAMATVA_PROVIDER_SERVER_SECRET: 'x'.repeat(32),
    SAMATVA_TRIAL_SCOPE: JSON.stringify(scope),
    NEXT_PUBLIC_SUPABASE_URL: 'https://' + project + '.supabase.co',
  }
})

test('phase 8 is isolated by account, workspace, role, expiry and kill switch', () => {
  assert.equal(trialFor(user), null)
  assert.equal(assistManifest(photo, user, [])?.slotCode, 'V1')
  assert.equal(assistManifest(listing, user, [workspace])?.slotCode, 'V2')
  assert.equal(assistManifest({ kind: 'check', workspace: null }, user, [])?.slotCode, 'P1')
  assert.equal(
    assistManifest({ kind: 'check', workspace: shop }, user, [{ ...workspace, kind: 'supplier' }])?.slotCode,
    'P2',
  )
  assert.equal(assistManifest(photo, { id: shop }, []), null)
  assert.equal(assistManifest(photo, { ...user, is_anonymous: true }, []), null)
  assert.equal(assistManifest(listing, user, []), null)
  assert.equal(assistManifest(listing, user, [{ ...workspace, role: 'staff' }]), null)
  assert.equal(assistManifest({ ...listing, workspace: null }, user, [workspace]), null)
  assert.equal(assistManifest({ ...photo, workspace: shop }, user, [workspace]), null)
  for (const [key, value] of Object.entries({
    SAMATVA_DISABLE_SARVAM: '1',
    VERCEL_ENV: 'preview',
    SARVAM_TRIAL_MANIFEST_ID: 'phase7-v1',
    SAMATVA_TRIAL_SCOPE: JSON.stringify({ ...scope, expires: '2000-01-01T00:00:00.000Z' }),
    SAMATVA_PROVIDER_SERVER_SECRET: '',
    NEXT_PUBLIC_SUPABASE_URL: 'http://localhost',
  })) {
    const old = process.env[key]
    process.env[key] = value
    assert.equal(assistManifest(photo, user, []), null, key)
    process.env[key] = old
  }
})

test('OCR keeps the list editable and separates units without inferring prices', () => {
  assert.equal(fromPrint('3 notebooks\nदूध १ लिटर\nनमक नहीं', 'list').text, '3 notebooks, दूध १ लिटर, नमक नहीं')
  assert.deepEqual(fromPrint('MRP ₹95\nOil 500 ml', 'listing'), {
    text: 'Oil',
    unit: '500 ml',
    category: '',
    aliases: [],
  })
  assert.equal(fromPrint('तांदूळ ५ किलो', 'product').unit, '५ किलो')
  assert.equal(fromPrint('Oil\n2', 'list').text, 'Oil, 2')
  assert.throws(() => fromPrint('₹123', 'product'))
  assert.throws(() => fromPrint('x'.repeat(601), 'list'))
})

function decision(choice: Check, prob: number) {
  return {
    answers: {
      review: {
        type: 'choice',
        choice,
        confidence: prob,
        probabilities: Object.fromEntries(checks.map((c) => [c, c === choice ? prob : (1 - prob) / 4])),
      },
    },
  }
}
test('review preserves uncertainty and rejects incomplete or conflicting answers', () => {
  assert.equal(localCheck('2 cartons ₹30 each'), 'clarify_price')
  assert.equal(localCheck('तेल नको'), 'check_exclusion')
  assert.equal(localCheck('चावल उपलब्ध है?'), 'availability')
  assert.equal(localCheck('2 boxes'), 'clarify_pack')
  assert.equal(parseDecision(decision('clarify_price', 0.9)).check, 'clarify_price')
  assert.equal(parseDecision(decision('availability', 0.75)).check, 'review')
  const uncertain = decision('availability', 0.95)
  uncertain.answers.review.confidence = 0.4
  assert.equal(parseDecision(uncertain).check, 'review')
  assert.throws(() => parseDecision(decision('review', 0.01)))
  const bad = decision('review', 0.9)
  delete bad.answers.review.probabilities.availability
  assert.throws(() => parseDecision(bad))
})

function fixture() {
  const events: string[] = []
  const ledger: unknown[] = []
  const store: ReservationStore = {
    async reserve(p) {
      events.push('reserve:' + p.stage)
      ledger.push(p)
      return {
        reservationId: 'fixture',
        reused: false,
        dispatchPermitted: true,
        status: 'reserved',
        resultLabel: 'unavailable',
        safeResultJson: null,
        reservedMicroInr: 500000,
        estimatedMicroInr: 120000,
      }
    },
    async markDispatchStarted() {
      events.push('dispatch')
    },
    async finalize(p) {
      events.push(p.status)
      ledger.push(p.safeResultJson)
    },
  }
  return { store, events, ledger }
}

test('vision reserves before sending, rejects invented fields and records no visual content', async () => {
  const { store, events, ledger } = fixture()
  const input = { kind: 'product', jpeg: 'PRIVATE_IMAGE', categories: [] } as const
  const result = { text: 'Sample product', unit: '1 kg', aliases: [], category: '' }
  for (const fields of [result, { ...result, stock: 500 }]) {
    const response = await runAssist(
      { ...input, categories: [] },
      {
        manifest: assistManifest(photo, user, [])!,
        userId: user.id,
        workspaceOrgId: null,
        store,
        transport: async (req) => {
          assert.equal(req.url, 'https://api.sarvam.ai/v2/chat/completions')
          assert.match(String(req.body), /data:image\/jpeg;base64,PRIVATE_IMAGE/)
          events.push('request')
          return Response.json({
            choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(fields) } }],
          })
        },
      },
    )
    assert.equal(response.ok, fields === result)
    if (response.ok) assert.deepEqual(response.data, result)
  }
  assert.deepEqual(events.slice(0, 4), ['reserve:vision', 'dispatch', 'request', 'succeeded'])
  assert.equal(events.filter((e) => e === 'request').length, 2)
  assert.doesNotMatch(JSON.stringify(ledger), /PRIVATE_IMAGE|Sample product/)
})

test('Prism returns only a clarification and cannot dispatch after budget denial', async () => {
  const { store, events, ledger } = fixture()
  const input = { kind: 'check', text: 'Do you have paper?' } as const
  const manifest = assistManifest({ kind: 'check', workspace: null }, user, [])!
  const deps = { manifest, userId: user.id, workspaceOrgId: null, store }
  const result = await runAssist(input, {
    ...deps,
    transport: async (req) => {
      assert.equal(req.url, 'https://api.sarvam.ai/v2/systemone')
      assert.equal(JSON.parse(String(req.body)).state, input.text)
      events.push('request')
      return Response.json(decision('availability', 0.92))
    },
  })
  assert.ok(result.ok)
  assert.deepEqual(result.data, { check: 'availability' })
  assert.doesNotMatch(JSON.stringify(ledger), /Do you have paper/)
  store.reserve = async () => {
    throw Error('BUDGET_EXCEEDED: limit')
  }
  const failed = await runAssist(input, {
    ...deps,
    transport: async () => {
      events.push('retry')
      throw Error()
    },
  })
  assert.equal(failed.ok, false)
  assert.deepEqual(events, ['reserve:decision', 'dispatch', 'request', 'succeeded'])
})

test('a merchant label can only propose an allowed category and editable fields', async () => {
  const { store, ledger } = fixture()
  const manifest = assistManifest(listing, user, [workspace])!
  const input = { kind: 'listing', jpeg: 'IMAGE', categories: ['grocery'] } as const
  for (const category of ['grocery', 'unexpected']) {
    const label = { text: 'Oil', unit: '500 ml', aliases: ['तेल'], category }
    const result = await runAssist(
      { ...input, categories: [...input.categories] },
      {
        userId: user.id,
        workspaceOrgId: shop,
        manifest,
        store,
        transport: async () =>
          Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(label) } }] }),
      },
    )
    assert.ok(result.ok)
    assert.deepEqual(result.data, { ...label, category: category === 'grocery' ? category : '' })
    assert.deepEqual(ledger.at(-1), {})
  }
})

test('a repeated or mismatched request never starts a second paid call', async () => {
  const { store, events } = fixture()
  const manifest = assistManifest(photo, user, [])!
  const input = { kind: 'list' as const, jpeg: 'fixture', categories: [] }
  const deps = {
    manifest,
    userId: user.id,
    workspaceOrgId: null,
    store,
    transport: async () => {
      events.push('unexpected')
      throw Error('should never run')
    },
  }
  assert.equal((await runAssist(input, { ...deps, workspaceOrgId: shop })).ok, false)
  store.reserve = async () => ({
    reservationId: 'fixture',
    reused: true,
    dispatchPermitted: false,
    status: 'succeeded',
    resultLabel: 'live_result',
    safeResultJson: {},
    reservedMicroInr: 500000,
    estimatedMicroInr: 120000,
  })
  const replay = await runAssist(input, deps)
  assert.equal(replay.resultLabel, 'reused_result')
  assert.deepEqual(events, [])
})

import { dictate, parseNote, startConversation } from '../lib/media-trial.ts'
import { dub, getExport, inspectClip, ticket, verifyTicket } from '../lib/dubbing.ts'
import { subtitle } from '../lib/promotion.ts'

test('business note, voice agent and studio have distinct hard limits and scopes', () => {
  for (const [kind, workspaceId, slot, units, cost] of [
    ['dictate', shop, 'N1', 12, 250000],
    ['conversation', null, 'A1', 60, 4000000],
    ['dubbing', shop, 'S1', 6, 5000000],
  ] as const) {
    const target = { kind, workspace: workspaceId }
    const m = assistManifest(target, user, [workspace])!
    assert.deepEqual(
      [m.slotCode, m.maxInputUnits, m.reserveMicroInr, m.maxAttempts, m.aggregateCapMicroInr],
      [slot, units, cost, 1, 5000000],
    )
    assert.equal(assistManifest({ ...target, workspace: workspaceId ? null : shop }, user, [workspace]), null)
    assert.equal(assistManifest(target, { ...user, is_anonymous: true }, [workspace]), null)
  }
})
test('Dictate preserves original figures, negation, and degraded output', async () => {
  const raw = { transcript: 'do not pay 3.5', text: 'Do not pay 3.5.', degraded: null }
  assert.equal(parseNote(raw).rawOnly, false)
  for (const v of [{ text: 'do not pay 35' }, { text: 'pay 3.5' }, { degraded: 'timeout' }])
    assert.equal(parseNote({ ...raw, ...v }).text, raw.transcript)
  const { store, ledger, events } = fixture()
  const result = await dictate(
    {
      store,
      userId: user.id,
      workspaceOrgId: shop,
      manifest: assistManifest({ kind: 'dictate', workspace: shop }, user, [workspace])!,
      transport: async (req) => {
        assert.equal(req.url, 'https://api.sarvam.ai/v2/dictate')
        assert.ok(req.body instanceof FormData)
        return Response.json(raw)
      },
    },
    new File(['fixture'], 'test.wav'),
    'hash',
    4,
    'mr-IN',
  )
  assert.ok(result.ok)
  assert.deepEqual(events, ['reserve:dictate', 'dispatch', 'succeeded'])
  assert.ok(!JSON.stringify(ledger).includes(raw.transcript))
})
test('voice handoff accepts only a scoped Sarvam websocket and stores no signed URL', async () => {
  process.env.SAMATVA_AGENT_KEY = 'fixture'
  for (const host of ['play.sarvam.ai', 'elsewhere.invalid']) {
    const { store, ledger } = fixture()
    const reply = await startConversation(
      {
        store,
        userId: user.id,
        workspaceOrgId: null,
        manifest: assistManifest({ kind: 'conversation', workspace: null }, user, [])!,
        transport: async (req) => {
          assert.equal(req.method, 'GET')
          return Response.json({ reference_id: 'ref', url: 'wss://' + host + '/test?token=sensitive' })
        },
      },
      { org_id: 'org', workspace_id: 'ws', app_id: 'app' },
    )
    assert.equal(reply.ok, host === 'play.sarvam.ai')
    assert.ok(!JSON.stringify(ledger).includes('sensitive'))
  }
})
test('studio reserves first, uses a preset and rejects unsafe uploads, cloning or stale downloads', async () => {
  for (const variant of ['ok', 'clone', 'host', 'cap']) {
    const { store, events, ledger } = fixture()
    if (variant === 'cap')
      store.reserve = async () => {
        throw Error('cap')
      }
    const result = await dub(
      {
        store,
        userId: user.id,
        workspaceOrgId: shop,
        manifest: assistManifest({ kind: 'dubbing', workspace: shop }, user, [workspace])!,
        transport: async (req) => {
          if (req.url.endsWith('/start')) {
            events.push('start')
            return Response.json({})
          }
          events.push('create')
          const body = JSON.parse(String(req.body))
          assert.equal(body.voice_cloning, false)
          assert.deepEqual(body.target_langs, ['hi-IN'])
          return Response.json({
            data: {
              job_id: 'dub_123',
              voice_cloning: variant === 'clone',
              upload_url:
                variant === 'host'
                  ? 'https://evil.invalid'
                  : 'https://api.sarvam.ai/dubbing/uploads/test?sig=private',
            },
          })
        },
      },
      new File(['fixture'], 'test.mp4'),
      5,
      'hash',
      'mr-IN',
      'hi-IN',
      'preset',
      async (_, init) => {
        events.push('upload')
        assert.equal(new Headers(init?.headers).has('api-subscription-key'), false)
        return Response.json({})
      },
    )
    assert.equal(result.ok, variant === 'ok')
    if (result.ok)
      assert.deepEqual(events, ['reserve:dubbing', 'dispatch', 'create', 'upload', 'start', 'succeeded'])
    else assert.ok(!events.includes('upload') && !events.includes('start'))
    assert.ok(!JSON.stringify(ledger).includes('private'))
  }
  const url = await getExport('dub_123', 'hi-IN', async () =>
    Response.json({
      data: {
        exports: [
          {
            status: 'completed',
            target_language: 'hi-IN',
            export_type: 'video',
            is_stale: true,
            download_url: 'https://evil.invalid',
          },
        ],
      },
    }),
  )
  assert.equal(url, null)
  await assert.rejects(inspectClip(new Uint8Array([0, 1, 2, 3])))
})
test('promotion subtitles are local and export receipts expire and bind workspace and user', () => {
  const key = 'test-secret'
  const v = ticket(key, user.id, shop, 'job1', 'mr-IN', Date.now() + 5000)
  assert.equal(verifyTicket(key, user.id, shop, v, 'mr-IN'), 'job1')
  assert.throws(() => verifyTicket(key, user.id, 'other', v, 'mr-IN'))
  assert.throws(() => verifyTicket(key, 'other', shop, v, 'mr-IN'))
  assert.throws(() => verifyTicket(key, user.id, shop, v, 'hi-IN'))
  assert.throws(() => verifyTicket(key, user.id, shop, ticket(key, user.id, shop, 'job1', 'mr-IN', 0), 'mr-IN'))
  assert.match(subtitle('मराठी', 3.125), /00:00:03,125\r\nमराठी/)
  assert.throws(() => subtitle('hi', 7))
})
