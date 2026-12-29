import test from 'node:test'
import assert from 'node:assert/strict'
import {
  formatPaise,
  getCanonicalLoopbackRedirect,
  isLocalOriginRequest,
  isSameOriginRequest,
  isSarvamDisabled,
  isSarvamEnabled,
  safeInternalPath,
} from '../lib/config.ts'
import { checkRateLimit, resetRateLimitsForTests } from '../lib/rate-limit.ts'
import {
  confirmReceiptSchema,
  createSlotSchema,
  extractPgError,
  mixedRestockSchema,
  parseRupeesToPaise,
  placeOrderSchema,
  receiptDraftSchema,
  resolveHeldSchema,
  signUpSchema,
} from '../lib/validation.ts'
import { sarvam } from '../lib/sarvam.ts'
import { extract } from '../lib/document.ts'

test('safeInternalPath blocks open redirects and protocol-relative URLs', () => {
  assert.equal(safeInternalPath('/merchant?org=123'), '/merchant?org=123')
  assert.equal(safeInternalPath('https://evil.example/phish'), '/home')
  assert.equal(safeInternalPath('//evil.example/phish'), '/home')
  assert.equal(safeInternalPath('/\\evil.example'), '/home')
  assert.equal(safeInternalPath('/ok\nheader'), '/home')
  assert.equal(safeInternalPath('/market'), '/market')
  assert.equal(safeInternalPath(undefined), '/home')
})

test('same-origin and local-origin CSRF guards reject mismatched origins', () => {
  const localOk = new Request('http://127.0.0.1:3000/api/x', {
    headers: { origin: 'http://127.0.0.1:3000', host: '127.0.0.1:3000' },
  })
  assert.equal(isSameOriginRequest(localOk), true)
  assert.equal(isLocalOriginRequest(localOk), true)

  const crossSite = new Request('http://127.0.0.1:3000/api/x', {
    headers: { origin: 'https://attacker.example', host: '127.0.0.1:3000' },
  })
  assert.equal(isSameOriginRequest(crossSite), false)
  assert.equal(isLocalOriginRequest(crossSite), false)

  const missingOrigin = new Request('http://127.0.0.1:3000/api/x', {
    headers: { host: '127.0.0.1:3000' },
  })
  assert.equal(isSameOriginRequest(missingOrigin), false)
})

test('integer paise parser and formatter avoid float drift', () => {
  assert.equal(parseRupeesToPaise('150'), 15000)
  assert.equal(parseRupeesToPaise('2400.5'), 240050)
  assert.equal(parseRupeesToPaise('12.34'), 1234)
  assert.throws(() => parseRupeesToPaise('-10'))
  assert.throws(() => parseRupeesToPaise('10.123'))
  assert.throws(() => parseRupeesToPaise('1e3'))
  assert.equal(formatPaise(240000), '₹2,400')
  assert.equal(formatPaise(30050), '₹300.50')
})

test('rate limiter enforces window cap and recovers after window expiry', () => {
  resetRateLimitsForTests()
  const t0 = 1_000_000
  assert.equal(checkRateLimit('k', 2, 60, t0).allowed, true)
  assert.equal(checkRateLimit('k', 2, 60, t0 + 1000).allowed, true)
  const blocked = checkRateLimit('k', 2, 60, t0 + 2000)
  assert.equal(blocked.allowed, false)
  assert.ok(blocked.retryAfterSeconds > 0)
  assert.equal(checkRateLimit('k', 2, 60, t0 + 61_000).allowed, true)
})

