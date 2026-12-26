import assert from 'node:assert/strict'
import test from 'node:test'
import { execFileSync } from 'node:child_process'
import {
  isAnonymousProviderBlocked,
  isSarvamDisabled,
  isSarvamEnabled,
} from '../lib/config.ts'
import {
  AGGREGATE_RESERVE_CAP_MICRO_INR,
  buildDryRunReport,
  DISABLED_TRIAL_MANIFEST,
  estimateTokensUpperBound,
  MAX_TOTAL_HTTP_ATTEMPTS,
  PHASE7_SLOT_PLANS,
  trialManifestSchema,
  validateManifestForCall,
  type TrialManifest,
} from '../lib/provider-manifest.ts'
import {
  createThrowingTransport,
  executeGovernedTrialCall,
  executeSarvamHttp,
  sha256Hex,
  type ReservationStore,
} from '../lib/provider-executor.ts'
import { MAX_AUDIO_BYTES, validateAudioBuffer } from '../lib/audio-guard.ts'
import { extract, readResult } from '../lib/document.ts'
import { translateMessage, verifyProtectedTermsPreserved } from '../lib/sarvam-extensibility.ts'
import { isQuoteEachAmbiguous, resolveRequestDraft } from '../lib/request-draft.ts'
import { handleDocumentPost as docPost } from '../lib/document-route-core.ts'
import type { CatalogVariantDTO } from '../lib/types.ts'

process.env.SAMATVA_DISABLE_SARVAM = '1'
delete process.env.SARVAM_API_KEY
delete process.env.SAMATVA_TRIAL_ACTIVATED
delete process.env.SARVAM_TRIAL_MANIFEST_ID

function makeFakeStore(): ReservationStore & {
  calls: { reserve: number; dispatch: number; finalize: number }
  lastFinalStatus: string | null
  consumed: Map<string, { inputDigest: string; status: string; safeResultJson: Record<string, unknown> | null }>
} {
  const consumed = new Map<string, { inputDigest: string; status: string; safeResultJson: Record<string, unknown> | null }>()
  const calls = { reserve: 0, dispatch: 0, finalize: 0 }
  const state = {
    calls,
    lastFinalStatus: null as string | null,
    consumed,
    async reserve(p: Parameters<ReservationStore['reserve']>[0]) {
      calls.reserve += 1
      const existing = consumed.get(p.operationKey)
      if (existing) {
        if (existing.inputDigest !== p.inputDigest) {
          throw new Error('IDEMPOTENCY_PAYLOAD_MISMATCH: Payload differs from original operation key.')
        }
        return {
          reservationId: `resv-${p.operationKey}`,
          reused: true,
          dispatchPermitted: false,
          status: existing.status,
          resultLabel: existing.status === 'succeeded' ? ('reused_result' as const) : ('unavailable' as const),
          safeResultJson: existing.safeResultJson,
          reservedMicroInr: 250_000,
          estimatedMicroInr: 98_000,
        }
      }
      consumed.set(p.operationKey, { inputDigest: p.inputDigest, status: 'reserved', safeResultJson: null })
      return {
        reservationId: `resv-${p.operationKey}`,
        reused: false,
        dispatchPermitted: true,
        status: 'reserved',
        resultLabel: 'live_result' as const,
        safeResultJson: null,
        reservedMicroInr: 250_000,
        estimatedMicroInr: 98_000,
      }
    },
    async markDispatchStarted() {
      calls.dispatch += 1
    },
    async finalize(p: Parameters<ReservationStore['finalize']>[0]) {
      calls.finalize += 1
      state.lastFinalStatus = p.status
      const entry = Array.from(consumed.entries()).find(([k]) => `resv-${k}` === p.reservationId)
      if (entry) {
        entry[1].status = p.status
        entry[1].safeResultJson = p.safeResultJson ?? null
      }
    },
  }
  return state
}

