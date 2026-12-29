'use client'

import { usePackPage } from './use-pack-page'
import { Promotion } from './promotion'
import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { PhotoReview } from './photo-review'
import { useRouter } from 'next/navigation'
import {
  ArrowRight,
  Building2,
  Camera,
  PackagePlus,
  Search,
  Wrench,
} from 'lucide-react'
import Produce from '../produce'
import { AroundYouMapCard, DuskHero, PastelActionCard } from './design-primitives'
import type {
  CatalogCategoryDTO,
  ServiceListingDTO,
  WorkspaceDTO,
} from '../../lib/types'

const productShortcuts = [
  { slug: 'grocery', art: 'bag', tone: 'indigo' },
  { slug: 'stationery', art: 'books', tone: 'clay' },
  { slug: 'construction', art: 'bricks', tone: 'sky' },
  { slug: 'restaurant', art: 'restaurant', tone: 'leaf' },
] as const

function formatINR(paise: number) {
  return `₹${(paise / 100).toFixed(paise % 100 === 0 ? 0 : 2)}`
}

type ListingDraft = {
  id: string
  org_id: string
  revision: number
  details: {
    nameEn: string
    categorySlug: string
    unitLabel: string
    aliases?: string[]
    cartonSize?: number | null
  }
}

export function ExploreClient({
  userId,
  drafts,
  draftError,
  initialSku,
  initialCreate,
  initialOrgId,
  initialDate = '',
  initialLocation = '',
  initialBackDraftId,
  categories,
  services,
  shops,
  workspaces,
  initialQuery = '',
  initialTab = 'products',
  initialCategory,
  initialQty = '',
}: {
  userId?: string
  drafts: ListingDraft[]
  draftError: boolean
  initialSku: number | null
  initialCreate?: 'variant' | 'service'
  initialOrgId?: string
  initialDate?: string
  initialLocation?: string
  initialBackDraftId?: string
  categories: CatalogCategoryDTO[]
  services: ServiceListingDTO[]
  shops: { shop_org_id: string; shop_name: string; locality: string; delivery_window_label: string }[]
  workspaces: WorkspaceDTO[]
  initialQuery?: string
  initialTab?: string
  initialCategory?: string
  initialQty?: string
}) {
  const router = useRouter()
  const [photo, setPhoto] = useState<'product' | 'listing' | null>(null)
  const [photoSearch, setPhotoSearch] = useState(false)
  const category = !photoSearch && initialSku === null
    ? categories.find(c => c.item_kind !== 'service' && c.slug === initialCategory)
    : undefined
  const catSlug = category?.slug
  const [pinnedSku, setPinnedSku] = useState(initialSku)
  const [query, setQuery] = useState(initialQuery)
  // App Router uses pushState, which can leave the browser's :target unchanged.
  // Resolve only visible directory records and focus after the chosen tab mounts.
  const [selection, setSelection] = useState<{ id: string } | null>(null)
  const tab = selection
    ? (selection.id.startsWith('shop-') ? 'businesses' : 'services')
    : photoSearch ? 'products' : (initialTab === 'services' || initialTab === 'businesses' ? initialTab : 'products')
  const showProducts = tab === 'products' && Boolean(catSlug || query.trim() || pinnedSku !== null)

  function selectListing(hash: string) {
    const id = hash.slice(1)
    if (!/^(shop|service)-[0-9a-f-]{36}$/i.test(id)) {
      setSelection(null)
      return
    }
    setQuery('')
    setSelection({ id })
  }
  function visitDirectoryListing(href: string) {
    const destination = new URL(href, location.origin)
    if (destination.href !== location.href) window.history.pushState(null, '', destination.href)
    selectListing(destination.hash)
  }
  useEffect(() => {
    const restore = () => {
      if (window.location.pathname !== '/explore') return
      selectListing(window.location.hash)
    }
    restore()
    window.addEventListener('popstate', restore)
    return () => window.removeEventListener('popstate', restore)
  }, [])
  useEffect(() => {
    if (!selection) return
    const frame = requestAnimationFrame(() => {
      const row = document.getElementById(selection.id)
      if (!row?.classList.contains('directory-target')) return
      row.focus({ preventScroll: true })
      row.scrollIntoView({ block: 'center' })
    })
    return () => cancelAnimationFrame(frame)
  }, [selection])

  const [alias, setAlias] = useState<{ query: string; text: string } | null>(null)
  const aliasHint = alias?.query === query.trim() ? alias.text : ''
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)

  // Parse optional leading quantity from typed queries (e.g. "30 notebooks" -> qty "30", search "notebook")
  const parsedQuery = useMemo(() => {
    if (pinnedSku !== null) return { qty: initialQty, term: query }
    const raw = query.trim()
    const m = /^(\d+)\s+(?:x\s+|×\s+)?(.+)$/i.exec(raw)
    if (m) return { qty: m[1], term: m[2].trim() }
    return { qty: initialSku === null && query === initialQuery ? initialQty : '', term: raw }
  }, [query, initialQty, initialSku, initialQuery, pinnedSku])

  // Enquiry modal state — NO hardcoded demo commitments for real users!
  const [enquiryTarget, setEnquiryTarget] = useState<{
    sku: number
    name: string
    unit: string
    shopOrgId: string
    shopName: string
  } | null>(null)
  const [enqQty, setEnqQty] = useState(initialQty)
  const [enqDate, setEnqDate] = useState(initialDate)
  const [enqLoc, setEnqLoc] = useState(initialLocation)
  const [enqNote, setEnqNote] = useState('')

  // Persist standalone Explore operation keys in owner-scoped localStorage so modal dismiss
  // and page reload reuse the same idempotencyKey until confirmed (201).
  const enqIdemRef = useRef<{ hash: string; key: string } | null>(null)
  const svcIdemRef = useRef<{ hash: string; key: string } | null>(null)
  const makeOpKey = (prefix: string) =>
    `${prefix}-${typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`}`
  const readExploreOp = (kind: 'enq' | 'svc', hash: string): string | null => {
    try {
      const raw = window.localStorage.getItem(`samatva:explore-op:${userId ?? 'anon'}:${kind}:${hash}`)
      return raw && raw.length >= 4 && raw.length <= 128 ? raw : null
    } catch {
      return null
    }
  }
  const writeExploreOp = (kind: 'enq' | 'svc', hash: string, key: string) => {
    try {
      window.localStorage.setItem(`samatva:explore-op:${userId ?? 'anon'}:${kind}:${hash}`, key)
    } catch {
      // ignore storage quota errors
    }
  }
  const clearExploreOp = (kind: 'enq' | 'svc', hash: string) => {
    try {
      window.localStorage.removeItem(`samatva:explore-op:${userId ?? 'anon'}:${kind}:${hash}`)
    } catch {
      // ignore
    }
  }
  const friendlyNetError = (err: unknown) =>
    err instanceof Error && err.message && !/failed to fetch|load failed|networkerror/i.test(err.message)
      ? err.message
      : 'Connection lost before confirmation. Retry safely — duplicates are prevented.'

  // Service enquiry modal state — NO hardcoded demo commitments!
  const [svcTarget, setSvcTarget] = useState<ServiceListingDTO | null>(null)
  const [svcDate, setSvcDate] = useState(initialDate)
  const [svcArea, setSvcArea] = useState(initialLocation)
  const [svcScope, setSvcScope] = useState('')

  // Authorized merchant dynamic variant/service creation forms
  const manageShopWorkspaces = workspaces.filter(
    (w) => ['owner', 'manager'].includes(w.role) && w.kind === 'shop',
  )
  const serviceCapWorkspaces = workspaces.filter(
    (w) =>
      ['owner', 'manager'].includes(w.role) &&
      Boolean(w.capabilities?.includes('service_provider')),
  )

  const [newOrgId, setNewOrgId] = useState(
    (initialOrgId && manageShopWorkspaces.some((w) => w.organization_id === initialOrgId)
      ? initialOrgId
      : manageShopWorkspaces[0]?.organization_id) ?? '',
  )
  const [newCat, setNewCat] = useState('stationery')
  const [newName, setNewName] = useState('')
  const [newUnit, setNewUnit] = useState('')
  const [newPriceRs, setNewPriceRs] = useState('')
  const [newStock, setNewStock] = useState('')
  const [saveAsDraft, setSaveAsDraft] = useState(false)
  const [newCartonSize, setNewCartonSize] = useState('')
  const [newAliases, setNewAliases] = useState('')
  const [editing, setEditing] = useState<ListingDraft | null>(null)
  function openListing(draft: ListingDraft | null) {
    setEditing(draft)
    setNewCat(draft?.details.categorySlug ?? 'stationery')
    setNewName(draft?.details.nameEn ?? '')
    setNewUnit(draft?.details.unitLabel ?? '')
    setNewAliases(draft?.details.aliases?.join(', ') ?? '')
    setNewCartonSize(String(draft?.details.cartonSize ?? ''))
    setNewPriceRs('')
    setNewStock('')
    setSaveAsDraft(Boolean(draft))
  }
  const [showCreateVariant, setShowCreateVariant] = useState(initialCreate === 'variant')

  const [svcOrgId, setSvcOrgId] = useState(
    (initialOrgId && serviceCapWorkspaces.some((w) => w.organization_id === initialOrgId)
      ? initialOrgId
      : serviceCapWorkspaces[0]?.organization_id) ?? '',
  )
  const [newSvcTitle, setNewSvcTitle] = useState('')
  const [newSvcArea, setNewSvcArea] = useState('')
  const [newSvcScope, setNewSvcScope] = useState('')
  const [newSvcIndicativeRs, setNewSvcIndicativeRs] = useState('')
  const [showCreateService, setShowCreateService] = useState(initialCreate === 'service')

  const [area, setArea] = useState('')
  const localities = [...new Set(shops.map(s => s.locality).filter(Boolean))].sort()
  const search = usePackPage(showProducts, parsedQuery.term, aliasHint, catSlug ?? '', pinnedSku, userId ?? '', pinnedSku === null ? area : '')
  const productVariants = search.page?.items ?? []
  const offers = search.page?.offers ?? []
  const conversions = search.page?.conversions ?? []

  const filteredServices = useMemo(() => {
    const q = query.trim().toLowerCase()
    return services.filter((s) => {
      if (!q) return true
      return [s.title, s.description, s.scope_text, s.provider_name, s.service_area]
        .join(' ')
        .toLowerCase()
        .includes(q)
    })
  }, [services, query])

  const shopQuery = query.trim().toLowerCase()
  const filteredShops = shops.filter(shop =>
    !shopQuery || [shop.shop_name, shop.locality].some(value => value?.toLowerCase().includes(shopQuery)),
  )
  // The first two shops and first service keep their original map positions.
  const shopRows = shops.map(shop => ({
    id: `exp-shop-${shop.shop_org_id}`,
    label: shop.shop_name,
    subtitle: [shop.locality, shop.delivery_window_label].filter(Boolean).join(' · '),
    href: `/explore?tab=businesses#shop-${shop.shop_org_id}`,
    art: 'shop' as const,
  }))
  const serviceRows = services.map(service => ({
    id: `exp-svc-${service.id}`,
    label: service.provider_name || service.title,
    subtitle: [service.title, service.service_area].filter(Boolean).join(' · '),
    href: `/explore?tab=services#service-${service.id}`,
    art: 'bind' as const,
  }))
  const directory = [
    ...shopRows.slice(0, 2),
    ...serviceRows.slice(0, 1),
    ...shopRows.slice(2),
    ...serviceRows.slice(1),
  ]

  async function runTransliterate() {
    if (!query.trim()) return
    try {
      const res = await fetch('/api/translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'transliterate',
          query: query.trim(),
          targetScript: 'Devanagari',
        }),
      })
      const data = await res.json()
      if (res.ok && data.transliteratedText && data.transliteratedText !== query.trim()) {
        setAlias({ query: query.trim(), text: data.transliteratedText })
      } else {
        setAlias(null)
      }
    } catch {
      setAlias(null)
    }
  }

  async function submitProductEnquiry(e: React.FormEvent) {
    e.preventDefault()
    if (!enquiryTarget) return
    setBusyId('enquiry')
    setFeedback(null)
    try {
      const payloadHash = `${enquiryTarget.shopOrgId}|${enquiryTarget.sku}|${Number(enqQty)}|${enqDate}|${enqLoc.trim().toLowerCase()}|${enqNote.trim().toLowerCase()}`
      const persistedKey = readExploreOp('enq', payloadHash)
      const opKey =
        (enqIdemRef.current?.hash === payloadHash ? enqIdemRef.current.key : null) ??
        persistedKey ??
        makeOpKey('enq')
      enqIdemRef.current = { hash: payloadHash, key: opKey }
      writeExploreOp('enq', payloadHash, opKey)
      const res = await fetch('/api/enquiries', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          shopOrgId: enquiryTarget.shopOrgId,
          sku: enquiryTarget.sku,
          requestedQty: Number(enqQty),
          requestedDate: enqDate,
          pickupLocation: enqLoc,
          fulfilmentMode: 'pickup',
          buyerNote: enqNote,
          idempotencyKey: opKey,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Could not send enquiry.')
      clearExploreOp('enq', payloadHash)
      enqIdemRef.current = null
      setFeedback({
        kind: 'ok',
        text: `Availability enquiry #${data.enquiry.enquiry_number} sent to ${enquiryTarget.shopName}. No order or reservation was created yet.`,
      })
      setEnquiryTarget(null)
      router.refresh()
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: friendlyNetError(err),
      })
    } finally {
      setBusyId(null)
    }
  }

  async function submitServiceEnquiry(e: React.FormEvent) {
    e.preventDefault()
    if (!svcTarget) return
    setBusyId('service-enquiry')
    setFeedback(null)
    try {
      const svcHash = `${svcTarget.id}|${svcDate}|${svcArea.trim().toLowerCase()}|${svcScope.trim().toLowerCase()}`
      const persistedKey = readExploreOp('svc', svcHash)
      const opKey =
        (svcIdemRef.current?.hash === svcHash ? svcIdemRef.current.key : null) ??
        persistedKey ??
        makeOpKey('svc')
      svcIdemRef.current = { hash: svcHash, key: opKey }
      writeExploreOp('svc', svcHash, opKey)
      const res = await fetch('/api/services/enquiries', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          serviceListingId: svcTarget.id,
          requestedDate: svcDate,
          serviceArea: svcArea,
          scopeNote: svcScope,
          idempotencyKey: opKey,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Could not send service enquiry.')
      clearExploreOp('svc', svcHash)
      svcIdemRef.current = null
      setFeedback({
        kind: 'ok',
        text: `Service enquiry #${data.enquiry.enquiry_number} sent to ${svcTarget.provider_name}. Zero physical stock movements created.`,
      })
      setSvcTarget(null)
      router.refresh()
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: friendlyNetError(err),
      })
    } finally {
      setBusyId(null)
    }
  }

  async function submitCreateVariant(e: React.FormEvent) {
    e.preventDefault()
    setBusyId('create-variant')
    setFeedback(null)
    try {
      if (!saveAsDraft && (!newPriceRs.trim() || !newStock.trim())) {
        throw new Error('Enter an explicit retail price and opening stock, or select "Save as unpublished draft".')
      }
      const paise = !saveAsDraft && newPriceRs.trim() ? Math.round(Number(newPriceRs) * 100) : null
      const openingStock = !saveAsDraft && newStock.trim() ? Number(newStock) : 0
      const res = await fetch('/api/catalog/variants', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orgId: newOrgId,
          saveAsDraft,
          draftId: editing?.id,
          revision: editing?.revision,
          categorySlug: newCat,
          nameEn: newName,
          unitLabel: newUnit,
          aliases: newAliases
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
          retailPricePaise: paise,
          initialStock: openingStock,
          cartonSize: newCartonSize.trim() ? Number(newCartonSize) : null,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Failed to publish variant.')
      setFeedback({
        kind: 'ok',
        text: saveAsDraft
          ? `Saved unpublished draft "${data.variant.name_en}" privately in this workspace.`
          : `Published "${data.variant.name_en}" as dynamic SKU ${data.variant.sku}${data.variant.carton_sku ? ` (+ carton SKU ${data.variant.carton_sku})` : ''}. Zero code edits needed.`,
      })
      setEditing(null)
      setNewName('')
      setNewUnit('')
      setNewPriceRs('')
      setNewStock('')
      setSaveAsDraft(false)
      setNewAliases('')
      setNewCartonSize('')
      setShowCreateVariant(false)
      router.refresh()
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Could not publish variant.',
      })
    } finally {
      setBusyId(null)
    }
  }

  async function submitCreateService(e: React.FormEvent) {
    e.preventDefault()
    setBusyId('create-service')
    setFeedback(null)
    try {
      const res = await fetch('/api/catalog/services', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orgId: svcOrgId,
          title: newSvcTitle,
          serviceArea: newSvcArea,
          scopeText: newSvcScope,
          indicativePricePaise: newSvcIndicativeRs.trim()
            ? Math.round(Number(newSvcIndicativeRs) * 100)
            : null,
          quoteRequired: true,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Failed to publish service.')
      setFeedback({
        kind: 'ok',
        text: `Published service "${data.service.title}" (no physical stock record created).`,
      })
      setNewSvcTitle('')
      setNewSvcScope('')
      setShowCreateService(false)
      router.refresh()
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Could not publish service.',
      })
    } finally {
      setBusyId(null)
    }
  }

  return (
    <main className="p6-home-main">
      <div className="sam-explore-top">
        <DuskHero showArcs={false}>
          <h1>Explore products, services &amp; businesses</h1>
          <p>Browse local shops across grocery, stationery, construction, restaurant supplies and quote-based services.</p>
          {(manageShopWorkspaces.length > 0 || serviceCapWorkspaces.length > 0) && (
            <div className="sam-explore-publish">
              {manageShopWorkspaces.length > 0 && (
                <button
                  type="button"
                  className="sam-btn-light"
                  style={{ minHeight: 42, fontSize: 13.5 }}
                  onClick={() => setShowCreateVariant((v) => !v)}
                >
                  <PackagePlus size={16} aria-hidden="true" /> Publish variant
                </button>
              )}
              {serviceCapWorkspaces.length > 0 && (
                <button
                  type="button"
                  className="sam-btn-ghost-light"
                  style={{ minHeight: 42, fontSize: 13.5 }}
                  onClick={() => setShowCreateService((v) => !v)}
                >
                  <Wrench size={16} aria-hidden="true" /> Publish service
                </button>
              )}
            </div>
          )}
        </DuskHero>
        {directory.length > 0 && <AroundYouMapCard onSelect={visitDirectoryListing} items={directory} />}
        <form
          role="search"
          className="sam-explore-search"
          onSubmit={event => { event.preventDefault(); void runTransliterate() }}
        >
          <Search size={19} aria-hidden />
          <input
            type="search"
            aria-label="Search products, services and businesses"
            placeholder="Ask in your language"
            value={query}
            onChange={event => { setPinnedSku(null); setQuery(event.target.value) }}
            onBlur={event => {
              if (!event.currentTarget.form?.contains(event.relatedTarget)) void runTransliterate()
            }}
          />
          <button type="button" className="sam-photo-trigger" aria-label="Search by photo" onClick={() => setPhoto('product')}>
            <Camera size={20} aria-hidden />
          </button>
          <button type="submit">Find</button>
        </form>
      </div>

      {photo === 'product' && <PhotoReview kind="product" onClose={() => setPhoto(null)} onApply={item => {
        setPinnedSku(null)
        setSelection(null)
        setPhotoSearch(true)
        setQuery(item.text)
      }} />}
      {feedback && (
        <div className={`sam-alert ${feedback.kind}`} role="status" aria-live="polite">
          {feedback.text}{' '}
          {feedback.kind === 'ok' && (
            <Link href="/procurement" className="conn-link" style={{ marginLeft: 8 }}>
              Track in Trade desk <ArrowRight size={13} />
            </Link>
          )}
        </div>
      )}

      {showCreateVariant && (
        <section className="sam-card" aria-label="Publish dynamic catalogue variant">
          <div className="sam-card-head">
            <div>
              <span className="sam-eyebrow">MERCHANT CATALOGUE STUDIO</span>
              <h2>Create &amp; publish variant (dynamic SKU)</h2>
            </div>
            {!editing && !newName && newOrgId && <button type="button" disabled={busyId === 'create-variant'}
              className="sam-photo-trigger" onClick={() => setPhoto('listing')}><Camera size={18} /> Read label</button>}
          </div>
          {photo === 'listing' && !editing && newOrgId && <PhotoReview key={newOrgId} kind="listing" workspace={newOrgId}
            onClose={() => setPhoto(null)} onApply={item => {
              setNewName(item.text)
              if (!newUnit) setNewUnit(item.unit)
              if (!newAliases) setNewAliases(item.aliases.join(', '))
              if (categories.some(c => c.item_kind !== 'service' && c.slug === item.category)) setNewCat(item.category)
            }} />}
          <form onSubmit={submitCreateVariant} className="sam-form-grid">
            <label className="sam-field">
              Workspace
              <select value={newOrgId} disabled={busyId === 'create-variant'} onChange={(e) => {
                openListing(null)
                setNewOrgId(e.target.value)
              }} required>
                {manageShopWorkspaces.map((w) => (
                  <option key={w.organization_id} value={w.organization_id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="sam-field">
              Category
              <select value={newCat} onChange={(e) => setNewCat(e.target.value)}>
                {categories
                  .filter((c) => c.item_kind !== 'service')
                  .map((c) => (
                    <option key={c.slug} value={c.slug}>
                      {c.name_en}
                    </option>
                  ))}
              </select>
            </label>
            {draftError && <p role="alert">Private drafts are unavailable. Check the catalogue migration.</p>}
            {drafts.some(d => d.org_id === newOrgId) && (
              <label className="sam-field">
                Private drafts
                <select value={editing?.id ?? ''} disabled={busyId === 'create-variant'}
                  onChange={e => openListing(drafts.find(d => d.org_id === newOrgId && d.id === e.target.value) ?? null)}>
                  <option value="">New product</option>
                  {drafts.filter(d => d.org_id === newOrgId).map(d => (
                    <option key={d.id} value={d.id}>{d.details.nameEn} · {d.details.unitLabel}</option>
                  ))}
                </select>
              </label>
            )}
            <label className="sam-field">
              Product / variant name
              <input
                required
                minLength={2}
                placeholder="e.g. A4 copier paper 75 GSM"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
              />
            </label>
            <label className="sam-field">
              Unit label
              <input
                required
                placeholder="e.g. 500 sheets ream"
                value={newUnit}
                onChange={(e) => setNewUnit(e.target.value)}
              />
            </label>
            <label className="sam-field">
              Retail price (₹)
              <input
                type="number"
                min="1"
                step="0.01"
                disabled={saveAsDraft}
                value={newPriceRs}
                onChange={(e) => setNewPriceRs(e.target.value)}
              />
            </label>
            <label className="sam-field">
              Opening stock
              <input
                type="number"
                min="0"
                step="1"
                placeholder="Enter opening stock (0 allowed)"
                value={newStock}
                disabled={saveAsDraft}
                onChange={(e) => setNewStock(e.target.value)}
              />
            </label>
            <label className="sam-checkbox-card" style={{ gridColumn: '1 / -1' }}>
              <input
                type="checkbox"
                checked={saveAsDraft}
                onChange={(e) => setSaveAsDraft(e.target.checked)}
              />
              <span>Save as unpublished draft (visible only to workspace managers and owners)</span>
            </label>
            <label className="sam-field">
              Optional carton multiplier
              <input
                type="number"
                min="2"
                placeholder="e.g. 12"
                value={newCartonSize}
                onChange={(e) => setNewCartonSize(e.target.value)}
              />
            </label>
            <label className="sam-field">
              Search aliases (comma separated)
              <input
                placeholder="e.g. kagad, copier, paper"
                value={newAliases}
                onChange={(e) => setNewAliases(e.target.value)}
              />
            </label>
            <div style={{ gridColumn: '1 / -1', display: 'flex', gap: 10 }}>
              <button type="submit" className="sam-btn-primary" disabled={busyId === 'create-variant'}>
                {busyId === 'create-variant' ? 'Saving…' : saveAsDraft ? 'Save private draft' : 'Publish to catalogue'}
              </button>
              <button
                type="button"
                className="sam-btn-secondary"
                onClick={() => setShowCreateVariant(false)}
              >
                Cancel
              </button>
            </div>
          </form>
        </section>
      )}

      {showCreateService && (
        <section className="sam-card" aria-label="Publish service listing">
          <h2>Create &amp; publish service listing</h2>
          <form onSubmit={submitCreateService} className="sam-form-grid">
            <label className="sam-field">
              Provider workspace
              <select value={svcOrgId} onChange={(e) => setSvcOrgId(e.target.value)} required>
                {serviceCapWorkspaces.map((w) => (
                  <option key={w.organization_id} value={w.organization_id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="sam-field">
              Service title
              <input
                required
                placeholder="e.g. Document lamination"
                value={newSvcTitle}
                onChange={(e) => setNewSvcTitle(e.target.value)}
              />
            </label>
            <label className="sam-field">
              Service area
              <input required value={newSvcArea} onChange={(e) => setNewSvcArea(e.target.value)} />
            </label>
            <label className="sam-field">
              Indicative rate (₹, optional)
              <input
                type="number"
                min="0"
                value={newSvcIndicativeRs}
                onChange={(e) => setNewSvcIndicativeRs(e.target.value)}
              />
            </label>
            <label className="sam-field" style={{ gridColumn: '1 / -1' }}>
              Scope summary
              <input
                placeholder="What is included before quoting?"
                value={newSvcScope}
                onChange={(e) => setNewSvcScope(e.target.value)}
              />
            </label>
            <div style={{ gridColumn: '1 / -1', display: 'flex', gap: 10 }}>
              <button type="submit" className="sam-btn-primary" disabled={busyId === 'create-service'}>
                {busyId === 'create-service' ? 'Publishing…' : 'Publish service'}
              </button>
              <button
                type="button"
                className="sam-btn-secondary"
                onClick={() => setShowCreateService(false)}
              >
                Cancel
              </button>
            </div>
          </form>
        </section>
      )}

      <section id="explore-results" className="sam-explore-filters" aria-label="Explore filters">
        {aliasHint && tab === 'products' && (
          <small role="status">Also matching “{aliasHint}” (simulated transliteration)</small>
        )}
        {pinnedSku !== null && tab === 'products' && (
          <p role="status">
            {productVariants.length ? `Requested ${initialQty} × ${productVariants[0].name_en} (${productVariants[0].unit_label})` : 'This pack is unavailable.'}
            {initialBackDraftId && (
              <>
                {' '}·{' '}
                <Link href={`/home?draft=${encodeURIComponent(initialBackDraftId)}`} className="conn-link">
                  Back to draft
                </Link>
              </>
            )}
            {' '}<button type="button" className="conn-link" onClick={() => { setPinnedSku(null); setQuery('') }}>Clear selection</button>
          </p>
        )}
        {pinnedSku === null && parsedQuery.qty && parsedQuery.term && tab === 'products' && productVariants.length > 0 && (
          <div className="sam-context-strip">
            <span>
              Request detected: <strong>{parsedQuery.qty} × “{parsedQuery.term}”</strong> — choose a shop below or review in Market basket.
            </span>
            <Link href={`/market?ask=${encodeURIComponent(`${parsedQuery.qty} ${parsedQuery.term}`)}`} className="conn-link">
              Review in Market basket <ArrowRight size={13} />
            </Link>
          </div>
        )}
        {tab === 'products' && category && (
          <div className="sam-category-heading">
            <h2>{category.name_en}</h2>
            <Link href="/explore#explore-results" className="conn-link">All categories</Link>
          </div>
        )}
        {showProducts && pinnedSku === null && localities.length > 1 && (
          <label className="sam-field">
            Shop area
            <select value={area} onChange={e => setArea(e.target.value)}>
              <option value="">All areas</option>
              {localities.map(place => <option key={place}>{place}</option>)}
            </select>
          </label>
        )}
        {tab === 'products' && !showProducts && (
          <nav className="sam-explore-categories" aria-label="Product categories">
            {productShortcuts.map(({ slug, art, tone }) => {
              const item = categories.find(c => c.slug === slug)
              return item && (
                <PastelActionCard
                  key={slug}
                  href={`/explore?category=${slug}#explore-results`}
                  tone={tone}
                  art={art}
                  title={item.name_en}
                />
              )
            })}
          </nav>
        )}
      </section>

      {showProducts && (
        <div className="sam-grid-3" id="explore-panel" role="region" aria-label="Products">
          {search.loading && <p role="status">Searching…</p>}
          {search.failed && <button className="sam-btn-secondary" onClick={search.retry}>Search unavailable · Retry</button>}
          {search.page && productVariants.length === 0 && pinnedSku === null && <div className="sam-empty">No matching products.</div>}
          {productVariants.map((v) => {
            const vOffers = offers.filter((o) => o.sku === v.sku && o.active)
            const vConvs = conversions.filter(
              (c) => c.from_variant_sku === v.sku || c.to_variant_sku === v.sku,
            )
            return (
              <article key={v.sku} className="sam-card">
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <div style={{ width: 64, height: 48, flexShrink: 0, display: 'grid', placeItems: 'center' }}>
                    <Produce i={v.sku} categorySlug={v.category_slug} itemKind={v.item_kind} />
                  </div>
                  <div style={{ minWidth: 0 }}>
                    <span className="sam-badge">{v.category_slug ?? 'catalog'}</span>
                    <h3 style={{ marginTop: 4 }}>{v.name_en}</h3>
                    <small>
                      {v.unit_label}
                      {v.name_mr && v.name_mr !== v.name_en ? ` · ${v.name_mr}` : ''}
                    </small>
                  </div>
                </div>

                {vConvs.length > 0 && (
                  <small style={{ color: 'var(--sam-info)' }}>
                    Unit pack: {vConvs[0].label}
                  </small>
                )}

                {vOffers.length === 0 ? (
                  <small>No active public retail offer published yet.</small>
                ) : (
                  <div>
                    {vOffers.map((o) => (
                      <div key={`${o.shop_org_id}-${o.sku}`} className="sam-row">
                        <div>
                          <b style={{ display: 'block', fontSize: 14 }}>{o.shop_name}</b>
                          <small>
                            {formatINR(o.retail_price_paise)} ·{' '}
                            {o.availability_band.replaceAll('_', ' ')}
                          </small>
                        </div>
                        <button
                          type="button"
                          className="sam-btn-secondary"
                          style={{ minHeight: 36, padding: '0 12px', fontSize: 12 }}
                          onClick={() => {
                            setEnquiryTarget({
                              sku: v.sku,
                              name: v.name_en,
                              unit: v.unit_label,
                              shopOrgId: o.shop_org_id,
                              shopName: o.shop_name,
                            })
                            setEnqQty(parsedQuery.qty || '')
                            setEnqDate(initialDate)
                            setEnqLoc(initialLocation)
                            setEnqNote('')
                          }}
                        >
                          Enquire
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </article>
            )
          })}
        </div>
      )}

      {showProducts && (search.first || search.next) && (
        <nav className="p6-route-links" aria-label="Product pages">
          {search.first && <button className="sam-btn-secondary" onClick={search.first}>First page</button>}
          {search.next && <button className="sam-btn-secondary" onClick={search.next}>Next page →</button>}
        </nav>
      )}

      {tab === 'services' && (
        <div className="sam-grid-2" id="explore-panel" role="region" aria-label="Services">
          {filteredServices.length === 0 ? (
            <div className="sam-empty">No matching services yet.</div>
          ) : (
            filteredServices.map((s) => (
              <article key={s.id} id={`service-${s.id}`} data-picked={selection?.id === `service-${s.id}`} className="sam-card directory-target" tabIndex={-1}>
                <div className="sam-card-head">
                  <div>
                    <span className="sam-badge info">Service · Zero stock entries</span>
                    <h3 style={{ marginTop: 6 }}>{s.title}</h3>
                    <small>
                      {s.provider_name} · {s.service_area}
                    </small>
                  </div>
                  {s.indicative_price_paise !== null && (
                    <strong>From {formatINR(s.indicative_price_paise)}</strong>
                  )}
                </div>
                <p style={{ fontSize: 14 }}>{s.description || s.scope_text}</p>
                <small>Timing: {s.timing_label}</small>
                <div>
                  <button
                    type="button"
                    className="sam-btn-primary"
                    onClick={() => {
                      setSvcTarget(s)
                    }}
                  >
                    Request service quote
                  </button>
                </div>
              </article>
            ))
          )}
        </div>
      )}

      {tab === 'businesses' && <Promotion workspaces={workspaces} />}
      {tab === 'businesses' && (
        <div className="sam-grid-3" id="explore-panel" role="region" aria-label="Businesses">
          {filteredShops.length === 0 && <div className="sam-empty">No matching businesses.</div>}
          {filteredShops.map((s) => (
            <article key={s.shop_org_id} id={`shop-${s.shop_org_id}`} data-picked={selection?.id === `shop-${s.shop_org_id}`} className="sam-card directory-target" tabIndex={-1}>
              <Building2 size={20} color="var(--sam-forest)" />
              <h3>{s.shop_name}</h3>
              <p>{s.locality}</p>
              <small>Window: {s.delivery_window_label}</small>
              <Link href="/market" className="conn-link">
                Compare quotes <ArrowRight size={13} />
              </Link>
            </article>
          ))}
        </div>
      )}

      {enquiryTarget && (
        <div className="sam-sheet-backdrop" role="presentation" onClick={() => setEnquiryTarget(null)}>
          <section className="sam-sheet" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <div className="sam-sheet-head">
              <div>
                <span className="sam-eyebrow">AVAILABILITY ENQUIRY · SHOP PICKUP ONLY</span>
                <h2>
                  {enquiryTarget.name} · {enquiryTarget.shopName}
                </h2>
              </div>
            </div>
            <p style={{ fontSize: 14 }}>
              Sending an enquiry checks real stock with {enquiryTarget.shopName} for{' '}
              <strong>shop pickup</strong> (shared delivery slots are quoted separately on{' '}
              <Link href="/market" className="conn-link">Market</Link>). No order, stock
              reservation or payment occurs until they offer retail pickup terms and you explicitly confirm.
            </p>
            <form onSubmit={submitProductEnquiry} className="sam-form-grid">
              <label className="sam-field">
                Quantity ({enquiryTarget.unit})
                <input
                  type="number"
                  min="1"
                  max="9999"
                  required
                  value={enqQty}
                  onChange={(e) => setEnqQty(e.target.value)}
                />
              </label>
              <label className="sam-field">
                Needed by date
                <input
                  type="date"
                  required
                  value={enqDate}
                  onChange={(e) => setEnqDate(e.target.value)}
                />
              </label>
              <label className="sam-field" style={{ gridColumn: '1 / -1' }}>
                Shop pickup area / note
                <input required value={enqLoc} onChange={(e) => setEnqLoc(e.target.value)} />
              </label>
              <label className="sam-field" style={{ gridColumn: '1 / -1' }}>
                Note for shop
                <input value={enqNote} onChange={(e) => setEnqNote(e.target.value)} />
              </label>
              <div style={{ gridColumn: '1 / -1', display: 'flex', gap: 10 }}>
                <button type="submit" className="sam-btn-primary" disabled={busyId === 'enquiry'}>
                  {busyId === 'enquiry' ? 'Sending…' : 'Send availability enquiry'}
                </button>
                <button
                  type="button"
                  className="sam-btn-secondary"
                  onClick={() => setEnquiryTarget(null)}
                >
                  Cancel
                </button>
              </div>
            </form>
          </section>
        </div>
      )}

      {svcTarget && (
        <div className="sam-sheet-backdrop" role="presentation" onClick={() => setSvcTarget(null)}>
          <section className="sam-sheet" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <div className="sam-sheet-head">
              <div>
                <span className="sam-eyebrow">SERVICE ENQUIRY · ZERO INVENTORY</span>
                <h2>
                  {svcTarget.title} · {svcTarget.provider_name}
                </h2>
              </div>
            </div>
            <form onSubmit={submitServiceEnquiry} className="sam-form-grid">
              <label className="sam-field">
                Preferred date
                <input
                  type="date"
                  required
                  value={svcDate}
                  onChange={(e) => setSvcDate(e.target.value)}
                />
              </label>
              <label className="sam-field">
                Service area
                <input required value={svcArea} onChange={(e) => setSvcArea(e.target.value)} />
              </label>
              <label className="sam-field" style={{ gridColumn: '1 / -1' }}>
                Scope details
                <input required value={svcScope} onChange={(e) => setSvcScope(e.target.value)} />
              </label>
              <div style={{ gridColumn: '1 / -1', display: 'flex', gap: 10 }}>
                <button
                  type="submit"
                  className="sam-btn-primary"
                  disabled={busyId === 'service-enquiry'}
                >
                  {busyId === 'service-enquiry' ? 'Sending…' : 'Send service enquiry'}
                </button>
                <button
                  type="button"
                  className="sam-btn-secondary"
                  onClick={() => setSvcTarget(null)}
                >
                  Cancel
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </main>
  )
}
