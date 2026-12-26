import test from 'node:test'
import assert from 'node:assert/strict'
import { businessDateIso, formatIstDate, PILOT_TIMEZONE } from '../lib/timezone.ts'
import {
  DEMO_MARATHI_PROMPT,
  simulateExtractDocument,
  simulateInterpret,
} from '../lib/simulated-sarvam.ts'
import { receiptDraftSchema } from '../lib/validation.ts'

test('Asia/Kolkata business date flips accurately between 23:59 and 00:01 IST', () => {
  assert.equal(PILOT_TIMEZONE, 'Asia/Kolkata')
  // 2026-12-25T18:29:00Z == 2026-12-25 23:59 IST
  assert.equal(businessDateIso(new Date('2026-12-25T18:29:00Z')), '2026-12-25')
  // 2026-12-25T18:31:00Z == 2026-12-26 00:01 IST
  assert.equal(businessDateIso(new Date('2026-12-25T18:31:00Z')), '2026-12-26')
  assert.match(formatIstDate('2026-12-26'), /26/)
})

test('Simulated Marathi 90-second demo request proposes 1 L oil, excludes onions, and preserves exclusions across corrections', () => {
  const first = simulateInterpret(DEMO_MARATHI_PROMPT)
  assert.equal(first.providerMode, 'simulated')
  assert.equal(first.draft.language, 'mr-IN')
  assert.equal(first.supported, true)
  const skus1 = first.draft.items.map((x) => x.sku).sort((a, b) => a - b)
  assert.deepEqual(skus1, [0, 1, 3, 6, 7], 'Must include Paneer, Tomatoes, Coriander, Masala, Sunflower oil 1 L — NO Onions (2)')
  assert.deepEqual(first.excludedSkus, [2])

  // Follow-up correction removes coriander (3) and MUST keep onions (2) excluded!
  const second = simulateInterpret('कोथिंबीर नको', first.draft, first.excludedSkus)
  assert.equal(second.supported, true)
  assert.deepEqual(second.draft.items.map((x) => x.sku).sort((a, b) => a - b), [0, 1, 6, 7])
  assert.deepEqual(second.excludedSkus, [2, 3])
})

test('Simulated provider guards ambiguous loose counts and flags unsupported items without guessing', () => {
  const looseMr = simulateInterpret('दोन टोमॅटो हवेत')
  assert.deepEqual(looseMr.draft.items.filter((x) => x.sku === 1), [], 'Must never silently convert 2 loose tomatoes into 2 packs')
  assert.ok(looseMr.ambiguousSkus.includes(1))

  const looseEn = simulateInterpret('two tomatoes please')
  assert.deepEqual(looseEn.draft.items.filter((x) => x.sku === 1), [])
  assert.ok(looseEn.ambiguousSkus.includes(1))

  const unsupported = simulateInterpret('दूध हवंय')
  assert.ok(unsupported.unsupportedItems.some((x) => x.includes('Milk')))
  assert.equal(unsupported.draft.items.length, 0)

  const unknown = simulateInterpret('xyzzy quantum widget')
  assert.equal(unknown.supported, false)
  assert.equal(unknown.draft.items.length, 0)
})

test('Simulated document extractor separates fixtures from unresolved WhatsApp uploads and never touches network', async (t) => {
  const spy = t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('UNEXPECTED_NETWORK_CALL')
  })
  const po = simulateExtractDocument('purchase_order', 'po_025')
  assert.equal(po.sourceOrigin, 'simulated_provider')
  assert.equal(po.paper.reference, 'PO-025')
  assert.equal(po.paper.total, 2400)
  assert.equal(po.unresolved, false)

  const inv = simulateExtractDocument('invoice', 'st_118')
  assert.equal(inv.paper.reference, 'ST-118')
  assert.equal(inv.paper.total, 2400)

  const upload = simulateExtractDocument('invoice', 'upload')
  assert.equal(upload.unresolved, true)
  assert.equal(upload.paper.reference, '')
  assert.equal(upload.paper.total, null)
  assert.equal(upload.paper.rows[0].quantity, null)
  assert.equal(upload.paper.rows[0].rate, null)
  assert.equal(spy.mock.callCount(), 0)
})

