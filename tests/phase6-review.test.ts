import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildDraftReadbackText,
  draftLinePayloadHash,
  resolveRequestDraft,
} from '../lib/request-draft.ts'
import { summarizeInvoiceBalance } from '../lib/invoice-lookup.ts'
import { pickTopHomeTask } from '../lib/activity-priority.ts'
import type { ActivityItemDTO, CatalogVariantDTO, ServiceListingDTO } from '../lib/types.ts'

process.env.SAMATVA_DISABLE_SARVAM = '1'
delete process.env.SARVAM_API_KEY
globalThis.fetch = async () => {
  throw new Error('Outbound network disabled in review regression tests')
}

const CATALOG: CatalogVariantDTO[] = [
  { sku: 0, code: 'paneer', name_en: 'Paneer', unit_label: '200 g', name_mr: 'पनीर', name_hi: 'पनीर', sort_order: 0, item_kind: 'product' },
  {
    sku: 10,
    code: 'a5-notebook-unit',
    product_id: 'prod-nb',
    name_en: 'A5 ruled notebook',
    unit_label: '1 unit (100 pages)',
    name_mr: 'A5 वही (100 पाने)',
    name_hi: 'A5 नोटबुक (100 पन्ने)',
    aliases: ['notebook', 'vahi', 'wahi', 'ruled', 'a5', '100 pages', 'copy'],
    sort_order: 10,
    item_kind: 'product',
  },
  {
    sku: 12,
    code: 'basmati-rice-5kg',
    product_id: 'prod-rice',
    name_en: 'Basmati rice (kitchen pack)',
    unit_label: '5 kg bag',
    name_mr: 'बासमती तांदूळ 5 kg',
    name_hi: 'बासमती चावल 5 kg',
    aliases: ['basmati', 'rice', 'kitchen rice', 'bulk rice'],
    sort_order: 12,
    item_kind: 'product',
  },
]

const SERVICES: ServiceListingDTO[] = [
  {
    id: '11111111-1111-4111-8111-111111111111',
    provider_org_id: '30000000-0000-4000-a000-000000000003',
    provider_name: 'Pune Bindery Studio',
    variant_sku: 11,
    title: 'Document spiral binding',
    description: 'Spiral binding for reports',
    scope_text: 'Up to 200 pages per copy',
    service_area: 'Kothrud, Pune',
    timing_label: 'Sat 11 am–5 pm',
    indicative_price_paise: 6000,
    quote_required: true,
    active: true,
  },
]

const SATURDAY_IST = new Date('2026-12-26T04:40:00Z')

test('Review F3 · "30 notebooks without binding" excludes binding service', () => {
  const d = resolveRequestDraft({
    text: '30 notebooks without binding',
    language: 'en-IN',
    source: 'typed',
    scope: { workspaceId: null, actingAs: 'personal' },
    catalog: CATALOG,
    services: SERVICES,
    now: SATURDAY_IST,
  })
  assert.equal(d.lines.filter((l) => l.kind === 'service').length, 0, JSON.stringify(d.lines))
  assert.equal(d.lines.find((l) => l.kind === 'goods')?.count, 30)
})

test('Review F3 · "thermal binding for two reports" never silently substitutes spiral binding (even if description mentions thermal)', () => {
  const seededLikeServices: ServiceListingDTO[] = [
    {
      ...SERVICES[0]!,
      description: 'Clean A4/A5 spiral or thermal binding for reports, notes and portfolios.',
    },
  ]
  const d = resolveRequestDraft({
    text: 'thermal binding for two reports',
    language: 'en-IN',
    source: 'typed',
    scope: { workspaceId: null, actingAs: 'personal' },
    catalog: CATALOG,
    services: seededLikeServices,
    now: SATURDAY_IST,
  })
  const svc = d.lines.find((l) => l.kind === 'service')
  assert.equal(svc?.listingId ?? null, null, `Must not silently map thermal binding to spiral listing: ${JSON.stringify(svc)}`)
  assert.ok(d.questions.some((q) => q.field === 'service'), 'Must clarify/report unavailable thermal binding')
})

