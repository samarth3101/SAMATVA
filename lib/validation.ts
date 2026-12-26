import { MAX_CHECKOUT_LINES, MAX_CHECKOUT_QTY, MAX_ENQUIRY_QTY } from './checkout-limits.ts'
import { z } from 'zod'

export const uuidSchema = z.string().uuid('Invalid identifier.')
export const idempotencyKeySchema = z
  .string()
  .trim()
  .min(8, 'Missing request idempotency key.')
  .max(128, 'Idempotency key is too long.')
  .regex(/^[A-Za-z0-9._:-]+$/, 'Invalid idempotency key format.')

// Separate catalogue ID bounds from per-request line counts (Phase 5B).
export const skuSchema = z.number().int().min(0).max(999_999)
export const packQtySchema = z.number().int().min(1).max(MAX_CHECKOUT_QTY)
export const wholeCountSchema = z.number().int().min(0).max(19998)
export const positivePaiseSchema = z.number().int().min(1).max(100_000_000)
export const nonNegPaiseSchema = z.number().int().min(0).max(100_000_000)

export const signInSchema = z.object({
  email: z.string().trim().email('Enter a valid email address.').max(254),
  password: z.string().min(1, 'Enter your password.').max(256),
  next: z.string().optional(),
})

export const signUpSchema = z.object({
  displayName: z
    .string()
    .trim()
    .min(2, 'Enter your name (at least 2 characters).')
    .max(120, 'Name must be 120 characters or fewer.'),
  email: z.string().trim().email('Enter a valid email address.').max(254),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters.')
    .max(128, 'Password must be 128 characters or fewer.')
    .regex(/[A-Za-z]/, 'Password must include a letter.')
    .regex(/[0-9]/, 'Password must include a number.'),
})

export const forgotPasswordSchema = z.object({
  email: z.string().trim().email('Enter a valid email address.').max(254),
})

export const resetPasswordSchema = z.object({
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters.')
    .max(128, 'Password must be 128 characters or fewer.')
    .regex(/[A-Za-z]/, 'Password must include a letter.')
    .regex(/[0-9]/, 'Password must include a number.'),
})

export const createOrgSchema = z.object({
  kind: z.enum(['shop', 'supplier']),
  name: z.string().trim().min(2, 'Enter a business name.').max(120),
  locality: z.string().trim().min(2, 'Enter a locality or city.').max(120),
  deliveryWindowLabel: z.string().trim().min(2).max(60).optional(),
})

export const orderItemSchema = z.object({
  sku: skuSchema,
  qty: packQtySchema,
})

export const quoteRequestSchema = z.object({
  items: z
    .array(orderItemSchema)
    .min(1, 'Add at least one item to your basket.')
    .max(MAX_CHECKOUT_LINES)
    .refine((items) => new Set(items.map((x) => x.sku)).size === items.length, {
      message: 'Duplicate products are not allowed.',
    }),
  mode: z.enum(['pickup', 'pool']),
})

export const placeOrderSchema = quoteRequestSchema
  .extend({
    shopOrgId: uuidSchema,
    expectedTotalPaise: nonNegPaiseSchema,
    expectedSlotId: uuidSchema.nullable().optional(),
    expectedWindowLabel: z.string().trim().min(2).max(60).nullable().optional(),
    expectedLines: z
      .array(
        z.object({
          sku: skuSchema,
          qty: packQtySchema,
          unitPricePaise: positivePaiseSchema,
        }),
      )
      .min(1)
      .max(MAX_CHECKOUT_LINES),
    buyerNote: z.string().trim().max(240).optional().default(''),
    idempotencyKey: idempotencyKeySchema,
  })
  .superRefine((val, ctx) => {
    if (val.mode === 'pool' && (!val.expectedSlotId || !val.expectedWindowLabel)) {
      ctx.addIssue({
        code: 'custom',
        message: 'Refresh your quote to bind the selected delivery slot before ordering.',
      })
    }
    if (val.expectedLines.length !== val.items.length) {
      ctx.addIssue({
        code: 'custom',
        message: 'Refresh your quote to bind every line price before ordering.',
      })
    }
  })

