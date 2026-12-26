import test from 'node:test'
import assert from 'node:assert/strict'
import { applyAssistGuards } from '../lib/buyer-assist-guard.ts'
import { simulateInterpret } from '../lib/simulated-sarvam.ts'
import { interpret } from '../lib/sarvam.ts'
import { getInterpretMaxAttempts, isSarvamTrialMode } from '../lib/config.ts'
import { buildStageAccounting } from '../lib/provider-usage.ts'
import { translateMessage, transliterateSearchTerm } from '../lib/sarvam-extensibility.ts'
import { createVariantSchema, createWorkspaceV2Schema, availabilityEnquirySchema, skuSchema } from '../lib/validation.ts'

// Phase 4 Fix 1 — Pack count vs unit size independence
test('Phase 4 Fix 1: pack count and unit size stay independent across simulator and shared guard', () => {
  const cases: Array<{
    text: string
    lang: 'en-IN' | 'hi-IN' | 'mr-IN'
    expected: Array<{ sku: number; qty: number }>
    expectAmbiguousSku?: number
  }> = [
    { text: '3 bottles of 1L oil', lang: 'en-IN', expected: [{ sku: 7, qty: 3 }] },
    { text: '2 packs of 1 L oil', lang: 'en-IN', expected: [{ sku: 7, qty: 2 }] },
    { text: '2 x 1 L oil', lang: 'en-IN', expected: [{ sku: 7, qty: 2 }] },
    { text: 'two 1 litre bottles of oil', lang: 'en-IN', expected: [{ sku: 7, qty: 2 }] },
    { text: '2 x 125 g tea', lang: 'en-IN', expected: [{ sku: 8, qty: 2 }] },
    { text: 'दोन पॅकेट पनीर', lang: 'mr-IN', expected: [{ sku: 0, qty: 2 }] },
    { text: '2 litres oil', lang: 'en-IN', expected: [{ sku: 7, qty: 2 }] },
    { text: '500 g paneer', lang: 'en-IN', expected: [], expectAmbiguousSku: 0 },
    {
      text: '200g paneer 1L oil',
      lang: 'en-IN',
      expected: [
        { sku: 0, qty: 1 },
        { sku: 7, qty: 1 },
      ],
    },
  ]

  for (const c of cases) {
    const sim = simulateInterpret(c.text, null, [], c.lang)
    const guarded = applyAssistGuards(
      c.text,
      { language: c.lang, question: '', items: c.expected },
      [],
      c.lang,
    )

    if (c.expectAmbiguousSku !== undefined) {
      assert.ok(
        sim.ambiguousSkus.includes(c.expectAmbiguousSku),
        `Expected simulator ambiguity for "${c.text}", got ${JSON.stringify(sim)}`,
      )
    } else {
      assert.deepEqual(
        sim.draft.items.slice().sort((a, b) => a.sku - b.sku),
        c.expected.slice().sort((a, b) => a.sku - b.sku),
        `Simulator mismatch for "${c.text}"`,
      )
      assert.deepEqual(
        guarded.draft.items.slice().sort((a, b) => a.sku - b.sku),
        c.expected.slice().sort((a, b) => a.sku - b.sku),
        `Shared guard corrupted valid provider output for "${c.text}"`,
      )
    }
  }
})

