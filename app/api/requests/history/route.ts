import { z } from 'zod'
import { getAuthContext } from '../../../../lib/dal'
import { jsonNoStore } from '../../../../lib/http'
import { requestDraftSchema, samThreadSchema } from '../../../../lib/request-draft'

// Include the UUID to avoid dropping turns with identical timestamps. Only
// validated timestamp/UUID values may be interpolated into the PostgREST filter.
const timestamp = z.string().datetime({ offset: true })
const cursor = z.string().max(80).transform(value => value.split('|'))
  .pipe(z.tuple([timestamp, z.string().uuid()]).or(z.tuple([timestamp])))

const query = z.object({
  thread: samThreadSchema,
  workspace: z.string().uuid().optional(),
  mode: requestDraftSchema.shape.scope.shape.actingAs,
  before: cursor.optional(),
})
const pageSize = 25

export async function GET(req: Request) {
  const auth = await getAuthContext()
  if (auth.state === 'unavailable') return jsonNoStore({ error: auth.reason }, 503)
  if (auth.state === 'unauthenticated') return jsonNoStore({ error: 'Sign in required.' }, 401)

  const parsed = query.safeParse(Object.fromEntries(new URL(req.url).searchParams))
  if (!parsed.success) return jsonNoStore({ error: 'Invalid conversation.' }, 400)
  const { thread, workspace, mode, before } = parsed.data
  // Thread IDs separate browser previews. Ownership and workspace access are checked independently.
  let rows = auth.ctx.supabase.from('request_drafts')
    .select('id, created_at, draft_json')
    .eq('user_id', auth.ctx.user.id)
    .eq('acting_mode', mode)
    .eq('draft_json->samChat->>thread', thread)
  rows = workspace ? rows.eq('workspace_org_id', workspace) : rows.is('workspace_org_id', null)
  if (before) {
    const [at, id] = before
    rows = id
      ? rows.or(`created_at.lt.${at},and(created_at.eq.${at},id.lt.${id})`)
      : rows.lt('created_at', at)
  }
  const { data, error } = await rows.order('created_at', { ascending: false }).order('id', { ascending: false }).limit(pageSize + 1)
  if (error) return jsonNoStore({ error: 'Could not load earlier messages.' }, 503)
  const page = (data ?? []).slice(0, pageSize)
  const turns = []
  for (const row of page) {
    const draft = requestDraftSchema.safeParse(row.draft_json)
    if (!draft.success || draft.data.samChat?.thread !== thread) continue
    turns.push({ id: row.id, message: draft.data.originalText, reply: draft.data.samChat.reply, estimate: draft.data.samChat.estimate })
  }
  const last = page.at(-1)
  return jsonNoStore({
    turns: turns.reverse(),
    before: (data?.length ?? 0) > pageSize && last ? `${last.created_at}|${last.id}` : null,
  })
}