function makeActiveSlotAManifest(overrides?: Partial<TrialManifest>): TrialManifest {
  return {
    trialId: 'trial-slot-a-test-001',
    slotCode: 'A',
    environment: 'local',
    enabled: true,
    allowedUserId: '11111111-1111-4111-8111-111111111111',
    allowedWorkspaceOrgId: '22222222-2222-4222-a222-222222222222',
    allowedActingMode: 'personal',
    stage: 'transcribe',
    model: 'saaras:v4',
    maxInputUnits: 12,
    maxOutputUnits: 0,
    maxAttempts: 1,
    maxPolls: 0,
    maxResultReads: 0,
    estimatedMicroInr: 98_000,
    reserveMicroInr: 250_000,
    aggregateCapMicroInr: AGGREGATE_RESERVE_CAP_MICRO_INR,
    expiresAt: new Date(Date.now() + 600_000).toISOString(),
    ...overrides,
  }
}

function makeWavBytes(durationSeconds: number, sampleRate = 8000): Uint8Array {
  const numSamples = Math.round(durationSeconds * sampleRate)
  const byteRate = sampleRate * 2 // 16-bit mono
  const dataSize = numSamples * 2
  const buf = new Uint8Array(44 + dataSize)
  const dv = new DataView(buf.buffer)
  buf.set([0x52, 0x49, 0x46, 0x46], 0) // RIFF
  dv.setUint32(4, 36 + dataSize, true)
  buf.set([0x57, 0x41, 0x56, 0x45], 8) // WAVE
  buf.set([0x66, 0x6d, 0x74, 0x20], 12) // fmt
  dv.setUint32(16, 16, true)
  dv.setUint16(20, 1, true) // PCM
  dv.setUint16(22, 1, true) // mono
  dv.setUint32(24, sampleRate, true)
  dv.setUint32(28, byteRate, true)
  dv.setUint16(32, 2, true)
  dv.setUint16(34, 16, true)
  buf.set([0x64, 0x61, 0x74, 0x61], 36) // data
  dv.setUint32(40, dataSize, true)
  return buf
}

// Row 01 — Kill switch, bare key, anonymous /api/document, CLI scripts
test('Phase 7 (Row 01) · Kill switch beats every setting; bare key never activates; anonymous /api/document and CLI scripts blocked', async () => {
  const prevDisable = process.env.SAMATVA_DISABLE_SARVAM
  const prevAct = process.env.SAMATVA_TRIAL_ACTIVATED
  const prevMan = process.env.SARVAM_TRIAL_MANIFEST_ID
  const prevKey = process.env.SARVAM_API_KEY
  try {
    // Bare key alone with kill switch deleted still stays disabled!
    delete process.env.SAMATVA_DISABLE_SARVAM
    delete process.env.SAMATVA_TRIAL_ACTIVATED
    delete process.env.SARVAM_TRIAL_MANIFEST_ID
    process.env.SARVAM_API_KEY = 'sk-mock-only'
    assert.equal(isSarvamEnabled(), false)
    assert.equal(isAnonymousProviderBlocked(), true)

    // Kill switch beats activation + manifest + key
    process.env.SAMATVA_DISABLE_SARVAM = '1'
    process.env.SAMATVA_TRIAL_ACTIVATED = '1'
    process.env.SARVAM_TRIAL_MANIFEST_ID = 'trial-slot-a-test'
    assert.equal(isSarvamDisabled(), true)
    assert.equal(isSarvamEnabled(), false)

    // Anonymous /api/document returns 503 when disabled and 403 in trial mode
    const mkDocReq = () =>
      new Request('http://127.0.0.1:3000/api/document', {
        method: 'POST',
        headers: { host: '127.0.0.1:3000', origin: 'http://127.0.0.1:3000', 'content-length': '128' },
      })
    assert.equal((await docPost(mkDocReq())).status, 503)
    delete process.env.SAMATVA_DISABLE_SARVAM
    process.env.SAMATVA_TRIAL_ACTIVATED = '1'
    assert.equal((await docPost(mkDocReq())).status, 403)

    // executeSarvamHttp blocks disallowed hosts and throwing transport blocks network
    await assert.rejects(
      () => executeSarvamHttp({ url: 'https://example.com/leak', method: 'GET', headers: {}, timeoutMs: 500 }),
      /disallowed host/i,
    )
    await assert.rejects(
      () => createThrowingTransport()({ url: 'https://api.sarvam.ai/speech-to-text', method: 'POST', headers: {}, timeoutMs: 500 }),
      /disabled/i,
    )

    // CLI scripts exit non-zero before any fetch when disabled
    assert.throws(() => {
      execFileSync(process.execPath, ['scripts/live.ts'], {
        env: { ...process.env, SAMATVA_DISABLE_SARVAM: '1' },
        stdio: 'pipe',
      })
    })
    assert.throws(() => {
      execFileSync(process.execPath, ['scripts/paper.ts'], {
        env: { ...process.env, SAMATVA_DISABLE_SARVAM: '1' },
        stdio: 'pipe',
      })
    })
  } finally {
    if (prevDisable === undefined) delete process.env.SAMATVA_DISABLE_SARVAM
    else process.env.SAMATVA_DISABLE_SARVAM = prevDisable
    if (prevAct === undefined) delete process.env.SAMATVA_TRIAL_ACTIVATED
    else process.env.SAMATVA_TRIAL_ACTIVATED = prevAct
    if (prevMan === undefined) delete process.env.SARVAM_TRIAL_MANIFEST_ID
    else process.env.SARVAM_TRIAL_MANIFEST_ID = prevMan
    if (prevKey === undefined) delete process.env.SARVAM_API_KEY
    else process.env.SARVAM_API_KEY = prevKey
  }
})

