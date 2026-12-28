import { getAuthContext } from '../../../../lib/dal'
import { assistManifest, assistReady } from '../../../../lib/assist-server'
import { jsonNoStore } from '../../../../lib/http'
import { createSupabaseReservationStore } from '../../../../lib/provider-store'
import { agentConfig, startConversation } from '../../../../lib/media-trial'

// The browser SDK expects this GET shape. The real API key never enters the browser.
export async function GET(req: Request) {
  const cfg = agentConfig()
  if (
    !cfg ||
    req.headers.get('sec-fetch-site') !== 'same-origin' ||
    req.headers.get('x-api-key') !== 'samatva-session' ||
    new URL(req.url).pathname !==
      '/api/conversation/orgs/' + cfg.org_id + '/workspaces/' + cfg.workspace_id + '/apps/' + cfg.app_id + '/url'
  )
    return jsonNoStore({ error: 'Voice unavailable.' }, 403)
  const auth = await getAuthContext()
  if (auth.state !== 'authenticated') return jsonNoStore({ error: 'Sign in required.' }, 401)
  const { user, workspaces, supabase } = auth.ctx
  const manifest = assistManifest({ kind: 'conversation', workspace: null }, user, workspaces)
  if (!manifest || !(await assistReady(supabase, manifest)))
    return jsonNoStore({ error: 'Voice unavailable.' }, 403)
  const reply = await startConversation(
    { manifest, userId: user.id, workspaceOrgId: null, store: createSupabaseReservationStore(supabase) },
    cfg,
  )
  return reply.ok && reply.resultLabel === 'live_result'
    ? jsonNoStore(reply.data)
    : jsonNoStore({ error: 'Voice unavailable.' }, 503)
}
