// Phase 7A/7C — Shared governed handler for POST /api/merchant/documents/extract.
// Live extraction MUST flow through executeGovernedTrialCall + durable DocJobStore
// (private.provider_doc_jobs). Zero direct ungoverned extract() calls exist in the route!
import crypto from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { isSarvamDisabled, isSarvamEnabled } from './config.ts'
import { buildStageAccounting } from './provider-usage.ts'
import {
  formatMicroInr,
  getSlotPlan,
  validateManifestForCall,
  type TrialManifest,
} from './provider-manifest.ts'
import {
  sha256Hex,
  type ProviderTransport,
  type ReservationStore,
} from './provider-executor.ts'
import { guardMutationRequest, jsonNoStore } from './http.ts'
import { DocExtractError, extract, type DocJobStore, type Paper, type PersistedDocJob } from './document.ts'
import { simulateExtractDocument } from './simulated-sarvam.ts'
import { extractPgError, uuidSchema } from './validation.ts'

function sanitizeFilename(raw: string): string {
  const base = raw.split(/[\\/]/).pop() || 'upload.jpg'
  return base.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 120)
}

const BLANK_MANUAL_DRAFT = {
  reference: '',
  total: null,
  rows: [{ name: '', size: '', quantity: null, rate: null }],
}

export type DocExtractDeps = {
  supabase: SupabaseClient
  userId: string
  shopOrgIds: Set<string>
  reservationStore: ReservationStore | null
  docJobStore: DocJobStore | null
  manifest?: TrialManifest | null
  slot?: (code: 'C1' | 'C2') => TrialManifest
  transport?: ProviderTransport
  operatorActivated?: boolean
  apiKey?: string | null
  environment?: 'local' | 'staging' | 'production'
  skipRateLimit?: boolean
  now?: Date
}