export const orderTransitionSchema = z.object({
  action: z.enum(['accept', 'ready', 'handoff', 'decline', 'cancel', 'confirm_terms']),
  expectedVersion: z.number().int().min(1),
  expectedTotalPaise: nonNegPaiseSchema.optional(),
  reason: z.string().trim().max(240).optional(),
  idempotencyKey: idempotencyKeySchema,
})

export const slotUpdateSchema = z.object({
  shopOrgId: uuidSchema,
  slotId: uuidSchema,
  capacity: z.number().int().min(0).max(100),
  isOpen: z.boolean(),
  expectedVersion: z.number().int().min(1),
})

export const createSlotSchema = z.object({
  shopOrgId: uuidSchema,
  slotDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD date format.'),
  windowLabel: z.string().trim().min(2, 'Enter a window label, e.g. 2–4 pm.').max(60),
  capacity: z.number().int().min(1).max(100),
  routeCostPaise: nonNegPaiseSchema.optional().default(3000),
  freeGroupThreshold: z.number().int().min(1).max(20).optional().default(3),
})

export const docLineSchema = z.object({
  sku: skuSchema,
  qty: z.number().int().min(1).max(9999),
  ratePaise: nonNegPaiseSchema,
  sourceLabel: z.string().trim().max(120).optional().default(''),
})

export const draftDocLineSchema = z.object({
  sku: z.number().int().min(-1).max(999_999).nullable().optional().default(-1),
  qty: z.number().int().min(1).max(9999).nullable().optional().default(null),
  ratePaise: nonNegPaiseSchema.nullable().optional().default(null),
  sourceLabel: z.string().trim().max(120).optional().default(''),
  sourceSize: z.string().trim().max(48).optional().default(''),
  unresolved: z.boolean().optional().default(false),
})

export const draftOriginSchema = z
  .enum(['sample_fixture', 'manual', 'simulated_provider', 'sarvam_extract'])
  .optional()
  .default('manual')

export const receiptDraftSchema = z.object({
  shopOrgId: uuidSchema,
  draftId: uuidSchema.nullable().optional(),
  expectedRevision: z.number().int().min(1).nullable().optional(),
  supplierOrgId: uuidSchema.nullable().optional(),
  supplierName: z.string().trim().max(120).optional().default(''),
  poNumber: z.string().trim().max(96).optional().default(''),
  invoiceNumber: z.string().trim().max(96).optional().default(''),
  orderTotalPaise: nonNegPaiseSchema.nullable().optional(),
  invoiceTotalPaise: nonNegPaiseSchema.nullable().optional(),
  orderLines: z.array(draftDocLineSchema).max(12).default([]),
  invoiceLines: z.array(draftDocLineSchema).max(12).default([]),
  counts: z
    .array(
      z.object({
        rowIndex: z.number().int().min(0).max(11).optional(),
        sku: z.number().int().min(-1).max(999_999).nullable().optional().default(-1),
        physicalQty: z.number().int().min(0).max(9999).nullable(),
        substitutionApproved: z.boolean().optional().default(false),
      }),
    )
    .max(12)
    .default([]),
  documentIds: z.array(uuidSchema).max(2).optional().default([]),
  orderDocumentId: uuidSchema.nullable().optional(),
  invoiceDocumentId: uuidSchema.nullable().optional(),
  orderPageOrigin: draftOriginSchema,
  invoicePageOrigin: draftOriginSchema,
  orderPageStatus: z.string().trim().max(80).optional().default('Manual entry'),
  invoicePageStatus: z.string().trim().max(80).optional().default('Manual entry'),
})

