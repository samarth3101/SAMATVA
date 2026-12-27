import assert from 'node:assert/strict'
import test from 'node:test'
import { handleBuyerAssistRequest } from '../lib/buyer-assist-route-core.ts'
import { handleMerchantDocExtractRequest } from '../lib/document-extract-route-core.ts'
import { extract, type DocJobStore, type PersistedDocJob } from '../lib/document.ts'
import { AGGREGATE_RESERVE_CAP_MICRO_INR, type TrialManifest } from '../lib/provider-manifest.ts'
import { type ReservationStore } from '../lib/provider-executor.ts'
import { validateAudioBuffer } from '../lib/audio-guard.ts'
import { encodeMonoPcm16Wav } from '../lib/audio-recorder.ts'
import { buildInterpretDynamicRequest, validateDynamicInterpretResponse } from '../lib/sarvam.ts'
import type { CatalogVariantDTO } from '../lib/types.ts'

// Zero real credentials, zero outbound fetch allowed anywhere in this suite.
process.env.SAMATVA_DISABLE_SARVAM = '1'
delete process.env.SARVAM_API_KEY
globalThis.fetch = async () => {
  throw new Error('NETWORK_BLOCKED: No outbound HTTP allowed in phase7-routes.test.ts')
}

const USER_ID = '11111111-1111-4111-8111-111111111111'
const OTHER_USER_ID = '99999999-9999-4999-8999-999999999999'
const SHOP_ID = '22222222-2222-4222-a222-222222222222'
const CATALOG: CatalogVariantDTO[] = [
  { sku: 0, code: 'paneer', name_en: 'Paneer', unit_label: '200 g', name_mr: 'पनीर', name_hi: 'पनीर', sort_order: 0, item_kind: 'product' },
  { sku: 105, code: 'notebook-a5', name_en: 'A5 notebook', aliases: ['notebook'], unit_label: '1 unit', name_mr: 'वही', name_hi: 'नोटबुक', sort_order: 10, item_kind: 'product' },
]

function makeWav(durationSeconds: number, sampleRate = 16000): Uint8Array {
  const samples = Math.round(durationSeconds * sampleRate)
  const dataSize = samples * 2
  const buf = Buffer.alloc(44 + dataSize)
  buf.write('RIFF', 0)
  buf.writeUInt32LE(36 + dataSize, 4)
  buf.write('WAVEfmt ', 8)
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20)
  buf.writeUInt16LE(1, 22)
  buf.writeUInt32LE(sampleRate, 24)
  buf.writeUInt32LE(sampleRate * 2, 28)
  buf.writeUInt16LE(2, 32)
  buf.writeUInt16LE(16, 34)
  buf.write('data', 36)
  buf.writeUInt32LE(dataSize, 40)
  return new Uint8Array(buf)
}