test('receiptDraftSchema preserves per-sheet provenance, printed pack sizes, and unresolved markers', () => {
  const parsed = receiptDraftSchema.safeParse({
    shopOrgId: '10000000-0000-4000-a000-000000000001',
    orderPageOrigin: 'simulated_provider',
    invoicePageOrigin: 'manual',
    orderPageStatus: 'Simulated provider · verify below',
    invoicePageStatus: 'Image saved · manual review',
    orderLines: [
      { sku: 9, qty: 6, ratePaise: 10000, sourceLabel: 'चहा 250 g', sourceSize: '250 g', unresolved: false },
    ],
    invoiceLines: [
      { sku: -1, qty: null, ratePaise: null, sourceLabel: 'WhatsApp line', sourceSize: '125 g', unresolved: true },
    ],
    counts: [{ rowIndex: 0, sku: -1, physicalQty: null }],
  })
  assert.equal(parsed.success, true)
  if (parsed.success) {
    assert.equal(parsed.data.orderPageOrigin, 'simulated_provider')
    assert.equal(parsed.data.invoiceLines[0].sourceSize, '125 g')
    assert.equal(parsed.data.invoiceLines[0].unresolved, true)
  }
})

// ── Phase 4 Recheck Finding 4 regressions (must fail BEFORE fix!) ───────────
test('Finding 4: Simulator honours chosen language, exact tea pack size, oil quantities, scoped negation & unsupported items', () => {
  // 1. English selected on fresh English salad MUST stay en-IN (never switch to mr-IN!)
  const saladEn = simulateInterpret('A tomato and onion salad for two', null, [], 'en-IN')
  assert.equal(saladEn.draft.language, 'en-IN', `Expected en-IN, got ${saladEn.draft.language}`)

  // 2. "125 g tea" MUST propose ONLY SKU 8 (Tea 125 g), NOT SKU 9 (250 g)!
  const tea125 = simulateInterpret('125 g tea', null, [], 'en-IN')
  assert.deepEqual(
    tea125.draft.items.map((x) => x.sku),
    [8],
    `Expected ONLY SKU 8 for 125 g tea, got ${JSON.stringify(tea125.draft.items)}`,
  )

  // 3. "250 g tea" MUST propose ONLY SKU 9
  const tea250 = simulateInterpret('250 g tea', null, [], 'en-IN')
  assert.deepEqual(tea250.draft.items.map((x) => x.sku), [9])

  // 4. Generic "tea" without size MUST ask for clarification instead of guessing 250 g
  const teaGen = simulateInterpret('tea please', null, [], 'en-IN')
  assert.equal(teaGen.draft.items.length, 0, 'Generic tea must not guess pack size')
  assert.ok(teaGen.ambiguousSkus.includes(8) && teaGen.ambiguousSkus.includes(9))

  // 5. "2 litres sunflower oil" & "दोन लिटर तेल हवे" MUST propose qty 2 of 1 L oil (SKU 7)
  const oil2En = simulateInterpret('2 litres sunflower oil', null, [], 'en-IN')
  assert.deepEqual(oil2En.draft.items, [{ sku: 7, qty: 2 }], `Expected 2x SKU 7, got ${JSON.stringify(oil2En.draft.items)}`)
  const oil2Mr = simulateInterpret('दोन लिटर तेल हवे', null, [], 'mr-IN')
  assert.deepEqual(oil2Mr.draft.items, [{ sku: 7, qty: 2 }], `Expected 2x SKU 7 for Marathi, got ${JSON.stringify(oil2Mr.draft.items)}`)

  // 6. "Paneer without onions" MUST keep Paneer (0) and exclude ONLY Onions (2)
  const scoped = simulateInterpret('Paneer without onions', null, [], 'en-IN')
  assert.deepEqual(scoped.draft.items, [{ sku: 0, qty: 1 }], `Expected Paneer kept, got ${JSON.stringify(scoped.draft.items)}`)
  assert.deepEqual(scoped.excludedSkus, [2])

  // 7. "paneer and yogurt" MUST propose Paneer AND report yogurt unsupported (never silently skip!)
  const yogurt = simulateInterpret('paneer and yogurt', null, [], 'en-IN')
  assert.deepEqual(yogurt.draft.items, [{ sku: 0, qty: 1 }])
  assert.ok(
    yogurt.unsupportedItems.some((u) => /yogurt|curd|दही/i.test(u)),
    `Expected yogurt flagged unsupported, got ${JSON.stringify(yogurt.unsupportedItems)}`,
  )

  // 8. All three example prompts work from empty AND as corrections keeping prior exclusions!
  const ex1Empty = simulateInterpret(DEMO_MARATHI_PROMPT, null, [], 'mr-IN')
  assert.equal(ex1Empty.draft.language, 'mr-IN')
  assert.deepEqual(ex1Empty.excludedSkus, [2])
  const ex2Empty = simulateInterpret('दो लोगों के लिए आलू मटर बनाना है।', null, [], 'hi-IN')
  assert.equal(ex2Empty.draft.language, 'hi-IN')
  assert.deepEqual(ex2Empty.draft.items.map((x) => x.sku).sort((a, b) => a - b), [1, 2, 4, 5, 6])
  const ex3Empty = simulateInterpret('A tomato and onion salad for two', null, [], 'en-IN')
  assert.equal(ex3Empty.draft.language, 'en-IN')
  assert.deepEqual(ex3Empty.draft.items.map((x) => x.sku).sort((a, b) => a - b), [1, 2, 3])
  // Correction preserving onion exclusion (2) on Fresh salad!
  const ex3Corr = simulateInterpret('A tomato and onion salad for two', ex1Empty.draft, ex1Empty.excludedSkus, 'en-IN')
  assert.equal(ex3Corr.draft.language, 'en-IN')
  assert.ok(!ex3Corr.draft.items.some((x) => x.sku === 2), 'Prior Onion exclusion must remain blocked')
  // Unrecognized request keeps current basket untouched!
  const kept = simulateInterpret('something totally unknown', ex1Empty.draft, ex1Empty.excludedSkus, 'en-IN')
  assert.equal(kept.supported, false)
  assert.deepEqual(kept.draft.items, ex1Empty.draft.items)
})