export const confirmReceiptSchema = z
  .object({
    shopOrgId: uuidSchema,
    supplierOrgId: uuidSchema.nullable().optional(),
    supplierName: z.string().trim().min(1, 'Enter a supplier name.').max(120),
    poNumber: z.string().trim().min(1, 'Enter the order number.').max(96),
    invoiceNumber: z.string().trim().min(1, 'Enter the invoice number.').max(96),
    orderTotalPaise: nonNegPaiseSchema,
    invoiceTotalPaise: nonNegPaiseSchema,
    orderLines: z.array(docLineSchema).min(1).max(12),
    invoiceLines: z.array(docLineSchema).min(1).max(12),
    counts: z
      .array(
        z.object({
          sku: skuSchema,
          physicalQty: z.number().int().min(0).max(9999),
          substitutionApproved: z.boolean().optional().default(false),
        }),
      )
      .min(1)
      .max(12),
    countComplete: z.literal(true),
    approveChanges: z.boolean(),
    shareWithSupplier: z.boolean().optional().default(false),
    documentIds: z.array(uuidSchema).max(2).optional().default([]),
    orderDocumentId: uuidSchema.nullable().optional(),
    invoiceDocumentId: uuidSchema.nullable().optional(),
    draftId: uuidSchema.nullable().optional(),
    expectedDraftRevision: z.number().int().min(1).nullable().optional(),
    idempotencyKey: idempotencyKeySchema,
  })
  .superRefine((val, ctx) => {
    const invSkus = val.invoiceLines.map((l) => l.sku)
    const countSkus = val.counts.map((c) => c.sku)
    if (new Set(invSkus).size !== invSkus.length) {
      ctx.addIssue({ code: 'custom', message: 'Duplicate SKU rows on invoice.' })
    }
    if (new Set(countSkus).size !== countSkus.length) {
      ctx.addIssue({ code: 'custom', message: 'Duplicate count rows are not allowed.' })
    }
    const invSet = new Set(invSkus)
    const countSet = new Set(countSkus)
    if (invSet.size !== countSet.size || invSkus.some((s) => !countSet.has(s))) {
      ctx.addIssue({
        code: 'custom',
        message: 'Provide exactly one verified physical count for every invoiced SKU. Save a draft for unfinished counts.',
      })
    }
  })

export const resolveHeldSchema = z.object({
  heldId: uuidSchema,
  expectedVersion: z.number().int().min(1),
  action: z.enum(['release', 'return']),
  note: z.string().trim().max(240).optional().default(''),
  idempotencyKey: idempotencyKeySchema,
})

export const linkSearchSchema = z.object({
  kind: z.enum(['shop', 'supplier']),
  query: z.string().trim().max(80).optional().default(''),
})

export const linkRequestSchema = z.object({
  shopOrgId: uuidSchema,
  supplierOrgId: uuidSchema,
})

export const linkRespondSchema = z.object({
  linkId: uuidSchema,
  approve: z.boolean(),
})

export const claimShareSchema = z.object({
  claimId: uuidSchema,
  supplierOrgId: uuidSchema,
  expectedVersion: z.number().int().min(1),
  note: z.string().trim().max(400).optional().default(''),
  idempotencyKey: idempotencyKeySchema,
})

export const supplierClaimReplySchema = z.object({
  claimId: uuidSchema,
  expectedVersion: z.number().int().min(1),
  action: z.enum(['acknowledge', 'propose_correction']),
  promisedQty: z.number().int().min(0).max(9999).optional(),
  promisedDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD date format.')
    .optional(),
  correctionQty: z.number().int().min(0).max(9999).optional(),
  note: z.string().trim().max(400).optional().default(''),
  idempotencyKey: idempotencyKeySchema,
})

export const arrivalSchema = z.object({
  claimId: uuidSchema,
  expectedVersion: z.number().int().min(1),
  arrivedQty: z.number().int().min(1).max(9999),
  note: z.string().trim().max(240).optional().default(''),
  idempotencyKey: idempotencyKeySchema,
})

