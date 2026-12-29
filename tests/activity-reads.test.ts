import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createClient } from '@supabase/supabase-js'
import { getActivityEnquiries, getActivityRestocks } from '../lib/activity-reads.ts'

// Capture actual PostgREST query strings without credentials or network calls.
function inbox(rows: Record<string, object[] | 'unavailable'>) {
  const requests: URL[] = []
  const db = createClient('https://inbox.invalid', 'test-only', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (input) => {
        const url = new URL(input instanceof Request ? input.url : String(input))
        requests.push(url)
        const result = rows[url.pathname.split('/').pop()!]
        if (!result || result === 'unavailable') return Response.json({ message: 'offline' }, { status: 403 })
        return Response.json(result)
      },
    },
  })
  return { db, requests }
}

test('Activity uses embedded public labels and request-specific quotes, preserving tasks without matches', async () => {
  const restock = { id: 'request', sku: 10, retailer_org_id: 'shop', supplier_org_id: 'supplier' }
  const quote = { expires_at: '2027-01-01T00:00:00Z', delivered_total_paise: 41000 }
  const { db, requests } = inbox({
    availability_enquiries: [{ id: 'enquiry', shop_org_id: 'shop', sku: 0, pack: null }],
    directory_names: [{ shop_org_id: 'shop', shop_name: 'Kiran' }],
    procurement_requests: [
      { ...restock, pack: { name_en: 'Notebook' }, quotes: [quote] },
      { ...restock, id: 'other', pack: null, quotes: [] },
    ],
    organizations: [{ id: 'supplier', name: 'Deccan' }],
  })
  const enquiries = await getActivityEnquiries(db)
  const restocks = await getActivityRestocks(db)
  assert.equal(enquiries[0].pack_name, 'SKU 0')
  assert.equal(enquiries[0].shop_name, 'Kiran')
  assert.equal(restocks[0].pack_name, 'Notebook')
  assert.equal(restocks[0].supplier_name, 'Deccan')
  assert.deepEqual(restocks[0].quotes, [quote])
  assert.equal(restocks[1].pack_name, 'SKU 10')
  assert.deepEqual(restocks[1].quotes, [])
  assert.deepEqual(
    requests.map((u) => u.pathname.split('/').pop()),
    ['availability_enquiries', 'directory_names', 'procurement_requests', 'organizations'],
  )
  for (const { searchParams: params } of [requests[0], requests[2]]) {
    assert.equal(params.get('limit'), '60')
    assert.equal(params.get('pack.visibility'), 'eq.public')
    assert.equal(params.get('pack.is_published'), 'eq.true')
    assert.match(params.get('select')!, /pack:catalog_variants\(name_en\)/)
    assert.doesNotMatch(params.get('select')!, /!inner|note|aliases|unit_price|\*/)
  }
  assert.equal(requests[2].searchParams.get('quotes.status'), 'eq.sent')
  assert.equal(requests[2].searchParams.get('quotes.order'), 'created_at.desc')
  assert.equal(requests[3].searchParams.get('id'), 'in.(shop,supplier)')
})

test('an empty inbox skips enrichment calls, a failed task read is distinguishable from zero tasks', async () => {
  const { db, requests } = inbox({ availability_enquiries: [], procurement_requests: [] })
  assert.deepEqual(await getActivityEnquiries(db), [])
  assert.deepEqual(await getActivityRestocks(db), [])
  assert.equal(requests.length, 2)
  const outage = inbox({ availability_enquiries: 'unavailable', procurement_requests: 'unavailable' })
  await assert.rejects(getActivityEnquiries(outage.db), /offline/)
  await assert.rejects(getActivityRestocks(outage.db), /offline/)
})

test('Activity retains unaffected tasks when any primary source fails and recovers on refresh', async () => {
  // Node runs this test outside Next. Supply the request client directly and
  // keep the framework cookie adapter out of this test process.
  const { registerHooks } = await import('node:module')
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (context.parentURL?.endsWith('/lib/dal.ts')) {
        if (specifier === 'server-only' || specifier === './supabase/server') {
          return {
            url: 'data:text/javascript,export const createServerSupabase = undefined',
            shortCircuit: true,
          }
        }
        if (specifier === './activity-reads') return next('./activity-reads.ts', context)
      }
      return next(specifier, context)
    },
  })
  const { getUnifiedActivity } = await import('../lib/dal.ts').finally(() => hooks.deregister())
  const base = {
    orders: [],
    availability_enquiries: [
      {
        id: 'test',
        buyer_user_id: 'me',
        shop_org_id: 'shop',
        sku: 10,
        requested_qty: 30,
        pack: { name_en: 'Notebook' },
        status: 'open',
      },
    ],
    procurement_requests: [],
    service_enquiries: [],
    supplier_claims: [],
    directory_names: [],
  }
  for (const table of [
    'orders',
    'service_enquiries',
    'procurement_requests',
    'supplier_claims',
    'availability_enquiries',
    null,
  ]) {
    const { db } = inbox(table ? { ...base, [table]: 'unavailable' } : base)
    const ctx = {
      user: { id: 'me' },
      workspaces: [{ organization_id: 'shop' }],
      supplierWorkspaces: [],
      shopWorkspaces: [],
      supabase: db,
    }
    const result = await getUnifiedActivity(ctx as unknown as import('../lib/dal').AuthContext)
    assert.equal(result.incomplete, Boolean(table))
    assert.deepEqual(
      result.items.map((i) => i.title),
      table === 'availability_enquiries' ? [] : ['30 × Notebook'],
    )
  }
})