test('Finding 4 (mocked live interpret) & Finding 5 (80-char status cap preserved)', async (t) => {
  const { interpret } = await import('../lib/sarvam.ts')
  const prevDisable = process.env.SAMATVA_DISABLE_SARVAM
  delete process.env.SAMATVA_DISABLE_SARVAM
  t.after(() => {
    if (prevDisable === undefined) delete process.env.SAMATVA_DISABLE_SARVAM
    else process.env.SAMATVA_DISABLE_SARVAM = prevDisable
  })
  const fakePayload = JSON.stringify({
    language: 'en-IN',
    question: 'Review before applying.',
    items: [
      { sku: 0, qty: 1 },
      { sku: 2, qty: 1 },
    ],
  })
  t.mock.method(globalThis, 'fetch', async () =>
    new Response(JSON.stringify({ choices: [{ message: { content: fakePayload } }] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }),
  )
  const draft = await interpret('mock-key', 'Paneer without onions', null, 'en-IN')
  assert.equal(draft.language, 'en-IN')
  assert.ok(draft.items.some((x) => x.sku === 0))

  // Apply the shared deterministic route guard — MUST exclude Onions (2) even if the provider returned it!
  const { applyAssistGuards } = await import('../lib/buyer-assist-guard.ts')
  const gScoped = applyAssistGuards('Paneer without onions', draft, [], 'en-IN')
  assert.deepEqual(gScoped.draft.items, [{ sku: 0, qty: 1 }], 'Shared guard MUST remove newly excluded Onions (2)')
  assert.deepEqual(gScoped.excludedSkus, [2])

  // Status max(80) cap remains enforced on receiptDraftSchema
  const base = {
    shopOrgId: '10000000-0000-4000-a000-000000000001',
    orderLines: [],
    invoiceLines: [],
    counts: [],
  }
  assert.equal(receiptDraftSchema.safeParse({ ...base, invoicePageStatus: 'x'.repeat(80) }).success, true)
  assert.equal(receiptDraftSchema.safeParse({ ...base, invoicePageStatus: 'x'.repeat(81) }).success, false)
})

test('Phase 4 Recheck Finding 4: Decimals, zero/over-limit, packs-of quantities, HI/MR postpositions, bananas & shared provider guards', async () => {
  const { applyAssistGuards } = await import('../lib/buyer-assist-guard.ts')

  // Decimal / sub-unit oil requests MUST clarify instead of turning into 5 bottles!
  for (const [txt, lang] of [
    ['1.5 litres sunflower oil', 'en-IN'],
    ['0.5 L oil', 'en-IN'],
    ['१.५ लिटर तेल', 'mr-IN'],
    ['0 litres oil', 'en-IN'],
    ['21 litres oil', 'en-IN'],
  ] as const) {
    const res = simulateInterpret(txt, null, [], lang)
    assert.equal(res.draft.items.filter((x) => x.sku === 7).length, 0, `${txt} must NOT add oil silently`)
    assert.ok(res.ambiguousSkus.includes(7), `${txt} must flag oil ambiguous`)
  }

  // "2 packs of 125 g tea" and "2 packs of paneer" MUST propose qty 2
  const tea2 = simulateInterpret('2 packs of 125 g tea', null, [], 'en-IN')
  assert.deepEqual(tea2.draft.items, [{ sku: 8, qty: 2 }])
  const paneer2 = simulateInterpret('2 packs of paneer', null, [], 'en-IN')
  assert.deepEqual(paneer2.draft.items, [{ sku: 0, qty: 2 }])

  // Hindi & Marathi postposition word order MUST keep Paneer (0) and exclude Onions (2)!
  const hiPost = simulateInterpret('प्याज के बिना पनीर', null, [], 'hi-IN')
  assert.deepEqual(hiPost.draft.items, [{ sku: 0, qty: 1 }])
  assert.deepEqual(hiPost.excludedSkus, [2])
  const mrPost = simulateInterpret('कांदा वगळून पनीर', null, [], 'mr-IN')
  assert.deepEqual(mrPost.draft.items, [{ sku: 0, qty: 1 }])
  assert.deepEqual(mrPost.excludedSkus, [2])

  // "paneer and bananas" MUST keep Paneer AND report bananas unsupported
  const ban = simulateInterpret('paneer and bananas', null, [], 'en-IN')
  assert.deepEqual(ban.draft.items, [{ sku: 0, qty: 1 }])
  assert.ok(ban.unsupportedItems.some((u) => /banana|केळ/i.test(u)), `Expected bananas flagged, got ${JSON.stringify(ban.unsupportedItems)}`)

  // Unknown conjunction item ("paneer and dragonfruit") MUST also be surfaced rather than skipped
  const unk = simulateInterpret('paneer and dragonfruit', null, [], 'en-IN')
  assert.deepEqual(unk.draft.items, [{ sku: 0, qty: 1 }])
  assert.ok(unk.unsupportedItems.some((u) => /dragonfruit/i.test(u)), `Expected dragonfruit flagged, got ${JSON.stringify(unk.unsupportedItems)}`)

  // Controlled provider-backed stubs passing through applyAssistGuards:
  // 1) Stub returned both tea sizes for "125 g tea" -> ONLY SKU 8 survives!
  const gTea = applyAssistGuards(
    '125 g tea',
    { language: 'en-IN', question: 'ok', items: [{ sku: 8, qty: 1 }, { sku: 9, qty: 1 }] },
    [],
    'en-IN',
  )
  assert.deepEqual(gTea.draft.items, [{ sku: 8, qty: 1 }])

  // 2) Stub returned onions for new "without onions" instruction -> onions removed & persisted in excludedSkus!
  const gNeg = applyAssistGuards(
    'Paneer without onions',
    { language: 'en-IN', question: 'ok', items: [{ sku: 0, qty: 1 }, { sku: 2, qty: 1 }] },
    [],
    'en-IN',
  )
  assert.deepEqual(gNeg.draft.items, [{ sku: 0, qty: 1 }])
  assert.deepEqual(gNeg.excludedSkus, [2])

  // 3) Stub omitted yogurt for "paneer and yogurt" -> yogurt flagged in unsupportedItems & question!
  const gYog = applyAssistGuards(
    'paneer and yogurt',
    { language: 'en-IN', question: 'Proposal ready.', items: [{ sku: 0, qty: 1 }] },
    [],
    'en-IN',
  )
  assert.deepEqual(gYog.draft.items, [{ sku: 0, qty: 1 }])
  assert.ok(gYog.unsupportedItems.some((u) => /yogurt/i.test(u)))
  assert.match(gYog.draft.question, /yogurt/i)
})

test('Phase 4 Recheck (Dec 25): Unpunctuated speech, leading/contrast negation, half-litre, pack mismatch, segment isolation & maxAttempts=1', async (t) => {
  const { applyAssistGuards } = await import('../lib/buyer-assist-guard.ts')
  const { interpret } = await import('../lib/sarvam.ts')

  // 1. Leading & contrast negations
  for (const [txt, lang] of [
    ['बिना प्याज के पनीर', 'hi-IN'],
    ['without onions, paneer', 'en-IN'],
    ['without onions paneer', 'en-IN'],
    ['पनीर पाहिजे पण कांदा नको', 'mr-IN'],
  ] as const) {
    const sim = simulateInterpret(txt, null, [], lang)
    assert.deepEqual(sim.draft.items, [{ sku: 0, qty: 1 }], `SIM ${txt} must keep Paneer (0)`)
    assert.deepEqual(sim.excludedSkus, [2], `SIM ${txt} must exclude ONLY Onions (2)`)
    const guarded = applyAssistGuards(
      txt,
      { language: lang, question: 'ok', items: [{ sku: 0, qty: 1 }, { sku: 2, qty: 1 }] },
      [],
      lang,
    )
    assert.deepEqual(guarded.draft.items, [{ sku: 0, qty: 1 }], `GUARD ${txt} must drop Onions (2)`)
    assert.deepEqual(guarded.excludedSkus, [2], `GUARD ${txt} must record Onions (2) excluded`)
  }

  // 2. Leading multiple exclusions before comma
  const multiNeg = simulateInterpret('without onions and coriander, paneer', null, [], 'en-IN')
  assert.deepEqual(multiNeg.draft.items, [{ sku: 0, qty: 1 }])
  assert.deepEqual(multiNeg.excludedSkus, [2, 3])

  // 3. Unpunctuated Marathi demo transcript (HIGHEST PRIORITY!) + follow-up correction w/ correct & imperfect stubs
  const unpunct = 'आज दोघांसाठी पनीरची भाजी करायची आहे कांदे घरी आहेत एक लिटर सूर्यफूल तेल पण हवंय'
  const simU = simulateInterpret(unpunct, null, [], 'mr-IN')
  assert.deepEqual(
    simU.draft.items.map((x) => x.sku).sort((a, b) => a - b),
    [0, 1, 3, 6, 7],
    'Unpunctuated Marathi demo must keep Paneer, Tomatoes, Coriander, Masala, Sunflower oil',
  )
  assert.deepEqual(simU.excludedSkus, [2], 'Unpunctuated Marathi demo must exclude ONLY Onions (2)')

  const guardedU = applyAssistGuards(
    unpunct,
    { language: 'mr-IN', question: 'ok', items: [0, 1, 3, 6, 7].map((sku) => ({ sku, qty: 1 })) },
    [],
    'mr-IN',
  )
  assert.deepEqual(guardedU.draft.items.map((x) => x.sku).sort((a, b) => a - b), [0, 1, 3, 6, 7])
  assert.deepEqual(guardedU.excludedSkus, [2])

  // Follow-up correction (correct stub & imperfect stub returning excluded SKUs!)
  const simUCorr = simulateInterpret('कोथिंबीर नको', simU.draft, simU.excludedSkus, 'mr-IN')
  assert.deepEqual(simUCorr.draft.items.map((x) => x.sku).sort((a, b) => a - b), [0, 1, 6, 7])
  assert.deepEqual(simUCorr.excludedSkus, [2, 3])
  const imperfectStub = applyAssistGuards(
    'कोथिंबीर नको',
    { language: 'mr-IN', question: 'ok', items: [0, 1, 2, 3, 6, 7].map((sku) => ({ sku, qty: 1 })) },
    [2],
    'mr-IN',
  )
  assert.deepEqual(imperfectStub.draft.items.map((x) => x.sku).sort((a, b) => a - b), [0, 1, 6, 7])
  assert.deepEqual(imperfectStub.excludedSkus, [2, 3])

  // 4. Half a litre in Marathi, English & Hindi -> ask about 1 L option before adding
  for (const [txt, lang] of [
    ['अर्धा लिटर तेल', 'mr-IN'],
    ['half a litre oil', 'en-IN'],
    ['आधा लीटर तेल', 'hi-IN'],
  ] as const) {
    const res = simulateInterpret(txt, null, [], lang)
    assert.equal(res.draft.items.length, 0, `${txt} must NOT add 1 L oil silently`)
    assert.deepEqual(res.ambiguousSkus, [7])
  }

  // 5. Pack size mismatch (`500 g paneer` vs `200 g`) vs exact match (`200 g paneer`)
  const p500 = simulateInterpret('500 g paneer', null, [], 'en-IN')
  assert.equal(p500.draft.items.length, 0, '500 g paneer must NOT silently add one 200 g pack')
  assert.deepEqual(p500.ambiguousSkus, [0])
  assert.match(p500.draft.question, /200 g/)
  const p200 = simulateInterpret('200 g paneer', null, [], 'en-IN')
  assert.deepEqual(p200.draft.items, [{ sku: 0, qty: 1 }])

  // 6. Product-local matching: `tea 125 g and 250 g paneer` MUST NOT create SKU 9 (250 g tea)!
  const teaAndPan = simulateInterpret('tea 125 g and 250 g paneer', null, [], 'en-IN')
  assert.deepEqual(teaAndPan.draft.items, [{ sku: 8, qty: 1 }])
  assert.deepEqual(teaAndPan.ambiguousSkus, [0])

  // 7. Comma-separated unknown item: `paneer, dragonfruit` flags dragonfruit
  const commaUnk = simulateInterpret('paneer, dragonfruit', null, [], 'en-IN')
  assert.deepEqual(commaUnk.draft.items, [{ sku: 0, qty: 1 }])
  assert.ok(commaUnk.unsupportedItems.some((u) => /dragonfruit/i.test(u)))

  // 8. Strictly capped single-attempt trial option in lib/sarvam.ts
  const prevDisable = process.env.SAMATVA_DISABLE_SARVAM
  delete process.env.SAMATVA_DISABLE_SARVAM
  t.after(() => {
    if (prevDisable === undefined) delete process.env.SAMATVA_DISABLE_SARVAM
    else process.env.SAMATVA_DISABLE_SARVAM = prevDisable
  })
  let calls = 0
  t.mock.method(globalThis, 'fetch', async () => {
    calls += 1
    return new Response(JSON.stringify({ choices: [{ message: { content: 'not-json' }, finish_reason: 'stop' }] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  })
  await assert.rejects(() => interpret('mock-key', 'paneer', null, 'en-IN', { maxAttempts: 1 }), /Invalid basket response/)
  assert.equal(calls, 1, 'maxAttempts: 1 must issue strictly 1 provider request')
})