export const mixedRestockSchema = z.object({
  claimId: uuidSchema,
  expectedVersion: z.number().int().min(1),
  newPoNumber: z.string().trim().min(1).max(96),
  newInvoiceNumber: z.string().trim().min(1).max(96),
  newOrderedQty: z.number().int().min(1).max(9999),
  newRatePaise: nonNegPaiseSchema,
  totalUnloadedQty: z.number().int().min(1).max(19998),
  note: z.string().trim().max(240).optional().default(''),
  idempotencyKey: idempotencyKeySchema,
})

export const memberManageSchema = z.object({
  organizationId: uuidSchema,
  action: z.enum(['revoke', 'invite_by_email']),
  memberUserId: uuidSchema.optional(),
  email: z.string().trim().email().max(254).optional(),
  role: z.enum(['manager', 'staff']).optional(),
})

export const offerPriceSchema = z.object({
  shopOrgId: uuidSchema,
  sku: skuSchema,
  retailPricePaise: positivePaiseSchema,
  active: z.boolean(),
})

export function parseRupeesToPaise(raw: string): number {
  const text = raw.trim()
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(text)) {
    throw new Error('Enter a valid rupee amount (up to 2 decimals).')
  }
  const [whole, frac = ''] = text.split('.')
  return Number(whole) * 100 + Number(frac.padEnd(2, '0'))
}

export const createWorkspaceV2Schema = z.object({
  name: z.string().trim().min(2, 'Enter a business name.').max(120),
  locality: z.string().trim().min(2, 'Enter a locality or city.').max(120),
  capabilities: z
    .array(z.enum(['buy', 'sell_retail', 'sell_wholesale', 'service_provider', 'procure']))
    .min(1, 'Choose at least one business capability.'),
  deliveryWindowLabel: z.string().trim().min(2).max(60).optional(),
})

export const createVariantSchema = z.object({
  saveAsDraft: z.boolean().default(false),
  draftId: uuidSchema.nullish(),
  revision: z.number().int().positive().nullish(),
  orgId: uuidSchema,
  categorySlug: z.string().trim().min(2).max(62).regex(/^[a-z0-9][a-z0-9-]*$/),
  nameEn: z.string().trim().min(2).max(120),
  unitLabel: z.string().trim().min(1).max(48),
  nameMr: z.string().trim().max(120).optional().default(''),
  nameHi: z.string().trim().max(120).optional().default(''),
  aliases: z.array(z.string().trim().min(1).max(60)).max(12).optional().default([]),
  attributes: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional().default({}),
  retailPricePaise: positivePaiseSchema.nullable().optional(),
  initialStock: z.number().int().min(0).max(50000).optional(),
  cartonSize: z.number().int().min(2).max(1000).nullable().optional(),
  cartonLabel: z.string().trim().max(60).nullable().optional(),
}).refine(d => Boolean(d.revision) === Boolean(d.draftId), 'Reopen this draft to continue.')
  .refine(d => d.saveAsDraft || (d.retailPricePaise != null && d.initialStock != null),
    'Enter a retail price and opening stock before publishing.')

export const createServiceSchema = z.object({
  orgId: uuidSchema,
  title: z.string().trim().min(2).max(120),
  description: z.string().trim().max(400).optional().default(''),
  scopeText: z.string().trim().max(240).optional().default(''),
  serviceArea: z.string().trim().min(2).max(120),
  timingLabel: z.string().trim().min(2).max(80).optional().default('By appointment'),
  indicativePricePaise: nonNegPaiseSchema.nullable().optional(),
  quoteRequired: z.boolean().optional().default(true),
})

export const availabilityEnquirySchema = z.object({
  shopOrgId: uuidSchema,
  sku: skuSchema,
  requestedQty: z.number().int().min(1).max(MAX_ENQUIRY_QTY),
  requestedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  pickupLocation: z.string().trim().min(2).max(120),
  fulfilmentMode: z
    .literal('pickup', {
      error: 'Availability enquiries currently support shop pickup only. Use /market for slot-based shared delivery.',
    })
    .optional()
    .default('pickup'),
  buyerNote: z.string().trim().max(240).optional().default(''),
  idempotencyKey: idempotencyKeySchema,
})

