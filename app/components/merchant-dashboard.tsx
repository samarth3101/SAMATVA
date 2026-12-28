'use client'

import { BusinessBrief } from './business-brief'
import { DictateNote } from './voice-tools'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowRight,
  Camera,
  Check,
  ClipboardList,
  Copy,
  PackageCheck,
  Plus,
  RefreshCw,
  Save,
  ScanLine,
  Search,
  Share2,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { ConnectedShell } from './connected-shell'
import { DuskHero, PackComparisonVisual } from './design-primitives'
import { usePrivateRealtimeSync } from '../../lib/supabase/realtime'
import { formatPaise } from '../../lib/config'
import { businessDateIso, formatIstDate, formatIstDateTime } from '../../lib/timezone'
import { receiptCatalogue, compareReceipt } from '../../lib/receipt-display'
import { editable, samples, type DraftPage } from '../../lib/delivery'
import { parseRupeesToPaise } from '../../lib/validation'
import type {
  DraftOrigin,
  HeldStockItemDTO,
  ReceiptDraftDTO,
  ShopOrderDTO,
  ShopWorkspacePayload,
  SupplierClaimDTO,
  WorkspaceDTO,
} from '../../lib/types'

function makeKey(prefix: string) {
  return `${prefix}-${crypto.randomUUID()}`
}

function emptyDraft(): DraftPage {
  return editable({
    reference: '',
    total: null,
    rows: [{ name: '', size: '', quantity: null, rate: null }],
  })
}

function todayIso() {
  return businessDateIso()
}