test('Review F3 · "30 notebooks and 2 spiral bindings" recognizes plural binding & count 2', () => {
  const d = resolveRequestDraft({
    text: '30 notebooks and 2 spiral bindings',
    language: 'en-IN',
    source: 'typed',
    scope: { workspaceId: null, actingAs: 'personal' },
    catalog: CATALOG,
    services: SERVICES,
    now: SATURDAY_IST,
  })
  const goods = d.lines.find((l) => l.kind === 'goods')
  const svc = d.lines.find((l) => l.kind === 'service')
  assert.equal(goods?.count, 30)
  assert.ok(svc, `Expected service line for plural "2 spiral bindings", got ${JSON.stringify(d.lines)}`)
  assert.equal(svc?.count, 2, `Expected count=2 on service line, got ${JSON.stringify(svc)}`)
})

test('Review F4 · Separate Marathi corrections preserve unrelated lines ("वह्या २४ करा" then "बाइंडिंग नको")', () => {
  const initial = resolveRequestDraft({
    text: 'मला शनिवारी ३० ए५ वह्या हव्या आहेत आणि दोन प्रोजेक्ट्सचं स्पायरल बाइंडिंग करून घ्यायचं आहे.',
    language: 'mr-IN',
    source: 'typed',
    scope: { workspaceId: null, actingAs: 'personal' },
    catalog: CATALOG,
    services: SERVICES,
    now: SATURDAY_IST,
  })
  assert.equal(initial.lines.length, 2)

  const turn1 = resolveRequestDraft({
    text: 'वह्या २४ करा',
    language: 'mr-IN',
    source: 'typed',
    scope: { workspaceId: null, actingAs: 'personal' },
    catalog: CATALOG,
    services: SERVICES,
    previous: initial,
    now: SATURDAY_IST,
  })
  assert.equal(turn1.lines.length, 2, `Turn 1 lost service line: ${JSON.stringify(turn1.lines)}`)
  assert.equal(turn1.lines.find((l) => l.kind === 'goods')?.count, 24, `Turn 1 wrong qty: ${JSON.stringify(turn1.lines)}`)
  assert.equal(turn1.lines.find((l) => l.kind === 'service')?.count, 2, `Turn 1 changed service: ${JSON.stringify(turn1.lines)}`)

  const turn2 = resolveRequestDraft({
    text: 'बाइंडिंग नको',
    language: 'mr-IN',
    source: 'typed',
    scope: { workspaceId: null, actingAs: 'personal' },
    catalog: CATALOG,
    services: SERVICES,
    previous: turn1,
    now: SATURDAY_IST,
  })
  assert.equal(turn2.lines.length, 1, `Turn 2 must leave only notebooks: ${JSON.stringify(turn2.lines)}`)
  assert.equal(turn2.lines[0].kind, 'goods')
  assert.equal(turn2.lines[0].count, 24, `Turn 2 corrupted qty: ${JSON.stringify(turn2.lines)}`)
})

test('Review F4 · Unclear correction preserves previous draft and asks for clarification', () => {
  const initial = resolveRequestDraft({
    text: '30 notebooks and binding for 2 reports',
    language: 'en-IN',
    source: 'typed',
    scope: { workspaceId: null, actingAs: 'personal' },
    catalog: CATALOG,
    services: SERVICES,
    now: SATURDAY_IST,
  })
  const unclear = resolveRequestDraft({
    text: 'maybe later',
    language: 'en-IN',
    source: 'typed',
    scope: { workspaceId: null, actingAs: 'personal' },
    catalog: CATALOG,
    services: SERVICES,
    previous: initial,
    now: SATURDAY_IST,
  })
  assert.equal(unclear.lines.length, 2, `Unclear follow-up wiped previous draft: ${JSON.stringify(unclear)}`)
  assert.ok(unclear.questions.length > 0, 'Unclear follow-up must ask a clarifying question')
})

test('Review F5 · Personal scope never returns shop workspace tasks as top home task', () => {
  const items: ActivityItemDTO[] = [
    {
      id: 'enq-shop',
      kind: 'availability_enquiry',
      title: '30 × A5 ruled notebook',
      subtitle: 'Kiran Stationery',
      status: 'open',
      ownerLabel: 'Kiran Stationery',
      href: '/procurement',
      timestamp: '2026-12-26T04:00:00Z',
      workspaceId: '30000000-0000-4000-a000-000000000001',
      actingMode: 'sell_retail',
      bucket: 'needs_you',
      priorityRank: 2,
    },
  ]
  const top = pickTopHomeTask(items, null, 'personal')
  assert.equal(top, null, `Personal scope leaked shop task: ${JSON.stringify(top)}`)
})