export const procurementRequestSchema = z.object({
  retailerOrgId: uuidSchema,
  supplierOrgId: uuidSchema,
  sku: skuSchema,
  requestedQty: z.number().int().min(1).max(50000),
  cartonSize: z.number().int().min(1).max(1000).optional().default(1),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  note: z.string().trim().max(240).optional().default(''),
  sourceEnquiryId: uuidSchema.nullable().optional(),
  send: z.boolean().optional().default(true),
})

export const supplierQuoteSchema = z.object({
  procurementRequestId: uuidSchema,
  cartons: z.number().int().min(1).max(1000),
  unitsPerCarton: z.number().int().min(1).max(1000),
  unitPricePaise: positivePaiseSchema,
  deliveryFeePaise: nonNegPaiseSchema.optional().default(0),
  arrivalWindow: z.string().trim().min(2).max(80),
  expiresAt: z.string().datetime(),
  note: z.string().trim().max(240).optional().default(''),
})

export const respondSupplierQuoteSchema = z.object({
  quoteId: uuidSchema,
  approve: z.boolean(),
  expectedVersion: z.number().int().min(1),
  idempotencyKey: idempotencyKeySchema,
})

export const receiveProcurementSchema = z.object({
  procurementRequestId: uuidSchema,
  invoiceNumber: z.string().trim().min(1).max(96),
  receivedUnits: z.number().int().min(0).max(50000),
  note: z.string().trim().max(240).optional().default(''),
  shareClaim: z.boolean().optional().default(false),
  idempotencyKey: idempotencyKeySchema,
})

export const offerEnquirySchema = z.object({
  enquiryId: uuidSchema,
  windowLabel: z.string().trim().min(2).max(80),
  expiresAt: z.string().datetime(),
  expectedVersion: z.number().int().min(1),
})

export const respondEnquirySchema = z.object({
  enquiryId: uuidSchema,
  confirm: z.boolean(),
  expectedVersion: z.number().int().min(1),
  idempotencyKey: idempotencyKeySchema,
})

export const serviceEnquirySchema = z.object({
  serviceListingId: uuidSchema,
  requestedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  serviceArea: z.string().trim().min(2).max(120),
  scopeNote: z.string().trim().max(300).optional().default(''),
  idempotencyKey: idempotencyKeySchema.optional(),
})

export const quoteServiceEnquirySchema = z.object({
  enquiryId: uuidSchema,
  quotedPricePaise: nonNegPaiseSchema,
  proposedSlotLabel: z.string().trim().min(2).max(80),
  expiresAt: z.string().datetime(),
  providerNote: z.string().trim().max(240).optional().default(''),
  expectedVersion: z.number().int().min(1),
})

export const respondServiceEnquirySchema = z.object({
  enquiryId: uuidSchema,
  accept: z.boolean(),
  expectedVersion: z.number().int().min(1),
})

