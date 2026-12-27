import type { Lang } from './market.ts'
import { defaultFetchTransport, executeGovernedTrialCall, sha256Hex, type ProviderTransport, type ReservationStore } from './provider-executor.ts'
import type { TrialManifest } from './provider-manifest.ts'
import { buildStageAccounting } from './provider-usage.ts'
import { verifyProtectedTermsPreserved } from './sarvam-extensibility.ts'
import { jsonNoStore } from './http.ts'

type LanguageInput =
  | { mode: 'translate'; text: string; sourceLang: Lang; targetLang: Lang }
  | { mode: 'transliterate'; query: string; targetScript: 'Devanagari' | 'Latin'; language: 'hi-IN' | 'mr-IN' }

export async function runLanguageTrial(input: LanguageInput, deps: {
  manifest: TrialManifest
  userId: string
  workspaceOrgId: string | null
  actingMode: string
  store: ReservationStore | null
  transport?: ProviderTransport
}) {
  const { manifest } = deps
  const translate = input.mode === 'translate'
  const originalText = translate ? input.text : input.query
  const toLatin = !translate && input.targetScript === 'Latin'
  const sourceLang = translate ? input.sourceLang : toLatin ? input.language : 'en-IN'
  const targetLang = translate ? input.targetLang : toLatin ? 'en-IN' : input.language
  const model = translate ? 'mayura:v1' : 'transliterate'
  if (originalText.length > 100 || sourceLang === targetLang) {
    return jsonNoStore({ error: 'Use different languages and at most 100 characters.', code: 'INVALID_INPUT' }, 400)
  }

  const body = JSON.stringify({
    input: originalText, source_language_code: sourceLang, target_language_code: targetLang,
    ...(translate ? { model, mode: 'formal' } : {}),
  })
  const digest = sha256Hex(body)
  const result = await executeGovernedTrialCall<{ output: string }>({
    manifest, environment: 'production', operatorActivated: true, apiKey: process.env.SARVAM_API_KEY,
    userId: deps.userId, workspaceOrgId: deps.workspaceOrgId, actingMode: deps.actingMode,
    stage: input.mode, model, inputDigest: digest, inputUnits: originalText.length,
    operationKey: input.mode + '-' + sha256Hex(deps.userId + ':' + digest),
    store: deps.store, transport: deps.transport ?? defaultFetchTransport(),
    buildRequest: key => ({
      method: 'POST', url: 'https://api.sarvam.ai/' + input.mode, timeoutMs: 20_000,
      headers: { 'api-subscription-key': key, 'Content-Type': 'application/json' }, body,
    }),
    parseSafeResult: async resp => {
      const data = await resp.json()
      const output = translate ? data.translated_text : data.transliterated_text
      if (typeof output !== 'string' || !output.trim() || output.length > 1000 ||
          !verifyProtectedTermsPreserved(originalText, output).ok) throw Error('INVALID_LANGUAGE_OUTPUT')
      return { data: { output }, safeResultJson: { output } }
    },
  })
  if (!result.ok) return jsonNoStore({ code: result.code, error: 'Language assistance unavailable. Original text retained.', originalText }, 503)
  return jsonNoStore({
    originalText,
    ...(translate ? { sourceLang, targetLang, translatedText: result.data.output }
      : { targetScript: input.targetScript, transliteratedText: result.data.output }),
    providerMode: 'live', providerProvenance: result.resultLabel,
    providerAccounting: buildStageAccounting(input.mode, 'live', 1, result.attemptsUsed, {
      slotCode: manifest.slotCode, model, resultLabel: result.resultLabel,
      estimatedMicroInr: result.estimatedMicroInr, reservedMicroInr: result.reservedMicroInr,
    }),
  })
}
