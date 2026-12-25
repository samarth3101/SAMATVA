// Local reference logic only. All quantities are individually counted packs.
// Each variant (including pack size) needs its own catalogue ID.
// Only confirmed records should reach this function. No accounting writes.
export type Line = { sku: string; packs: number; paise: number }
export type Receipt = { id: string; sku: string; packs: number }
export type Payment = {
  source: 'audio' | 'sms' | 'merchant'
  merchant: string
  paise: number
  ref?: string
  verified?: boolean
}

function natural(n: number) {
  if (!Number.isSafeInteger(n) || n < 0) throw Error('Invalid or unsafe integer')
  return n
}
function required(s: string) {
  if (typeof s !== 'string' || !s.trim() || s !== s.trim())
    throw Error('Missing or unconfirmed identifier')
  return s
}
function index(lines: Line[]) {
  const result = new Map<string, Line>()
  if (!lines.length) throw Error('Missing order or bill')
  for (const l of lines) {
    const sku = required(l.sku)
    if (result.has(sku)) throw Error('Review duplicate bill or order row')
    if (!natural(l.packs)) throw Error('Empty row')
    natural(l.paise)
    result.set(sku, l)
  }
  return result
}
function total(lines: Line[]) {
  return lines.reduce((sum, l) => natural(sum + natural(l.paise * l.packs)), 0)
}
export function check(order: Line[], bill: Line[], events: Receipt[], countComplete: boolean) {
  const want = index(order),
    billed = index(bill)
  const receipts = new Map<string, Receipt>()
  const stock = new Map<string, number>()
  for (const e of events) {
    required(e.sku)
    required(e.id)
    if (!natural(e.packs)) throw Error('Empty receipt')
    const old = receipts.get(e.id)
    if (old) {
      if (old.sku !== e.sku || old.packs !== e.packs) throw Error('Conflicting receipt ID')
      continue
    }
    receipts.set(e.id, e)
    stock.set(e.sku, natural((stock.get(e.sku) ?? 0) + e.packs))
  }
  const rows = Array.from(new Set([...want.keys(), ...billed.keys(), ...stock.keys()])).map((sku) => {
    const o = want.get(sku),
      b = billed.get(sku)
    const ordered = o?.packs ?? 0,
      invoiced = b?.packs ?? 0
    const received = stock.get(sku) ?? (countComplete ? 0 : null)
    const flags: string[] = []
    if (!o) flags.push('UNORDERED_VARIANT')
    if (ordered !== invoiced) flags.push('ORDER_BILL_QUANTITY')
    if (o && b && o.paise !== b.paise) flags.push('RATE_CHANGED')
    if (!countComplete) flags.push('COUNT_PENDING')
    else if (received !== invoiced) flags.push('BILL_RECEIPT_QUANTITY')
    return {
      sku,
      ordered,
      invoiced,
      received,
      flags,
      shortAtBillRatePaise:
        countComplete && received !== null && b
          ? natural(Math.max(0, invoiced - received) * b.paise)
          : null,
    }
  })
  return {
    orderPaise: total(order),
    billPaise: total(bill),
    rows,
    reviewRequired: rows.some((r) => r.flags.length > 0),
  }
}
// Merchant means an already verified server-side transaction record.
// A caller cannot establish authenticity by setting a boolean. This is a fixture,
// not a payment provider integration. Returns candidates, never a paid status.
export function candidates(merchant: string, expectedPaise: number, signals: Payment[]) {
  required(merchant)
  if (!natural(expectedPaise)) throw Error('Invalid amount')
  const refs = new Map<string, number>()
  for (const p of signals) {
    if (p.source !== 'merchant' || p.verified !== true || p.merchant !== merchant || !p.ref?.trim())
      continue
    const ref = required(p.ref)
    if (refs.has(ref) && refs.get(ref) !== p.paise) throw Error('Conflicting payment reference')
    refs.set(ref, natural(p.paise))
  }
  const matching = [...refs].filter(([, value]) => value === expectedPaise).map(([ref]) => ref)
  return {
    matching,
    status:
      matching.length === 0 ? 'UNVERIFIED' : matching.length === 1 ? 'CONFIRM_ALLOCATION' : 'AMBIGUOUS',
  }
}