// Row 02 & Row 16 — Manifest validation, dry-run math, 8th slot, invalid price, unavailable store
test('Phase 7 (Rows 02, 16) · Exact ₹2.828 / ₹5.00 / 29-attempt dry-run math and fail-closed manifest checks', async () => {
  assert.equal(PHASE7_SLOT_PLANS.length, 7)
  assert.equal(DISABLED_TRIAL_MANIFEST.authorized, false)
  assert.equal(DISABLED_TRIAL_MANIFEST.slots.every((s) => s.enabled === false), true)
  const report = buildDryRunReport()
  assert.equal(report.totalEstimatedMicroInr, 2_828_000)
  assert.equal(report.totalEstimatedFormatted, '₹2.828')
  assert.equal(report.totalReserveMicroInr, 5_000_000)
  assert.equal(report.totalReserveFormatted, '₹5.000')
  assert.equal(report.maxTotalHttpAttempts, MAX_TOTAL_HTTP_ATTEMPTS)
  assert.equal(MAX_TOTAL_HTTP_ATTEMPTS, 29)
  assert.equal(report.plannedLiveCalls, 0)
  assert.equal(report.observedDispatches, null)

  // Reject an 8th slot code in schema
  const eighth = trialManifestSchema.safeParse({
    ...DISABLED_TRIAL_MANIFEST.slots[0],
    slotCode: 'E1',
  })
  assert.equal(eighth.success, false)

  // Reject invalid price, wrong user/workspace/mode, expired manifest, limit exceeded
  const base = makeActiveSlotAManifest()
  assert.equal(
    validateManifestForCall({
      manifest: { ...base, reserveMicroInr: 0 },
      environment: 'local',
      userId: base.allowedUserId!,
      workspaceOrgId: base.allowedWorkspaceOrgId,
      actingMode: 'personal',
      stage: 'transcribe',
      model: 'saaras:v4',
      inputUnits: 8,
    }).ok,
    false,
  )
  assert.equal(
    validateManifestForCall({
      manifest: { ...base, expiresAt: new Date(Date.now() - 1000).toISOString() },
      environment: 'local',
      userId: base.allowedUserId!,
      workspaceOrgId: base.allowedWorkspaceOrgId,
      actingMode: 'personal',
      stage: 'transcribe',
      model: 'saaras:v4',
      inputUnits: 8,
    }).ok,
    false,
  )
  assert.equal(
    validateManifestForCall({
      manifest: base,
      environment: 'local',
      userId: '99999999-9999-4999-8999-999999999999',
      workspaceOrgId: base.allowedWorkspaceOrgId,
      actingMode: 'personal',
      stage: 'transcribe',
      model: 'saaras:v4',
      inputUnits: 8,
    }).ok,
    false,
  )
  assert.equal(
    validateManifestForCall({
      manifest: base,
      environment: 'local',
      userId: base.allowedUserId!,
      workspaceOrgId: base.allowedWorkspaceOrgId,
      actingMode: 'personal',
      stage: 'transcribe',
      model: 'saaras:v4',
      inputUnits: 13,
    }).ok,
    false,
  )

  // Token upper-bound includes Devanagari safely (no undercount)
  assert.ok(estimateTokensUpperBound(['मला ३० ए५ वह्या हव्या आहेत']) > 32)
})

