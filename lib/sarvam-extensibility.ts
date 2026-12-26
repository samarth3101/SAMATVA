// Extensible provider interfaces for Sarvam Translate & Transliteration (Phase 5/7).
// Uses deterministic simulated adapters ONLY in zero-credit / disabled mode.
// NEVER invents undocumented endpoints or model identifiers, and NEVER alters,
// drops, duplicates or adds commercial tokens (order IDs, rupee amounts, pack sizes, quantities).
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

function normalizeDevDigits(s: string): string {
  const map: Record<string, string> = {
    '०': '0', '१': '1', '२': '2', '३': '3', '४': '4',
    '५': '5', '६': '6', '७': '7', '८': '8', '९': '9',
  }
  return s.replace(/[०-९]/g, (d) => map[d] ?? d)
}

function extractCommercialTokenMultiset(text: string): Map<string, number> {
  const norm = normalizeDevDigits(text)
  const counts = new Map<string, number>()
  const add = (tok: string) => {
    counts.set(tok, (counts.get(tok) ?? 0) + 1)
  }

  // Single non-overlapping ordered pass so "ST-118" does not also emit "118",
  // "₹300" does not also match "₹30", and "12 units" stays distinct from "12".
  const combined =
    /(?<ref>\b[A-Za-z]{2,8}-\d+(?:-\d+)*\b)|(?<inr>₹\s*\d[\d,]*(?:\.\d{1,2})?)|(?<qtyunit>\b\d+(?:\.\d+)?\s*(?:kgs?|gm|g|ml|litres?|liters?|l|packs?|cartons?|boxes?|bags?|units?|pieces?|pcs)\b)|(?<num>\b\d[\d,]*(?:\.\d+)?\b)/gi

  for (const m of norm.matchAll(combined)) {
    const g = m.groups ?? {}
    if (g.ref) {
      add(`ref:${g.ref.toLowerCase()}`)
    } else if (g.inr) {
      const cleaned = g.inr.replace(/[₹,\s]/g, '')
      add(`inr:${cleaned}`)
    } else if (g.qtyunit) {
      const compact = g.qtyunit.toLowerCase().replace(/\s+/g, '')
      add(`qtyunit:${compact}`)
    } else if (g.num) {
      add(`num:${g.num.replace(/,/g, '')}`)
    }
  }
  return counts
}

/**
 * Compares exact normalized commercial tokens WITH multiplicity.
 * Rejects substring shifts (₹30 -> ₹300, ST-118 -> ST-1180), added charges (+ ₹400),
 * or dropped repetitions ("2 packs and 2 packs" -> "2 packs").
 */
export function verifyProtectedTermsPreserved(original: string, translated: string): {
  ok: boolean
  missing: string[]
  unexpected: string[]
} {
  const src = extractCommercialTokenMultiset(original)
  const dst = extractCommercialTokenMultiset(translated)
  const missing: string[] = []
  const unexpected: string[] = []

  for (const [tok, count] of src.entries()) {
    const got = dst.get(tok) ?? 0
    if (got < count) {
      for (let i = 0; i < count - got; i++) missing.push(tok)
    }
  }
  for (const [tok, count] of dst.entries()) {
    const exp = src.get(tok) ?? 0
    if (count > exp) {
      for (let i = 0; i < count - exp; i++) unexpected.push(tok)
    }
  }
  return { ok: missing.length === 0 && unexpected.length === 0, missing, unexpected }
}

/**
 * Translates free-text messages while ALWAYS preserving the original message and
 * enforcing exact commercial token preservation.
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
  if (hit) {
    const check = verifyProtectedTermsPreserved(clean, hit)
    if (!check.ok) {
      return {
        originalText: clean,
        translatedText: clean,
        sourceLang,
        targetLang,
        providerMode: 'unavailable',
        note: 'PROTECTED_TERMS_CHANGED: Translation rejected because commercial terms differed; original text shown.',
        providerAccounting: buildStageAccounting('translate', 'simulated', 1, 0, {
          resultLabel: 'unavailable',
          safeErrorCode: 'PROTECTED_TERMS_CHANGED',
        }),
      }
    }
    return {
      originalText: clean,
      translatedText: hit,
      sourceLang,
      targetLang,
      providerMode: 'simulated',
      note: 'Simulated translation preview (zero credits). Original text always preserved alongside.',
      providerAccounting: buildStageAccounting('translate', 'simulated', 1, 0, {
        resultLabel: 'simulated_result',
      }),
    }
  }
  return {
    originalText: clean,
    translatedText: clean,
    sourceLang,
    targetLang,
    providerMode: isSarvamDisabled() ? 'simulated' : 'unavailable',
    note: 'Live translation adapter is not enabled in this offline build; original text kept verbatim.',
    providerAccounting: buildStageAccounting('translate', 'disabled', 1, 0, {
      resultLabel: 'unavailable',
    }),
  }
}

export async function transliterateSearchTerm(
  query: string,
  targetScript: 'Devanagari' | 'Latin' = 'Devanagari',
): Promise<TransliterationResult> {
  const clean = query.trim()
  if (targetScript === 'Devanagari') {
    const words = clean.split(/\s+/).map((w) => ROMAN_TO_DEVANAGARI_ALIASES[w.toLowerCase()] ?? w)
    return {
      originalText: clean,
      transliteratedText: words.join(' '),
      targetScript,
      providerMode: 'simulated',
      providerAccounting: buildStageAccounting('transliterate', 'simulated', 1, 0, {
        resultLabel: 'simulated_result',
      }),
    }
  }
  return {
    originalText: clean,
    transliteratedText: clean,
    targetScript,
    providerMode: 'simulated',
    providerAccounting: buildStageAccounting('transliterate', 'simulated', 1, 0, {
      resultLabel: 'simulated_result',
    }),
  }
}