test('Zod validation blocks duplicate SKUs, bad passwords, and invalid quantities', () => {
  assert.equal(
    placeOrderSchema.safeParse({
      shopOrgId: '10000000-0000-4000-a000-000000000001',
      items: [
        { sku: 0, qty: 1 },
        { sku: 0, qty: 2 },
      ],
      mode: 'pool',
      expectedTotalPaise: 1000,
      idempotencyKey: 'ord-12345678',
    }).success,
    false,
  )
  assert.equal(
    signUpSchema.safeParse({
      displayName: 'Test User',
      email: 'test@samatva.local',
      password: 'short',
    }).success,
    false,
  )
  assert.equal(
    confirmReceiptSchema.safeParse({
      shopOrgId: '10000000-0000-4000-a000-000000000001',
      supplierName: 'Sahyadri',
      poNumber: 'PO-025',
      invoiceNumber: 'ST-118',
      orderTotalPaise: 240000,
      invoiceTotalPaise: 240000,
      orderLines: [{ sku: 9, qty: 6, ratePaise: 10000 }],
      invoiceLines: [{ sku: 8, qty: 12, ratePaise: 5000 }],
      counts: [{ sku: 8, physicalQty: null }],
      countComplete: false,
      approveChanges: true,
      idempotencyKey: 'rcpt-12345678',
    }).success,
    false,
  )
  // Reject missing, duplicate and extraneous SKU count rows on final confirmation
  const baseRcpt = {
    shopOrgId: '10000000-0000-4000-a000-000000000001',
    supplierName: 'Sahyadri',
    poNumber: 'PO-025',
    invoiceNumber: 'ST-118',
    orderTotalPaise: 240000,
    invoiceTotalPaise: 240000,
    orderLines: [{ sku: 9, qty: 6, ratePaise: 10000 }, { sku: 7, qty: 12, ratePaise: 15000 }],
    invoiceLines: [{ sku: 8, qty: 12, ratePaise: 5000 }, { sku: 7, qty: 12, ratePaise: 15000 }],
    countComplete: true as const,
    approveChanges: true,
    idempotencyKey: 'rcpt-12345678',
  }
  assert.equal(confirmReceiptSchema.safeParse({ ...baseRcpt, counts: [{ sku: 8, physicalQty: 12 }] }).success, false)
  assert.equal(confirmReceiptSchema.safeParse({ ...baseRcpt, counts: [{ sku: 8, physicalQty: 12 }, { sku: 8, physicalQty: 12 }] }).success, false)
  assert.equal(confirmReceiptSchema.safeParse({ ...baseRcpt, counts: [{ sku: 8, physicalQty: 12 }, { sku: 7, physicalQty: 10 }, { sku: 0, physicalQty: 1 }] }).success, false)
  assert.equal(confirmReceiptSchema.safeParse({ ...baseRcpt, counts: [{ sku: 8, physicalQty: 12 }, { sku: 7, physicalQty: 0 }] }).success, true)

  // Resumable receipt draft accepts null counts cleanly AND preserves incomplete rows (Defect 1)
  assert.equal(
    receiptDraftSchema.safeParse({
      shopOrgId: '10000000-0000-4000-a000-000000000001',
      invoiceLines: [{ sku: 8, qty: 12, ratePaise: 5000 }, { sku: 7, qty: 12, ratePaise: 15000 }],
      counts: [{ sku: 8, physicalQty: null }, { sku: 7, physicalQty: 2 }],
    }).success,
    true,
  )
  assert.equal(
    receiptDraftSchema.safeParse({
      shopOrgId: '10000000-0000-4000-a000-000000000001',
      orderLines: [
        { sku: 9, qty: 6, ratePaise: 10000, sourceLabel: 'Tea 250 g' },
        { sku: -1, qty: null, ratePaise: null, sourceLabel: 'Unmatched' },
      ],
      invoiceLines: [
        { sku: 8, qty: 12, ratePaise: null, sourceLabel: 'Tea 125 g' },
        { sku: -1, qty: 12, ratePaise: 15000, sourceLabel: 'Unmatched pack' },
        { sku: 7, qty: null, ratePaise: 15000, sourceLabel: 'Sunflower oil 1 L' },
      ],
      counts: [
        { rowIndex: 0, sku: 8, physicalQty: null },
        { rowIndex: 1, sku: -1, physicalQty: 0 },
        { rowIndex: 2, sku: 7, physicalQty: 10 },
      ],
    }).success,
    true,
  )
  // Final confirmation must stay STRICT and reject incomplete/unmatched rows
  assert.equal(
    confirmReceiptSchema.safeParse({
      ...baseRcpt,
      invoiceLines: [{ sku: 8, qty: 12, ratePaise: null }, { sku: 7, qty: 12, ratePaise: 15000 }],
      counts: [{ sku: 8, physicalQty: 12 }, { sku: 7, physicalQty: 10 }],
    }).success,
    false,
  )
  assert.equal(
    confirmReceiptSchema.safeParse({
      ...baseRcpt,
      invoiceLines: [{ sku: -1, qty: 12, ratePaise: 5000 }, { sku: 7, qty: 12, ratePaise: 15000 }],
      counts: [{ sku: -1, physicalQty: 12 }, { sku: 7, physicalQty: 10 }],
    }).success,
    false,
  )

  // placeOrderSchema requires slot binding for pool orders and matching expectedLines
  assert.equal(
    placeOrderSchema.safeParse({
      shopOrgId: '10000000-0000-4000-a000-000000000001',
      items: [{ sku: 0, qty: 1 }],
      mode: 'pool',
      expectedTotalPaise: 8600,
      expectedLines: [{ sku: 0, qty: 1, unitPricePaise: 8600 }],
      idempotencyKey: 'ord-12345678',
    }).success,
    false,
  )
  assert.equal(
    placeOrderSchema.safeParse({
      shopOrgId: '10000000-0000-4000-a000-000000000001',
      items: [{ sku: 0, qty: 1 }],
      mode: 'pool',
      expectedTotalPaise: 8600,
      expectedSlotId: '10000000-0000-4000-b000-000000000001',
      expectedWindowLabel: '2–4 pm',
      expectedLines: [{ sku: 0, qty: 1, unitPricePaise: 8600 }],
      idempotencyKey: 'ord-12345678',
    }).success,
    true,
  )
  assert.equal(
    resolveHeldSchema.safeParse({
      heldId: '10000000-0000-4000-a000-000000000099',
      expectedVersion: 1,
      action: 'release',
      idempotencyKey: 'held-12345678',
    }).success,
    true,
  )
  assert.equal(
    createSlotSchema.safeParse({
      shopOrgId: '10000000-0000-4000-a000-000000000001',
      slotDate: '2026-12-26',
      windowLabel: '4–6 pm',
      capacity: 4,
    }).success,
    true,
  )
  assert.equal(
    mixedRestockSchema.safeParse({
      claimId: '30000000-0000-4000-a000-000000000001',
      expectedVersion: 1,
      newPoNumber: 'PO-026',
      newInvoiceNumber: 'ST-119',
      newOrderedQty: 12,
      newRatePaise: 15000,
      totalUnloadedQty: 14,
      idempotencyKey: 'mix-12345678',
    }).success,
    true,
  )
})