function makeFakeReservationStore(): ReservationStore & {
  rows: Map<string, { inputDigest: string; status: string; safeResultJson: Record<string, unknown> | null }>
  slotConsumed: boolean
} {
  const rows = new Map<string, { inputDigest: string; status: string; safeResultJson: Record<string, unknown> | null }>()
  const store = {
    rows,
    slotConsumed: false,
    async reserve(p: Parameters<ReservationStore['reserve']>[0]) {
      const ex = rows.get(p.operationKey)
      if (ex) {
        if (ex.inputDigest !== p.inputDigest) throw new Error('IDEMPOTENCY_PAYLOAD_MISMATCH: digest changed')
        return {
          reservationId: `resv-${p.operationKey}`,
          reused: true,
          dispatchPermitted: false,
          status: ex.status,
          resultLabel: ex.status === 'succeeded' ? ('reused_result' as const) : ('unavailable' as const),
          safeResultJson: ex.safeResultJson,
          reservedMicroInr: 250_000,
          estimatedMicroInr: 98_000,
        }
      }
      if (store.slotConsumed) throw new Error('SLOT_CONSUMED: slot already used')
      store.slotConsumed = true
      rows.set(p.operationKey, { inputDigest: p.inputDigest, status: 'reserved', safeResultJson: null })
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
    async markDispatchStarted(id: string) {
      const key = id.replace(/^resv-/, '')
      const r = rows.get(key)
      if (!r || r.status !== 'reserved') throw new Error('INVALID_TRANSITION: not reserved')
      r.status = 'dispatched'
    },
    async finalize(p: Parameters<ReservationStore['finalize']>[0]) {
      const key = p.reservationId.replace(/^resv-/, '')
      const r = rows.get(key)
      if (r && !['succeeded', 'unknown_outcome'].includes(r.status)) {
        r.status = p.status
        r.safeResultJson = p.safeResultJson ?? null
      }
    },
  }
  return store
}

function makeFakeDocJobStore(): DocJobStore & {
  byFp: Map<string, PersistedDocJob>
  polls: number
  reads: number
} {
  const byFp = new Map<string, PersistedDocJob>()
  const state = {
    byFp,
    polls: 0,
    reads: 0,
    async getByFingerprint(shopOrgId: string, fp: string) {
      return byFp.get(`${shopOrgId}:${fp}`) ?? null
    },
    async upsert(p: Parameters<DocJobStore['upsert']>[0]) {
      const k = `${p.shopOrgId}:${p.inputFingerprint}`
      const ex = byFp.get(k)
      const next: PersistedDocJob = ex
        ? {
            ...ex,
            providerJobId: p.providerJobId ?? ex.providerJobId,
            status: p.status,
          }
        : {
            id: `job-row-${byFp.size + 1}`,
            reservationId: p.reservationId,
            providerJobId: p.providerJobId ?? null,
            status: p.status,
            pollsUsed: 0,
            resultReadsUsed: 0,
            deadlineAtMs: Date.now() + (p.deadlineSeconds ?? 55) * 1000,
          }
      byFp.set(k, next)
      return next
    },
    async recordPoll(reservationId: string, kind: 'poll' | 'result_read') {
      const job = Array.from(byFp.values()).find((j) => j.reservationId === reservationId)
      if (!job) throw new Error('JOB_MISSING')
      if (kind === 'poll') {
        if (job.pollsUsed >= 10) throw new Error('POLL_LIMIT_EXCEEDED: max 10 polls')
        job.pollsUsed += 1
        state.polls += 1
      } else {
        if (job.resultReadsUsed >= 1) throw new Error('RESULT_READ_LIMIT_EXCEEDED: max 1 result read')
        job.resultReadsUsed += 1
        state.reads += 1
      }
      return { pollsUsed: job.pollsUsed, resultReadsUsed: job.resultReadsUsed }
    },
  }
  return state
}

function makeManifest(overrides: Partial<TrialManifest> = {}): TrialManifest {
  return {
    trialId: 'fake-trial-001',
    slotCode: 'A',
    environment: 'local',
    enabled: true,
    allowedUserId: USER_ID,
    allowedWorkspaceOrgId: null,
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

function mkJsonReq(body: Record<string, unknown>) {
  return new Request('http://127.0.0.1:3000/api/buyer/assist', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function mkAudioReq(bytes: Uint8Array, mime: string, operationKey = 'op-audio-0001') {
  const fd = new FormData()
  fd.set('clip', new File([Buffer.from(bytes)], 'clip.wav', { type: mime }))
  fd.set('operationKey', operationKey)
  return new Request('http://127.0.0.1:3000/api/buyer/assist', {
    method: 'POST',
    headers: { 'content-length': String(bytes.byteLength + 1024) },
    body: fd,
  })
}

// ── Finding 1: Every denied case dispatches ZERO calls; authorized single call dispatches EXACTLY 1 ──
test('Route boundary (Finding 1): missing/disabled/expired/invalid/wrong-stage/wrong-owner/no-store dispatch 0 fake calls', async () => {
  const prevDisable = process.env.SAMATVA_DISABLE_SARVAM
  delete process.env.SAMATVA_DISABLE_SARVAM
  let dispatches = 0
  const fakeTransport = async () => {
    dispatches += 1
    return new Response(JSON.stringify({ transcript: '३० वह्या' }), { status: 200 })
  }
  const wav = makeWav(3)

  try {
    const cases: Array<[string, Partial<Parameters<typeof handleBuyerAssistRequest>[1]>]> = [
      ['missing manifest', { manifest: null, reservationStore: makeFakeReservationStore() }],
      ['disabled manifest', { manifest: makeManifest({ enabled: false }), reservationStore: makeFakeReservationStore() }],
      ['expired manifest', { manifest: makeManifest({ expiresAt: new Date(Date.now() - 5000).toISOString() }), reservationStore: makeFakeReservationStore() }],
      ['invalid price 0', { manifest: makeManifest({ reserveMicroInr: 0 }), reservationStore: makeFakeReservationStore() }],
      ['wrong stage', { manifest: makeManifest({ stage: 'interpret' }), reservationStore: makeFakeReservationStore() }],
      ['wrong owner', { userId: OTHER_USER_ID, manifest: makeManifest(), reservationStore: makeFakeReservationStore() }],
      ['unavailable store', { manifest: makeManifest(), reservationStore: null }],
    ]
    for (const [label, override] of cases) {
      const res = await handleBuyerAssistRequest(mkAudioReq(wav, 'audio/wav', `op-${label.replace(/\W+/g, '-')}-1`), {
        userId: USER_ID,
        catalog: CATALOG,
        operatorActivated: true,
        apiKey: 'fake-synthetic-only',
        transport: fakeTransport,
        skipRateLimit: true,
        reservationStore: null,
        ...override,
      })
      assert.ok(res.status >= 400, `${label} must fail closed, got ${res.status}`)
      assert.equal(dispatches, 0, `${label} must dispatch 0 fake calls`)
    }

    // Valid authorized call -> EXACTLY 1 fake dispatch; replay -> reused_result (still 1 dispatch); second key -> SLOT_CONSUMED (still 1)
    const store = makeFakeReservationStore()
    const okRes = await handleBuyerAssistRequest(mkAudioReq(wav, 'audio/wav', 'op-valid-slot-a'), {
      userId: USER_ID,
      catalog: CATALOG,
      operatorActivated: true,
      apiKey: 'fake-synthetic-only',
      manifest: makeManifest(),
      reservationStore: store,
      transport: fakeTransport,
      skipRateLimit: true,
    })
    assert.equal(okRes.status, 200)
    assert.equal(dispatches, 1)
    const okJson = await okRes.json()
    assert.equal(okJson.providerProvenance, 'live_result')

    const replayRes = await handleBuyerAssistRequest(mkAudioReq(wav, 'audio/wav', 'op-valid-slot-a'), {
      userId: USER_ID,
      catalog: CATALOG,
      operatorActivated: true,
      apiKey: 'fake-synthetic-only',
      manifest: makeManifest(),
      reservationStore: store,
      transport: fakeTransport,
      skipRateLimit: true,
    })
    assert.equal(replayRes.status, 200)
    assert.equal((await replayRes.json()).providerProvenance, 'reused_result')
    assert.equal(dispatches, 1)

    const secondKey = await handleBuyerAssistRequest(mkAudioReq(wav, 'audio/wav', 'op-second-bypass'), {
      userId: USER_ID,
      catalog: CATALOG,
      operatorActivated: true,
      apiKey: 'fake-synthetic-only',
      manifest: makeManifest(),
      reservationStore: store,
      transport: fakeTransport,
      skipRateLimit: true,
    })
    assert.equal(secondKey.status, 503)
    assert.equal((await secondKey.json()).code, 'SLOT_CONSUMED')
    assert.equal(dispatches, 1)
  } finally {
    if (prevDisable === undefined) delete process.env.SAMATVA_DISABLE_SARVAM
    else process.env.SAMATVA_DISABLE_SARVAM = prevDisable
  }
})

// ── Finding 4: Valid 12 s WAV reaches disabled branch cleanly; forged/long/mismatch fail with exact codes ──
test('Route boundary (Finding 4): audio error codes and 100-char Bulbul limit enforced', async () => {
  const wavOk = makeWav(2)
  const disRes = await handleBuyerAssistRequest(mkAudioReq(wavOk, 'audio/wav'), {
    userId: USER_ID,
    catalog: CATALOG,
    reservationStore: null,
    skipRateLimit: true,
  })
  assert.equal(disRes.status, 503)
  assert.equal((await disRes.json()).code, 'AUDIO_DISABLED_IN_SIMULATION')

  const wavLong = makeWav(12.2)
  const longRes = await handleBuyerAssistRequest(mkAudioReq(wavLong, 'audio/wav'), {
    userId: USER_ID,
    catalog: CATALOG,
    reservationStore: null,
    skipRateLimit: true,
  })
  assert.equal(longRes.status, 400)
  assert.equal((await longRes.json()).code, 'DURATION_EXCEEDED')

  const mmRes = await handleBuyerAssistRequest(mkAudioReq(wavOk, 'audio/mp4'), {
    userId: USER_ID,
    catalog: CATALOG,
    reservationStore: null,
    skipRateLimit: true,
  })
  assert.equal(mmRes.status, 400)
  assert.equal((await mmRes.json()).code, 'FORMAT_MIME_MISMATCH')

  // Unknown duration M4A (ftyp header without moov/mvhd atom) rejected cleanly
  const badM4a = Buffer.from([0, 0, 0, 20, 0x66, 0x74, 0x79, 0x70, 0x4d, 0x34, 0x41, 0x20, 0, 0, 0, 0, 0x69, 0x73, 0x6f, 0x6d])
  assert.equal(validateAudioBuffer(badM4a, 'audio/mp4').ok, false)

  // Speak > 100 chars rejected
  const ttsLong = await handleBuyerAssistRequest(
    mkJsonReq({ action: 'speak', text: 'a'.repeat(101), lang: 'en-IN' }),
    { userId: USER_ID, catalog: CATALOG, reservationStore: null, skipRateLimit: true },
  )
  assert.equal(ttsLong.status, 400)
  assert.equal((await ttsLong.json()).code, 'TEXT_LIMIT_EXCEEDED')
})

// ── Finding 5: Opt-in dynamic 105B (max_tokens: 400) + fabricated SKU rejection + durable same-job doc resumption ──
test('Finding 5: Dynamic 105B uses max_tokens=400, rejects fabricated SKUs, and offline Help interpret fails honestly', async () => {
  const prevDisable = process.env.SAMATVA_DISABLE_SARVAM
  delete process.env.SAMATVA_DISABLE_SARVAM
  let sentBody = ''
  let dispatches = 0
  try {
    const built = buildInterpretDynamicRequest('fake', '30 notebooks', CATALOG, 'mr-IN')
    assert.equal(JSON.parse(String(built.request.body)).max_tokens, 400)
    assert.equal(validateDynamicInterpretResponse({ language: 'mr-IN', question: '', items: [{ sku: 999, qty: 1, evidence: 'x' }], exclusions: [] }, built.allowedSkus).ok, false)
    assert.equal(validateDynamicInterpretResponse({ language: 'mr-IN', question: '', items: [{ sku: 105, qty: 2, evidence: 'notebook' }], exclusions: [105] }, built.allowedSkus).ok, false)

    const store = makeFakeReservationStore()
    const res = await handleBuyerAssistRequest(
      mkJsonReq({ action: 'interpret', optInAssist: true, text: '30 notebooks', lang: 'mr-IN', operationKey: 'op-dyn-105b-1' }),
      {
        userId: USER_ID,
        catalog: CATALOG,
        operatorActivated: true,
        apiKey: 'fake-key',
        manifest: makeManifest({ slotCode: 'B1', stage: 'interpret', model: 'sarvam-105b', maxInputUnits: 2000, maxOutputUnits: 400 }),
        reservationStore: store,
        skipRateLimit: true,
        transport: async (r) => {
          dispatches += 1
          sentBody = String(r.body)
          return new Response(
            JSON.stringify({
              choices: [
                {
                  finish_reason: 'stop',
                  message: {
                    content: JSON.stringify({
                      language: 'mr-IN',
                      question: 'तपासा.',
                      items: [{ sku: 105, qty: 30, evidence: '30 notebooks' }],
                      exclusions: [],
                    }),
                  },
                },
              ],
            }),
            { status: 200 },
          )
        },
      },
    )
    assert.equal(res.status, 200)
    assert.equal(dispatches, 1)
    assert.equal(JSON.parse(sentBody).max_tokens, 400)
    const j = await res.json()
    assert.equal(j.draft.items[0].sku, 105)
    assert.equal(j.providerProvenance, 'live_result')
  } finally {
    if (prevDisable === undefined) process.env.SAMATVA_DISABLE_SARVAM
    else process.env.SAMATVA_DISABLE_SARVAM = prevDisable
  }

  // Offline optInAssist fails truthfully with 503 ASSIST_DISABLED_IN_OFFLINE
  process.env.SAMATVA_DISABLE_SARVAM = '1'
  const offRes = await handleBuyerAssistRequest(
    mkJsonReq({ action: 'interpret', optInAssist: true, text: 'something unclear' }),
    { userId: USER_ID, catalog: CATALOG, reservationStore: null, skipRateLimit: true },
  )
  assert.equal(offRes.status, 503)
  assert.equal((await offRes.json()).code, 'ASSIST_DISABLED_IN_OFFLINE')
})

test('Finding 5: Document extract resumes SAME job without second POST /extract and blocks uncertain duplicate', async () => {
  const prevDisable = process.env.SAMATVA_DISABLE_SARVAM
  delete process.env.SAMATVA_DISABLE_SARVAM
  try {
    const jobStore = makeFakeDocJobStore()
    let submitPosts = 0
    let pollCount = 0
    let resultGets = 0
    const png = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], 'po.png', { type: 'image/png' })

    // Run 1: submit returns job_resume_1, first 2 polls return processing, then transient drop!
    await assert.rejects(() =>
      extract('fake', png, 'mr-IN', {
        shopOrgId: SHOP_ID,
        reservationId: 'resv-doc-1',
        inputFingerprint: 'a'.repeat(64),
        jobStore,
        pollIntervalMs: 0,
        transport: async (r) => {
          if (r.method === 'POST') {
            submitPosts += 1
            return new Response(JSON.stringify({ job_id: 'job_resume_1' }), { status: 200 })
          }
          if (r.url.endsWith('/status')) {
            pollCount += 1
            if (pollCount === 2) throw new Error('NETWORK_DROP_AFTER_POLL_2')
            return new Response(JSON.stringify({ status: 'processing' }), { status: 200 })
          }
          throw new Error('Unexpected URL ' + r.url)
        },
      }),
    )
    assert.equal(submitPosts, 1)
    assert.equal(pollCount, 2)

    // Run 2: retry SAME document fingerprint -> MUST NOT submit a second POST /extract!
    const paper = await extract('fake', png, 'mr-IN', {
      shopOrgId: SHOP_ID,
      reservationId: 'resv-doc-1',
      inputFingerprint: 'a'.repeat(64),
      jobStore,
      pollIntervalMs: 0,
      transport: async (r) => {
        if (r.method === 'POST') {
          submitPosts += 1
          throw new Error('MUST_NOT_SUBMIT_SECOND_JOB')
        }
        if (r.url.endsWith('/status')) {
          pollCount += 1
          return new Response(JSON.stringify({ status: 'completed' }), { status: 200 })
        }
        resultGets += 1
        return new Response(
          JSON.stringify({
            status: 'completed',
            result: { reference: 'PO-025', total: 2400, rows: [{ name: 'Tea', size: '250 g', quantity: 6, rate: 100 }] },
          }),
          { status: 200 },
        )
      },
    })
    assert.equal(submitPosts, 1, 'Retry must resume existing job_resume_1 without second POST')
    assert.equal(pollCount, 3)
    assert.equal(resultGets, 1)
    assert.equal(paper.total, 2400)

    // Uncertain first submit (pending with no provider_job_id) -> refuse duplicate submit!
    const jobStore2 = makeFakeDocJobStore()
    let submit2 = 0
    await assert.rejects(() =>
      extract('fake', png, 'mr-IN', {
        shopOrgId: SHOP_ID,
        reservationId: 'resv-doc-2',
        inputFingerprint: 'b'.repeat(64),
        jobStore: jobStore2,
        pollIntervalMs: 0,
        transport: async () => {
          submit2 += 1
          throw new Error('SOCKET_RESET_DURING_SUBMIT')
        },
      }),
    )
    await assert.rejects(
      () =>
        extract('fake', png, 'mr-IN', {
          shopOrgId: SHOP_ID,
          reservationId: 'resv-doc-2',
          inputFingerprint: 'b'.repeat(64),
          jobStore: jobStore2,
          pollIntervalMs: 0,
          transport: async () => {
            submit2 += 1
            return new Response('{}', { status: 200 })
          },
        }),
      /OUTCOME_UNKNOWN/,
    )
    assert.equal(submit2, 1)

    // Merchant route fails closed when metering store missing with zero dispatches
    const fakeSupa = {
      storage: {
        from: () => ({
          upload: async () => ({ error: null }),
          remove: async () => ({ error: null }),
        }),
      },
      rpc: async () => ({ data: { document_id: 'd-1' }, error: null }),
    } as unknown as Parameters<typeof handleMerchantDocExtractRequest>[1]['supabase']
    const fd = new FormData()
    fd.set('shopOrgId', SHOP_ID)
    fd.set('docKind', 'purchase_order')
    fd.set('page', png)
    let routeDispatches = 0
    const docRes = await handleMerchantDocExtractRequest(
      new Request('http://127.0.0.1:3000/api/merchant/documents/extract', {
        method: 'POST',
        headers: { 'content-length': '2048' },
        body: fd,
      }),
      {
        supabase: fakeSupa,
        userId: USER_ID,
        shopOrgIds: new Set([SHOP_ID]),
        reservationStore: null,
        docJobStore: null,
        operatorActivated: true,
        apiKey: 'fake-key',
        manifest: makeManifest({
          slotCode: 'C1',
          allowedWorkspaceOrgId: SHOP_ID,
          allowedActingMode: 'sell_retail',
          stage: 'document_extract',
          model: 'doc-ai-extract-basic',
          maxInputUnits: 1,
          maxPolls: 10,
          maxResultReads: 1,
        }),
        skipRateLimit: true,
        transport: async () => {
          routeDispatches += 1
          return new Response('{}', { status: 200 })
        },
      },
    )
    assert.equal(docRes.status, 503)
    assert.equal((await docRes.json()).code, 'METERING_UNAVAILABLE')
    assert.equal(routeDispatches, 0)
  } finally {
    if (prevDisable === undefined) process.env.SAMATVA_DISABLE_SARVAM
    else process.env.SAMATVA_DISABLE_SARVAM = prevDisable
  }
})

// ── Phase 7 Recheck: PCM WAV encoder + uncertain submit/result-read blocked + transient poll resume ──
test('Recheck: encodeMonoPcm16Wav produces server-measurable WAV within 12 s and rejects 12.2 s', () => {
  const wav1s = encodeMonoPcm16Wav(new Float32Array(48_000), 48_000, 16_000)
  const ok = validateAudioBuffer(wav1s, 'audio/wav')
  assert.equal(ok.ok, true)
  if (ok.ok) {
    assert.equal(ok.detectedFormat, 'wav')
    assert.ok(ok.durationSeconds >= 0.99 && ok.durationSeconds <= 1.01, `Unexpected duration ${ok.durationSeconds}`)
  }
  const wavTooLong = encodeMonoPcm16Wav(new Float32Array(Math.round(12.2 * 48_000)), 48_000, 16_000)
  const bad = validateAudioBuffer(wavTooLong, 'audio/wav')
  assert.equal(bad.ok, false)
  if (!bad.ok) assert.equal(bad.code, 'DURATION_EXCEEDED')
})

test('Recheck: uncertain submit and uncertain result read stay permanently blocked with zero repeats', async () => {
  const prevDisable = process.env.SAMATVA_DISABLE_SARVAM
  delete process.env.SAMATVA_DISABLE_SARVAM
  const docId = '33333333-3333-4333-a333-333333333333'
  const fakeRow = { id: docId, shop_org_id: SHOP_ID, storage_path: `${SHOP_ID}/test.png`, doc_kind: 'purchase_order', mime_type: 'image/png', review_status: 'pending_review', po_id: null }
  const image = new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], { type: 'image/png' })
  const fakeDb = { from() { return this }, select() { return this }, eq() { return this }, maybeSingle() { return { data: fakeRow } }, storage: { from() { return { download: () => ({ data: image }) } } }, rpc: async () => ({ data: { document_id: docId }, error: null }) } as unknown as Parameters<typeof handleMerchantDocExtractRequest>[1]['supabase']
  const mkReq = () => {
    const fd = new FormData()
    fd.set('shopOrgId', SHOP_ID)
    fd.set('docKind', 'purchase_order')
    fd.set('existingDocumentId', docId)
    return new Request('http://127.0.0.1:3531/api/merchant/documents/extract', { method: 'POST', headers: { 'content-length': '2048' }, body: fd })
  }
  const manifest = makeManifest({ slotCode: 'C1', allowedWorkspaceOrgId: SHOP_ID, allowedActingMode: 'sell_retail', stage: 'document_extract', model: 'doc-ai-extract-basic', maxInputUnits: 1, maxPolls: 10, maxResultReads: 1 })
  try {
    // 1) Uncertain submit (POST throws) -> stays 503 OUTCOME_UNKNOWN, never submits twice!
    const rs1 = makeFakeReservationStore()
    const js1 = makeFakeDocJobStore()
    let sub1 = 0
    const call1 = () => handleMerchantDocExtractRequest(mkReq(), { supabase: fakeDb, userId: USER_ID, shopOrgIds: new Set([SHOP_ID]), reservationStore: rs1, docJobStore: js1, operatorActivated: true, apiKey: 'fake-key', skipRateLimit: true, manifest, transport: async () => { sub1 += 1; throw new Error('SUBMIT_DROP') } })
    const r1a = await call1()
    assert.equal(r1a.status, 503)
    assert.equal((await r1a.json()).code, 'OUTCOME_UNKNOWN')
    const r1b = await call1()
    assert.equal(r1b.status, 503)
    assert.equal((await r1b.json()).code, 'OUTCOME_UNKNOWN')
    assert.equal(sub1, 1)

    // 2) Uncertain result read (GET /results throws after durable result_read=1) -> stays 503 OUTCOME_UNKNOWN, never reads twice!
    const rs2 = makeFakeReservationStore()
    const js2 = makeFakeDocJobStore()
    let sub2 = 0
    let read2 = 0
    const call2 = () => handleMerchantDocExtractRequest(mkReq(), {
      supabase: fakeDb,
      userId: USER_ID,
      shopOrgIds: new Set([SHOP_ID]),
      reservationStore: rs2,
      docJobStore: js2,
      operatorActivated: true,
      apiKey: 'fake-key',
      skipRateLimit: true,
      manifest,
      transport: async (r) => {
        if (r.method === 'POST') { sub2 += 1; return Response.json({ job_id: 'job-res-drop' }) }
        if (r.url.endsWith('/status')) return Response.json({ status: 'completed' })
        read2 += 1
        throw new Error('RESULT_READ_DROP')
      },
    })
    const r2a = await call2()
    assert.equal(r2a.status, 503)
    assert.equal((await r2a.json()).code, 'OUTCOME_UNKNOWN')
    const r2b = await call2()
    assert.equal(r2b.status, 503)
    assert.equal((await r2b.json()).code, 'OUTCOME_UNKNOWN')
    assert.equal(sub2, 1)
    assert.equal(read2, 1)
  } finally {
    if (prevDisable === undefined) delete process.env.SAMATVA_DISABLE_SARVAM
    else process.env.SAMATVA_DISABLE_SARVAM = prevDisable
  }
})


test('105B checks quantities and evidence and rebuilds guidance for new and cached results', async () => {
  const saved = process.env.SAMATVA_DISABLE_SARVAM
  delete process.env.SAMATVA_DISABLE_SARVAM
  try {
    const store = makeFakeReservationStore()
    const body = { action: 'interpret', optInAssist: true, text: 'I need 3 A5 notebooks', operationKey: 'test-105b-grounding' }
    const proposal = {
      language: 'en-IN', question: 'Propose items ONLY from this accessible catalogue.', exclusions: [],
      items: [
        { sku: 105, qty: 30, evidence: 'A5 notebooks' },
        { sku: 105, qty: 3, evidence: 'unit from the catalogue' },
        { sku: 105, qty: 3, evidence: 'A5 notebook' },
        { sku: 105, qty: 3, evidence: 'A5 notebook' },
        { sku: 0, qty: 1, evidence: 'A5 notebook' },
      ],
    }
    let calls = 0
    for (const source of ['live_result', 'reused_result']) {
      if (source === 'reused_result') store.rows.get(body.operationKey)!.safeResultJson = proposal
      const response = await handleBuyerAssistRequest(mkJsonReq(body), {
        userId: USER_ID, catalog: CATALOG, skipRateLimit: true, operatorActivated: true,
        reservationStore: store, apiKey: 'fake-key',
        manifest: makeManifest({ slotCode: 'B1', stage: 'interpret', model: 'sarvam-105b', maxInputUnits: 2000, maxOutputUnits: 400 }),
        transport: async () => {
          calls++
          return Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(proposal) } }] })
        },
      })
      const result = await response.json()
      assert.equal(result.providerProvenance, source)
      assert.deepEqual(result.draft.items, [{ sku: 105, qty: 3 }])
      assert.deepEqual(result.evidence, [proposal.items[2]])
      assert.match(result.draft.question, /3 × A5 notebook/)
      assert.doesNotMatch(result.draft.question, /Propose items/)
      assert.equal(calls, 1)
    }
  } finally {
    if (saved === undefined) delete process.env.SAMATVA_DISABLE_SARVAM
    else process.env.SAMATVA_DISABLE_SARVAM = saved
  }
})