test('Recheck B3 · Duplicate invoice reference across two suppliers asks which supplier', () => {
  const res = summarizeInvoiceBalance(
    'check ST-118 balance',
    [
      {
        id: 'inv-a',
        invoice_number: 'ST-118',
        shop_org_id: 'shop-1',
        supplier_org_id: 'sup-a',
        supplier_name: 'Sahyadri Traders',
        total_paise: 240000,
        newly_billed_paise: 240000,
        status: 'reconciled',
      },
      {
        id: 'inv-b',
        invoice_number: 'ST-118',
        shop_org_id: 'shop-1',
        supplier_org_id: 'sup-b',
        supplier_name: 'Deccan Paper',
        total_paise: 120000,
        newly_billed_paise: 120000,
        status: 'discrepancy',
      },
    ] as Parameters<typeof summarizeInvoiceBalance>[1],
    [],
  )
  assert.equal(res.mode, 'clarify', `Duplicate invoice ref must clarify supplier, got: ${JSON.stringify(res)}`)
  assert.match(res.message, /Sahyadri Traders|Deccan Paper|supplier/i)
})

test('Recheck B3 · Zero newly billed never falls back to invoice total', () => {
  const res = summarizeInvoiceBalance(
    'ST-200 balance',
    [
      {
        id: 'inv-zero',
        invoice_number: 'ST-200',
        shop_org_id: 'shop-1',
        supplier_org_id: 'sup-a',
        total_paise: 30000,
        newly_billed_paise: 0,
        status: 'reconciled',
      },
    ],
    [],
  )
  assert.equal(res.mode, 'matched')
  assert.equal(res.matches[0]?.billedPaise, 0, `Zero newly billed must stay 0, got ${res.matches[0]?.billedPaise}`)
  assert.match(res.message, /₹0 newly billed/i, `Message must clearly show ₹0 newly billed, got: ${res.message}`)
  assert.match(res.message, /₹300 total/i, `Message must distinguish ₹300 total, got: ${res.message}`)
})

test('Recheck B3 · Supplier viewer gets /supplier link; shop viewer gets /merchant link', () => {
  const invs = [
    {
      id: 'inv-118',
      invoice_number: 'ST-118',
      shop_org_id: 'shop-asha',
      supplier_org_id: 'sup-sahyadri',
      total_paise: 240000,
      newly_billed_paise: 240000,
      status: 'reconciled',
    },
  ]
  const supRes = summarizeInvoiceBalance('ST-118', invs, [], {
    activeWorkspaceId: 'sup-sahyadri',
    actingMode: 'sell_wholesale',
    supplierOrgIds: ['sup-sahyadri'],
    shopOrgIds: [],
  } as never)
  assert.match(supRes.matches[0]?.href ?? '', /^\/supplier\?org=sup-sahyadri/, `Supplier must get /supplier link, got ${supRes.matches[0]?.href}`)

  const shopRes = summarizeInvoiceBalance('ST-118', invs, [], {
    activeWorkspaceId: 'shop-asha',
    actingMode: 'sell_retail',
    supplierOrgIds: [],
    shopOrgIds: ['shop-asha'],
  } as never)
  assert.match(shopRes.matches[0]?.href ?? '', /^\/merchant\?org=shop-asha&tab=2&focus=inv-118/, `Shop must get focused /merchant link, got ${shopRes.matches[0]?.href}`)
})

