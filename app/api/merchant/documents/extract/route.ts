import crypto from 'node:crypto'
import { getAuthContext } from '../../../../../lib/dal'
import { isSarvamDisabled } from '../../../../../lib/config'
import { guardMutationRequest, jsonNoStore } from '../../../../../lib/http'
import { extract } from '../../../../../lib/document'
import { simulateExtractDocument } from '../../../../../lib/simulated-sarvam'
import { extractPgError, uuidSchema } from '../../../../../lib/validation'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

function sanitizeFilename(raw: string): string {
  const base = raw.split(/[\\/]/).pop() || 'upload.jpg'
  return base.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 120)
}

const BLANK_MANUAL_DRAFT = {
  reference: '',
  total: null,
  rows: [{ name: '', size: '', quantity: null, rate: null }],
}

/**
 * Authenticated merchant document upload & extraction endpoint.
 * Separate from anonymous sample `/api/document`.
 * - Supports `mode=upload_only` (saves private image with manual origin, zero OCR).
 * - Supports `existingDocumentId` (retries extraction against already-stored private image, zero duplicate upload).
 * - Cleans up unreferenced storage objects on DB failure, and preserves a recoverable
 *   manual document row on extraction failure so images are never orphaned.
 */
export async function POST(req: Request) {
  const blocked = guardMutationRequest(req, 'merchant:doc_extract', 16, 60)
  if (blocked) return blocked

  const auth = await getAuthContext()
  if (auth.state === 'unavailable') return jsonNoStore({ error: auth.reason }, 503)
  if (auth.state === 'unauthenticated') return jsonNoStore({ error: 'Sign in required.' }, 401)

  const contentLength = Number(req.headers.get('content-length'))
  if (!contentLength || contentLength > 4_400_000) {
    return jsonNoStore({ error: 'Choose a JPEG or PNG image under 4 MB.' }, 413)
  }

  let uploadedPath: string | null = null
  const removeUploadedObject = async () => {
    if (!uploadedPath) return
    const toRemove = uploadedPath
    uploadedPath = null
    await auth.ctx.supabase.storage
      .from('supplier-docs')
      .remove([toRemove])
      .catch(() => {
        // Best-effort cleanup; never hide original error
      })
  }

  try {
    const form = await req.formData()
    const shopCheck = uuidSchema.safeParse(form.get('shopOrgId'))
    if (!shopCheck.success) return jsonNoStore({ error: 'Select a valid receiving shop.' }, 400)
    const shopOrgId = shopCheck.data

    if (!auth.ctx.shopWorkspaces.some((w) => w.organization_id === shopOrgId)) {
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

    const modeRaw = form.get('mode')
    const uploadOnly = modeRaw === 'upload_only'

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
      const { data: exRow, error: exErr } = await auth.ctx.supabase
        .from('supplier_documents')
        .select('id, shop_org_id, doc_kind, storage_path, review_status, po_id, original_filename, mime_type, supplier_org_id')
        .eq('id', existingDocId)
        .eq('shop_org_id', shopOrgId)
        .maybeSingle()
      if (exErr || !exRow) {
        return jsonNoStore({ error: 'Stored document not found for this shop.' }, 404)
      }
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
      if (
        !existingStoragePath ||
        !existingStoragePath.startsWith(`${shopOrgId}/`) ||
        existingStoragePath.includes('..')
      ) {
        return jsonNoStore({ error: 'Stored image file is missing for this document.' }, 404)
      }
      safeName = sanitizeFilename(String(exRow.original_filename || 'upload.jpg'))
      mimeType = exRow.mime_type === 'image/png' ? 'image/png' : 'image/jpeg'

      const dl = await auth.ctx.supabase.storage
        .from('supplier-docs')
        .download(existingStoragePath)
      if (dl.error || !dl.data) {
        return jsonNoStore({ error: 'Could not read stored image for retry.' }, 502)
      }
      fileForExtract = new File([dl.data], safeName, { type: mimeType })
    } else {
      const file = form.get('page')
      if (
        !(file instanceof File) ||
        !file.size ||
        file.size > 4_000_000 ||
        !['image/png', 'image/jpeg'].includes(file.type)
      ) {
        return jsonNoStore({ error: 'Choose a valid JPEG or PNG image under 4 MB.' }, 400)
      }

      const bytes = new Uint8Array(await file.slice(0, 8).arrayBuffer())
      const sig = Buffer.from(bytes).toString('hex')
      const validMagic =
        file.type === 'image/png' ? sig === '89504e470d0a1a0a' : sig.startsWith('ffd8ff')
      if (!validMagic) {
        return jsonNoStore({ error: 'Unsupported or corrupted image file.' }, 400)
      }

      const ext = file.type === 'image/png' ? 'png' : 'jpg'
      mimeType = file.type as 'image/png' | 'image/jpeg'
      safeName = sanitizeFilename(file.name)
      const storagePath = `${shopOrgId}/${crypto.randomUUID()}.${ext}`

      const uploadRes = await auth.ctx.supabase.storage
        .from('supplier-docs')
        .upload(storagePath, file, {
          contentType: mimeType,
          upsert: false,
          cacheControl: '0',
        })
      if (uploadRes.error) {
        return jsonNoStore(
          {
            error:
              'Could not save the document image to private storage. Retry the upload or enter rows manually without attaching the photo.',
            code: 'STORAGE_UPLOAD_FAILED',
          },
          502,
        )
      }
      uploadedPath = storagePath
      existingStoragePath = storagePath
      fileForExtract = file
    }

    // Mode 1: Private manual-only attachment (no OCR call)
    if (uploadOnly && !existingDocId) {
      const { data: savedDoc, error: dbErr } = await auth.ctx.supabase.rpc(
        'save_supplier_document_draft',
        {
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
        },
      )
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

    // Mode 2: Extraction (simulated or separately authorized live Sarvam)
    const disabled = isSarvamDisabled()
    const apiKey = process.env.SARVAM_API_KEY?.trim()
    const liveReady = !disabled && Boolean(apiKey)

    let draftPayload
    let sourceOrigin: 'simulated_provider' | 'sarvam_extract'
    let providerMode: 'simulated' | 'live'
    let notice: string
    let unresolved = false

    try {
      if (!liveReady || !apiKey) {
        const sim = simulateExtractDocument(docKindRaw, docHint)
        draftPayload = sim.paper
        sourceOrigin = 'simulated_provider'
        providerMode = 'simulated'
        notice = sim.notice
        unresolved = sim.unresolved
      } else {
        draftPayload = await extract(apiKey, fileForExtract!, language)
        sourceOrigin = 'sarvam_extract'
        providerMode = 'live'
        notice =
          'Extracted by Sarvam Document Intelligence. Verify every pack size, qty and rate before confirming.'
        unresolved = draftPayload.rows.some(
          (r) => !r.name || !r.size || r.quantity === null || r.rate === null,
        )
      }
    } catch (extErr) {
      const status =
        extErr instanceof Error && /^Sarvam \d+$/.test(extErr.message) ? ` (${extErr.message})` : ''
      // Preserve a recoverable manual document draft so the private upload is never orphaned!
      if (existingDocId) {
        return jsonNoStore(
          {
            error: `Could not read the stored document${status}. The private image is still saved — retry extraction or enter rows manually.`,
            code: 'EXTRACTION_FAILED',
            document: { document_id: existingDocId, storage_path: existingStoragePath },
            storagePath: existingStoragePath,
            unresolved: true,
          },
          502,
        )
      }
      const fallbackRes = await auth.ctx.supabase.rpc('save_supplier_document_draft', {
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
          {
            error: `Could not read the document${status}, and the temporary upload was discarded. Retry or enter rows manually.`,
            code: 'EXTRACTION_AND_SAVE_FAILED',
          },
          502,
        )
      }
      uploadedPath = null
      return jsonNoStore(
        {
          error: `Extraction failed${status}, but your image was saved privately for manual review. Retry reading the stored image or enter rows manually.`,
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
      ? await auth.ctx.supabase.rpc('update_supplier_document_draft', {
          p_shop_org_id: shopOrgId,
          p_document_id: existingDocId,
          p_language: language,
          p_source_origin: sourceOrigin,
          p_extracted_draft: draftPayload,
          p_origin_label: originLabel,
        })
      : await auth.ctx.supabase.rpc('save_supplier_document_draft', {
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
        unresolved,
        notice,
        storagePath: existingStoragePath,
        originalFilename: safeName,
      },
      existingDocId ? 200 : 201,
    )
  } catch (e) {
    await removeUploadedObject()
    const status = e instanceof Error && /^Sarvam \d+$/.test(e.message) ? ` (${e.message})` : ''
    return jsonNoStore(
      {
        error: `Could not read the document${status}. Verify the photo or enter rows manually.`,
      },
      502,
    )
  }
}