export function extractPgError(error: unknown): { message: string; status: number; code?: string } {
  const err = error as { message?: string; code?: string; details?: string } | null
  const raw = err?.message || 'Request failed.'
  const code = err?.code

  if (raw.includes('SERVICE_NO_CHECKOUT')) {
    return {
      message: raw.replace(/^[A-Z_]+:\s*/, ''),
      status: 400,
      code: 'SERVICE_NO_CHECKOUT',
    }
  }
  if (raw.includes('INVALID_ITEM')) {
    return {
      message: raw.replace(/^[A-Z_]+:\s*/, ''),
      status: 400,
      code: 'INVALID_ITEM',
    }
  }

  if (raw.includes('UNSUPPORTED_FULFILMENT')) {
    return {
      message: raw.replace(/^[A-Z_]+:\s*/, ''),
      status: 400,
      code: 'UNSUPPORTED_FULFILMENT',
    }
  }

  if (raw.includes('QUOTE_EXPIRED')) {
    return {
      message: raw.replace(/^[A-Z_]+:\s*/, ''),
      status: 409,
      code: 'QUOTE_EXPIRED',
    }
  }

  if (raw.includes('IDEMPOTENCY_PAYLOAD_MISMATCH')) {
    return {
      message: 'This idempotency key was already used with different request details.',
      status: 409,
      code: 'IDEMPOTENCY_PAYLOAD_MISMATCH',
    }
  }
  if (raw.includes('QUOTE_CHANGED')) {
    return {
      message: 'Prices or delivery fee changed. Refresh your quote and confirm again.',
      status: 409,
      code: 'QUOTE_CHANGED',
    }
  }
  if (raw.includes('INSUFFICIENT_STOCK')) {
    return {
      message: 'Not enough available packs to accept this order. Decline or adjust stock first.',
      status: 409,
      code: 'INSUFFICIENT_STOCK',
    }
  }
  if (raw.includes('SLOT_EXPIRED')) {
    return {
      message: raw.replace(/^[A-Z_]+:\s*/, ''),
      status: 409,
      code: 'SLOT_EXPIRED',
    }
  }
  if (raw.includes('SLOT_FULL')) {
    return {
      message: 'This shared delivery slot is full. No packs were reserved.',
      status: 409,
      code: 'SLOT_FULL',
    }
  }
  if (raw.includes('STALE_DOCUMENT')) {
    return {
      message: raw.replace(/^[A-Z_]+:\s*/, ''),
      status: 409,
      code: 'STALE_DOCUMENT',
    }
  }
  if (raw.includes('STALE_VERSION')) {
    return {
      message: 'This record was updated elsewhere. Refreshing latest state and try again.',
      status: 409,
      code: 'STALE_VERSION',
    }
  }
  if (raw.includes('DUPLICATE_INVOICE') || code === '23505') {
    return {
      message: 'Duplicate record detected. Check the existing ledger entry before retrying.',
      status: 409,
      code: 'DUPLICATE_RECORD',
    }
  }
  if (raw.includes('DUPLICATE_PO')) {
    return {
      message: 'A purchase order with that number already exists for this supplier.',
      status: 409,
      code: 'DUPLICATE_PO',
    }
  }
  if (raw.includes('APPROVAL_REQUIRED')) {
    return {
      message: 'Review and approve order/invoice differences before confirming.',
      status: 400,
      code: 'APPROVAL_REQUIRED',
    }
  }
  if (raw.includes('UNAUTHENTICATED') || code === '42501') {
    return { message: 'You are not authorized for this action.', status: 403, code: 'FORBIDDEN' }
  }
  if (raw.includes('FORBIDDEN')) {
    return { message: 'You do not have permission for this business or record.', status: 403, code: 'FORBIDDEN' }
  }
  if (raw.includes('NOT_FOUND')) {
    return { message: 'Record not found.', status: 404, code: 'NOT_FOUND' }
  }
  if (raw.includes('INCOMPLETE_COUNT')) {
    return {
      message: raw.replace(/^[A-Z_]+:\s*/, ''),
      status: 400,
      code: 'INCOMPLETE_COUNT',
    }
  }
  if (raw.includes('INVALID_TRANSITION') || raw.includes('INVALID_QUANTITY') || raw.includes('INVALID_INPUT')) {
    return { message: raw.replace(/^[A-Z_]+:\s*/, ''), status: 400, code: 'INVALID_REQUEST' }
  }
  if (raw.includes('EMAIL_NOT_VERIFIED')) {
    return { message: 'Verify your email address before creating a business workspace.', status: 403, code: 'EMAIL_NOT_VERIFIED' }
  }
  if (raw.includes('RATE_LIMITED')) {
    return { message: 'Too many requests. Please wait a moment and try again.', status: 429, code: 'RATE_LIMITED' }
  }
  if (code === '23514') {
    return { message: 'Request violates an inventory or accounting constraint.', status: 409, code: 'CONSTRAINT_VIOLATION' }
  }
  return { message: raw.slice(0, 220), status: 400, code }
}