// Row 03 — Governed fake transport: commit before dispatch, idempotent replay, payload mismatch, timeout unknown_outcome
test('Phase 7 (Row 03) · Governed executor commits reserve before fake dispatch, reuses exact replay, holds unknown_outcome on timeout', async () => {
  const prevDisable = process.env.SAMATVA_DISABLE_SARVAM
  delete process.env.SAMATVA_DISABLE_SARVAM
  const manifest = makeActiveSlotAManifest()
  const store = makeFakeStore()
  let transportCalls = 0
  const seenOrder: string[] = []

  const origReserve = store.reserve.bind(store)
  store.reserve = async (p) => {
    seenOrder.push('reserve')
    return origReserve(p)
  }
  const origStart = store.markDispatchStarted.bind(store)
  store.markDispatchStarted = async (id) => {
    seenOrder.push('dispatch_started')
    return origStart(id)
  }

  try {
    // 1. Unavailable metering store fails closed with ZERO transport calls
    const noStore = await executeGovernedTrialCall({
      manifest,
      environment: 'local',
      operatorActivated: true,
      apiKey: 'fake-key',
      userId: manifest.allowedUserId!,
      workspaceOrgId: manifest.allowedWorkspaceOrgId,
      actingMode: 'personal',
      stage: 'transcribe',
      model: 'saaras:v4',
      operationKey: 'op-nostore',
      inputDigest: sha256Hex('clip-0'),
      inputUnits: 6,
      store: null,
      transport: async () => {
        transportCalls += 1
        return new Response('{}')
      },
      buildRequest: () => ({ url: 'https://api.sarvam.ai/speech-to-text', method: 'POST', headers: {}, timeoutMs: 2000 }),
      parseSafeResult: async () => ({ data: { transcript: 'ok' }, safeResultJson: { transcript: 'ok' } }),
    })
    assert.equal(noStore.ok, false)
    if (!noStore.ok) assert.equal(noStore.code, 'METERING_UNAVAILABLE')
    assert.equal(transportCalls, 0)

    // 2. First valid dispatch commits reservation BEFORE transport call
    const first = await executeGovernedTrialCall({
      manifest,
      environment: 'local',
      operatorActivated: true,
      apiKey: 'fake-key',
      userId: manifest.allowedUserId!,
      workspaceOrgId: manifest.allowedWorkspaceOrgId,
      actingMode: 'personal',
      stage: 'transcribe',
      model: 'saaras:v4',
      operationKey: 'op-1',
      inputDigest: sha256Hex('clip-1'),
      inputUnits: 8,
      store,
      transport: async () => {
        seenOrder.push('transport')
        transportCalls += 1
        return new Response(JSON.stringify({ transcript: '३० वह्या' }), { status: 200 })
      },
      buildRequest: () => ({ url: 'https://api.sarvam.ai/speech-to-text', method: 'POST', headers: {}, timeoutMs: 2000 }),
      parseSafeResult: async (r) => {
        const j = await r.json()
        return { data: j, safeResultJson: j }
      },
    })
    assert.equal(first.ok, true)
    assert.deepEqual(seenOrder, ['reserve', 'dispatch_started', 'transport'])
    assert.equal(transportCalls, 1)

    // 3. Identical replay returns reused_result with ZERO extra transport calls
    const replay = await executeGovernedTrialCall({
      manifest,
      environment: 'local',
      operatorActivated: true,
      apiKey: 'fake-key',
      userId: manifest.allowedUserId!,
      workspaceOrgId: manifest.allowedWorkspaceOrgId,
      actingMode: 'personal',
      stage: 'transcribe',
      model: 'saaras:v4',
      operationKey: 'op-1',
      inputDigest: sha256Hex('clip-1'),
      inputUnits: 8,
      store,
      transport: async () => {
        transportCalls += 1
        return new Response('{}')
      },
      buildRequest: () => ({ url: 'https://api.sarvam.ai/speech-to-text', method: 'POST', headers: {}, timeoutMs: 2000 }),
      parseSafeResult: async () => ({ data: {}, safeResultJson: {} }),
    })
    assert.equal(replay.ok, true)
    if (replay.ok) assert.equal(replay.resultLabel, 'reused_result')
    assert.equal(transportCalls, 1)

    // 4. Different payload with same key fails with IDEMPOTENCY_PAYLOAD_MISMATCH
    const mismatch = await executeGovernedTrialCall({
      manifest,
      environment: 'local',
      operatorActivated: true,
      apiKey: 'fake-key',
      userId: manifest.allowedUserId!,
      workspaceOrgId: manifest.allowedWorkspaceOrgId,
      actingMode: 'personal',
      stage: 'transcribe',
      model: 'saaras:v4',
      operationKey: 'op-1',
      inputDigest: sha256Hex('clip-DIFFERENT'),
      inputUnits: 8,
      store,
      transport: async () => {
        transportCalls += 1
        return new Response('{}')
      },
      buildRequest: () => ({ url: 'https://api.sarvam.ai/speech-to-text', method: 'POST', headers: {}, timeoutMs: 2000 }),
      parseSafeResult: async () => ({ data: {}, safeResultJson: {} }),
    })
    assert.equal(mismatch.ok, false)
    if (!mismatch.ok) assert.equal(mismatch.code, 'IDEMPOTENCY_PAYLOAD_MISMATCH')
    assert.equal(transportCalls, 1)

    // 5. Timeout marks outcome unknown_outcome and keeps reserve held (NO automatic retry)
    const timedOut = await executeGovernedTrialCall({
      manifest,
      environment: 'local',
      operatorActivated: true,
      apiKey: 'fake-key',
      userId: manifest.allowedUserId!,
      workspaceOrgId: manifest.allowedWorkspaceOrgId,
      actingMode: 'personal',
      stage: 'transcribe',
      model: 'saaras:v4',
      operationKey: 'op-timeout',
      inputDigest: sha256Hex('clip-timeout'),
      inputUnits: 5,
      store,
      transport: async () => {
        transportCalls += 1
        const err = new Error('The operation timed out.')
        err.name = 'TimeoutError'
        throw err
      },
      buildRequest: () => ({ url: 'https://api.sarvam.ai/speech-to-text', method: 'POST', headers: {}, timeoutMs: 500 }),
      parseSafeResult: async () => ({ data: {}, safeResultJson: {} }),
    })
    assert.equal(timedOut.ok, false)
    if (!timedOut.ok) assert.equal(timedOut.outcomeUnknown, true)
    assert.equal(store.lastFinalStatus, 'unknown_outcome')
    assert.equal(transportCalls, 2)
  } finally {
    if (prevDisable === undefined) delete process.env.SAMATVA_DISABLE_SARVAM
    else process.env.SAMATVA_DISABLE_SARVAM = prevDisable
  }
})

