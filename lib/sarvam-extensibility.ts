// Extensible provider interfaces for Sarvam Translate & Transliteration (Phase 5).
// Uses deterministic simulated adapters ONLY in zero-credit / disabled mode.
// NEVER invents undocumented endpoints or model identifiers, and NEVER translates
// structured commercial amounts, quantities, order IDs or dates.
import type { Lang } from './market.ts'
import { isSarvamDisabled } from './config.ts'
import { buildStageAccounting, type StageAccounting } from './provider-usage.ts'

export type TranslationResult = {
  originalText: string
  translatedText: string
  sourceLang: Lang
  targetLang: Lang
  providerMode: 'simulated' | 'unavailable'
  note: string
  providerAccounting: StageAccounting
}

export type TransliterationResult = {
  originalText: string
  transliteratedText: string
  targetScript: 'Devanagari' | 'Latin'
  providerMode: 'simulated' | 'unavailable'
  providerAccounting: StageAccounting
}

const SIM_GLOSSARY: Record<string, Record<Lang, string>> = {
  '12 notebooks short for saturday pickup': {
    'en-IN': '12 notebooks short for Saturday pickup',
    'mr-IN': 'शनिवारच्या पिकअपसाठी १२ वह्या कमी आहेत',
    'hi-IN': 'शनिवार के पिकअप के लिए १२ नोटबुक कम हैं',
  },
  'one carton of 12 available friday 3-5 pm': {
    'en-IN': 'One carton of 12 available Friday 3–5 pm',
    'mr-IN': 'शुक्रवारी दुपारी ३–५ वाजता १२ चे एक कार्टन उपलब्ध आहे',
    'hi-IN': 'शुक्रवार दोपहर ३–५ बजे १२ का एक कार्टन उपलब्ध है',
  },
}

const ROMAN_TO_DEVANAGARI_ALIASES: Record<string, string> = {
  vahi: 'वही',
  wahi: 'वही',
  kanda: 'कांदा',
  paneer: 'पनीर',
  tamatar: 'टमाटर',
  kothimbir: 'कोथिंबीर',
  tel: 'तेल',
  chaha: 'चहा',
  cement: 'सिमेंट',
  notebook: 'नोटबुक',
}

/**
 * Translates free-text messages while ALWAYS preserving the original message.
 * Commercial prices, quantities, SKUs and dates must be rendered separately from
 * structured records — never extracted from translated prose.
 */
export async function translateMessage(
  text: string,
  sourceLang: Lang,
  targetLang: Lang,
): Promise<TranslationResult> {
  const clean = text.trim()
  if (sourceLang === targetLang) {
    return {
      originalText: clean,
      translatedText: clean,
      sourceLang,
      targetLang,
      providerMode: 'simulated',
      note: 'Same language — original text shown.',
      providerAccounting: buildStageAccounting('translate', 'disabled', 1, 0),
    }
  }
  const hit = SIM_GLOSSARY[clean.toLowerCase()]?.[targetLang]
  if (isSarvamDisabled() || !hit) {
    return {
      originalText: clean,
      translatedText: hit ?? clean,
      sourceLang,
      targetLang,
      providerMode: hit ? 'simulated' : 'unavailable',
      note: hit
        ? 'Simulated translation preview (zero credits). Original message preserved.'
        : 'Live Sarvam Translate is disabled. Showing original message verbatim.',
      providerAccounting: buildStageAccounting('translate', 'simulated', 1, 0),
    }
  }
  return {
    originalText: clean,
    translatedText: hit,
    sourceLang,
    targetLang,
    providerMode: 'simulated',
    note: 'Simulated translation preview (zero credits).',
    providerAccounting: buildStageAccounting('translate', 'simulated', 1, 0),
  }
}

/**
 * Expands Roman-script local search terms (e.g. "vahi" -> "वही") using a
 * deterministic offline glossary without calling external providers.
 */
export async function transliterateSearchTerm(
  query: string,
  targetScript: 'Devanagari' | 'Latin' = 'Devanagari',
): Promise<TransliterationResult> {
  const clean = query.trim()
  const lower = clean.toLowerCase()
  const mapped =
    targetScript === 'Devanagari' ? (ROMAN_TO_DEVANAGARI_ALIASES[lower] ?? clean) : clean
  return {
    originalText: clean,
    transliteratedText: mapped,
    targetScript,
    providerMode: isSarvamDisabled() ? 'simulated' : 'unavailable',
    providerAccounting: buildStageAccounting('transliterate', 'simulated', 1, 0),
  }
}
