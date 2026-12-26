import assert from 'node:assert/strict'
import test from 'node:test'
import { resolveNaturalDateIst } from '../lib/date-resolve.ts'
import {
  buildDraftReadbackText,
  parseSupplierQuoteDraftText,
  requestDraftSchema,
  resolveRequestDraft,
} from '../lib/request-draft.ts'
import { computeFirstMissingSetup, pickTopHomeTask, sortActivityTasks } from '../lib/activity-priority.ts'
import { formatRupees, friendlyStatusLabel, t } from '../lib/i18n.ts'
import { buildStageAccounting } from '../lib/provider-usage.ts'
import type { ActivityItemDTO, CatalogVariantDTO, ServiceListingDTO, WorkspaceDTO } from '../lib/types.ts'

process.env.SAMATVA_DISABLE_SARVAM = '1'
delete process.env.SARVAM_API_KEY
globalThis.fetch = async () => {
  throw new Error('Outbound network disabled in Phase 6 unit tests')
}

const CATALOG: CatalogVariantDTO[] = [
  { sku: 0, code: 'paneer', name_en: 'Paneer', unit_label: '200 g', name_mr: 'पनीर', name_hi: 'पनीर', sort_order: 0, item_kind: 'product' },
  { sku: 1, code: 'tomato', name_en: 'Tomatoes', unit_label: '500 g', name_mr: 'टोमॅटो', name_hi: 'टमाटर', sort_order: 1, item_kind: 'product' },
  { sku: 2, code: 'onion', name_en: 'Onions', unit_label: '500 g', name_mr: 'कांदे', name_hi: 'प्याज', sort_order: 2, item_kind: 'product' },
  { sku: 3, code: 'coriander', name_en: 'Coriander', unit_label: '1 bunch', name_mr: 'कोथिंबीर', name_hi: 'धनिया', sort_order: 3, item_kind: 'product' },
  { sku: 6, code: 'masala', name_en: 'Garam masala', unit_label: '100 g', name_mr: 'गरम मसाला', name_hi: 'गरम मसाला', sort_order: 6, item_kind: 'product' },
  { sku: 7, code: 'oil', name_en: 'Sunflower oil', unit_label: '1 L', name_mr: 'सूर्यफूल तेल', name_hi: 'सूरजमुखी तेल', sort_order: 7, item_kind: 'product' },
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
    sku: 14,
    code: 'a5-notebook-carton-12',
    product_id: 'prod-nb',
    name_en: 'A5 ruled notebook',
    unit_label: '1 carton of 12',
    name_mr: 'A5 वही कार्टन (12 नग)',
    name_hi: 'A5 नोटबुक कार्टन (12 पीस)',
    aliases: ['notebook carton', '12 pack notebook'],
    sort_order: 14,
    item_kind: 'product',
    attributes: { units_per_carton: 12 },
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
  {
    sku: 13,
    code: 'opc53-cement-50kg',
    product_id: 'prod-cement',
    name_en: 'OPC 53 Grade Cement',
    unit_label: '50 kg bag',
    name_mr: 'सिमेंट OPC 53 (50 kg)',
    name_hi: 'सीमेंट OPC 53 (50 kg)',
    aliases: ['cement', 'opc 53', '50 kg cement', 'building'],
    sort_order: 13,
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

// 2026-12-26 is Saturday in IST
const SATURDAY_IST = new Date('2026-12-26T04:40:00Z')

test('Phase 6 · IST date resolution detects ambiguous weekday when today is Saturday and crosses midnight cleanly', () => {
  const ambig = resolveNaturalDateIst('मला शनिवारी ३० वह्या हव्या आहेत', SATURDAY_IST, 'mr-IN')
  assert.equal(ambig.ambiguous, true)
  assert.equal(ambig.isoDate, null)
  assert.deepEqual(
    ambig.candidates.map((c) => c.iso),
    ['2026-12-26', '2027-01-02'],
  )

  const preMidnight = resolveNaturalDateIst('tomorrow', new Date('2026-12-25T18:29:00Z'), 'en-IN')
  const postMidnight = resolveNaturalDateIst('tomorrow', new Date('2026-12-25T18:31:00Z'), 'en-IN')
  assert.equal(preMidnight.isoDate, '2026-12-26')
  assert.equal(postMidnight.isoDate, '2026-12-27')
})

test('Phase 6 · Marathi school-project request splits into independent goods + service lines and handles scoped corrections', () => {
  const sentence = 'मला शनिवारी ३० ए५ वह्या हव्या आहेत आणि दोन प्रोजेक्ट्सचं स्पायरल बाइंडिंग करून घ्यायचं आहे.'
  const draft = resolveRequestDraft({
    text: sentence,
    language: 'mr-IN',
    source: 'typed',
    scope: { workspaceId: null, actingAs: 'personal' },
    catalog: CATALOG,
    services: SERVICES,
    now: SATURDAY_IST,
  })
  const goods = draft.lines.find((l) => l.kind === 'goods')
  const service = draft.lines.find((l) => l.kind === 'service')
  assert.ok(goods && goods.sku === 10 && goods.count === 30, `Expected 30 A5 notebooks, got ${JSON.stringify(goods)}`)
  assert.ok(service && service.count === 2, `Expected 2 report bindings, got ${JSON.stringify(service)}`)
  assert.ok(draft.questions.some((q) => q.field === 'date'), 'Saturday on Saturday must ask date confirmation')
  assert.equal(requestDraftSchema.safeParse(draft).success, true, 'Draft must validate cleanly against requestDraftSchema (including UUID lineIds)')

  // Equivalent simulated transcript matches identically
  const txDraft = resolveRequestDraft({
    text: sentence,
    language: 'mr-IN',
    source: 'transcript',
    scope: { workspaceId: null, actingAs: 'personal' },
    catalog: CATALOG,
    services: SERVICES,
    now: SATURDAY_IST,
  })
  assert.deepEqual(
    txDraft.lines.map((l) => [l.kind, l.count]),
    draft.lines.map((l) => [l.kind, l.count]),
  )

  // Ambiguous correction with >1 line asks which line
  const ambigEdit = resolveRequestDraft({
    text: 'Make that 24',
    language: 'en-IN',
    source: 'typed',
    scope: { workspaceId: null, actingAs: 'personal' },
    catalog: CATALOG,
    services: SERVICES,
    previous: draft,
    now: SATURDAY_IST,
  })
  assert.ok(ambigEdit.questions.some((q) => q.field === 'count'))

  // Scoped correction: change notebooks to 24 and remove binding
  const edited = resolveRequestDraft({
    text: 'Keep the notebooks, change notebooks to 24 and remove binding',
    language: 'en-IN',
    source: 'typed',
    scope: { workspaceId: null, actingAs: 'personal' },
    catalog: CATALOG,
    services: SERVICES,
    previous: draft,
    now: SATURDAY_IST,
  })
  assert.equal(edited.lines.length, 1)
  assert.equal(edited.lines[0].kind, 'goods')
  assert.equal(edited.lines[0].count, 24)
  assert.match(edited.changes.join(' '), /24/)
  assert.match(edited.changes.join(' '), /Removed binding/i)

  const rb = buildDraftReadbackText(edited, CATALOG)
  assert.match(rb, /24/)
  assert.doesNotMatch(rb, /undefined/i)
})

test('Phase 6 · All 6B intents: meal exclusions, Hindi cement, 25 kg basmati pack choice, tasks, invoice balance, ₹410 quote, Devanagari in EN mode', () => {
  const meal = resolveRequestDraft({
    text: 'दोन जणांसाठी पनीरची भाजी. कांदे घरी आहेत.',
    language: 'mr-IN',
    source: 'typed',
    scope: { workspaceId: null, actingAs: 'personal' },
    catalog: CATALOG,
    services: SERVICES,
  })
  assert.ok(meal.exclusions.includes(2), 'Onions must be excluded')
  assert.ok(meal.lines.some((l) => l.kind === 'goods' && l.sku === 0), 'Paneer must be included')

  const cement = resolveRequestDraft({
    text: 'मुझे 50 किलो वाले सीमेंट के दो बैग चाहिए।',
    language: 'hi-IN',
    source: 'typed',
    scope: { workspaceId: null, actingAs: 'personal' },
    catalog: CATALOG,
    services: SERVICES,
  })
  const cLine = cement.lines.find((l) => l.kind === 'goods' && l.sku === 13)
  assert.ok(cLine && cLine.count === 2, `Expected 2 x 50 kg cement, got ${JSON.stringify(cement.lines)}`)

  const rice = resolveRequestDraft({
    text: 'I need 25 kg basmati for the kitchen.',
    language: 'en-IN',
    source: 'typed',
    scope: { workspaceId: null, actingAs: 'personal' },
    catalog: CATALOG,
    services: SERVICES,
  })
  assert.ok(rice.lines.some((l) => l.kind === 'goods' && l.count === 5 && l.sku === null && l.candidateSkus[0] === 12))
  assert.ok(rice.questions.some((q) => q.field === 'pack' && q.message.includes('5 × 5 kg')))

  const mrInEn = resolveRequestDraft({
    text: '३० वह्या',
    language: 'en-IN',
    source: 'typed',
    scope: { workspaceId: null, actingAs: 'personal' },
    catalog: CATALOG,
    services: SERVICES,
  })
  assert.equal(mrInEn.lines.length, 1)
  assert.equal(mrInEn.lines[0].kind === 'goods' ? mrInEn.lines[0].sku : -1, 10)
  assert.equal(mrInEn.lines[0].count, 30)

  const twoVahya = resolveRequestDraft({
    text: 'दोन वह्या',
    language: 'mr-IN',
    source: 'typed',
    scope: { workspaceId: null, actingAs: 'personal' },
    catalog: CATALOG,
    services: SERVICES,
  })
  assert.equal(twoVahya.lines.length, 1)
  assert.equal(twoVahya.lines[0].count, 2)

  const tasks = resolveRequestDraft({
    text: 'What needs my approval?',
    language: 'en-IN',
    source: 'typed',
    scope: { workspaceId: null, actingAs: 'personal' },
    catalog: CATALOG,
    services: SERVICES,
  })
  assert.equal(tasks.intent, 'show_tasks')

  const inv = resolveRequestDraft({
    text: 'What is still due on this invoice?',
    language: 'en-IN',
    source: 'typed',
    scope: { workspaceId: null, actingAs: 'personal' },
    catalog: CATALOG,
    services: SERVICES,
  })
  assert.equal(inv.intent, 'invoice_balance')

  const ambigQuote = parseSupplierQuoteDraftText('Quote ₹30 each, two packs of six, ₹50 delivery')
  assert.equal(ambigQuote?.priceBasis, 'ambiguous')
  assert.equal(ambigQuote?.unitRatePaise, null)
  assert.equal(ambigQuote?.enteredRatePaise, 3000)

  const unitQuote = parseSupplierQuoteDraftText('Quote ₹30 per unit, two packs of six, ₹50 delivery')
  assert.deepEqual(unitQuote, {
    cartons: 2,
    unitsPerCarton: 6,
    totalUnits: 12,
    priceBasis: 'per_unit',
    enteredRatePaise: 3000,
    unitRatePaise: 3000,
    packRatePaise: null,
    rateDivisionRemainderPaise: 0,
    deliveryFeePaise: 5000,
    goodsSubtotalPaise: 36000,
    deliveredTotalPaise: 41000,
  })

  const packQuote = parseSupplierQuoteDraftText('Quote ₹30 per pack, two packs of six, ₹50 delivery')
  assert.deepEqual(packQuote, {
    cartons: 2,
    unitsPerCarton: 6,
    totalUnits: 12,
    priceBasis: 'per_pack',
    enteredRatePaise: 3000,
    unitRatePaise: 500,
    packRatePaise: 3000,
    rateDivisionRemainderPaise: 0,
    deliveryFeePaise: 5000,
    goodsSubtotalPaise: 6000,
    deliveredTotalPaise: 11000,
  })
})

test('Phase 6 · Activity priority ordering, capability-gated setup hints, i18n, and accounting retries/polls', () => {
  const items: ActivityItemDTO[] = [
    { id: 'c', kind: 'order', title: 'Done', subtitle: '', status: 'Completed', ownerLabel: 'Closed', href: '/market', timestamp: '2026-12-26T04:00:00Z', bucket: 'completed', priorityRank: 4 },
    { id: 'w', kind: 'order', title: 'Waiting', subtitle: '', status: 'Requested', ownerLabel: 'Shop', href: '/market', timestamp: '2026-12-26T04:10:00Z', bucket: 'waiting', priorityRank: 3 },
    { id: 'p2', kind: 'procurement_request', title: 'Reply', subtitle: '', status: 'sent', ownerLabel: 'Sup', href: '/procurement', timestamp: '2026-12-26T04:20:00Z', bucket: 'needs_you', priorityRank: 2, workspaceId: 'org-1', actingMode: 'sell_wholesale' },
    { id: 'p1', kind: 'claim', title: 'Shortage', subtitle: '', status: 'shared', ownerLabel: 'You', href: '/merchant', timestamp: '2026-12-26T03:00:00Z', bucket: 'needs_you', priorityRank: 1, workspaceId: 'org-1', actingMode: 'sell_retail' },
  ]
  const sorted = sortActivityTasks(items)
  assert.deepEqual(sorted.map((i) => i.id), ['p1', 'p2', 'w', 'c'])
  assert.equal(pickTopHomeTask(items, 'org-1', 'sell_wholesale')?.id, 'p2')

  const ws: WorkspaceDTO[] = [
    { organization_id: 'org-svc', kind: 'shop', slug: 's', name: 'Bindery', locality: 'Pune', role: 'owner', capabilities: ['service_provider'] },
  ]
  const hint = computeFirstMissingSetup(ws, {}, {}, {})
  assert.equal(hint?.buttonLabel, 'Offer a service')

  assert.equal(formatRupees(41000), '₹410')
  assert.equal(formatRupees(135000), '₹1,350')
  assert.equal(friendlyStatusLabel('partially_received', 'en-IN'), 'Partially received')
  assert.equal(t('mr-IN', 'nav_ask'), 'विचारा')

  const acct = buildStageAccounting('document_extract', 'live', 3, 2, { retriesUsed: 1, pollAttempts: 4 })
  assert.equal(acct.retriesUsed, 1)
  assert.equal(acct.pollAttempts, 4)
  assert.equal(acct.trialSingleAttempt, false)
})