// Phase 4 Fix 1 — Mocked provider transport with valid pack count stays untouched
test('Phase 4 Fix 1: provider response with 3 bottles of 1L oil is preserved through interpret() + guard', async () => {
  const prevFetch = globalThis.fetch
  const prevDisable = process.env.SAMATVA_DISABLE_SARVAM
  let calls = 0
  delete process.env.SAMATVA_DISABLE_SARVAM
  globalThis.fetch = (async () => {
    calls += 1
    return new Response(
      JSON.stringify({
        choices: [
          {
            finish_reason: 'stop',
            message: {
              content: JSON.stringify({
                language: 'en-IN',
                question: '',
                items: [
                  { sku: 7, qty: 3 },
                  { sku: 8, qty: 2 },
                ],
              }),
            },
          },
        ],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    )
  }) as typeof fetch

  try {
    let attempts = 0
    const raw = await interpret(
      'sk-mock-key',
      '3 bottles of 1L oil and 2 x 125 g tea',
      null,
      'en-IN',
      { maxAttempts: 1, onAttempt: (n) => (attempts = n) },
    )
    const guarded = applyAssistGuards(
      '3 bottles of 1L oil and 2 x 125 g tea',
      raw,
      [],
      'en-IN',
    )
    assert.equal(calls, 1)
    assert.equal(attempts, 1)
    assert.deepEqual(guarded.draft.items, [
      { sku: 7, qty: 3 },
      { sku: 8, qty: 2 },
    ])
  } finally {
    globalThis.fetch = prevFetch
    if (prevDisable === undefined) delete process.env.SAMATVA_DISABLE_SARVAM
    else process.env.SAMATVA_DISABLE_SARVAM = prevDisable
  }
})

// Phase 4 Fix 2 — Single-attempt trial credit protection
test('Phase 4 Fix 2: trial mode allows max 1 attempt on malformed response; normal mode retries once', async () => {
  const prevFetch = globalThis.fetch
  const prevTrial = process.env.SAMATVA_TRIAL_SINGLE_ATTEMPT
  const prevDisable = process.env.SAMATVA_DISABLE_SARVAM
  let calls = 0
  delete process.env.SAMATVA_DISABLE_SARVAM

  globalThis.fetch = (async () => {
    calls += 1
    return new Response(
      JSON.stringify({
        choices: [{ finish_reason: 'stop', message: { content: 'not valid json {{{' } }],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    )
  }) as typeof fetch

  try {
    process.env.SAMATVA_TRIAL_SINGLE_ATTEMPT = '1'
    assert.equal(isSarvamTrialMode(), true)
    assert.equal(getInterpretMaxAttempts(), 1)

    let trialAttempts = 0
    await assert.rejects(() =>
      interpret('sk-mock-key', 'paneer', null, 'en-IN', {
        maxAttempts: getInterpretMaxAttempts(),
        onAttempt: (n) => (trialAttempts = n),
      }),
    )
    assert.equal(calls, 1, 'Trial mode must perform at most 1 provider attempt')
    assert.equal(trialAttempts, 1)

    calls = 0
    delete process.env.SAMATVA_TRIAL_SINGLE_ATTEMPT
    assert.equal(isSarvamTrialMode(), false)
    assert.equal(getInterpretMaxAttempts(), 2)

    let normalAttempts = 0
    await assert.rejects(() =>
      interpret('sk-mock-key', 'paneer', null, 'en-IN', {
        maxAttempts: getInterpretMaxAttempts(),
        onAttempt: (n) => (normalAttempts = n),
      }),
    )
    assert.equal(calls, 2, 'Normal mode keeps single retry (2 attempts total)')
    assert.equal(normalAttempts, 2)
  } finally {
    globalThis.fetch = prevFetch
    if (prevTrial === undefined) delete process.env.SAMATVA_TRIAL_SINGLE_ATTEMPT
    else process.env.SAMATVA_TRIAL_SINGLE_ATTEMPT = prevTrial
    if (prevDisable === undefined) delete process.env.SAMATVA_DISABLE_SARVAM
    else process.env.SAMATVA_DISABLE_SARVAM = prevDisable
  }
})

// Phase 4 Fix 2 — Stage accounting separates every provider stage cleanly
test('Phase 4 Fix 2: stage accounting tracks disabled/simulated/live per stage', () => {
  const tx = buildStageAccounting('transcribe', 'disabled', 1, 0)
  const ip = buildStageAccounting('interpret', 'simulated', 1, 0)
  const sp = buildStageAccounting('speak', 'simulated', 1, 0)
  const dx = buildStageAccounting('document_extract', 'live', 1, 1)
  assert.equal(tx.stage, 'transcribe')
  assert.equal(tx.attemptsUsed, 0)
  assert.equal(ip.maxAttempts, 1)
  assert.equal(sp.mode, 'simulated')
  assert.equal(dx.attemptsUsed, 1)
})

// Phase 5 — Sarvam extensibility (Translate & Transliteration mocked adapters)
test('Phase 5: mocked Translate and Transliteration preserve originals and make zero network calls', async () => {
  const prevFetch = globalThis.fetch
  const prevDisable = process.env.SAMATVA_DISABLE_SARVAM
  process.env.SAMATVA_DISABLE_SARVAM = '1'
  let fetchCalled = false
  globalThis.fetch = (async () => {
    fetchCalled = true
    throw new Error('Network call forbidden in disabled mode!')
  }) as typeof fetch

  try {
    const tr = await translateMessage(
      '12 notebooks short for Saturday pickup',
      'en-IN',
      'mr-IN',
    )
    assert.equal(tr.originalText, '12 notebooks short for Saturday pickup')
    assert.match(tr.translatedText, /१२/)
    assert.equal(tr.providerAccounting.attemptsUsed, 0)

    const tl = await transliterateSearchTerm('vahi', 'Devanagari')
    assert.equal(tl.transliteratedText, 'वही')
    assert.equal(tl.providerAccounting.attemptsUsed, 0)
    assert.equal(fetchCalled, false)
  } finally {
    globalThis.fetch = prevFetch
    if (prevDisable === undefined) delete process.env.SAMATVA_DISABLE_SARVAM
    else process.env.SAMATVA_DISABLE_SARVAM = prevDisable
  }
})

// Phase 5B — Dynamic SKU validation lifted beyond 0–9
test('Phase 5B: validators accept dynamic SKUs beyond 0–9 and multi-capability workspaces', () => {
  assert.equal(skuSchema.parse(10), 10)
  assert.equal(skuSchema.parse(105), 105)
  assert.equal(skuSchema.safeParse(-1).success, false)

  const v = createVariantSchema.safeParse({
    orgId: '11111111-1111-4111-8111-111111111111',
    categorySlug: 'stationery',
    nameEn: 'A4 Copier Paper 75 GSM',
    unitLabel: '500 sheets ream',
    retailPricePaise: 28000,
    initialStock: 10,
    cartonSize: 5,
    aliases: ['kagad', 'paper'],
  })
  assert.equal(v.success, true)

  const ws = createWorkspaceV2Schema.safeParse({
    name: 'Sahyadri Kitchen & Supply',
    locality: 'Deccan, Pune',
    capabilities: ['buy', 'sell_retail', 'sell_wholesale', 'procure'],
  })
  assert.equal(ws.success, true)

  const enq = availabilityEnquirySchema.safeParse({
    shopOrgId: '11111111-1111-4111-8111-111111111111',
    sku: 105,
    requestedQty: 30,
    requestedDate: '2026-12-30',
    pickupLocation: 'Kothrud, Pune',
    idempotencyKey: 'enq-dynamic-105',
  })
  assert.equal(enq.success, true)

  // Finding 3: unsupported 'pool' mode must be rejected by availabilityEnquirySchema
  const badPool = availabilityEnquirySchema.safeParse({
    shopOrgId: '11111111-1111-4111-8111-111111111111',
    sku: 10,
    requestedQty: 1,
    requestedDate: '2026-12-30',
    pickupLocation: 'Kothrud, Pune',
    fulfilmentMode: 'pool',
    idempotencyKey: 'enq-pool-reject',
  })
  assert.equal(badPool.success, false, 'availabilityEnquirySchema must reject unsupported pool mode')
})

// Phase 5 Review / Phase 7A — Real /api/voice route blocks anonymous calls in disabled AND trial modes;
// interpret() directly enforces server single-attempt trial cap when invoked via server executor.
test('Phase 5 Review: /api/voice blocks anonymous requests in disabled and trial modes and interpret enforces maxAttempts=1', async () => {
  const { handleVoicePost: POST } = await import('../lib/voice-route-core.ts')
  const { interpret } = await import('../lib/sarvam.ts')
  const prevFetch = globalThis.fetch
  const prevDisable = process.env.SAMATVA_DISABLE_SARVAM
  const prevTrial = process.env.SAMATVA_TRIAL_SINGLE_ATTEMPT
  const prevKey = process.env.SARVAM_API_KEY

  let calls = 0
  globalThis.fetch = (async () => {
    calls += 1
    return new Response(
      JSON.stringify({
        choices: [{ finish_reason: 'stop', message: { content: '{bad-json' } }],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    )
  }) as typeof fetch

  const mkReq = (body: Record<string, unknown>) =>
    new Request('http://127.0.0.1:3000/api/voice', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        host: '127.0.0.1:3000',
        origin: 'http://127.0.0.1:3000',
        'sec-fetch-site': 'same-origin',
        'content-length': String(JSON.stringify(body).length),
      },
      body: JSON.stringify(body),
    })

  try {
    // 1. Disabled mode performs zero external calls and returns 503
    process.env.SAMATVA_DISABLE_SARVAM = '1'
    process.env.SARVAM_API_KEY = 'sk-mock-key'
    const resDisabled = await POST(mkReq({ text: 'paneer' }))
    assert.equal(resDisabled.status, 503)
    assert.equal(calls, 0)

    // 2. Phase 7A: anonymous /api/voice is BLOCKED with 403 in trial mode (even with maxAttempts override & key)
    delete process.env.SAMATVA_DISABLE_SARVAM
    process.env.SAMATVA_TRIAL_SINGLE_ATTEMPT = '1'
    const resTrial = await POST(mkReq({ text: 'paneer', maxAttempts: 5 }))
    assert.equal(resTrial.status, 403)
    assert.equal(calls, 0, 'Anonymous /api/voice must never reach fetch in trial mode')

    // 3. Server-side interpret() with maxAttempts=1 performs EXACTLY 1 mocked call on malformed JSON
    await assert.rejects(() => interpret('sk-mock-key', 'paneer', null, 'en-IN', { maxAttempts: 1 }))
    assert.equal(calls, 1, 'interpret(maxAttempts=1) must stop after 1 attempt')
  } finally {
    globalThis.fetch = prevFetch
    if (prevDisable === undefined) delete process.env.SAMATVA_DISABLE_SARVAM
    else process.env.SAMATVA_DISABLE_SARVAM = prevDisable
    if (prevTrial === undefined) delete process.env.SAMATVA_TRIAL_SINGLE_ATTEMPT
    else process.env.SAMATVA_TRIAL_SINGLE_ATTEMPT = prevTrial
    if (prevKey === undefined) delete process.env.SARVAM_API_KEY
    else process.env.SARVAM_API_KEY = prevKey
  }
})

// Phase 5 Review — Dynamic catalog assistant matching & ambiguous unit clarification
test('Phase 5 Review: dynamic catalogue assistant matches SKU >= 10 and clarifies ambiguous units', async () => {
  const { matchDynamicCatalogItems } = await import('../lib/dynamic-catalog-assist.ts')
  const sampleCatalog = [
    {
      sku: 10,
      code: 'a5-notebook-unit',
      name_en: 'A5 ruled notebook',
      unit_label: '1 unit (100 pages)',
      name_mr: 'A5 वही (100 पाने)',
      name_hi: 'A5 नोटबुक (100 पन्ने)',
      sort_order: 10,
      item_kind: 'product' as const,
      aliases: ['notebook', 'vahi'],
    },
    {
      sku: 105,
      code: 'opc-cement-50kg',
      name_en: 'OPC 53 Cement',
      unit_label: '50 kg bag',
      name_mr: 'सिमेंट',
      name_hi: 'सीमेंट',
      sort_order: 105,
      item_kind: 'product' as const,
      aliases: ['cement'],
    },
  ]

  const nb = matchDynamicCatalogItems('30 A5 ruled notebook', sampleCatalog)
  assert.deepEqual(nb.items, [{ sku: 10, qty: 30 }])
  assert.equal(nb.ambiguousSkus.length, 0)

  const vahi = matchDynamicCatalogItems('2 vahi', sampleCatalog)
  assert.deepEqual(vahi.items, [{ sku: 10, qty: 2 }])

  const ambigPages = matchDynamicCatalogItems('200 pages A5 ruled notebook', sampleCatalog)
  assert.equal(ambigPages.items.length, 0)
  assert.ok(ambigPages.ambiguousSkus.includes(10))
  assert.ok(ambigPages.clarifications[0]?.includes('100 pages'))

  const ambigKg = matchDynamicCatalogItems('25 kg cement', sampleCatalog)
  assert.equal(ambigKg.items.length, 0)
  assert.ok(ambigKg.ambiguousSkus.includes(105))

  const excluded = matchDynamicCatalogItems('without notebook, 2 cement', sampleCatalog)
  assert.deepEqual(excluded.items, [{ sku: 105, qty: 2 }])
})

// Phase 5 (0012 Review) — Exact Codex catalogue checks + readback + singular/plural + HI/MR + variant ambiguity
test('Phase 5 (0012): dynamic assist resolves singular/plural/carton/multiplier without duplicates & readback stays safe', async () => {
  const { matchDynamicCatalogItems } = await import('../lib/dynamic-catalog-assist.ts')
  const { readback } = await import('../lib/demo.ts')
  const cat = [
    {
      sku: 10,
      code: 'a5-notebook-unit',
      product_id: 'prod-nb',
      name_en: 'A5 ruled notebook',
      unit_label: '1 unit (100 pages)',
      name_mr: 'A5 वही (100 पाने)',
      name_hi: 'A5 नोटबुक (100 पन्ने)',
      sort_order: 10,
      item_kind: 'product' as const,
      aliases: ['notebook', 'vahi', 'wahi', 'ruled', 'a5', '100 pages', 'copy'],
    },
    {
      sku: 14,
      code: 'a5-notebook-carton-12',
      product_id: 'prod-nb',
      name_en: 'A5 ruled notebook',
      unit_label: '1 carton of 12',
      name_mr: 'A5 वही कार्टन (12 नग)',
      name_hi: 'A5 नोटबुक कार्टन (12 पीस)',
      sort_order: 14,
      item_kind: 'product' as const,
      aliases: ['notebook carton', '12 pack notebook'],
    },
    {
      sku: 12,
      code: 'basmati-rice-5kg',
      product_id: 'prod-rice',
      name_en: 'Basmati rice (kitchen pack)',
      unit_label: '5 kg bag',
      name_mr: 'बासमती तांदूळ 5 kg',
      name_hi: 'बासमती चावल 5 kg',
      sort_order: 12,
      item_kind: 'product' as const,
      aliases: ['basmati', 'rice', 'kitchen rice', 'bulk rice'],
    },
    {
      sku: 13,
      code: 'opc53-cement-50kg',
      product_id: 'prod-cement',
      name_en: 'OPC 53 Grade Cement',
      unit_label: '50 kg bag',
      name_mr: 'सिमेंट OPC 53 (50 kg)',
      name_hi: 'सीमेंट OPC 53 (50 kg)',
      sort_order: 13,
      item_kind: 'product' as const,
      aliases: ['cement', 'opc 53', '50 kg cement', 'building'],
    },
  ]

  assert.deepEqual(matchDynamicCatalogItems('30 notebook', cat).items, [{ sku: 10, qty: 30 }])
  assert.deepEqual(matchDynamicCatalogItems('30 notebooks', cat).items, [{ sku: 10, qty: 30 }])
  assert.deepEqual(matchDynamicCatalogItems('2 notebook carton', cat).items, [{ sku: 14, qty: 2 }])
  assert.deepEqual(matchDynamicCatalogItems('2 x 50 kg cement', cat).items, [{ sku: 13, qty: 2 }])
  assert.deepEqual(matchDynamicCatalogItems('2 rice', cat).items, [{ sku: 12, qty: 2 }])
  assert.deepEqual(matchDynamicCatalogItems('दो बासमती चावल', cat).items, [{ sku: 12, qty: 2 }])
  assert.deepEqual(matchDynamicCatalogItems('दोन सिमेंट', cat).items, [{ sku: 13, qty: 2 }])

  for (const request of ['2 cartons of notebooks', '2 cartons of 12 notebooks', '2 notebook cartons']) {
    assert.deepEqual(matchDynamicCatalogItems(request, cat).items, [{ sku: 14, qty: 2 }])
  }
  for (const request of ['2 cartons of 8 notebooks', '2 x 25 किलो सिमेंट', '2 x 25 kg cement', '10000 notebooks']) {
    const result = matchDynamicCatalogItems(request, cat)
    assert.deepEqual(result.items, [])
    assert.ok(result.clarifications.length > 0)
  }
  for (const qty of [100, 101, 9999]) {
    assert.deepEqual(matchDynamicCatalogItems(qty + ' notebooks', cat).items, [{ sku: 10, qty }])
  }
  assert.deepEqual(matchDynamicCatalogItems('३० वह्या', cat).items, [{ sku: 10, qty: 30 }])
  assert.deepEqual(matchDynamicCatalogItems('२ x ५० किलो सिमेंट', cat).items, [{ sku: 13, qty: 2 }])
  assert.deepEqual(matchDynamicCatalogItems('2 x 5 kg rice and 3 x 50 kg cement', cat).items, [
    { sku: 12, qty: 2 }, { sku: 13, qty: 3 },
  ])

  const ambigNb = matchDynamicCatalogItems('2 A5 ruled notebook', cat)
  assert.equal(ambigNb.items.length, 0, 'Ambiguous same-product request must clarify instead of emitting both single and carton')
  assert.ok(ambigNb.clarifications.length > 0)

  const noMatch = matchDynamicCatalogItems('3 unicorns', cat)
  assert.equal(noMatch.items.length, 0)
  assert.equal(noMatch.clarifications.length, 0)

  // Readback must NEVER crash on dynamic SKU >= 10 or removed SKU 999
  const rbEn = readback({ 10: 30 }, { language: 'en-IN', question: 'Review:', items: [{ sku: 10, qty: 30 }] }, cat)
  assert.match(rbEn, /A5 ruled notebook \(1 unit \(100 pages\)\) × 30/)
  const rbMr = readback({ 10: 30 }, { language: 'mr-IN', question: 'तपासा:', items: [{ sku: 10, qty: 30 }] }, cat)
  assert.match(rbMr, /A5 वही \(100 पाने\).*× 30/)
  const rbFallback = readback({ 999: 4 }, { language: 'en-IN', question: '', items: [{ sku: 999, qty: 4 }] }, cat)
  assert.equal(rbFallback, 'Item #999 × 4')
})

test('0013 · Draft intent is explicit and publication requires stock and price', () => {
  const product = {
    orgId: '30000000-0000-4000-a000-000000000001', categorySlug: 'stationery',
    nameEn: 'A5 journal', unitLabel: '1 book',
  }
  assert.equal(createVariantSchema.safeParse(product).success, false)
  assert.equal(createVariantSchema.safeParse({ ...product, saveAsDraft: true }).success, true)
  assert.equal(createVariantSchema.safeParse({ ...product, retailPricePaise: 3500 }).success, false)
  assert.equal(createVariantSchema.safeParse({ ...product, retailPricePaise: 3500, initialStock: 0 }).success, true)
})

test('0013 · Quote and price-bound order schemas agree across the 20-line boundary', async () => {
  const { quoteRequestSchema, placeOrderSchema } = await import('../lib/validation.ts')
  for (const size of [10, 11, 20, 21]) {
    const items = Array.from({ length: size }, (_, index) => ({ sku: index + 100, qty: 1 }))
    const req = { items, mode: 'pickup' }
    const order = {
      ...req, shopOrgId: '30000000-0000-4000-a000-000000000001', expectedTotalPaise: 100 * size,
      expectedLines: items.map(item => ({ ...item, unitPricePaise: 100 })),
      idempotencyKey: 'test-boundary-' + size,
    }
    assert.equal(quoteRequestSchema.safeParse(req).success, size <= 20)
    assert.equal(placeOrderSchema.safeParse(order).success, size <= 20)
    assert.equal(placeOrderSchema.safeParse({ ...order, expectedLines: order.expectedLines.slice(1) }).success, false)
  }
})