// Row 04 — Audio validation (magic bytes, format, 2 MiB, <= 12 s)
test('Phase 7 (Row 04) · Audio guard validates signature, format, 2 MiB cap, and 12 s duration', () => {
  const goodWav = makeWavBytes(4.5)
  const ok = validateAudioBuffer(goodWav, 'audio/wav')
  assert.equal(ok.ok, true)
  if (ok.ok) assert.equal(ok.detectedFormat, 'wav')

  const tooLong = makeWavBytes(14.0)
  const resLong = validateAudioBuffer(tooLong, 'audio/wav')
  assert.equal(resLong.ok, false)
  if (!resLong.ok) assert.equal(resLong.code, 'DURATION_EXCEEDED')

  const forged = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0, 0, 0, 0, 0, 0, 0, 0]) // PDF bytes disguised as wav
  const resForged = validateAudioBuffer(forged, 'audio/wav')
  assert.equal(resForged.ok, false)
  if (!resForged.ok) assert.equal(resForged.code, 'INVALID_SIGNATURE')

  const badMime = validateAudioBuffer(goodWav, 'application/pdf')
  assert.equal(badMime.ok, false)
  if (!badMime.ok) assert.equal(badMime.code, 'UNSUPPORTED_FORMAT')

  const tooBig = new Uint8Array(MAX_AUDIO_BYTES + 1)
  const resBig = validateAudioBuffer(tooBig, 'audio/wav')
  assert.equal(resBig.ok, false)
  if (!resBig.ok) assert.equal(resBig.code, 'AUDIO_TOO_LARGE')
})