export async function handleMerchantDocExtractRequest(
  req: Request,
  deps: DocExtractDeps,
): Promise<Response> {
  if (!deps.skipRateLimit) {
    const blocked = guardMutationRequest(req, 'merchant:doc_extract', 16, 60)
    if (blocked) return blocked
  }

  const contentLength = Number(req.headers.get('content-length'))
  if (!contentLength || contentLength > 4_400_000) {
    return jsonNoStore({ error: 'Choose a JPEG or PNG image under 4 MB.' }, 413)
  }

  let uploadedPath: string | null = null
  const removeUploadedObject = async () => {
    if (!uploadedPath) return
    const toRemove = uploadedPath
    uploadedPath = null
    await deps.supabase.storage
      .from('supplier-docs')
      .remove([toRemove])
      .catch(() => {})
  }

  try {
    const form = await req.formData()
    const shopCheck = uuidSchema.safeParse(form.get('shopOrgId'))
    if (!shopCheck.success) return jsonNoStore({ error: 'Select a valid receiving shop.' }, 400)
    const shopOrgId = shopCheck.data

    if (!deps.shopOrgIds.has(shopOrgId)) {
      return jsonNoStore({ error: 'You do not have access to this shop workspace.' }, 403)
    }

    const supplierOrgIdRaw = form.get('supplierOrgId')
    let supplierOrgId: string | null = null
    if (typeof supplierOrgIdRaw === 'string' && supplierOrgIdRaw.trim() !== '') {
      const supCheck = uuidSchema.safeParse(supplierOrgIdRaw)
      if (!supCheck.success) return jsonNoStore({ error: 'Invalid supplier selection.' }, 400)
      supplierOrgId = supCheck.data
    }

    const docKindRaw = form.get('docKind')
    if (docKindRaw !== 'purchase_order' && docKindRaw !== 'invoice') {
      return jsonNoStore({ error: 'Document kind must be purchase_order or invoice.' }, 400)
    }
    const langRaw = form.get('language')
    const language =
      typeof langRaw === 'string' && ['mr-IN', 'hi-IN', 'en-IN', 'indic'].includes(langRaw)
        ? langRaw
        : 'indic'
    const hintRaw = form.get('docHint')
    const docHint =
      typeof hintRaw === 'string' && ['po_025', 'st_118', 'auto', 'upload'].includes(hintRaw)
        ? hintRaw
        : 'upload'
    const uploadOnly = form.get('mode') === 'upload_only'

    const existingDocRaw = form.get('existingDocumentId')
    let existingDocId: string | null = null
    let existingStoragePath: string | null = null
    let safeName = 'upload.jpg'
    let mimeType: 'image/png' | 'image/jpeg' = 'image/jpeg'
    let fileForExtract: File | null = null

    if (typeof existingDocRaw === 'string' && existingDocRaw.trim() !== '') {
      const exCheck = uuidSchema.safeParse(existingDocRaw)
      if (!exCheck.success) return jsonNoStore({ error: 'Invalid document ID for retry.' }, 400)
      existingDocId = exCheck.data
      const { data: exRow, error: exErr } = await deps.supabase
        .from('supplier_documents')
        .select('id, shop_org_id, doc_kind, storage_path, review_status, po_id, original_filename, mime_type, supplier_org_id')
        .eq('id', existingDocId)
        .eq('shop_org_id', shopOrgId)
        .maybeSingle()
      if (exErr || !exRow) return jsonNoStore({ error: 'Stored document not found for this shop.' }, 404)
      if (exRow.review_status !== 'pending_review' || exRow.po_id !== null) {
        return jsonNoStore({ error: 'Document is no longer editable.', code: 'STALE_DOCUMENT' }, 409)
      }
      if (exRow.doc_kind !== docKindRaw) {
        return jsonNoStore({ error: 'Stored document does not match this sheet kind.' }, 400)
      }
      if (exRow.supplier_org_id && supplierOrgId !== exRow.supplier_org_id) {
        return jsonNoStore({ error: 'Stored document belongs to a different supplier.' }, 403)
      }
      existingStoragePath = exRow.storage_path as string | null
      if (!existingStoragePath || !existingStoragePath.startsWith(`${shopOrgId}/`) || existingStoragePath.includes('..')) {
        return jsonNoStore({ error: 'Stored image file is missing for this document.' }, 404)
      }
      safeName = sanitizeFilename(String(exRow.original_filename || 'upload.jpg'))
      mimeType = exRow.mime_type === 'image/png' ? 'image/png' : 'image/jpeg'
      const dl = await deps.supabase.storage.from('supplier-docs').download(existingStoragePath)
      if (dl.error || !dl.data) return jsonNoStore({ error: 'Could not read stored image for retry.' }, 502)
      fileForExtract = new File([dl.data], safeName, { type: mimeType })
    } else {
      const file = form.get('page')
      if (!(file instanceof File) || !file.size || file.size > 4_000_000 || !['image/png', 'image/jpeg'].includes(file.type)) {
        return jsonNoStore({ error: 'Choose a valid JPEG or PNG image under 4 MB.' }, 400)
      }
      const bytes = new Uint8Array(await file.slice(0, 8).arrayBuffer())
      const sig = Buffer.from(bytes).toString('hex')
      const validMagic = file.type === 'image/png' ? sig === '89504e470d0a1a0a' : sig.startsWith('ffd8ff')
      if (!validMagic) return jsonNoStore({ error: 'Unsupported or corrupted image file.' }, 400)
      const ext = file.type === 'image/png' ? 'png' : 'jpg'
      mimeType = file.type as 'image/png' | 'image/jpeg'
      safeName = sanitizeFilename(file.name)
      const storagePath = `${shopOrgId}/${crypto.randomUUID()}.${ext}`
      const uploadRes = await deps.supabase.storage
        .from('supplier-docs')
        .upload(storagePath, file, { contentType: mimeType, upsert: false, cacheControl: '0' })
      if (uploadRes.error) {
        return jsonNoStore(
          { error: 'Could not save the document image to private storage.', code: 'STORAGE_UPLOAD_FAILED' },
          502,
        )
      }
      uploadedPath = storagePath
      existingStoragePath = storagePath
      fileForExtract = file
    }

    if (uploadOnly && !existingDocId) {
      const { data: savedDoc, error: dbErr } = await deps.supabase.rpc('save_supplier_document_draft', {
        p_shop_org_id: shopOrgId,
        p_doc_kind: docKindRaw,
        p_language: language,
        p_source_origin: 'manual',
        p_extracted_draft: BLANK_MANUAL_DRAFT,
        p_storage_path: existingStoragePath,
        p_supplier_org_id: supplierOrgId,
        p_origin_label: 'manual_attachment',
        p_original_filename: safeName,
        p_mime_type: mimeType,
      })
      if (dbErr) {
        await removeUploadedObject()
        const mapped = extractPgError(dbErr)
        return jsonNoStore({ error: mapped.message, code: mapped.code }, mapped.status)
      }
      uploadedPath = null
      return jsonNoStore(
        {
          document: savedDoc,
          draft: BLANK_MANUAL_DRAFT,
          sourceOrigin: 'manual',
          providerMode: 'simulated',
          unresolved: true,
          notice: 'Image saved privately for manual review (no OCR run).',
          storagePath: existingStoragePath,
          originalFilename: safeName,
        },
        201,
      )
    }

    const disabled = isSarvamDisabled()
    const operatorActivated = deps.operatorActivated ?? (process.env.SAMATVA_TRIAL_ACTIVATED === '1' && isSarvamEnabled())
    const apiKey = deps.apiKey !== undefined ? deps.apiKey : process.env.SARVAM_API_KEY?.trim() ?? null
    const liveReady = !disabled && operatorActivated && Boolean(apiKey)
    const slotPlan = getSlotPlan(docKindRaw === 'purchase_order' ? 'C1' : 'C2')!
    const fileBytes = new Uint8Array(await fileForExtract!.arrayBuffer())
    const fullDigest = sha256Hex(fileBytes)
    const inputFingerprint = fullDigest.slice(0, 24)

    let draftPayload: Paper = BLANK_MANUAL_DRAFT
    let sourceOrigin: 'simulated_provider' | 'sarvam_extract' = 'simulated_provider'
    let providerMode: 'simulated' | 'live' = 'simulated'
    let providerProvenance: 'live_result' | 'reused_result' | 'simulated_result' = 'simulated_result'
    let notice = ''
    let unresolved = false
    let reservationId: string | null = null

    try {
      if (!liveReady || !apiKey) {
        const sim = simulateExtractDocument(docKindRaw, docHint)
        draftPayload = sim.paper
        sourceOrigin = 'simulated_provider'
        providerMode = 'simulated'
        providerProvenance = 'simulated_result'
        notice = sim.notice
        unresolved = sim.unresolved
      } else {
        const manifest = deps.slot?.(docKindRaw === 'purchase_order' ? 'C1' : 'C2') ?? deps.manifest
        if (!manifest) {
          return jsonNoStore(
            {
              error: 'No active trial manifest configured for document extraction; failing closed with zero outbound calls.',
              code: 'MISSING_MANIFEST',
              inputFingerprint,
            },
            503,
          )
        }
        const mCheck = validateManifestForCall({
          manifest,
          environment: deps.environment ?? 'local',
          userId: deps.userId,
          workspaceOrgId: shopOrgId,
          actingMode: 'sell_retail',
          stage: 'document_extract',
          model: 'doc-ai-extract-basic',
          inputUnits: 1,
          outputUnits: 0,
          now: deps.now,
        })
        if (!mCheck.ok) {
          return jsonNoStore(
            { error: mCheck.message, code: mCheck.code, inputFingerprint },
            mCheck.code.startsWith('FORBIDDEN') ? 403 : 503,
          )
        }
        if (!deps.reservationStore || !deps.docJobStore) {
          return jsonNoStore(
            {
              error: 'Durable metering store or document job store unavailable; failing closed with zero outbound calls.',
              code: 'METERING_UNAVAILABLE',
              inputFingerprint,
            },
            503,
          )
        }
        const opKeyRaw = form.get('operationKey')
        const opKey =
          typeof opKeyRaw === 'string' && opKeyRaw.length >= 8
            ? opKeyRaw.slice(0, 120)
            : `doc-${shopOrgId.slice(0, 8)}-${fullDigest.slice(0, 16)}`

        // Single durable reservation -> atomic job claim -> extract() (single submitter, single poll owner, <=10 polls, 1 result read)
        const resv = await deps.reservationStore.reserve({
          trialId: manifest.trialId,
          operationKey: opKey,
          workspaceOrgId: shopOrgId,
          actingMode: 'sell_retail',
          stage: 'document_extract',
          model: 'doc-ai-extract-basic',
          inputDigest: fullDigest,
          unitCount: 1,
          outputUnitCount: 0,
        })
        reservationId = resv.reservationId
        if (resv.reused && resv.status === 'succeeded' && resv.safeResultJson) {
          draftPayload = resv.safeResultJson as unknown as Paper
          sourceOrigin = 'sarvam_extract'
          providerMode = 'simulated'
          providerProvenance = 'reused_result'
          notice = 'Reused previously extracted single-page result (zero extra provider calls).'
          unresolved = draftPayload.rows.some((r) => !r.name || !r.size || r.quantity === null || r.rate === null)
        } else {
          if (!resv.dispatchPermitted && resv.status !== 'dispatched') {
            return jsonNoStore(
              {
                error: 'Previous document job is already in progress or has an uncertain outcome; refusing duplicate submission.',
                code: resv.status === 'unknown_outcome' ? 'OUTCOME_UNKNOWN' : 'ALREADY_RESERVED',
                inputFingerprint,
              },
              503,
            )
          }

          // ONLY the atomic reserve()+markDispatchStarted() winner may submit POST /extract!
          let allowSubmit = false
          if (resv.dispatchPermitted) {
            await deps.reservationStore.markDispatchStarted(resv.reservationId)
            allowSubmit = true
          }

          const workerId = crypto.randomUUID()
          let claimedJob: PersistedDocJob | null = null
          let reusedFromClaim = false
          if (deps.docJobStore.claim) {
            const claim = await deps.docJobStore.claim({
              reservationId: resv.reservationId,
              shopOrgId,
              documentId: existingDocId,
              inputFingerprint: fullDigest,
              workerId,
              allowSubmit,
              deadlineSeconds: 55,
            })
            if (claim.action === 'reused' && claim.safeResultJson) {
              draftPayload = claim.safeResultJson as unknown as Paper
              sourceOrigin = 'sarvam_extract'
              providerMode = 'simulated'
              providerProvenance = 'reused_result'
              notice = 'Reused previously extracted single-page result (zero extra provider calls).'
              unresolved = draftPayload.rows.some((r) => !r.name || !r.size || r.quantity === null || r.rate === null)
              reusedFromClaim = true
              claimedJob = null
            } else if (claim.action === 'blocked' || claim.action === 'already_completed') {
              const code = claim.code ?? 'OUTCOME_UNKNOWN'
              return jsonNoStore(
                {
                  error:
                    code === 'DISPATCH_IN_PROGRESS' || code === 'POLL_IN_PROGRESS'
                      ? 'Document extraction is already running; waiting prevents duplicate calls.'
                      : 'Previous document job cannot be retried automatically. Enter rows manually or inspect its outcome.',
                  code,
                  inputFingerprint,
                  unresolved: true,
                  storagePath: existingStoragePath,
                },
                503,
              )
            } else {
              claimedJob = claim.job ?? null
              // Never allow submit on a follower or when DB returned resume_poll
              allowSubmit = claim.action === 'submit'
            }
          }

          if (!reusedFromClaim) {
            try {
              draftPayload = await extract(apiKey, fileForExtract!, language, {
                transport: deps.transport,
                shopOrgId,
                documentId: existingDocId,
                reservationId: resv.reservationId,
                inputFingerprint: fullDigest,
                jobStore: deps.docJobStore,
                allowSubmit,
                claimedJob,
                workerId,
                pollIntervalMs: deps.transport ? 0 : 1800,
                now: deps.now ? () => deps.now!.getTime() : undefined,
              })
              await deps.reservationStore.finalize({
                reservationId: resv.reservationId,
                status: 'succeeded',
                resultLabel: 'live_result',
                safeResultJson: draftPayload as unknown as Record<string, unknown>,
                httpStatus: 200,
              })
            } catch (extInner) {
              const isDocErr = extInner instanceof DocExtractError
              const innerMsg = extInner instanceof Error ? extInner.message : ''
              if (isDocErr && extInner.phase === 'blocked') {
                // Follower/contention failure MUST NEVER downgrade or mark unknown_outcome!
                throw extInner
              }
              if (isDocErr && extInner.phase === 'poll' && extInner.retryablePoll && extInner.providerJobId) {
                // Known job interrupted during status poll: keep reservation held as 'dispatched'
                // so an explicit retry can resume the SAME job within original caps/deadline!
                throw extInner
              }
              await deps.reservationStore
                .finalize({
                  reservationId: resv.reservationId,
                  status: innerMsg.startsWith('ROW_LIMIT_EXCEEDED:') ? 'failed' : 'unknown_outcome',
                  resultLabel: 'failed',
                  errorCode: innerMsg.split(':')[0].slice(0, 48) || 'EXTRACT_FAILED',
                })
                .catch(() => {})
              throw extInner
            }
            sourceOrigin = 'sarvam_extract'
            providerMode = 'live'
            providerProvenance = 'live_result'
            notice = 'Extracted by governed Document AI job. Verify every pack size, qty and rate before confirming.'
            unresolved = draftPayload.rows.some((r) => !r.name || !r.size || r.quantity === null || r.rate === null)
          }
        }
      }
    } catch (extErr) {
      const errMsg = extErr instanceof Error ? extErr.message : ''
      if (errMsg.startsWith('ROW_LIMIT_EXCEEDED:')) {
        if (!existingDocId) {
          const fb = await deps.supabase.rpc('save_supplier_document_draft', {
            p_shop_org_id: shopOrgId,
            p_doc_kind: docKindRaw,
            p_language: language,
            p_source_origin: 'manual',
            p_extracted_draft: BLANK_MANUAL_DRAFT,
            p_storage_path: existingStoragePath,
            p_supplier_org_id: supplierOrgId,
            p_origin_label: 'row_limit_exceeded_manual',
            p_original_filename: safeName,
            p_mime_type: mimeType,
          })
          if (fb.error || !fb.data) await removeUploadedObject()
          else uploadedPath = null
        }
        return jsonNoStore(
          {
            error: 'This page has more than 12 rows. Nothing was truncated — enter all rows manually to keep counts accurate.',
            code: 'ROW_LIMIT_EXCEEDED',
            inputFingerprint,
            unresolved: true,
            storagePath: existingStoragePath,
          },
          422,
        )
      }
      const structuredCode = extErr instanceof DocExtractError ? extErr.code : errMsg.split(':')[0]
      if (/^(OUTCOME_UNKNOWN|DISPATCH_IN_PROGRESS|POLL_IN_PROGRESS|POLL_LIMIT_REACHED|JOB_TIMEOUT|JOB_FAILED|TRIAL_|FORBIDDEN|SLOT_CONSUMED|BUDGET_EXCEEDED|LIMIT_EXCEEDED)/.test(structuredCode)) {
        return jsonNoStore(
          { error: errMsg, code: structuredCode, inputFingerprint, unresolved: true, storagePath: existingStoragePath },
          structuredCode.startsWith('FORBIDDEN') ? 403 : 503,
        )
      }
      const status = /^Sarvam \d+$/.test(errMsg) ? ` (${errMsg})` : ''
      const retryableResume = extErr instanceof DocExtractError && extErr.phase === 'poll' && extErr.retryablePoll
      if (existingDocId) {
        return jsonNoStore(
          {
            error: retryableResume
              ? `Status check was interrupted${status}. Your document job is still saved — retry to resume the same job without re-submitting, or enter rows manually.`
              : `Could not read the stored document${status}. The private image is still saved — retry or enter rows manually.`,
            code: 'EXTRACTION_FAILED',
            retryableResume,
            document: { document_id: existingDocId, storage_path: existingStoragePath },
            storagePath: existingStoragePath,
            unresolved: true,
          },
          502,
        )
      }
      const fallbackRes = await deps.supabase.rpc('save_supplier_document_draft', {
        p_shop_org_id: shopOrgId,
        p_doc_kind: docKindRaw,
        p_language: language,
        p_source_origin: 'manual',
        p_extracted_draft: BLANK_MANUAL_DRAFT,
        p_storage_path: existingStoragePath,
        p_supplier_org_id: supplierOrgId,
        p_origin_label: 'upload_extraction_failed',
        p_original_filename: safeName,
        p_mime_type: mimeType,
      })
      if (fallbackRes.error || !fallbackRes.data) {
        await removeUploadedObject()
        return jsonNoStore(
          { error: `Could not read the document${status}, and the temporary upload was discarded.`, code: 'EXTRACTION_AND_SAVE_FAILED' },
          502,
        )
      }
      uploadedPath = null
      return jsonNoStore(
        {
          error: `Extraction failed${status}, but your image was saved privately for manual review.`,
          code: 'EXTRACTION_FAILED',
          document: fallbackRes.data,
          draft: BLANK_MANUAL_DRAFT,
          sourceOrigin: 'manual',
          unresolved: true,
          storagePath: existingStoragePath,
          originalFilename: safeName,
        },
        502,
      )
    }

    const originLabel =
      docHint === 'upload'
        ? providerMode === 'live'
          ? 'sarvam_extract_upload'
          : 'simulated_upload_manual_review'
        : providerMode === 'live'
          ? 'sarvam_extract'
          : 'simulated_provider'

    const { data, error } = existingDocId
      ? await deps.supabase.rpc('update_supplier_document_draft', {
          p_shop_org_id: shopOrgId,
          p_document_id: existingDocId,
          p_language: language,
          p_source_origin: sourceOrigin,
          p_extracted_draft: draftPayload,
          p_origin_label: originLabel,
        })
      : await deps.supabase.rpc('save_supplier_document_draft', {
          p_shop_org_id: shopOrgId,
          p_doc_kind: docKindRaw,
          p_language: language,
          p_source_origin: sourceOrigin,
          p_extracted_draft: draftPayload,
          p_storage_path: existingStoragePath,
          p_supplier_org_id: supplierOrgId,
          p_origin_label: originLabel,
          p_original_filename: safeName,
          p_mime_type: mimeType,
        })

    if (error) {
      await removeUploadedObject()
      const mapped = extractPgError(error)
      return jsonNoStore({ error: mapped.message, code: mapped.code }, mapped.status)
    }
    uploadedPath = null
    return jsonNoStore(
      {
        document: data,
        draft: draftPayload,
        sourceOrigin,
        providerMode,
        providerProvenance,
        reservationId,
        unresolved,
        notice,
        storagePath: existingStoragePath,
        originalFilename: safeName,
        inputFingerprint,
        singlePageLimit: 1,
        maxPolls: 10,
        deadlineSeconds: 55,
        dryRun: {
          slotCode: slotPlan.slotCode,
          model: slotPlan.model,
          estimate: formatMicroInr(slotPlan.estimatedMicroInr),
          reserve: formatMicroInr(slotPlan.reserveMicroInr),
        },
        providerAccounting: buildStageAccounting(
          'document_extract',
          providerMode === 'live' ? 'live' : 'simulated',
          1,
          providerMode === 'live' ? 1 : 0,
          {
            resultLabel: providerProvenance,
            slotCode: slotPlan.slotCode,
            model: slotPlan.model,
            estimatedMicroInr: slotPlan.estimatedMicroInr,
          },
        ),
      },
      existingDocId ? 200 : 201,
    )
  } catch (e) {
    await removeUploadedObject()
    const status = e instanceof Error && /^Sarvam \d+$/.test(e.message) ? ` (${e.message})` : ''
    return jsonNoStore(
      { error: `Could not read the document${status}. Verify the photo or enter rows manually.` },
      502,
    )
  }
}
