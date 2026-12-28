import { createClient } from '@supabase/supabase-js'
import { getSupabasePublicConfig, isSameOriginRequest, extractClientKey } from '../../../lib/config'
import { checkRateLimit } from '../../../lib/rate-limit'
import { jsonNoStore, readJsonBody } from '../../../lib/http'
import { z } from 'zod'

const rpc = z.object({
  jsonrpc: z.literal('2.0'),
  id: z.union([z.number(), z.string()]).optional(),
  method: z.string(),
  params: z.record(z.string(), z.unknown()).optional(),
})
const tools = [
  ['daily_brief', 'Workspace counts of open enquiries, current quotes and outstanding replacement units.'],
  ['procurement', 'Pending purchase orders, current quotes and remaining replacement units.'],
  [
    'weekly_demand',
    'Top five product packs where open requests from the last seven days exceed current available units. This is a risk indicator, not lost sales.',
  ],
].map(([name, description]) => ({
  name,
  description,
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  annotations: { readOnlyHint: true },
}))
export async function POST(req: Request) {
  if (req.headers.has('origin') && !isSameOriginRequest(req)) return jsonNoStore({}, 403)
  if (!checkRateLimit('cowork:' + extractClientKey(req), 90, 60).allowed) return jsonNoStore({}, 429)
  const key = /^Bearer ([a-f0-9]{64})$/.exec(req.headers.get('authorization') ?? '')?.[1]
  const cfg = getSupabasePublicConfig()
  if (!cfg || !key) return jsonNoStore({}, 401)
  const db = createClient(cfg.url, cfg.anonKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })
  const { data, error } = await db.rpc('workspace_brief', { p_token: key })
  if (error || !data) return jsonNoStore({}, 401)
  const packet = rpc.safeParse(await readJsonBody(req, 8192).catch(() => null))
  if (!packet.success) return jsonNoStore({}, 400)
  const { method, params, id } = packet.data
  if (id === undefined) return new Response(null, { status: 202 })
  const reply = (result: unknown) => jsonNoStore({ jsonrpc: '2.0', id, result })
  if (method === 'initialize')
    return reply({
      protocolVersion: '2025-06-18',
      capabilities: { tools: {} },
      serverInfo: { name: 'samatva-brief', version: '1.0.0' },
    })
  if (method === 'ping') return reply({})
  if (method === 'tools/list') return reply({ tools })
  if (method === 'tools/call') {
    if (
      !tools.some((t) => t.name === params?.name) ||
      !z
        .object({})
        .strict()
        .safeParse(params?.arguments ?? {}).success
    )
      return jsonNoStore({ jsonrpc: '2.0', id, error: { code: -32602, message: 'Invalid tool or arguments' } })
    const { asOf, supplier, enquiries, quotes, outstanding, restocking, demand } = data
    const result =
      params?.name === 'weekly_demand'
        ? { asOf, supplier, demand }
        : params?.name === 'procurement'
          ? { asOf, supplier, quotes, outstanding, restocking }
          : { asOf, supplier, enquiries, quotes, outstanding }
    return reply({ content: [{ type: 'text', text: JSON.stringify(result) }] })
  }
  return jsonNoStore({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found' } })
}