// Row 09 — Protected terms preservation in simulated translation
test('Phase 7 (Row 09) · Translation preserves order refs, amounts, pack sizes, and digits verbatim', async () => {
  assert.equal(
    verifyProtectedTermsPreserved(
      'PO-025 / ST-118: 250 g tea short ₹300',
      'PO-025 / ST-118: २५० g चहा ₹300 कमी',
    ).ok,
    true,
  )
  const tampered = verifyProtectedTermsPreserved(
    'PO-025: 12 units ₹360',
    'PO-025: 12 units ₹410',
  )
  assert.equal(tampered.ok, false)
  assert.ok(tampered.missing.includes('inr:360'))
  assert.ok(tampered.unexpected.includes('inr:410'))

  const sim = await translateMessage('12 notebooks short for Saturday pickup', 'en-IN', 'mr-IN')
  assert.equal(sim.providerMode, 'simulated')
  assert.match(sim.translatedText, /१२/)
})

// Row 13 — Document extract row overflow (no silent truncation) & poll limit cap (<= 10)
test('Phase 7 (Row 13) · Document extract refuses >12 rows and stops at poll limit 10 with mocked transport', async () => {
  const prevDisable = process.env.SAMATVA_DISABLE_SARVAM
  delete process.env.SAMATVA_DISABLE_SARVAM
  try {
    const thirteenRows = Array.from({ length: 13 }, (_, i) => ({
      name: `Item ${i + 1}`,
      size: '1 unit',
      quantity: 1,
      rate: 10,
    }))
    assert.throws(() => readResult({ reference: 'INV-BIG', total: 130, rows: thirteenRows }), /ROW_LIMIT_EXCEEDED/)

    let polls = 0
    const pngFile = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], 'po.png', { type: 'image/png' })
    await assert.rejects(
      () =>
        extract('fake-key', pngFile, 'mr-IN', {
          maxPolls: 10,
          pollIntervalMs: 0,
          onPoll: (n) => {
            polls = n
          },
          transport: async (req) => {
            if (req.method === 'POST') return new Response(JSON.stringify({ job_id: 'job_cap_1' }), { status: 200 })
            return new Response(JSON.stringify({ status: 'processing' }), { status: 200 })
          },
        }),
      /POLL_LIMIT_REACHED/,
    )
    assert.equal(polls, 10)
  } finally {
    if (prevDisable === undefined) delete process.env.SAMATVA_DISABLE_SARVAM
    else process.env.SAMATVA_DISABLE_SARVAM = prevDisable
  }
})

// Stage 7C — Wholesale "each" price-basis ambiguity clarification
test('Phase 7C · Ambiguous "each" with packs asks per-unit vs per-pack confirmation', () => {
  assert.equal(isQuoteEachAmbiguous('Two packs of six at ₹30 each, ₹50 delivery'), true)
  assert.equal(isQuoteEachAmbiguous('Two packs of six at ₹30 per unit, ₹50 delivery'), false)

  const draft = resolveRequestDraft({
    text: 'Quote two packs of six at ₹30 each, ₹50 delivery',
    language: 'en-IN',
    source: 'typed',
    scope: { workspaceId: null, actingAs: 'sell_wholesale' },
    catalog: [] as CatalogVariantDTO[],
    services: [],
  })
  assert.equal(draft.intent, 'supplier_quote_draft')
  assert.equal(draft.quoteDraft?.priceBasis, 'ambiguous')
  assert.equal(draft.quoteDraft?.unitRatePaise, null)
  assert.ok(draft.questions.some((q) => q.field === 'price_basis'))
  const q = draft.questions.find((x) => x.field === 'price_basis')
  assert.ok(q?.choices?.some((c) => c.label.includes('₹410')))
  assert.ok(q?.choices?.some((c) => c.label.includes('₹110')))
})