test('Recheck Quote Readback · Ambiguous "each" asks for explicit choice; resolved quote speaks ₹410 / ₹110 summary', async () => {
  const { applyQuotePriceBasis } = await import('../lib/request-draft.ts')
  const d = resolveRequestDraft({
    text: 'Quote ₹30 each, two packs of six, ₹50 delivery',
    language: 'en-IN',
    source: 'typed',
    scope: { workspaceId: 'sup-1', actingAs: 'sell_wholesale' },
    catalog: CATALOG,
    services: SERVICES,
    now: SATURDAY_IST,
  })
  assert.equal(d.intent, 'supplier_quote_draft')
  assert.equal(d.quoteDraft?.priceBasis, 'ambiguous')
  const ambigSpoken = buildDraftReadbackText(d, CATALOG)
  assert.match(ambigSpoken, /Clarify price basis/i)
  assert.match(ambigSpoken, /₹410/)
  assert.match(ambigSpoken, /₹110/)

  const unitDraft = { ...d, quoteDraft: applyQuotePriceBasis(d.quoteDraft!, 'per_unit') }
  const spokenUnit = buildDraftReadbackText(unitDraft, CATALOG)
  assert.match(spokenUnit, /2.*6/, `Quote readback must mention 2 packs of 6: ${spokenUnit}`)
  assert.match(spokenUnit, /₹30/)
  assert.match(spokenUnit, /₹50/)
  assert.match(spokenUnit, /₹410/)

  const packDraft = { ...d, quoteDraft: applyQuotePriceBasis(d.quoteDraft!, 'per_pack') }
  const spokenPack = buildDraftReadbackText(packDraft, CATALOG)
  assert.match(spokenPack, /per pack/i)
  assert.match(spokenPack, /₹110/)
})

test('Recheck B3 · Natural invoice queries with explicit ref route to invoice_balance intent', () => {
  for (const q of ['check ST-118 balance', 'ST-118', 'How much is still due on ST-118?']) {
    const d = resolveRequestDraft({
      text: q,
      language: 'en-IN',
      source: 'typed',
      scope: { workspaceId: '10000000-0000-4000-a000-000000000001', actingAs: 'sell_retail' },
      catalog: CATALOG,
      services: SERVICES,
      now: SATURDAY_IST,
    })
    assert.equal(d.intent, 'invoice_balance', `Expected invoice_balance for "${q}", got ${d.intent}`)
  }
})

test('Recovery · Unrelated notebook correction preserves unchanged service pendingOps (pending & sent)', () => {
  const initial = resolveRequestDraft({
    text: '30 notebooks and binding for two reports',
    language: 'en-IN',
    source: 'typed',
    scope: { workspaceId: null, actingAs: 'personal' },
    catalog: CATALOG,
    services: SERVICES,
    now: SATURDAY_IST,
  })
  const goods = initial.lines.find((l) => l.kind === 'goods')!
  const svc = initial.lines.find((l) => l.kind === 'service')!
  const withOps = {
    ...initial,
    sharedDate: '2026-12-28',
    sharedLocation: 'Pune',
    pendingOps: {
      [goods.lineId]: {
        key: 'enq-goods-old',
        hash: draftLinePayloadHash(goods, '2026-12-28', 'Pune'),
        state: 'sent' as const,
        text: 'Sent earlier',
      },
      [svc.lineId]: {
        key: 'svc-bind-keep',
        hash: draftLinePayloadHash(svc, '2026-12-28', 'Pune'),
        state: 'pending' as const,
      },
    },
  }
  const corrected = resolveRequestDraft({
    text: 'Change notebooks to 24',
    language: 'en-IN',
    source: 'typed',
    scope: { workspaceId: null, actingAs: 'personal' },
    catalog: CATALOG,
    services: SERVICES,
    previous: withOps,
    now: SATURDAY_IST,
  })
  assert.equal(corrected.pendingOps?.[svc.lineId]?.key, 'svc-bind-keep', 'Unchanged service op key must survive correction')
  assert.equal(corrected.pendingOps?.[svc.lineId]?.state, 'pending')
  assert.equal(corrected.pendingOps?.[goods.lineId], undefined, 'Modified goods line must drop its old op key')

  const unclear = resolveRequestDraft({
    text: 'maybe later',
    language: 'en-IN',
    source: 'typed',
    scope: { workspaceId: null, actingAs: 'personal' },
    catalog: CATALOG,
    services: SERVICES,
    previous: withOps,
    now: SATURDAY_IST,
  })
  assert.equal(unclear.pendingOps?.[svc.lineId]?.key, 'svc-bind-keep', 'Unclear follow-up must keep service op key')
  assert.equal(unclear.pendingOps?.[goods.lineId]?.state, 'sent', 'Unclear follow-up must keep sent goods state')
})
