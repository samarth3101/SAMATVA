import {
  getAuthContext,
  getAvailabilityEnquiries,
  getCatalogVariants,
  getProcurementBundle,
  getServiceEnquiries,
} from '../../../../lib/dal'
import type { LinkedCounterpartyDTO, StockRowDTO, UnitConversionDTO } from '../../../../lib/types'
import { extractPgError } from '../../../../lib/validation'
import { jsonNoStore } from '../../../../lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET() {
  const auth = await getAuthContext()
  if (auth.state === 'unavailable') return jsonNoStore({ error: auth.reason }, 503)
  if (auth.state === 'unauthenticated') return jsonNoStore({ error: 'Sign in required.' }, 401)

  try {
    const variants = await getCatalogVariants(auth.ctx.supabase)
    const [enquiries, proc, serviceEnquiries, convRes] = await Promise.all([
      getAvailabilityEnquiries(auth.ctx.supabase, variants),
      getProcurementBundle(auth.ctx.supabase, variants),
      getServiceEnquiries(auth.ctx.supabase),
      auth.ctx.supabase
        .from('unit_conversions')
        .select('id, from_variant_sku, to_variant_sku, multiplier, label'),
    ])

    const shopStockByOrg: Record<string, StockRowDTO[]> = {}
    const linkedSuppliersByOrg: Record<string, LinkedCounterpartyDTO[]> = {}

    await Promise.all(
      auth.ctx.shopWorkspaces.map(async (ws) => {
        const [balRes, offRes, supRes] = await Promise.all([
          auth.ctx.supabase
            .from('stock_balances')
            .select('sku, on_hand, reserved, held, version, last_confirmed_at')
            .eq('shop_org_id', ws.organization_id),
          auth.ctx.supabase
            .from('shop_offers')
            .select('sku, retail_price_paise, active')
            .eq('shop_org_id', ws.organization_id),
          auth.ctx.supabase.rpc('get_linked_suppliers', { p_shop_org_id: ws.organization_id }),
        ])
        const offerMap = new Map<number, { retail_price_paise: number; active: boolean }>()
        for (const o of offRes.data ?? []) {
          offerMap.set(Number(o.sku), {
            retail_price_paise: Number(o.retail_price_paise),
            active: Boolean(o.active),
          })
        }
        const balMap = new Map<number, Record<string, unknown>>()
        for (const b of balRes.data ?? []) balMap.set(Number(b.sku), b as Record<string, unknown>)

        shopStockByOrg[ws.organization_id] = variants.map((v) => {
          const b = balMap.get(v.sku)
          const off = offerMap.get(v.sku)
          const onHand = Number(b?.on_hand ?? 0)
          const reserved = Number(b?.reserved ?? 0)
          const held = Number(b?.held ?? 0)
          return {
            sku: v.sku,
            name_en: v.name_en,
            unit_label: v.unit_label,
            retail_price_paise: off?.retail_price_paise ?? 0,
            offer_active: off?.active ?? false,
            on_hand: onHand,
            reserved,
            held,
            available: onHand - reserved - held,
            version: Number(b?.version ?? 1),
            last_confirmed_at: (b?.last_confirmed_at as string | null) ?? null,
          }
        })

        linkedSuppliersByOrg[ws.organization_id] = (
          (supRes.data as Array<Record<string, unknown>> | null) ?? []
        )
          .filter((r) => String(r.status) === 'active')
          .map((r) => ({
            id: String(r.supplier_org_id),
            name: String(r.name),
            location: String(r.city),
            status: String(r.status),
          }))
      }),
    )

    // Load PO ordered qty for every linked PO visible under RLS so receipt UI compares explicitly.
    const poIds = Array.from(
      new Set(proc.requests.map((r) => r.linked_po_id).filter((x): x is string => Boolean(x))),
    )
    const poLinesByPoId: Record<string, { sku: number; ordered_qty: number; unit_rate_paise: number }> = {}
    if (poIds.length) {
      const { data: pols } = await auth.ctx.supabase
        .from('purchase_order_lines')
        .select('po_id, sku, ordered_qty, unit_rate_paise')
        .in('po_id', poIds)
      for (const l of pols ?? []) {
        poLinesByPoId[String(l.po_id)] = {
          sku: Number(l.sku),
          ordered_qty: Number(l.ordered_qty),
          unit_rate_paise: Number(l.unit_rate_paise),
        }
      }
    }

    const conversions: UnitConversionDTO[] = ((convRes.data ?? []) as Array<Record<string, unknown>>).map((c) => ({
      id: String(c.id),
      from_variant_sku: Number(c.from_variant_sku),
      to_variant_sku: Number(c.to_variant_sku),
      multiplier: Number(c.multiplier),
      label: String(c.label),
    }))

    return jsonNoStore({
      workspaces: auth.ctx.workspaces,
      lastWorkspaceId: auth.ctx.profile.last_workspace_id,
      enquiries,
      requests: proc.requests,
      quotes: proc.quotes,
      serviceEnquiries,
      shopStockByOrg,
      linkedSuppliersByOrg,
      conversions,
      poLinesByPoId,
    })
  } catch (e) {
    const mapped = extractPgError(e)
    return jsonNoStore({ error: mapped.message }, mapped.status)
  }
}