test('getCanonicalLoopbackRedirect unifies localhost and 127.0.0.1 on the same port only', () => {
  const prev = process.env.NEXT_PUBLIC_SITE_URL
  process.env.NEXT_PUBLIC_SITE_URL = 'http://127.0.0.1:3526'
  try {
    assert.equal(
      getCanonicalLoopbackRedirect('http://localhost:3526/register?a=1', 'localhost:3526'),
      'http://127.0.0.1:3526/register?a=1',
    )
    assert.equal(
      getCanonicalLoopbackRedirect('http://127.0.0.1:3526/register', '127.0.0.1:3526'),
      null,
    )
    assert.equal(
      getCanonicalLoopbackRedirect('http://localhost:9999/register', 'localhost:9999'),
      null,
    )
    assert.equal(
      getCanonicalLoopbackRedirect('http://evil.example:3526/register', 'evil.example:3526'),
      null,
    )
  } finally {
    if (prev === undefined) delete process.env.NEXT_PUBLIC_SITE_URL
    else process.env.NEXT_PUBLIC_SITE_URL = prev
  }
})

test('extractPgError maps database constraint errors to clear HTTP statuses', () => {
  assert.equal(extractPgError({ message: 'INCOMPLETE_COUNT: count missing' }).status, 400)
  assert.equal(extractPgError({ message: 'INSUFFICIENT_STOCK: none left' }).status, 409)
  assert.equal(extractPgError({ message: 'SLOT_FULL: full' }).status, 409)
  assert.equal(extractPgError({ message: 'IDEMPOTENCY_PAYLOAD_MISMATCH: diff' }).status, 409)
  assert.equal(extractPgError({ message: 'FORBIDDEN: nope' }).status, 403)
  assert.equal(extractPgError({ message: 'EMAIL_NOT_VERIFIED: verify' }).status, 403)
  assert.equal(extractPgError({ code: '23505', message: 'duplicate key' }).status, 409)
})

test('SAMATVA_DISABLE_SARVAM=1 hard-blocks outbound Sarvam requests even when a key is present', async (t) => {
  const prevDisable = process.env.SAMATVA_DISABLE_SARVAM
  const prevKey = process.env.SARVAM_API_KEY
  process.env.SAMATVA_DISABLE_SARVAM = '1'
  process.env.SARVAM_API_KEY = 'synthetic-fake-key'
  const spy = t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('UNEXPECTED_NETWORK_CALL')
  })
  try {
    assert.equal(isSarvamDisabled(), true)
    assert.equal(isSarvamEnabled(), false)
    await assert.rejects(sarvam('synthetic-fake-key', 'speech-to-text', {}), /disabled/)
    await assert.rejects(
      extract('synthetic-fake-key', new File(['x'], 'p.png', { type: 'image/png' }), 'en-IN'),
      /disabled/,
    )
    assert.equal(spy.mock.callCount(), 0)
  } finally {
    if (prevDisable === undefined) delete process.env.SAMATVA_DISABLE_SARVAM
    else process.env.SAMATVA_DISABLE_SARVAM = prevDisable
    if (prevKey === undefined) delete process.env.SARVAM_API_KEY
    else process.env.SARVAM_API_KEY = prevKey
  }
})

test('an active limiter window survives repeated lookups at full capacity', () => {
  resetRateLimitsForTests()
  for (let i = 0; i < 4096; i++) checkRateLimit(String(i), 1, 60, 1000)
  assert.equal(checkRateLimit('0', 1, 60, 2000).allowed, false)
  assert.equal(checkRateLimit('1', 1, 60, 3000).allowed, false)
  assert.equal(checkRateLimit('0', 1, 60, 61000).allowed, true)
  resetRateLimitsForTests()
})