async function prepareDocumentPhoto(file: File): Promise<{
  dataUrl: string
  blob: Blob
  filename: string
  mime: 'image/jpeg' | 'image/png'
}> {
  if (!['image/jpeg', 'image/png'].includes(file.type) || file.size > 12_500_000) {
    throw new Error('Choose a JPEG or PNG image up to 12 MB.')
  }
  const img = await createImageBitmap(file)
  const scale = Math.min(1, 1950 / Math.max(img.width, img.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(img.width * scale)
  canvas.height = Math.round(img.height * scale)
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = 'white'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
  img.close()
  const dataUrl = canvas.toDataURL('image/jpeg', 0.9)
  const blob = await (await fetch(dataUrl)).blob()
  return {
    dataUrl,
    blob,
    filename: file.name || 'upload.jpg',
    mime: 'image/jpeg',
  }
}

function formatSheetStatus(base: string, edited: boolean): string {
  const clean = base.replace(/(\s*·\s*edited)+$/gi, '').trim() || 'Manual entry'
  const out = edited ? `${clean} · edited` : clean
  return out.length <= 80 ? out : `${out.slice(0, 71).trim()} · edited`
}

function splitSavedStatus(raw: string | undefined | null): { base: string; edited: boolean } {
  const val = (raw ?? '').trim()
  if (!val) return { base: 'Manual entry', edited: false }
  const edited = /·\s*edited$/i.test(val)
  const base = val.replace(/(\s*·\s*edited)+$/gi, '').trim() || 'Manual entry'
  return { base, edited }
}

function computeChangesExist(order: DraftPage, bill: DraftPage): boolean {
  const oMap = new Map<number, { qty: string; rate: string }>()
  for (const r of order.rows) {
    if (r.sku < 0) return true
    oMap.set(r.sku, { qty: r.qty.trim(), rate: r.rate.trim() })
  }
  const bSet = new Set<number>()
  for (const r of bill.rows) {
    if (r.sku < 0) return true
    bSet.add(r.sku)
    const o = oMap.get(r.sku)
    if (!o) return true
    try {
      if (Number(o.qty) !== Number(r.qty) || parseRupeesToPaise(o.rate) !== parseRupeesToPaise(r.rate)) {
        return true
      }
    } catch {
      return true
    }
  }
  for (const sku of oMap.keys()) {
    if (!bSet.has(sku)) return true
  }
  return false
}

export function MerchantDashboard({
  userId,
  displayName,
  preferredLanguage,
  preferenceVersion,
  initialTab = 0,
  initialFocus,
  providerMode = 'simulated',
  workspaces,
  initialData,
}: {
  userId?: string
  displayName: string
  preferredLanguage?: string
  preferenceVersion?: number
  initialTab?: 0 | 1 | 2 | 3
  initialFocus?: string
  providerMode?: 'simulated' | 'live'
  workspaces: WorkspaceDTO[]
  initialData: ShopWorkspacePayload
}) {
  const [data, setData] = useState(initialData)
  const catalogue = useMemo(() => receiptCatalogue(data.variants), [data.variants])
  const [tab, setTab] = useState<0 | 1 | 2 | 3>(initialTab)
  useEffect(() => {
    setTab(initialTab)
  }, [initialTab])
  useEffect(() => {
    if (!initialFocus || tab !== 2) return
    const el = document.querySelector('[data-focused="true"]')
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }, [initialFocus, tab, data.invoices.length, data.claims.length])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [priceEdits, setPriceEdits] = useState<Record<number, string>>({})

  // Receiving desk state — ALL approvals & sharing default UNCHECKED (Finding 4)!
  const [activeDraftId, setActiveDraftId] = useState<string | null>(null)
  const [activeDraftRev, setActiveDraftRev] = useState<number | null>(null)
  const [supplierOrgId, setSupplierOrgId] = useState(initialData.linkedSuppliers[0]?.id ?? '')
  const [supplierName, setSupplierName] = useState(initialData.linkedSuppliers[0]?.name ?? '')
  const [orderDraft, setOrderDraft] = useState<DraftPage>(() => emptyDraft())
  const [billDraft, setBillDraft] = useState<DraftPage>(() => emptyDraft())
  const [counts, setCounts] = useState<string[]>([''])
  const [subApproved, setSubApproved] = useState<Record<number, boolean>>({})
  const [changesApproved, setChangesApproved] = useState(false)
  const [physicalVerified, setPhysicalVerified] = useState(false)
  const [approvedRevHash, setApprovedRevHash] = useState<string | null>(null)
  const [verifiedRevHash, setVerifiedRevHash] = useState<string | null>(null)
  const [shareOnConfirm, setShareOnConfirm] = useState(false)
  const [shareRevHash, setShareRevHash] = useState<string | null>(null)
  const [orderDocId, setOrderDocId] = useState<string | null>(null)
  const [invoiceDocId, setInvoiceDocId] = useState<string | null>(null)
  const draftDocIds = useMemo(
    () =>
      Array.from(
        new Set([orderDocId, invoiceDocId].filter((x): x is string => Boolean(x))),
      ).sort(),
    [orderDocId, invoiceDocId],
  )
  const [receiptSourceLabel, setReceiptSourceLabel] = useState('Manual entry (or load PO-025 / ST-118 fixture)')

  // Phase 4B per-sheet source provenance, camera/WhatsApp uploads, preview state & edited flags
  const [orderPageOrigin, setOrderPageOrigin] = useState<DraftOrigin>('manual')
  const [invoicePageOrigin, setInvoicePageOrigin] = useState<DraftOrigin>('manual')
  const [orderBaseStatus, setOrderBaseStatus] = useState('Manual entry')
  const [invoiceBaseStatus, setInvoiceBaseStatus] = useState('Manual entry')
  const [orderEdited, setOrderEdited] = useState(false)
  const [invoiceEdited, setInvoiceEdited] = useState(false)
  const orderPageStatus = formatSheetStatus(orderBaseStatus, orderEdited)
  const invoicePageStatus = formatSheetStatus(invoiceBaseStatus, invoiceEdited)
  const [orderImage, setOrderImage] = useState('')
  const [invoiceImage, setInvoiceImage] = useState('')
  const [orderBlob, setOrderBlob] = useState<{ blob: Blob; filename: string } | null>(null)
  const [invoiceBlob, setInvoiceBlob] = useState<{ blob: Blob; filename: string } | null>(null)
  const [orderPreviewErr, setOrderPreviewErr] = useState('')
  const [invoicePreviewErr, setInvoicePreviewErr] = useState('')
  const [orderPreviewLoading, setOrderPreviewLoading] = useState(false)
  const [invoicePreviewLoading, setInvoicePreviewLoading] = useState(false)
  const [orderLang, setOrderLang] = useState('mr-IN')
  const [invoiceLang, setInvoiceLang] = useState('en-IN')
  const [orderDocHint, setOrderDocHint] = useState<'po_025' | 'upload'>('upload')
  const [invoiceDocHint, setInvoiceDocHint] = useState<'st_118' | 'upload'>('upload')

  const pendingReceiptRef = useRef<{ sig: string; key: string } | null>(null)
  const draftEpochRef = useRef(0)
  const orderPreviewReqRef = useRef(0)
  const invoicePreviewReqRef = useRef(0)

  const shopOrgId = data.workspace.organization_id

  const currentRevHash = useMemo(
    () =>
      JSON.stringify({
        supplierOrgId,
        supplierName: supplierName.trim(),
        orderDraft,
        billDraft,
        draftDocIds: [...draftDocIds].sort(),
      }),
    [supplierOrgId, supplierName, orderDraft, billDraft, draftDocIds],
  )

  const changesExist = useMemo(
    () => computeChangesExist(orderDraft, billDraft),
    [orderDraft, billDraft],
  )

  const clearConsents = useCallback((clearSub = false) => {
    setChangesApproved(false)
    setPhysicalVerified(false)
    setShareOnConfirm(false)
    setApprovedRevHash(null)
    setVerifiedRevHash(null)
    setShareRevHash(null)
    if (clearSub) setSubApproved({})
    pendingReceiptRef.current = null
  }, [])

  const shareBoundValid =
    Boolean(supplierOrgId) && shareOnConfirm && shareRevHash === currentRevHash

  const allCountsValid = useMemo(() => {
    if (!billDraft.rows.length) return false
    return billDraft.rows.every((r, i) => {
      if (r.sku < 0 || !/^\d{1,4}$/.test(r.qty.trim()) || Number(r.qty) < 1) return false
      const raw = (counts[i] ?? '').trim()
      if (!/^\d{1,4}$/.test(raw)) return false
      const n = Number(raw)
      return n >= 0 && n <= Number(r.qty)
    })
  }, [billDraft.rows, counts])

  const comparison = useMemo(
    () => compareReceipt(orderDraft.rows, billDraft.rows, catalogue.bySku),
    [orderDraft.rows, billDraft.rows, catalogue],
  )

  const allRowsMatched = useMemo(
    () =>
      orderDraft.rows.length > 0 &&
      billDraft.rows.length > 0 &&
      orderDraft.rows.every((r) => catalogue.bySku.has(r.sku) && Number(r.qty) > 0 && r.rate.trim() !== '') &&
      billDraft.rows.every((r) => catalogue.bySku.has(r.sku) && Number(r.qty) > 0 && r.rate.trim() !== ''),
    [orderDraft.rows, billDraft.rows, catalogue],
  )

  const consentBoundValid =
    verifiedRevHash === currentRevHash &&
    physicalVerified &&
    (!changesExist || (changesApproved && approvedRevHash === currentRevHash))

  const canConfirmReceipt =
    !busy &&
    Boolean(supplierName.trim()) &&
    Boolean(orderDraft.reference.trim()) &&
    Boolean(billDraft.reference.trim()) &&
    allRowsMatched &&
    allCountsValid &&
    consentBoundValid

  const activeOrgIdRef = useRef(shopOrgId)
  activeOrgIdRef.current = shopOrgId

  const refresh = useCallback(async () => {
    const requestedOrgId = shopOrgId
    try {
      const res = await fetch(
        `/api/merchant/workspace?shopOrgId=${encodeURIComponent(requestedOrgId)}`,
        { cache: 'no-store' },
      )
      if (!res.ok || activeOrgIdRef.current !== requestedOrgId) return
      const payload = (await res.json()) as ShopWorkspacePayload
      if (activeOrgIdRef.current !== requestedOrgId) return
      setData(payload)
    } catch {
      // Sync badge reflects offline status
    }
  }, [shopOrgId])

  const specs = useMemo(
    () => [{ topic: `shop:${shopOrgId}`, event: 'shop_changed' }],
    [shopOrgId],
  )
  const syncStatus = usePrivateRealtimeSync(specs, refresh, true)

  async function transitionOrder(
    order: ShopOrderDTO,
    action: 'accept' | 'ready' | 'handoff' | 'decline' | 'cancel',
  ) {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const res = await fetch(`/api/orders/${order.id}/transition`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          expectedVersion: order.version,
          idempotencyKey: makeKey(`shop-${action}`),
        }),
      })
      const json = await res.json()
      if (!res.ok) {
        await refresh()
        throw new Error(json.error || 'Could not update order.')
      }
      setNotice(
        json.result?.needs_confirmation
          ? `Order #${order.order_number} moved to NeedsConfirmation (price or fee changed).`
          : `Order #${order.order_number} updated to ${json.result?.status}.`,
      )
      await refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Action failed.')
    } finally {
      setBusy(false)
    }
  }

  async function saveOfferPrice(sku: number, active: boolean) {
    const raw = (priceEdits[sku] ?? '').trim()
    if (!raw) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const retailPricePaise = parseRupeesToPaise(raw)
      const res = await fetch('/api/merchant/slots', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ shopOrgId, sku, retailPricePaise, active }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Could not update retail price.')
      setPriceEdits((prev) => {
        const next = { ...prev }
        delete next[sku]
        return next
      })
      setNotice(`Updated retail price for ${catalogue.label(sku)} to ${formatPaise(retailPricePaise)}.`)
      await refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Price update failed.')
    } finally {
      setBusy(false)
    }
  }

  const clearSheetAttachments = useCallback(() => {
    draftEpochRef.current += 1
    orderPreviewReqRef.current += 1
    invoicePreviewReqRef.current += 1
    setOrderDocId(null)
    setInvoiceDocId(null)
    setOrderImage('')
    setInvoiceImage('')
    setOrderBlob(null)
    setInvoiceBlob(null)
    setOrderPreviewErr('')
    setInvoicePreviewErr('')
    setOrderPreviewLoading(false)
    setInvoicePreviewLoading(false)
    setOrderDocHint('upload')
    setInvoiceDocHint('upload')
  }, [])

  const loadSheetPreview = useCallback(
    async (
      isInvoice: boolean,
      docId: string | null,
      origin: DraftOrigin,
      epoch: number,
    ) => {
      const sheetRef = isInvoice ? invoicePreviewReqRef : orderPreviewReqRef
      const reqId = ++sheetRef.current
      const isCurrent = () => draftEpochRef.current === epoch && sheetRef.current === reqId
      const setImg = isInvoice ? setInvoiceImage : setOrderImage
      const setErr = isInvoice ? setInvoicePreviewErr : setOrderPreviewErr
      const setLoad = isInvoice ? setInvoicePreviewLoading : setOrderPreviewLoading
      setErr('')
      if (!docId) {
        setLoad(false)
        if (origin === 'sample_fixture') {
          setImg(isInvoice ? '/invoice-en.png' : '/order-mr.png')
        } else {
          setImg('')
        }
        return
      }
      setLoad(true)
      try {
        const res = await fetch('/api/merchant/documents/preview', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ shopOrgId, documentId: docId }),
        })
        const json = await res.json().catch(() => ({}))
        if (!isCurrent()) return
        if (!res.ok) {
          setImg('')
          setErr(json.error || 'Document preview unavailable. Retry preview.')
          return
        }
        if (json.signedUrl) {
          setImg(String(json.signedUrl))
          setErr('')
        } else if (json.sourceOrigin === 'sample_fixture' || origin === 'sample_fixture') {
          setImg(isInvoice ? '/invoice-en.png' : '/order-mr.png')
          setErr('')
        } else {
          setImg('')
          setErr('No saved image file is available for this document.')
        }
      } catch {
        if (!isCurrent()) return
        setImg('')
        setErr('Network error loading document preview. Retry preview.')
      } finally {
        if (isCurrent()) setLoad(false)
      }
    },
    [shopOrgId],
  )

  async function saveFixtureDraft(docKind: 'purchase_order' | 'invoice') {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const res = await fetch('/api/merchant/documents/draft', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          shopOrgId,
          docKind,
          language: docKind === 'purchase_order' ? 'mr-IN' : 'en-IN',
          sourceOrigin: 'sample_fixture',
        }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Could not save fixture draft.')
      const draft = editable(json.draft)
      if (docKind === 'purchase_order') {
        orderPreviewReqRef.current += 1
        setOrderDraft(draft)
        setOrderDocId(json.document.document_id)
        setOrderPageOrigin('sample_fixture')
        setOrderBaseStatus('Sample fixture · demo')
        setOrderEdited(false)
        setOrderImage('/order-mr.png')
        setOrderPreviewErr('')
        setOrderPreviewLoading(false)
        setOrderDocHint('po_025')
        setOrderBlob(null)
      } else {
        invoicePreviewReqRef.current += 1
        setBillDraft(draft)
        setInvoiceDocId(json.document.document_id)
        setInvoicePageOrigin('sample_fixture')
        setInvoiceBaseStatus('Sample fixture · demo')
        setInvoiceEdited(false)
        setInvoiceImage('/invoice-en.png')
        setInvoicePreviewErr('')
        setInvoicePreviewLoading(false)
        setInvoiceDocHint('st_118')
        setInvoiceBlob(null)
        setCounts(draft.rows.map(() => ''))
      }
      setReceiptSourceLabel('Simulated fixture draft saved (never adds stock until confirmed)')
      clearConsents(true)
      setNotice(`Saved ${docKind === 'purchase_order' ? 'Marathi PO-025' : 'English ST-118'} fixture draft.`)
      await refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to save draft.')
    } finally {
      setBusy(false)
    }
  }

  async function handleSheetFile(isInvoice: boolean, file: File) {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const prepared = await prepareDocumentPhoto(file)
      const empty = emptyDraft()
      if (isInvoice) {
        invoicePreviewReqRef.current += 1
        setBillDraft(empty)
        setInvoiceDocId(null)
        setInvoiceImage(prepared.dataUrl)
        setInvoiceBlob({ blob: prepared.blob, filename: prepared.filename })
        setInvoicePreviewErr('')
        setInvoicePreviewLoading(false)
        setInvoicePageOrigin('manual')
        setInvoiceBaseStatus('Image attached · manual review')
        setInvoiceEdited(false)
        setInvoiceDocHint('upload')
        setCounts([''])
      } else {
        orderPreviewReqRef.current += 1
        setOrderDraft(empty)
        setOrderDocId(null)
        setOrderImage(prepared.dataUrl)
        setOrderBlob({ blob: prepared.blob, filename: prepared.filename })
        setOrderPreviewErr('')
        setOrderPreviewLoading(false)
        setOrderPageOrigin('manual')
        setOrderBaseStatus('Image attached · manual review')
        setOrderEdited(false)
        setOrderDocHint('upload')
      }
      clearConsents(true)
      setNotice(
        `Attached ${prepared.filename} for ${isInvoice ? 'Invoice' : 'Order'}. Confirm shop (${data.workspace.name}) and supplier above, then extract or save draft.`,
      )
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load image.')
    } finally {
      setBusy(false)
    }
  }

  async function uploadManualAttachment(isInvoice: boolean): Promise<string> {
    const existingBlob = isInvoice ? invoiceBlob : orderBlob
    if (!existingBlob) throw new Error('No pending image attachment.')
    const form = new FormData()
    form.set('shopOrgId', shopOrgId)
    if (supplierOrgId) form.set('supplierOrgId', supplierOrgId)
    form.set('docKind', isInvoice ? 'invoice' : 'purchase_order')
    form.set('language', isInvoice ? invoiceLang : orderLang)
    form.set('docHint', 'upload')
    form.set('mode', 'upload_only')
    form.set('page', existingBlob.blob, existingBlob.filename)

    const res = await fetch('/api/merchant/documents/extract', { method: 'POST', body: form })
    const json = await res.json().catch(() => ({}))
    if (!res.ok) {
      if (isInvoice) {
        setInvoiceDocId(null)
        setInvoiceBaseStatus('Upload failed · not saved')
        setInvoiceEdited(false)
        setInvoicePreviewErr('Private storage upload failed. Retry saving or enter rows without attaching.')
      } else {
        setOrderDocId(null)
        setOrderBaseStatus('Upload failed · not saved')
        setOrderEdited(false)
        setOrderPreviewErr('Private storage upload failed. Retry saving or enter rows without attaching.')
      }
      throw new Error(json.error || 'Could not save attached image privately.')
    }
    const savedId = String(json.document.document_id)
    if (isInvoice) {
      setInvoiceDocId(savedId)
      setInvoiceBlob(null)
      setInvoiceBaseStatus('Image saved · manual review')
      setInvoicePreviewErr('')
    } else {
      setOrderDocId(savedId)
      setOrderBlob(null)
      setOrderBaseStatus('Image saved · manual review')
      setOrderPreviewErr('')
    }
    return savedId
  }

  async function extractSheet(isInvoice: boolean) {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const currentDocId = isInvoice ? invoiceDocId : orderDocId
      const existingBlob = isInvoice ? invoiceBlob : orderBlob
      const imgUrl = isInvoice ? invoiceImage : orderImage
      if (!imgUrl && !currentDocId) throw new Error('Attach an image first.')

      const form = new FormData()
      form.set('shopOrgId', shopOrgId)
      if (supplierOrgId) form.set('supplierOrgId', supplierOrgId)
      form.set('docKind', isInvoice ? 'invoice' : 'purchase_order')
      form.set('language', isInvoice ? invoiceLang : orderLang)
      form.set('docHint', isInvoice ? invoiceDocHint : orderDocHint)

      if (currentDocId && !existingBlob) {
        // Retry / extract against the already-saved private image (zero duplicate upload!)
        form.set('existingDocumentId', currentDocId)
      } else {
        let uploadBlob: Blob
        let filename: string
        if (existingBlob) {
          uploadBlob = existingBlob.blob
          filename = existingBlob.filename
        } else {
          const resImg = await fetch(imgUrl)
          uploadBlob = await resImg.blob()
          filename = isInvoice ? 'invoice-en.png' : 'order-mr.png'
        }
        form.set('page', uploadBlob, filename)
      }

      const res = await fetch('/api/merchant/documents/extract', { method: 'POST', body: form })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        if (json.code === 'STORAGE_UPLOAD_FAILED') {
          if (isInvoice) {
            setInvoiceDocId(null)
            setInvoiceBaseStatus('Upload failed · not saved')
            setInvoiceEdited(false)
            setInvoicePreviewErr('Private storage upload failed. Retry upload or enter rows manually.')
          } else {
            setOrderDocId(null)
            setOrderBaseStatus('Upload failed · not saved')
            setOrderEdited(false)
            setOrderPreviewErr('Private storage upload failed. Retry upload or enter rows manually.')
          }
        } else if (json.code === 'EXTRACTION_FAILED' && json.document?.document_id) {
          // Recoverable manual draft kept — clear blob so retry reuses the stored image!
          const savedId = String(json.document.document_id)
          if (isInvoice) {
            setInvoiceDocId(savedId)
            setInvoiceBlob(null)
            setInvoiceBaseStatus('Image saved · retry reading')
            setInvoiceEdited(false)
            setInvoicePreviewErr('')
          } else {
            setOrderDocId(savedId)
            setOrderBlob(null)
            setOrderBaseStatus('Image saved · retry reading')
            setOrderEdited(false)
            setOrderPreviewErr('')
          }
          await refresh()
        }
        throw new Error(json.error || 'Document extraction failed.')
      }

      const extracted = editable(json.draft)
      const origin: DraftOrigin =
        json.sourceOrigin === 'sarvam_extract' ? 'sarvam_extract' : 'simulated_provider'
      const statusText =
        origin === 'sarvam_extract'
          ? 'Sarvam · verify below'
          : json.unresolved
            ? 'Image saved · manual review'
            : 'Simulated provider · verify below'

      if (isInvoice) {
        invoicePreviewReqRef.current += 1
        setBillDraft(extracted)
        setInvoiceDocId(json.document.document_id)
        setInvoiceBlob(null)
        setInvoicePageOrigin(origin)
        setInvoiceBaseStatus(statusText)
        setInvoiceEdited(false)
        setInvoicePreviewErr('')
        setCounts(extracted.rows.map(() => ''))
      } else {
        orderPreviewReqRef.current += 1
        setOrderDraft(extracted)
        setOrderDocId(json.document.document_id)
        setOrderBlob(null)
        setOrderPageOrigin(origin)
        setOrderBaseStatus(statusText)
        setOrderEdited(false)
        setOrderPreviewErr('')
      }
      setReceiptSourceLabel(json.notice || statusText)
      clearConsents(true)
      setNotice(json.notice || 'Document draft saved for review (zero stock added).')
      await refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Extraction failed. Enter rows manually.')
    } finally {
      setBusy(false)
    }
  }

  function serializeDraftRows(draft: DraftPage, label: string) {
    // Preserve EVERY row in original order — never silently drop incomplete rows (Recheck Defect 1).
    return draft.rows.map((r, i) => {
      const qtyRaw = r.qty.trim()
      let qty: number | null = null
      if (qtyRaw !== '') {
        if (!/^\d{1,4}$/.test(qtyRaw) || Number(qtyRaw) < 1) {
          throw new Error(`${label} row ${i + 1}: enter a positive whole pack quantity, or leave blank.`)
        }
        qty = Number(qtyRaw)
      }
      const rateRaw = r.rate.trim()
      let ratePaise: number | null = null
      if (rateRaw !== '') {
        try {
          ratePaise = parseRupeesToPaise(rateRaw)
        } catch (e) {
          throw new Error(
            `${label} row ${i + 1}: ${e instanceof Error ? e.message : 'Enter a valid rate or leave blank.'}`,
          )
        }
      }
      return {
        sku: Number.isInteger(r.sku) && r.sku >= 0 ? r.sku : -1,
        qty,
        ratePaise,
        sourceLabel: r.source,
        sourceSize: r.size ?? '',
        unresolved: Boolean(r.unresolved || r.sku < 0 || qty === null || ratePaise === null),
      }
    })
  }

  async function saveReceiptDraft() {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const orderLines = serializeDraftRows(orderDraft, 'Order')
      const invoiceLines = serializeDraftRows(billDraft, 'Invoice')
      // Preserve every count slot keyed by rowIndex so unmatched/blank/zero rows round-trip identically.
      const draftCounts = billDraft.rows.map((r, i) => {
        const raw = (counts[i] ?? '').trim()
        if (raw !== '' && !/^\d{1,4}$/.test(raw)) {
          throw new Error(`Physical count row ${i + 1}: enter a whole pack count (0 or higher), or leave blank if unknown.`)
        }
        return {
          rowIndex: i,
          sku: Number.isInteger(r.sku) && r.sku >= 0 ? r.sku : -1,
          physicalQty: raw === '' ? null : Number(raw),
          substitutionApproved: false,
        }
      })

      let orderTotalPaise: number | null = null
      if (orderDraft.total.trim() !== '') {
        try {
          orderTotalPaise = parseRupeesToPaise(orderDraft.total)
        } catch (e) {
          throw new Error(`Order total: ${e instanceof Error ? e.message : 'Invalid rupee amount.'}`)
        }
      }
      let invoiceTotalPaise: number | null = null
      if (billDraft.total.trim() !== '') {
        try {
          invoiceTotalPaise = parseRupeesToPaise(billDraft.total)
        } catch (e) {
          throw new Error(`Invoice total: ${e instanceof Error ? e.message : 'Invalid rupee amount.'}`)
        }
      }

      // Persist any un-uploaded manual-only attachments privately BEFORE saving the receipt draft!
      let finalOrderDocId = orderDocId
      let finalInvoiceDocId = invoiceDocId
      let finalOrderStatus = orderPageStatus
      let finalInvoiceStatus = invoicePageStatus
      if (orderBlob && !finalOrderDocId) {
        finalOrderDocId = await uploadManualAttachment(false)
        finalOrderStatus = formatSheetStatus('Image saved · manual review', orderEdited)
      }
      if (invoiceBlob && !finalInvoiceDocId) {
        finalInvoiceDocId = await uploadManualAttachment(true)
        finalInvoiceStatus = formatSheetStatus('Image saved · manual review', invoiceEdited)
      }
      const finalDocIds = Array.from(
        new Set([finalOrderDocId, finalInvoiceDocId].filter((x): x is string => Boolean(x))),
      ).sort()

      const res = await fetch('/api/merchant/receipts/draft', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          shopOrgId,
          draftId: activeDraftId,
          expectedRevision: activeDraftRev,
          supplierOrgId: supplierOrgId || null,
          supplierName: supplierName.trim(),
          poNumber: orderDraft.reference.trim(),
          invoiceNumber: billDraft.reference.trim(),
          orderTotalPaise,
          invoiceTotalPaise,
          orderLines,
          invoiceLines,
          counts: draftCounts,
          documentIds: finalDocIds,
          orderDocumentId: finalOrderDocId,
          invoiceDocumentId: finalInvoiceDocId,
          orderPageOrigin,
          invoicePageOrigin,
          orderPageStatus: finalOrderStatus,
          invoicePageStatus: finalInvoiceStatus,
        }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Could not save draft.')
      setActiveDraftId(json.draft.draft_id)
      setActiveDraftRev(json.draft.revision)
      setNotice(
        `Saved draft (rev ${json.draft.revision}) with ${orderLines.length} order and ${invoiceLines.length} invoice rows. Unfinished counts add zero stock until confirmed.`,
      )
      await refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to save draft.')
    } finally {
      setBusy(false)
    }
  }

  function resumeDraft(d: ReceiptDraftDTO) {
    // Immediately clear stale images, blobs, hints, and errors before fetching private previews.
    clearSheetAttachments()
    const epoch = draftEpochRef.current

    const ordOrigin: DraftOrigin = d.order_page_origin ?? 'manual'
    const invOrigin: DraftOrigin = d.invoice_page_origin ?? 'manual'
    const ordStatus = splitSavedStatus(d.order_page_status)
    const invStatus = splitSavedStatus(d.invoice_page_status)

    // Use explicit per-sheet document IDs; fall back only for pre-0008 legacy drafts via doc_kind match.
    const docMap = new Map(data.documents.map((doc) => [doc.id, doc]))
    const nextOrderDocId =
      d.order_document_id ??
      (d.document_ids ?? []).find((id) => docMap.get(id)?.doc_kind === 'purchase_order') ??
      null
    const nextInvoiceDocId =
      d.invoice_document_id ??
      (d.document_ids ?? []).find((id) => docMap.get(id)?.doc_kind === 'invoice') ??
      null

    setActiveDraftId(d.id)
    setActiveDraftRev(d.revision)
    setSupplierOrgId(d.supplier_org_id ?? '')
    setSupplierName(d.supplier_name)
    setOrderDraft({
      reference: d.po_number,
      total: d.order_total_paise !== null && d.order_total_paise !== undefined ? String(d.order_total_paise / 100) : '',
      rows: d.order_lines.length
        ? d.order_lines.map((l) => ({
            source: l.sourceLabel ?? '',
            size: l.sourceSize ?? '',
            sku: l.sku === null || l.sku === undefined ? -1 : l.sku,
            qty: l.qty === null || l.qty === undefined ? '' : String(l.qty),
            rate: l.ratePaise === null || l.ratePaise === undefined ? '' : String(l.ratePaise / 100),
            unresolved: Boolean(l.unresolved || l.sku === null || l.sku === -1 || l.qty === null || l.ratePaise === null),
          }))
        : emptyDraft().rows,
    })
    setBillDraft({
      reference: d.invoice_number,
      total: d.invoice_total_paise !== null && d.invoice_total_paise !== undefined ? String(d.invoice_total_paise / 100) : '',
      rows: d.invoice_lines.length
        ? d.invoice_lines.map((l) => ({
            source: l.sourceLabel ?? '',
            size: l.sourceSize ?? '',
            sku: l.sku === null || l.sku === undefined ? -1 : l.sku,
            qty: l.qty === null || l.qty === undefined ? '' : String(l.qty),
            rate: l.ratePaise === null || l.ratePaise === undefined ? '' : String(l.ratePaise / 100),
            unresolved: Boolean(l.unresolved || l.sku === null || l.sku === -1 || l.qty === null || l.ratePaise === null),
          }))
        : emptyDraft().rows,
    })
    setOrderPageOrigin(ordOrigin)
    setInvoicePageOrigin(invOrigin)
    setOrderBaseStatus(ordStatus.base)
    setOrderEdited(ordStatus.edited)
    setInvoiceBaseStatus(invStatus.base)
    setInvoiceEdited(invStatus.edited)
    const hasRowIndex = d.counts.some((c) => typeof c.rowIndex === 'number')
    const byIndex = new Map(
      d.counts
        .filter((c) => typeof c.rowIndex === 'number')
        .map((c) => [c.rowIndex as number, c]),
    )
    const bySku = new Map(
      d.counts
        .filter((c) => c.sku !== null && c.sku !== undefined && c.sku >= 0)
        .map((c) => [c.sku as number, c]),
    )
    setCounts(
      d.invoice_lines.length
        ? d.invoice_lines.map((l, i) => {
            const match = hasRowIndex
              ? byIndex.get(i)
              : l.sku !== null && l.sku !== undefined && l.sku >= 0
                ? bySku.get(l.sku)
                : undefined
            return match && match.physicalQty !== null && match.physicalQty !== undefined
              ? String(match.physicalQty)
              : ''
          })
        : [''],
    )
    setOrderDocId(nextOrderDocId)
    setInvoiceDocId(nextInvoiceDocId)
    clearConsents(true)
    setReceiptSourceLabel(`Resumed draft rev ${d.revision}`)
    setNotice(`Loaded saved draft ${d.invoice_number || d.id.slice(0, 8)} (${d.invoice_lines.length} invoice rows). Re-verify counts and approvals before confirming.`)

    void loadSheetPreview(false, nextOrderDocId, ordOrigin, epoch)
    void loadSheetPreview(true, nextInvoiceDocId, invOrigin, epoch)
  }

  async function discardDraft(d: ReceiptDraftDTO) {
    setBusy(true)
    setError('')
    try {
      const res = await fetch('/api/merchant/receipts/draft', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ draftId: d.id, expectedRevision: d.revision }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Could not discard draft.')
      const discardedSet = new Set<string>([
        ...(d.document_ids ?? []),
        ...(d.order_document_id ? [d.order_document_id] : []),
        ...(d.invoice_document_id ? [d.invoice_document_id] : []),
        ...(Array.isArray(json.draft?.discarded_document_ids)
          ? (json.draft.discarded_document_ids as string[])
          : []),
      ])
      if (activeDraftId === d.id) {
        setActiveDraftId(null)
        setActiveDraftRev(null)
        clearSheetAttachments()
        setOrderDraft(emptyDraft())
        setBillDraft(emptyDraft())
        setOrderPageOrigin('manual')
        setInvoicePageOrigin('manual')
        setOrderBaseStatus('Manual entry')
        setInvoiceBaseStatus('Manual entry')
        setOrderEdited(false)
        setInvoiceEdited(false)
        setCounts([''])
        setShareOnConfirm(false)
        clearConsents(true)
        setReceiptSourceLabel('Manual entry')
      } else {
        if (orderDocId && discardedSet.has(orderDocId)) {
          orderPreviewReqRef.current += 1
          setOrderDocId(null)
          setOrderImage('')
          setOrderBlob(null)
          setOrderPreviewErr('')
          setOrderPreviewLoading(false)
        }
        if (invoiceDocId && discardedSet.has(invoiceDocId)) {
          invoicePreviewReqRef.current += 1
          setInvoiceDocId(null)
          setInvoiceImage('')
          setInvoiceBlob(null)
          setInvoicePreviewErr('')
          setInvoicePreviewLoading(false)
        }
      }
      setNotice('Draft discarded.')
      await refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Discard failed.')
    } finally {
      setBusy(false)
    }
  }

  async function confirmReceipt() {
    if (!canConfirmReceipt) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const orderLines = orderDraft.rows.map((r) => ({
        sku: r.sku,
        qty: Number(r.qty),
        ratePaise: parseRupeesToPaise(r.rate),
        sourceLabel: r.source,
      }))
      const invoiceLines = billDraft.rows.map((r) => ({
        sku: r.sku,
        qty: Number(r.qty),
        ratePaise: parseRupeesToPaise(r.rate),
        sourceLabel: r.source,
      }))
      const countRows = billDraft.rows.map((r, i) => {
        const raw = (counts[i] ?? '').trim()
        if (!/^\d{1,4}$/.test(raw)) {
          throw new Error(`Row ${i + 1}: enter a verified whole pack count (0 or higher), or save a draft instead.`)
        }
        return {
          sku: r.sku,
          physicalQty: Number(raw),
          substitutionApproved: Boolean(subApproved[i]),
        }
      })

      if (orderBlob && !orderDocId) {
        throw new Error('Save draft first so the attached Order image is saved privately before confirming.')
      }
      if (invoiceBlob && !invoiceDocId) {
        throw new Error('Save draft first so the attached Invoice image is saved privately before confirming.')
      }

      const payloadCore = {
        shopOrgId,
        supplierOrgId: supplierOrgId || null,
        supplierName: supplierName.trim(),
        poNumber: orderDraft.reference.trim(),
        invoiceNumber: billDraft.reference.trim(),
        orderTotalPaise: parseRupeesToPaise(orderDraft.total),
        invoiceTotalPaise: parseRupeesToPaise(billDraft.total),
        orderLines,
        invoiceLines,
        counts: countRows,
        countComplete: true as const,
        approveChanges: changesApproved && approvedRevHash === currentRevHash,
        shareWithSupplier: shareBoundValid,
        documentIds: [...draftDocIds].sort(),
        orderDocumentId: orderDocId,
        invoiceDocumentId: invoiceDocId,
        draftId: activeDraftId,
        expectedDraftRevision: activeDraftRev,
      }
      const sig = JSON.stringify(payloadCore)
      const idempotencyKey =
        pendingReceiptRef.current?.sig === sig ? pendingReceiptRef.current.key : makeKey('rcpt')
      pendingReceiptRef.current = { sig, key: idempotencyKey }

      const res = await fetch('/api/merchant/receipts/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payloadCore, idempotencyKey }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Could not confirm delivery.')

      pendingReceiptRef.current = null
      setActiveDraftId(null)
      setActiveDraftRev(null)
      clearSheetAttachments()
      setOrderDraft(emptyDraft())
      setBillDraft(emptyDraft())
      setOrderPageOrigin('manual')
      setInvoicePageOrigin('manual')
      setOrderBaseStatus('Manual entry')
      setInvoiceBaseStatus('Manual entry')
      setOrderEdited(false)
      setInvoiceEdited(false)
      setCounts([''])
      setShareOnConfirm(false)
      clearConsents(true)
      setReceiptSourceLabel('Manual entry')
      setNotice(
        `Receipt confirmed (${json.receipt.status}). ${
          json.receipt.claim_ids?.length
            ? `${json.receipt.claim_ids.length} shortage claim created.`
            : json.receipt.held_review
              ? 'Unapproved substitution placed on hold for review.'
              : 'All billed packs accounted for.'
        }`,
      )
      setTab(2)
      await refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Receipt check failed.')
    } finally {
      setBusy(false)
    }
  }

  const openRequests = data.orders.filter((o) =>
    ['Requested', 'NeedsConfirmation'].includes(o.status),
  ).length
  const totalDuePaise = data.claims.reduce((s, c) => s + c.value_due_paise, 0)
  const openHeldCount = data.heldStock.filter((h) => h.status === 'held').length
  const pendingLinkCount = data.links.filter((l) => l.status === 'pending').length

  return (
    <>
      <ConnectedShell
        active="merchant"
        userId={userId}
        workspaces={workspaces}
        activeWorkspaceId={shopOrgId}
        actingMode="sell_retail"
        preferredLanguage={preferredLanguage}
        preferenceVersion={preferenceVersion}
        displayName={displayName}
        syncStatus={syncStatus}
      />
      <main className="p6-home-main">
        <DuskHero tone="retail">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 16, flexWrap: 'wrap' }}>
            <div style={{ display: 'grid', gap: 6 }}>
              <span className="sam-dusk-hero-meta">
                MERCHANT WORKSPACE · {data.workspace.role.toUpperCase()}
              </span>
              <h1>{data.workspace.name}</h1>
              <p style={{ margin: 0, color: 'rgb(255 255 255 / 88%)', maxWidth: '58ch', fontSize: 15 }}>
                {data.workspace.locality} · Private stock, orders and procurement ledger
              </p>
            </div>
            <button className="sam-btn-light" type="button" onClick={() => void refresh()} disabled={busy}>
              <RefreshCw size={15} aria-hidden="true" /> Refresh
            </button>
          </div>
        </DuskHero>

        <div className="desk-tabs" role="tablist" aria-label="Merchant sections">
          {(
            [
              ['Orders & stock', openRequests ? ` (${openRequests})` : ''],
              ['Check delivery', data.receiptDrafts.length ? ` (${data.receiptDrafts.length} drafts)` : ''],
              [
                'Supplier claims',
                totalDuePaise > 0 || openHeldCount > 0
                  ? ` · ${formatPaise(totalDuePaise)}${openHeldCount ? ` · ${openHeldCount} held` : ''}`
                  : '',
              ],
              ['Slots & team', pendingLinkCount ? ` (${pendingLinkCount} pending)` : ''],
            ] as const
          ).map(([label, suffix], idx) => (
            <button
              key={label}
              role="tab"
              aria-selected={tab === idx}
              aria-pressed={tab === idx}
              onClick={() => {
                setTab(idx as 0 | 1 | 2 | 3)
                setError('')
              }}
            >
              {label}
              {suffix}
            </button>
          ))}
        </div>

        {error && (
          <p className="notice" role="alert" style={{ background: '#fbe8e4', color: '#8f2d18' }}>
            {error}
          </p>
        )}
        {notice && (
          <p className="notice" role="status" aria-live="polite">
            {notice}
          </p>
        )}

        {tab === 0 && (
          <>
            {['owner','manager'].includes(data.workspace.role) && <BusinessBrief key={shopOrgId} org={shopOrgId} />}
            <div className="conn-kpi-row">
              <div className="conn-kpi">
                <small>Pending requests</small>
                <b>{openRequests}</b>
              </div>
              <div className="conn-kpi">
                <small>Active orders</small>
                <b>{data.orders.filter((o) => ['Accepted', 'Ready'].includes(o.status)).length}</b>
              </div>
              <div className="conn-kpi">
                <small>Held stock items</small>
                <b>{openHeldCount}</b>
              </div>
              <div className="conn-kpi">
                <small>Open delivery run</small>
                <b>
                  {data.slots.find((s) => s.is_open && s.slot_date >= todayIso())
                    ? (() => {
                        const s = data.slots.find((x) => x.is_open && x.slot_date >= todayIso())!
                        return `${s.seed_peer_count + s.reserved_count} / ${s.capacity}`
                      })()
                    : 'None'}
                </b>
              </div>
            </div>

            <div className="conn-stack">
              <section className="panel">
                <div className="conn-card-head">
                  <h2 style={{ fontSize: 24 }}>Order queue</h2>
                  <button className="primary" type="button" onClick={() => setTab(1)}>
                    Check delivery <ArrowRight size={15} />
                  </button>
                </div>
                {!data.orders.length ? (
                  <p>No customer orders yet for {data.workspace.name}.</p>
                ) : (
                  <div className="conn-stack">
                    {data.orders.map((o) => (
                      <article key={o.id} style={{ borderRadius: 16 }}>
                        <div className="conn-card-head">
                          <b>
                            #{o.order_number} · {o.buyer_display_name}
                          </b>
                          <span
                            className={`conn-chip ${
                              o.status === 'Completed'
                                ? 'ok'
                                : ['Declined', 'Cancelled', 'NeedsConfirmation'].includes(o.status)
                                  ? 'err'
                                  : 'warn'
                            }`}
                          >
                            {o.status} · v{o.version}
                          </span>
                        </div>
                        <p>{o.lines.map((l) => `${l.pack_name} × ${l.quantity}`).join(' · ')}</p>
                        <p>
                          {o.fulfilment_mode === 'pool'
                            ? `Shared delivery ${o.delivery_window_label ?? ''}`
                            : 'Pickup'}{' '}
                          · {formatPaise(o.total_paise)} (fee {formatPaise(o.fee_paise)})
                        </p>
                        {o.buyer_note && <small>Note: {o.buyer_note}</small>}
                        <div className="conn-chip-row" style={{ marginTop: 10 }}>
                          {o.status === 'Requested' && (
                            <>
                              <button
                                type="button"
                                className="primary"
                                disabled={busy}
                                onClick={() => void transitionOrder(o, 'accept')}
                              >
                                <PackageCheck size={16} /> Accept &amp; reserve
                              </button>
                              <button
                                type="button"
                                className="conn-danger"
                                disabled={busy}
                                onClick={() => void transitionOrder(o, 'decline')}
                              >
                                Decline
                              </button>
                            </>
                          )}
                          {o.status === 'Accepted' && (
                            <>
                              <button
                                type="button"
                                className="primary"
                                disabled={busy}
                                onClick={() => void transitionOrder(o, 'ready')}
                              >
                                Mark ready
                              </button>
                              <button
                                type="button"
                                className="conn-danger"
                                disabled={busy}
                                onClick={() => void transitionOrder(o, 'cancel')}
                              >
                                Cancel &amp; release stock
                              </button>
                            </>
                          )}
                          {o.status === 'Ready' && (
                            <>
                              <button
                                type="button"
                                className="primary"
                                disabled={busy}
                                onClick={() => void transitionOrder(o, 'handoff')}
                              >
                                Complete handoff
                              </button>
                              <button
                                type="button"
                                className="conn-danger"
                                disabled={busy}
                                onClick={() => void transitionOrder(o, 'cancel')}
                              >
                                Cancel &amp; release stock
                              </button>
                            </>
                          )}
                        </div>
                      </article>
                    ))}
                  </div>
                )}
              </section>

              <section className="panel">
                <h2 style={{ fontSize: 24, display: 'flex', alignItems: 'center', gap: 8 }}>
                  <ClipboardList size={20} /> Private stock balances
                </h2>
                <div
                  tabIndex={0}
                  role="region"
                  aria-labelledby="stock-table-caption"
                  className="table-wrapper"
                >
                  <table>
                    <caption id="stock-table-caption">
                      Available = On hand − Reserved − Held (strictly private to {data.workspace.name}). New shops set retail prices here before receiving stock.
                    </caption>
                    <thead>
                      <tr>
                        <th>Pack</th>
                        <th>On hand</th>
                        <th>Reserved</th>
                        <th>Held</th>
                        <th>Available</th>
                        <th>Retail price (₹)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.stock.map((s) => (
                        <tr key={s.sku}>
                          <th>
                            {s.name_en} <small>{s.unit_label}</small>
                          </th>
                          <td data-label="On hand">{s.on_hand}</td>
                          <td data-label="Reserved">{s.reserved}</td>
                          <td data-label="Held">{s.held}</td>
                          <td data-label="Available">
                            <strong>{s.available}</strong>
                          </td>
                          <td data-label="Retail price">
                            {['owner', 'manager'].includes(data.workspace.role) ? (
                              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, justifyContent: 'flex-end' }}>
                                <input
                                  aria-label={`Retail price in rupees for ${s.name_en}`}
                                  style={{ width: 78, padding: '4px 6px', borderRadius: 8, border: '1px solid #cbd4cb', fontSize: 13 }}
                                  inputMode="decimal"
                                  placeholder="Set ₹"
                                  value={
                                    priceEdits[s.sku] ??
                                    (s.retail_price_paise > 0 ? (s.retail_price_paise / 100).toString() : '')
                                  }
                                  onChange={(e) =>
                                    setPriceEdits((prev) => ({ ...prev, [s.sku]: e.target.value }))
                                  }
                                />
                                {priceEdits[s.sku] !== undefined && (
                                  <button
                                    type="button"
                                    className="outline"
                                    style={{ padding: '4px 9px', fontSize: 12 }}
                                    disabled={busy}
                                    onClick={() => void saveOfferPrice(s.sku, true)}
                                  >
                                    Save
                                  </button>
                                )}
                              </span>
                            ) : (
                              s.retail_price_paise > 0 ? formatPaise(s.retail_price_paise) : '—'
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              <section className="panel">
                <h2 style={{ fontSize: 22 }}>Inventory movement ledger</h2>
                <div
                  tabIndex={0}
                  role="region"
                  aria-labelledby="movements-table-caption"
                  className="table-wrapper"
                >
                  <table>
                    <caption id="movements-table-caption">
                      Append-only stock audit trail (latest 60 entries)
                    </caption>
                    <thead>
                      <tr>
                        <th>Time</th>
                        <th>Pack</th>
                        <th>Event</th>
                        <th>On hand Δ</th>
                        <th>Reserved Δ</th>
                        <th>Held Δ</th>
                        <th>Avail after</th>
                        <th>Note</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.movements.map((mv) => {
                        const v = data.variants.find((x) => x.sku === mv.sku)
                        return (
                          <tr key={mv.id}>
                            <th>{formatIstDateTime(mv.created_at)}</th>
                            <td data-label="Pack">{v ? `${v.name_en} ${v.unit_label}` : `#${mv.sku}`}</td>
                            <td data-label="Event">{mv.movement_type}</td>
                            <td data-label="On hand Δ">{mv.on_hand_delta >= 0 ? `+${mv.on_hand_delta}` : mv.on_hand_delta}</td>
                            <td data-label="Reserved Δ">{mv.reserved_delta >= 0 ? `+${mv.reserved_delta}` : mv.reserved_delta}</td>
                            <td data-label="Held Δ">{mv.held_delta >= 0 ? `+${mv.held_delta}` : mv.held_delta}</td>
                            <td data-label="Avail after">{mv.available_after}</td>
                            <td data-label="Note">{mv.note || '—'}</td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>
          </>
        )}

        {tab === 1 && (
          <div className="desk">
            <div className="desk-head">
              <div>
                <div className="eyebrow">RECEIVING · {data.workspace.name.toUpperCase()}</div>
                <h1>Check a delivery</h1>
              </div>
              <div className="tools">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    clearSheetAttachments()
                    setActiveDraftId(null)
                    setActiveDraftRev(null)
                    setOrderDraft(editable(samples[0]))
                    setBillDraft(editable(samples[1]))
                    setOrderPageOrigin('sample_fixture')
                    setInvoicePageOrigin('sample_fixture')
                    setOrderBaseStatus('Sample fixture · demo')
                    setInvoiceBaseStatus('Sample fixture · demo')
                    setOrderEdited(false)
                    setInvoiceEdited(false)
                    setOrderImage('/order-mr.png')
                    setInvoiceImage('/invoice-en.png')
                    setOrderDocHint('po_025')
                    setInvoiceDocHint('st_118')
                    setCounts(['12', '10'])
                    setShareOnConfirm(false)
                    clearConsents(true)
                    setReceiptSourceLabel('Sample fixture loaded (zero live Sarvam calls; review & check approvals explicitly)')
                  }}
                >
                  Load PO-025 / ST-118 example
                </button>
                <button
                  type="button"
                  className="outline"
                  disabled={busy}
                  onClick={() => {
                    clearSheetAttachments()
                    setActiveDraftId(null)
                    setActiveDraftRev(null)
                    setOrderDraft(emptyDraft())
                    setBillDraft(emptyDraft())
                    setOrderPageOrigin('manual')
                    setInvoicePageOrigin('manual')
                    setOrderBaseStatus('Manual entry')
                    setInvoiceBaseStatus('Manual entry')
                    setOrderEdited(false)
                    setInvoiceEdited(false)
                    setCounts([''])
                    setShareOnConfirm(false)
                    clearConsents(true)
                    setReceiptSourceLabel('Manual entry')
                  }}
                >
                  Start blank
                </button>
              </div>
            </div>
            <p style={{ marginBottom: 14 }}>
              <strong>{receiptSourceLabel}.</strong> Drafts and supplier promises never add stock.
              Single-page pilot limit (up to 12 rows; longer bills require manual entry — never truncated). Unfinished counts must be saved as a draft. Final confirmation requires one verified count per invoiced item.
            </p>

            {data.receiptDrafts.length > 0 && (
              <section className="panel" style={{ marginBottom: 16 }}>
                <h2 style={{ fontSize: 18 }}>Saved resumable drafts ({data.receiptDrafts.length})</h2>
                <div className="conn-stack" style={{ marginTop: 8 }}>
                  {data.receiptDrafts.map((d) => (
                    <div key={d.id} className="conn-card-head" style={{ borderTop: '1px solid var(--line)', paddingTop: 8 }}>
                      <div>
                        <b>
                          {d.po_number || 'PO?'} → {d.invoice_number || 'INV?'} ({d.supplier_name || 'No supplier'})
                        </b>
                        <small>
                          rev {d.revision} · {d.counts.filter((c) => c.physicalQty !== null).length} / {d.invoice_lines.length} SKUs counted · Order: {d.order_page_status || d.order_page_origin || 'manual'} · Invoice: {d.invoice_page_status || d.invoice_page_origin || 'manual'}
                        </small>
                      </div>
                      <div className="conn-chip-row">
                        <button type="button" className="outline" onClick={() => resumeDraft(d)}>
                          Resume
                        </button>
                        <button type="button" className="conn-danger" disabled={busy} onClick={() => void discardDraft(d)}>
                          <Trash2 size={14} /> Discard
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            <div className="conn-chip-row" style={{ marginBottom: 14 }}>
              <button
                type="button"
                className="outline"
                disabled={busy}
                onClick={() => void saveFixtureDraft('purchase_order')}
              >
                Save Marathi PO fixture draft
              </button>
              <button
                type="button"
                className="outline"
                disabled={busy}
                onClick={() => void saveFixtureDraft('invoice')}
              >
                Save English Invoice fixture draft
              </button>
            </div>

            <div className="fields sides">
              <label>
                Linked supplier (optional)
                <select
                  value={supplierOrgId}
                  onChange={(e) => {
                    const id = e.target.value
                    setSupplierOrgId(id)
                    const found = data.linkedSuppliers.find((s) => s.id === id)
                    setSupplierName(found ? found.name : '')
                    // Detach any prior document references when switching suppliers so supplier A docs cannot attach to supplier B.
                    if (id !== supplierOrgId) {
                      clearSheetAttachments()
                      setActiveDraftId(null)
                      setActiveDraftRev(null)
                      setOrderBaseStatus('Manual entry')
                      setInvoiceBaseStatus('Manual entry')
                      setOrderEdited(false)
                      setInvoiceEdited(false)
                    }
                    if (!id) setShareOnConfirm(false)
                    clearConsents(true)
                  }}
                >
                  <option value="">Manual / unlinked supplier</option>
                  {data.linkedSuppliers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.location})
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Supplier display name (confirm manually — never inferred from location)
                <input
                  value={supplierName}
                  maxLength={120}
                  onChange={(e) => {
                    setSupplierName(e.target.value)
                    clearConsents(false)
                  }}
                />
              </label>
            </div>

            <div className="sides">
              {(
                [
                  ['Order', orderDraft, setOrderDraft, false],
                  ['Invoice', billDraft, setBillDraft, true],
                ] as const
              ).map(([title, draft, setter, isInvoice]) => {
                const pageStatus = isInvoice ? invoicePageStatus : orderPageStatus
                const pageImage = isInvoice ? invoiceImage : orderImage
                const pageOrigin = isInvoice ? invoicePageOrigin : orderPageOrigin
                const pageDocId = isInvoice ? invoiceDocId : orderDocId
                const previewErr = isInvoice ? invoicePreviewErr : orderPreviewErr
                const previewLoading = isInvoice ? invoicePreviewLoading : orderPreviewLoading
                const pageLang = isInvoice ? invoiceLang : orderLang
                const setPageLang = isInvoice ? setInvoiceLang : setOrderLang
                const markEdited = () => {
                  if (isInvoice) setInvoiceEdited(true)
                  else setOrderEdited(true)
                }
                return (
                <section className="panel sheet" key={title}>
                  <div className="flex">
                    <h2>{title}</h2>
                    <span className="stamp">{pageStatus}</span>
                  </div>
                  {previewLoading ? (
                    <div className="drop" style={{ marginTop: 10 }} role="status">
                      <RefreshCw size={22} />
                      <span>Loading private preview…</span>
                    </div>
                  ) : pageImage ? (
                    <details open style={{ marginTop: 10 }}>
                      <summary>Source image</summary>
                      <img
                        src={pageImage}
                        alt={`${title} source`}
                        onError={() => {
                          if (isInvoice) {
                            setInvoiceImage('')
                            setInvoicePreviewErr('Preview link expired or could not load. Retry preview.')
                          } else {
                            setOrderImage('')
                            setOrderPreviewErr('Preview link expired or could not load. Retry preview.')
                          }
                        }}
                      />
                    </details>
                  ) : previewErr ? (
                    <div className="drop" style={{ marginTop: 10, borderColor: '#c97a63', color: '#8f2d18' }} role="alert">
                      <ScanLine size={24} />
                      <span>{previewErr}</span>
                      {pageDocId && (
                        <button
                          type="button"
                          className="outline"
                          style={{ marginTop: 6, padding: '5px 10px', fontSize: 12 }}
                          onClick={() => {
                            void loadSheetPreview(isInvoice, pageDocId, pageOrigin, draftEpochRef.current)
                          }}
                        >
                          Retry preview
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="drop" style={{ marginTop: 10 }}>
                      <ScanLine size={28} />
                      <span>Upload a WhatsApp image, use camera, or enter rows below.</span>
                    </div>
                  )}
                  <div className="tools">
                    {[false, true].map((camera) => (
                      <label key={String(camera)} className="outline file">
                        {camera ? <Camera size={15} /> : <Upload size={15} />}
                        {camera ? 'Camera' : 'Upload'}
                        <input
                          type="file"
                          accept="image/jpeg,image/png"
                          aria-label={`${title} ${camera ? 'camera' : 'upload'}`}
                          capture={camera ? 'environment' : undefined}
                          disabled={busy}
                          onChange={(e) => {
                            const file = e.target.files?.[0]
                            e.target.value = ''
                            if (file) void handleSheetFile(isInvoice, file)
                          }}
                        />
                      </label>
                    ))}
                    {pageImage && (
                      <>
                        <select
                          aria-label={`${title} language`}
                          value={pageLang}
                          onChange={(e) => setPageLang(e.target.value)}
                        >
                          <option value="indic">Auto · Indic</option>
                          <option value="mr-IN">Marathi</option>
                          <option value="hi-IN">Hindi</option>
                          <option value="en-IN">English</option>
                        </select>
                        <button
                          type="button"
                          className="primary"
                          style={{ padding: '7px 12px', fontSize: 13 }}
                          disabled={busy}
                          onClick={() => void extractSheet(isInvoice)}
                        >
                          <ScanLine size={14} />{' '}
                          {providerMode === 'live'
                            ? `Read ${title.toLowerCase()}`
                            : `Read ${title.toLowerCase()} (simulated)`}
                        </button>
                      </>
                    )}
                  </div>
                  <div className="fields">
                    <label>
                      {title} number
                      <input
                        value={draft.reference}
                        onChange={(e) => {
                          setter({ ...draft, reference: e.target.value })
                          markEdited()
                          clearConsents(false)
                        }}
                      />
                    </label>
                    <label>
                      Total (₹)
                      <input
                        value={draft.total}
                        inputMode="decimal"
                        onChange={(e) => {
                          setter({ ...draft, total: e.target.value })
                          markEdited()
                          clearConsents(false)
                        }}
                      />
                    </label>
                  </div>
                  {draft.rows.map((r, j) => (
                    <div className="paper-row" key={j}>
                      <small>
                        {r.source.trim() || `Manual row ${j + 1}`}
                        {r.size ? ` · printed size: ${r.size}` : ''}
                        {(r.unresolved || r.sku < 0 || !r.qty.trim() || !r.rate.trim()) &&
                          ' · verify field'}
                      </small>
                      <div className="row-fields">
                        <label>
                          Pack
                          <select
                            aria-label={`${title} pack ${j + 1}`}
                            value={r.sku}
                            onChange={(e) => {
                              setter({
                                ...draft,
                                rows: draft.rows.map((x, k) =>
                                  k === j
                                    ? { ...x, sku: Number(e.target.value), unresolved: false }
                                    : x,
                                ),
                              })
                              if (isInvoice) {
                                setCounts((prev) => prev.map((v, k) => (k === j ? '' : v)))
                                setSubApproved((prev) => {
                                  const next = { ...prev }
                                  delete next[j]
                                  return next
                                })
                              }
                              markEdited()
                              clearConsents(false)
                            }}
                          >
                            <option value={-1}>Choose pack</option>
                            {r.sku >= 0 && !catalogue.bySku.has(r.sku) && (
                              <option disabled value={r.sku}>{catalogue.label(r.sku)} · choose another pack</option>
                            )}
                            {catalogue.goods.map((v) => (
                              <option key={v.sku} value={v.sku}>
                                {v.name_en} · {v.unit_label}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label>
                          Qty
                          <input
                            aria-label={`${title} qty ${j + 1}`}
                            value={r.qty}
                            inputMode="numeric"
                            onChange={(e) => {
                              setter({
                                ...draft,
                                rows: draft.rows.map((x, k) =>
                                  k === j ? { ...x, qty: e.target.value } : x,
                                ),
                              })
                              if (isInvoice) {
                                setCounts((prev) => prev.map((v, k) => (k === j ? '' : v)))
                                setSubApproved((prev) => {
                                  const next = { ...prev }
                                  delete next[j]
                                  return next
                                })
                              }
                              markEdited()
                              clearConsents(false)
                            }}
                          />
                        </label>
                        <label>
                          Rate (₹)
                          <input
                            aria-label={`${title} rate ${j + 1}`}
                            value={r.rate}
                            inputMode="decimal"
                            onChange={(e) => {
                              setter({
                                ...draft,
                                rows: draft.rows.map((x, k) =>
                                  k === j ? { ...x, rate: e.target.value } : x,
                                ),
                              })
                              markEdited()
                              clearConsents(false)
                            }}
                          />
                        </label>
                        <button
                          type="button"
                          aria-label={`Remove ${title} row ${j + 1}`}
                          onClick={() => {
                            setter({
                              ...draft,
                              rows: draft.rows.filter((_, k) => k !== j),
                            })
                            if (isInvoice) {
                              setCounts((prev) => prev.filter((_, k) => k !== j))
                              setSubApproved({})
                            }
                            markEdited()
                            clearConsents(false)
                          }}
                        >
                          <X size={16} />
                        </button>
                      </div>
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() => {
                      setter({
                        ...draft,
                        rows: [...draft.rows, { source: '', size: '', sku: -1, qty: '', rate: '', unresolved: true }],
                      })
                      if (isInvoice) setCounts((prev) => [...prev, ''])
                      markEdited()
                      clearConsents(false)
                    }}
                  >
                    <Plus size={15} /> Add row
                  </button>
                </section>
                )
              })}
            </div>

            <section className="panel summary">
              <div className="eyebrow">PHYSICAL CHECK</div>
              <h2>Count what arrived</h2>
              {comparison?.comparable ? (
                <PackComparisonVisual
                  orderedCount={Number(comparison.missing[0].qty)}
                  orderedLabel={`${comparison.missing[0].qty} × ${catalogue.label(comparison.missing[0].sku)}`}
                  billedCount={Number(comparison.extra[0].qty)}
                  billedLabel={`${comparison.extra[0].qty} × ${catalogue.label(comparison.extra[0].sku)}`}
                  caption="Different pack sizes. Check both lines before confirming any substitution."
                />
              ) : comparison && (
                <div className="receipt-deltas">
                  {comparison.missing.map(r => <p key={r.sku}>Missing from bill · {r.qty} × {catalogue.label(r.sku)}</p>)}
                  {comparison.extra.map(r => <p key={r.sku}>Extra on bill · {r.qty} × {catalogue.label(r.sku)}</p>)}
                </div>
              )}
              <p>
                Enter 0 if zero arrived. Leave blank only when saving a draft — final confirmation
                requires every invoiced SKU to be counted.
              </p>
              {billDraft.rows.map((r, i) => (
                <div className="count" key={`${i}-${r.sku}-${billDraft.reference}`}>
                  <span>
                    {r.sku >= 0 ? catalogue.label(r.sku) : 'Choose pack'}
                    <small>{r.qty || '—'} billed</small>
                  </span>
                  <input
                    placeholder="Blank = draft"
                    aria-label={`Physical count row ${i + 1}`}
                    inputMode="numeric"
                    value={counts[i] ?? ''}
                    onChange={(e) => {
                      const next = counts.slice()
                      next[i] = e.target.value
                      setCounts(next)
                      clearConsents(false)
                    }}
                  />
                  <label style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 5 }}>
                    <input
                      type="checkbox"
                      checked={Boolean(subApproved[i])}
                      onChange={(e) => {
                        setSubApproved((prev) => ({ ...prev, [i]: e.target.checked }))
                        setShareOnConfirm(false)
                        setShareRevHash(null)
                        pendingReceiptRef.current = null
                      }}
                    />
                    Approve variant
                  </label>
                </div>
              ))}
              {changesExist && (
                <label>
                  <input
                    type="checkbox"
                    checked={changesApproved && approvedRevHash === currentRevHash}
                    onChange={(e) => {
                      setChangesApproved(e.target.checked)
                      setApprovedRevHash(e.target.checked ? currentRevHash : null)
                      pendingReceiptRef.current = null
                    }}
                  />{' '}
                  I approve order/invoice differences for this document revision (unapproved substitutions stay held).
                </label>
              )}
              {supplierOrgId && (
                <label>
                  <input
                    type="checkbox"
                    checked={shareBoundValid}
                    onChange={(e) => {
                      setShareOnConfirm(e.target.checked)
                      setShareRevHash(e.target.checked ? currentRevHash : null)
                      pendingReceiptRef.current = null
                    }}
                  />{' '}
                  Explicitly share resulting claim(s) with {supplierName} on confirmation.
                </label>
              )}
              <label>
                <input
                  type="checkbox"
                  checked={physicalVerified && verifiedRevHash === currentRevHash}
                  onChange={(e) => {
                    setPhysicalVerified(e.target.checked)
                    setVerifiedRevHash(e.target.checked ? currentRevHash : null)
                    pendingReceiptRef.current = null
                  }}
                />{' '}
                I checked both documents and physically counted every invoiced line for {data.workspace.name}.
              </label>
              <div className="conn-chip-row">
                <button
                  type="button"
                  className="outline"
                  disabled={busy}
                  onClick={() => void saveReceiptDraft()}
                >
                  <Save size={16} /> Save draft &amp; count later
                </button>
                <button
                  type="button"
                  className="primary"
                  disabled={!canConfirmReceipt}
                  onClick={() => void confirmReceipt()}
                >
                  <PackageCheck size={17} /> Confirm receipt &amp; update stock
                </button>
              </div>
              {!allCountsValid && (
                <small>Final confirmation stays disabled until every invoiced SKU is matched and has a whole count (0 or higher).</small>
              )}
            </section>
          </div>
        )}

        {tab === 2 && (
          <div className="desk">
            <div className="desk-head">
              <div>
                <div className="eyebrow">SUPPLIER RECONCILIATION</div>
                <h1>Claims, held stock &amp; deliveries</h1>
              </div>
              <button className="primary" type="button" onClick={() => setTab(1)}>
                Check delivery <ArrowRight size={15} />
              </button>
            </div>
            <p style={{ marginBottom: 16 }}>
              {formatPaise(totalDuePaise)} outstanding at billed rates across {data.claims.length}{' '}
              claims and {data.invoices.length} invoices ({openHeldCount} held items).
            </p>

            {data.heldStock.length > 0 && (
              <section className="panel" style={{ marginBottom: 16 }}>
                <h2 style={{ fontSize: 22 }}>Held unapproved substitutions</h2>
                <p style={{ marginBottom: 10 }}>
                  Held goods stay excluded from buyer availability until explicitly released or returned.
                </p>
                <div className="conn-stack">
                  {data.heldStock.map((item) => (
                    <HeldStockCard workspace={shopOrgId}
                      key={item.id}
                      item={item}
                      packLabel={catalogue.label(item.sku)}
                      refresh={refresh}
                      setError={setError}
                      setNotice={setNotice}
                    />
                  ))}
                </div>
              </section>
            )}

            {!data.claims.length && !data.invoices.length && (
              <div className="panel empty">
                <ClipboardList size={38} />
                <h2>No supplier records yet</h2>
                <p>Confirm a delivery in Check delivery to record invoices and claims.</p>
              </div>
            )}
            {data.invoices.length > 0 && (
              <section className="panel" style={{ marginBottom: 16 }}>
                <h2 style={{ fontSize: 22 }}>Invoices &amp; new bills (separate from claims)</h2>
                <div
                  tabIndex={0}
                  role="region"
                  aria-labelledby="merchant-inv-caption"
                  className="table-wrapper"
                >
                  <table>
                    <caption id="merchant-inv-caption">
                      Newly billed wholesale totals are tracked separately from resolved shortage claims.
                    </caption>
                    <thead>
                      <tr>
                        <th>Supplier</th>
                        <th>PO → Invoice</th>
                        <th>Status</th>
                        <th>Total</th>
                        <th>Newly billed</th>
                        <th>Sharing</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.invoices.map((inv) => {
                        const isFocused = Boolean(
                          initialFocus &&
                            (inv.id === initialFocus ||
                              data.claims.some((c) => c.id === initialFocus && c.invoice_id === inv.id)),
                        )
                        return (
                          <tr
                            key={inv.id}
                            data-focused={isFocused ? 'true' : undefined}
                            style={
                              isFocused
                                ? { outline: '2px solid var(--sam-forest, #143628)', background: '#edf5f0' }
                                : undefined
                            }
                          >
                            <th>{inv.supplier_name}</th>
                            <td data-label="PO → Invoice">
                              {inv.po_number} → {inv.invoice_number}
                            </td>
                            <td data-label="Status">{inv.status}</td>
                            <td data-label="Total">{formatPaise(inv.total_paise)}</td>
                            <td data-label="Newly billed">
                              <strong>{formatPaise(inv.newly_billed_paise)}</strong>
                            </td>
                            <td data-label="Sharing">
                              {inv.shared_with_supplier ? 'Shared' : 'Private'}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
            )}
            <div className="conn-stack">
              {data.claims.map((claim) => {
                const isFocused = Boolean(
                  initialFocus && (claim.id === initialFocus || claim.invoice_id === initialFocus),
                )
                return (
                  <div
                    key={claim.id}
                    data-focused={isFocused ? 'true' : undefined}
                    style={
                      isFocused
                        ? { borderRadius: 18, outline: '2px solid var(--sam-forest, #143628)', outlineOffset: 2 }
                        : undefined
                    }
                  >
                    <ClaimCard
                      claim={claim}
                      packLabel={catalogue.label(claim.sku)}
                      linkedSuppliers={data.linkedSuppliers}
                      refresh={refresh}
                      setError={setError}
                      setNotice={setNotice}
                    />
                  </div>
                )
              })}
            </div>
          </div>
        )}

        {tab === 3 && (
          <div className="conn-stack" style={{ maxWidth: 860 }}>
            <section className="panel">
              <h2 style={{ fontSize: 24 }}>Shared delivery runs</h2>
              <p style={{ marginBottom: 10 }}>
                Each dated run tracks its own capacity cleanly — previous days never carry over into a new run.
              </p>
              {data.slots.length === 0 && <p>No delivery runs yet. Create your first run below.</p>}
              {data.slots.map((slot) => (
                <SlotEditor
                  key={slot.id}
                  shopOrgId={shopOrgId}
                  slot={slot}
                  refresh={refresh}
                  setError={setError}
                  setNotice={setNotice}
                />
              ))}
              {['owner', 'manager'].includes(data.workspace.role) && (
                <CreateSlotForm
                  shopOrgId={shopOrgId}
                  refresh={refresh}
                  setError={setError}
                  setNotice={setNotice}
                />
              )}
            </section>

            <SupplierLinkManager
              shopOrgId={shopOrgId}
              links={data.links}
              canManage={['owner', 'manager'].includes(data.workspace.role)}
              refresh={refresh}
              setError={setError}
              setNotice={setNotice}
            />

            {['owner', 'manager'].includes(data.workspace.role) && (
              <TeamManager
                orgId={shopOrgId}
                members={data.members}
                isOwner={data.workspace.role === 'owner'}
                refresh={refresh}
                setError={setError}
                setNotice={setNotice}
              />
            )}
          </div>
        )}
      </main>
    </>
  )
}

function HeldStockCard({
  workspace,
  packLabel,
  item,
  refresh,
  setError,
  setNotice,
}: {
  packLabel: string
  workspace:string
  item: HeldStockItemDTO
  refresh: () => Promise<void>
  setError: (s: string) => void
  setNotice: (s: string) => void
}) {
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const pendingRef = useRef<{ sig: string; key: string } | null>(null)

  async function resolve(action: 'release' | 'return') {
    setBusy(true)
    setError('')
    const core = {
      heldId: item.id,
      expectedVersion: item.version,
      action,
      note: note.trim(),
    }
    const sig = JSON.stringify(core)
    const idempotencyKey =
      pendingRef.current?.sig === sig ? pendingRef.current.key : makeKey(`held-${action}`)
    pendingRef.current = { sig, key: idempotencyKey }
    try {
      const res = await fetch('/api/merchant/held/resolve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...core, idempotencyKey }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Could not resolve held stock.')
      pendingRef.current = null
      setNote('')
      setNotice(
        `Held stock ${json.result.status}. Invoice status: ${json.result.invoice_status}. Available now: ${json.result.available_after}.`,
      )
      await refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Resolution failed.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="ticket" style={{ borderTop: '1px solid var(--line)', paddingTop: 10 }}>
      <div className="conn-card-head">
        <div>
          <b>
            {item.invoice_number} · {packLabel} × {item.quantity_held}
          </b>
          {item.resolution_note && <small>Resolution: {item.resolution_note}</small>}
        </div>
        <span className={`conn-chip ${item.status === 'released' ? 'ok' : item.status === 'returned' ? 'err' : 'warn'}`}>
          {item.status}
        </span>
      </div>
      {item.status === 'held' && (
        <div className="conn-inline-form">
          <label>
            Audit note
            <input
              value={note}
              maxLength={240}
              placeholder="e.g. Approved 125g pack or returned to driver"
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
          <DictateNote workspace={workspace} value={note} disabled={busy} onApply={setNote} />
          <button type="button" className="primary" disabled={busy} onClick={() => void resolve('release')}>
            Release to shelf
          </button>
          <button type="button" className="conn-danger" disabled={busy} onClick={() => void resolve('return')}>
            Return to supplier
          </button>
        </div>
      )}
    </div>
  )
}

function ClaimCard({
  packLabel,
  claim,
  linkedSuppliers,
  refresh,
  setError,
  setNotice,
}: {
  packLabel: string
  claim: SupplierClaimDTO
  linkedSuppliers: { id: string; name: string }[]
  refresh: () => Promise<void>
  setError: (s: string) => void
  setNotice: (s: string) => void
}) {
  const [lang, setLang] = useState(0)
  const [targetSupplier, setTargetSupplier] = useState(
    claim.supplier_org_id ?? linkedSuppliers[0]?.id ?? '',
  )
  const [deliveryNote, setDeliveryNote] = useState('')
  const [arrivedQty, setArrivedQty] = useState('')
  const [mixPo, setMixPo] = useState('')
  const [mixInv, setMixInv] = useState('')
  const [mixOrdered, setMixOrdered] = useState('12')
  const [mixRate, setMixRate] = useState((claim.unit_rate_paise / 100).toString())
  const [mixArrived, setMixArrived] = useState('')
  const [busy, setBusy] = useState(false)
  const pendingShareRef = useRef<{ sig: string; key: string } | null>(null)
  const pendingArrRef = useRef<{ sig: string; key: string } | null>(null)
  const pendingMixRef = useRef<{ sig: string; key: string } | null>(null)

  const msg = [
    `Invoice ${claim.invoice_number} is short by ${claim.outstanding_qty} × ${packLabel}. Please confirm when you can send the balance.`,
    `बिल ${claim.invoice_number} मधील ${claim.outstanding_qty} × ${packLabel} कमी आले आहे. उरलेला माल कधी पाठवणार ते कळवा.`,
    `बिल ${claim.invoice_number} में ${claim.outstanding_qty} × ${packLabel} कम मिले हैं। बाकी सामान कब भेजेंगे?`,
  ][lang]

  async function share() {
    if (!targetSupplier) return
    setBusy(true)
    setError('')
    const core = {
      claimId: claim.id,
      supplierOrgId: targetSupplier,
      expectedVersion: claim.version,
      note: deliveryNote.trim() || `Short ${claim.outstanding_qty} × ${packLabel} on ${claim.invoice_number}`,
    }
    const sig = JSON.stringify(core)
    const idempotencyKey =
      pendingShareRef.current?.sig === sig ? pendingShareRef.current.key : makeKey('share')
    pendingShareRef.current = { sig, key: idempotencyKey }
    try {
      const res = await fetch('/api/merchant/claims/share', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...core, idempotencyKey }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Could not share claim.')
      pendingShareRef.current = null
      setNotice(`Shared claim on ${claim.invoice_number} with supplier.`)
      await refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Share failed.')
    } finally {
      setBusy(false)
    }
  }

  async function recordArrival() {
    setBusy(true)
    setError('')
    const core = {
      claimId: claim.id,
      expectedVersion: claim.version,
      arrivedQty: Number(arrivedQty),
    }
    const sig = JSON.stringify(core)
    const idempotencyKey =
      pendingArrRef.current?.sig === sig ? pendingArrRef.current.key : makeKey('arr')
    pendingArrRef.current = { sig, key: idempotencyKey }
    try {
      const res = await fetch('/api/merchant/claims/arrival', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...core, idempotencyKey }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Could not confirm arrival.')
      pendingArrRef.current = null
      setArrivedQty('')
      setNotice(`Recorded ${json.result.allocated_qty} replacement packs. Remaining due: ${json.result.outstanding_qty}.`)
      await refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Arrival failed.')
    } finally {
      setBusy(false)
    }
  }

  async function submitMixed() {
    setBusy(true)
    setError('')
    try {
      const core = {
        claimId: claim.id,
        expectedVersion: claim.version,
        newPoNumber: mixPo,
        newInvoiceNumber: mixInv,
        newOrderedQty: Number(mixOrdered),
        newRatePaise: parseRupeesToPaise(mixRate),
        totalUnloadedQty: Number(mixArrived),
      }
      const sig = JSON.stringify(core)
      const idempotencyKey =
        pendingMixRef.current?.sig === sig ? pendingMixRef.current.key : makeKey('mix')
      pendingMixRef.current = { sig, key: idempotencyKey }
      const res = await fetch('/api/merchant/claims/mixed-restock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...core, idempotencyKey }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Could not allocate mixed delivery.')
      pendingMixRef.current = null
      setNotice(
        `Closed ${json.result.old_replacement_qty} old + received ${json.result.new_received_qty} new. Newly billed: ${formatPaise(json.result.newly_billed_paise)}. Available: ${json.result.available_after}.`,
      )
      await refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Mixed restock failed.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="panel">
      <div className="conn-card-head">
        <div>
          <h2 style={{ fontSize: 22 }}>
            {claim.supplier_name} · {claim.po_number} → {claim.invoice_number}
          </h2>
          <small>
            {packLabel} · {claim.claim_type} · Ordered {claim.ordered_qty}, Billed{' '}
            {claim.billed_qty}, Received {claim.received_qty ?? 'unknown'} · Outstanding:{' '}
            <strong>{claim.outstanding_qty}</strong>
          </small>
        </div>
        <span className={`conn-chip ${claim.status === 'closed' ? 'ok' : 'warn'}`}>
          {claim.status} ·{' '}
          {claim.status === 'closed' && claim.allocations.length > 0
            ? `Resolved ${formatPaise(
                claim.allocations.reduce((sum, a) => sum + a.allocated_qty, 0) * claim.unit_rate_paise,
              )} (${claim.allocations.reduce((sum, a) => sum + a.allocated_qty, 0)} replaced)`
            : formatPaise(claim.value_due_paise)}
        </span>
      </div>

      {(claim.supplier_note ||
        claim.supplier_promised_qty !== null ||
        claim.proposed_correction_qty !== null) && (
        <div className="attention" style={{ marginTop: 10 }}>
          <b>Supplier response</b>
          <p>
            {claim.supplier_note || 'Shortage acknowledged by supplier.'}
            {claim.supplier_promised_qty !== null
              ? ` · Promised ${claim.supplier_promised_qty} packs`
              : ''}
            {claim.supplier_promised_date ? ` by ${claim.supplier_promised_date}` : ''}
            {claim.proposed_correction_qty !== null
              ? ` · Proposed correction: ${claim.proposed_correction_qty}`
              : ''}
          </p>
        </div>
      )}

      {claim.outstanding_qty > 0 && claim.claim_type === 'shortage' && (
        <>
          <div className="conn-inline-form">
            {!claim.shared_with_supplier && linkedSuppliers.length > 0 && (
              <>
                <label>
                  Share with linked supplier
                  <select
                    value={targetSupplier}
                    onChange={(e) => setTargetSupplier(e.target.value)}
                  >
                    {linkedSuppliers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Delivery note for supplier
                  <input value={deliveryNote} maxLength={240} disabled={busy} placeholder="Optional"
                    onChange={(e) => setDeliveryNote(e.target.value)} />
                </label>
                <DictateNote key={claim.id} workspace={claim.shop_org_id} value={deliveryNote}
                  disabled={busy} onApply={setDeliveryNote} />
                <button type="button" className="outline" disabled={busy} onClick={() => void share()}>
                  <Share2 size={15} /> Share claim
                </button>
              </>
            )}
            <label>
              Draft message language
              <select value={lang} onChange={(e) => setLang(Number(e.target.value))}>
                <option value={0}>English</option>
                <option value={1}>मराठी</option>
                <option value={2}>हिन्दी</option>
              </select>
            </label>
            <button
              type="button"
              className="outline"
              onClick={() => {
                void navigator.clipboard?.writeText(msg)
                setNotice('Draft copied. Nothing sent automatically.')
              }}
            >
              <Copy size={14} /> Copy draft
            </button>
          </div>
          <small style={{ marginTop: 6 }}>{msg}</small>

          <div className="conn-inline-form">
            <label>
              Replacement arrived now (max {claim.outstanding_qty})
              <input
                inputMode="numeric"
                value={arrivedQty}
                placeholder="e.g. 2"
                onChange={(e) => setArrivedQty(e.target.value)}
              />
            </label>
            <button
              type="button"
              className="primary"
              disabled={busy || !arrivedQty.trim()}
              onClick={() => void recordArrival()}
            >
              <Check size={15} /> Confirm arrival
            </button>
          </div>

          <details className="mixed">
            <summary>Arrived with a new purchase?</summary>
            <p>
              Atomically allocates all {claim.outstanding_qty} replacement packs to close{' '}
              {claim.invoice_number} and bills only the newly ordered packs.
            </p>
            <div className="conn-inline-form">
              <label>
                New PO #
                <input value={mixPo} placeholder="PO-026" onChange={(e) => setMixPo(e.target.value)} />
              </label>
              <label>
                New Invoice #
                <input value={mixInv} placeholder="ST-119" onChange={(e) => setMixInv(e.target.value)} />
              </label>
              <label>
                New qty billed
                <input value={mixOrdered} inputMode="numeric" onChange={(e) => setMixOrdered(e.target.value)} />
              </label>
              <label>
                New rate (₹)
                <input value={mixRate} inputMode="decimal" onChange={(e) => setMixRate(e.target.value)} />
              </label>
              <label>
                Total unloaded
                <input
                  value={mixArrived}
                  inputMode="numeric"
                  placeholder={String(claim.outstanding_qty + Number(mixOrdered || 0))}
                  onChange={(e) => setMixArrived(e.target.value)}
                />
              </label>
              <button
                type="button"
                className="primary"
                disabled={busy || !mixPo || !mixInv || !mixArrived}
                onClick={() => void submitMixed()}
              >
                Confirm both allocations
              </button>
            </div>
          </details>
        </>
      )}

      {claim.audit.length > 0 && (
        <details style={{ marginTop: 10 }}>
          <summary>Audit trail ({claim.audit.length})</summary>
          <ul className="conn-audit-list">
            {claim.audit.map((ev) => (
              <li key={ev.id}>
                {new Date(ev.created_at).toLocaleString('en-IN')} · {ev.actor_role} ·{' '}
                <strong>{ev.event_type}</strong>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  )
}

function CreateSlotForm({
  shopOrgId,
  refresh,
  setError,
  setNotice,
}: {
  shopOrgId: string
  refresh: () => Promise<void>
  setError: (s: string) => void
  setNotice: (s: string) => void
}) {
  const [slotDate, setSlotDate] = useState(todayIso())
  const [windowLabel, setWindowLabel] = useState('4–6 pm')
  const [capacity, setCapacity] = useState('4')
  const [busy, setBusy] = useState(false)

  async function create() {
    setBusy(true)
    setError('')
    try {
      const res = await fetch('/api/merchant/slots/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          shopOrgId,
          slotDate,
          windowLabel,
          capacity: Number(capacity),
        }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Could not create delivery run.')
      setNotice(`Created delivery run ${slotDate} (${windowLabel}) with capacity ${capacity}.`)
      await refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to create run.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="conn-inline-form" style={{ borderTop: '1px solid var(--line)', paddingTop: 14, marginTop: 14 }}>
      <label style={{ maxWidth: 155 }}>
        Run date
        <input type="date" value={slotDate} onChange={(e) => setSlotDate(e.target.value)} />
      </label>
      <label>
        Window label
        <input value={windowLabel} maxLength={60} placeholder="4–6 pm" onChange={(e) => setWindowLabel(e.target.value)} />
      </label>
      <label style={{ maxWidth: 110 }}>
        Capacity
        <input value={capacity} inputMode="numeric" onChange={(e) => setCapacity(e.target.value)} />
      </label>
      <button type="button" className="primary" disabled={busy || !windowLabel.trim()} onClick={() => void create()}>
        <Plus size={15} /> Create run
      </button>
    </div>
  )
}

function SlotEditor({
  shopOrgId,
  slot,
  refresh,
  setError,
  setNotice,
}: {
  shopOrgId: string
  slot: ShopWorkspacePayload['slots'][number]
  refresh: () => Promise<void>
  setError: (s: string) => void
  setNotice: (s: string) => void
}) {
  const [capacity, setCapacity] = useState(String(slot.capacity))
  const [isOpen, setIsOpen] = useState(slot.is_open)
  const [busy, setBusy] = useState(false)

  async function save() {
    setBusy(true)
    setError('')
    try {
      const res = await fetch('/api/merchant/slots', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          shopOrgId,
          slotId: slot.id,
          capacity: Number(capacity),
          isOpen,
          expectedVersion: slot.version,
        }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Could not update slot.')
      setNotice(`Updated ${slot.window_label} slot (${isOpen ? 'open' : 'closed'}, cap ${capacity}).`)
      await refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Slot update failed.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="conn-inline-form" style={{ borderTop: '1px solid var(--line)', paddingTop: 12 }}>
      <div style={{ flex: 1 }}>
        <b>
          {slot.window_label} · {formatIstDate(slot.slot_date)} IST
        </b>
        <small>
          Active orders: {slot.reserved_count} + seed peers: {slot.seed_peer_count} (min cap{' '}
          {slot.reserved_count + slot.seed_peer_count})
        </small>
      </div>
      <label style={{ maxWidth: 110 }}>
        Capacity
        <input value={capacity} inputMode="numeric" onChange={(e) => setCapacity(e.target.value)} />
      </label>
      <label style={{ maxWidth: 110 }}>
        Open
        <select value={String(isOpen)} onChange={(e) => setIsOpen(e.target.value === 'true')}>
          <option value="true">Open</option>
          <option value="false">Closed</option>
        </select>
      </label>
      <button type="button" className="outline" disabled={busy} onClick={() => void save()}>
        Save slot
      </button>
    </div>
  )
}

function SupplierLinkManager({
  shopOrgId,
  links,
  canManage,
  refresh,
  setError,
  setNotice,
}: {
  shopOrgId: string
  links: ShopWorkspacePayload['links']
  canManage: boolean
  refresh: () => Promise<void>
  setError: (s: string) => void
  setNotice: (s: string) => void
}) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<{ organization_id: string; name: string; locality: string }[]>([])
  const [busy, setBusy] = useState(false)

  async function search() {
    setBusy(true)
    setError('')
    try {
      const res = await fetch('/api/links/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'supplier', query }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Search failed.')
      setResults(json.orgs ?? [])
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Search failed.')
    } finally {
      setBusy(false)
    }
  }

  async function requestLink(supplierOrgId: string) {
    setBusy(true)
    setError('')
    try {
      const res = await fetch('/api/links/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ shopOrgId, supplierOrgId }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Could not request link.')
      setNotice(`Supplier link status: ${json.link.status}. Awaiting supplier approval.`)
      await refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Link request failed.')
    } finally {
      setBusy(false)
    }
  }

  async function respond(linkId: string, approve: boolean) {
    setBusy(true)
    setError('')
    try {
      const res = await fetch('/api/links/respond', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ linkId, approve }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Could not respond.')
      setNotice(`Supplier link updated to ${json.link.status}.`)
      await refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Response failed.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="panel">
      <h2 style={{ fontSize: 22 }}>Supplier relationships (mutual approval)</h2>
      <p style={{ marginBottom: 10 }}>
        Links stay pending until the other business approves them. Claims can only be shared across active links.
      </p>
      <div className="conn-stack">
        {links.length === 0 && <p>No supplier links yet.</p>}
        {links.map((l) => (
          <div key={l.link_id} className="conn-card-head" style={{ borderTop: '1px solid var(--line)', paddingTop: 10 }}>
            <div>
              <b>{l.supplier_name}</b>
              <small>
                {l.supplier_city} · status: <strong>{l.status}</strong>
                {l.requested_by_kind ? ` · requested by ${l.requested_by_kind}` : ''}
              </small>
            </div>
            {canManage && l.status === 'pending' && l.requested_by_kind === 'supplier' && (
              <div className="conn-chip-row">
                <button type="button" className="primary" disabled={busy} onClick={() => void respond(l.link_id, true)}>
                  Approve link
                </button>
                <button type="button" className="conn-danger" disabled={busy} onClick={() => void respond(l.link_id, false)}>
                  Decline
                </button>
              </div>
            )}
          </div>
        ))}
      </div>

      {canManage && (
        <>
          <div className="conn-inline-form" style={{ marginTop: 14 }}>
            <label>
              Find supplier by name or locality
              <input value={query} placeholder="e.g. Sahyadri" onChange={(e) => setQuery(e.target.value)} />
            </label>
            <button type="button" className="outline" disabled={busy} onClick={() => void search()}>
              <Search size={15} /> Search suppliers
            </button>
          </div>
          {results.length > 0 && (
            <div className="conn-stack" style={{ marginTop: 10 }}>
              {results.map((org) => (
                <div key={org.organization_id} className="conn-card-head" style={{ borderTop: '1px solid var(--line)', paddingTop: 8 }}>
                  <div>
                    <b>{org.name}</b>
                    <small>{org.locality}</small>
                  </div>
                  <button
                    type="button"
                    className="primary"
                    disabled={busy}
                    onClick={() => void requestLink(org.organization_id)}
                  >
                    Request link
                  </button>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </section>
  )
}

function TeamManager({
  orgId,
  members,
  isOwner,
  refresh,
  setError,
  setNotice,
}: {
  orgId: string
  members: ShopWorkspacePayload['members']
  isOwner: boolean
  refresh: () => Promise<void>
  setError: (s: string) => void
  setNotice: (s: string) => void
}) {
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<'manager' | 'staff'>('staff')
  const [busy, setBusy] = useState(false)

  async function manage(body: Record<string, unknown>) {
    setBusy(true)
    setError('')
    try {
      const res = await fetch('/api/workspaces/members', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ organizationId: orgId, ...body }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Membership update failed.')
      setNotice(`Membership updated (${json.result.status}).`)
      setEmail('')
      await refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to update membership.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="panel">
      <h2 style={{ fontSize: 22 }}>Team memberships</h2>
      <div className="conn-stack" style={{ marginTop: 10 }}>
        {members.map((m) => (
          <div key={m.user_id} className="conn-card-head" style={{ borderTop: '1px solid var(--line)', paddingTop: 10 }}>
            <div>
              <b>{m.role}</b>
              <small>
                {m.user_id.slice(0, 8)}… · {m.status}
              </small>
            </div>
            {isOwner && m.status === 'active' && m.role !== 'owner' && (
              <button
                type="button"
                className="conn-danger"
                disabled={busy}
                onClick={() => void manage({ action: 'revoke', memberUserId: m.user_id })}
              >
                Revoke access
              </button>
            )}
          </div>
        ))}
      </div>
      {isOwner && (
        <div className="conn-inline-form" style={{ marginTop: 14 }}>
          <label>
            Invite verified user email
            <input
              type="email"
              value={email}
              placeholder="staff@samatva.local"
              onChange={(e) => setEmail(e.target.value)}
            />
          </label>
          <label style={{ maxWidth: 130 }}>
            Role
            <select value={role} onChange={(e) => setRole(e.target.value as 'manager' | 'staff')}>
              <option value="staff">Staff</option>
              <option value="manager">Manager</option>
            </select>
          </label>
          <button
            type="button"
            className="primary"
            disabled={busy || !email.trim()}
            onClick={() => void manage({ action: 'invite_by_email', email, role })}
          >
            Add member
          </button>
        </div>
      )}
    </section>
  )
}
