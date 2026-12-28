import { z } from 'zod'
import {
  defaultFetchTransport,
  executeGovernedTrialCall,
  sha256Hex,
  type ReservationStore,
  type ProviderTransport,
  type ProviderHttpRequest,
} from './provider-executor.ts'
import type { TrialManifest } from './provider-manifest.ts'

export type MediaDeps = {
  manifest: TrialManifest
  userId: string
  workspaceOrgId: string | null
  store: ReservationStore | null
  transport?: ProviderTransport
}
export function runMedia<T>(
  deps: MediaDeps,
  stage: 'dictate' | 'conversation' | 'dubbing',
  digest: string,
  units: number,
  request: (key: string) => ProviderHttpRequest,
  read: (res: Response) => Promise<T>,
) {
  const { manifest, userId, workspaceOrgId } = deps
  return executeGovernedTrialCall<T>({
    manifest,
    environment: 'production',
    operatorActivated: manifest.enabled,
    apiKey: stage === 'conversation' ? process.env.SAMATVA_AGENT_KEY : process.env.SARVAM_API_KEY,
    userId,
    workspaceOrgId,
    actingMode: manifest.allowedActingMode!,
    stage,
    model: { dictate: 'dictate-v1', conversation: 'voice-agent', dubbing: 'studio-dub' }[stage],
    operationKey: 'media-' + sha256Hex([manifest.trialId, userId, workspaceOrgId, digest].join(':')),
    inputDigest: digest,
    inputUnits: units,
    outputUnits: 0,
    store: deps.store,
    transport: deps.transport ?? defaultFetchTransport(),
    buildRequest: request,
    parseSafeResult: async (res) => ({ data: await read(res), safeResultJson: {} }),
  })
}

export function parseNote(body: unknown) {
  const data = z
    .object({
      transcript: z.string().trim().min(1).max(1000),
      text: z.string().trim().max(1000),
      degraded: z.unknown(),
    })
    .parse(body)
  // Don't trust formatting to change a price, date, negation or promise.
  const normalize = (s: string) =>
    s
      .normalize('NFC')
      .toLowerCase()
      .replace(/[\s!?।]+/gu, '')
      .replace(/[.,](?!\d)/gu, '')
  const safe = data.degraded === null && !!data.text && normalize(data.text) === normalize(data.transcript)
  return { text: safe ? data.text : data.transcript, transcript: data.transcript, rawOnly: !safe }
}

export function dictate(deps: MediaDeps, clip: File, digest: string, duration: number, language: string) {
  const body = new FormData()
  body.set('file', clip, 'note.wav')
  body.set('language_code', language)
  body.set('mode', 'codemix')
  body.set('style', JSON.stringify({ preset: 'light' }))
  return runMedia(
    deps,
    'dictate',
    sha256Hex(digest + language),
    Math.ceil(duration),
    (key) => ({
      url: 'https://api.sarvam.ai/v2/dictate',
      method: 'POST',
      headers: { 'api-subscription-key': key },
      body,
      timeoutMs: 25000,
    }),
    async (res) => parseNote(await res.json()),
  )
}

export function agentConfig() {
  const {
    SAMATVA_AGENT_ORG: org_id,
    SAMATVA_AGENT_WORKSPACE: workspace_id,
    SAMATVA_AGENT_APP: app_id,
  } = process.env
  if (
    !org_id ||
    !workspace_id ||
    !app_id ||
    ![org_id, workspace_id, app_id].every((v) => /^[a-z0-9_-]{1,96}$/i.test(v)) ||
    !process.env.SAMATVA_AGENT_KEY ||
    process.env.SAMATVA_AGENT_LIMIT_CONFIRMED !== '60'
  )
    return null
  return { org_id, workspace_id, app_id }
}
export function startConversation(deps: MediaDeps, cfg: NonNullable<ReturnType<typeof agentConfig>>) {
  const url =
    'https://apps.sarvam.ai/api/app-runtime/orgs/' +
    cfg.org_id +
    '/workspaces/' +
    cfg.workspace_id +
    '/apps/' +
    cfg.app_id +
    '/url?interaction_type=call'
  return runMedia(
    deps,
    'conversation',
    sha256Hex(url),
    60,
    (key) => ({
      url,
      method: 'GET',
      headers: { 'X-API-Key': key },
      timeoutMs: 10000,
    }),
    async (res) =>
      z
        .object({
          reference_id: z.string().min(1),
          url: z
            .string()
            .url()
            .refine((s) => {
              const u = new URL(s)
              return u.protocol === 'wss:' && u.hostname.endsWith('.sarvam.ai') && !u.username && !u.password
            }),
        })
        .parse(await res.json()),
  )
}
