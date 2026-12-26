// Clearly labelled deterministic simulated provider for Phase 4 zero-credit demos & automated tests.
// Shares deterministic guardrails with live provider responses via lib/buyer-assist-guard.ts.
// NEVER makes network requests, NEVER guesses pack conversions, NEVER invents catalogue products.
import { products, type Draft, type Lang } from './market.ts'
import { samples } from './delivery.ts'
import type { Paper } from './document.ts'
import {
  analyzeAssistRequest,
  applyAssistGuards,
  ITEM_PATTERNS,
} from './buyer-assist-guard.ts'

export type SimulatedAssistResult = {
  draft: Draft
  excludedSkus: number[]
  unsupportedItems: string[]
  ambiguousSkus: number[]
  supported: boolean
  providerMode: 'simulated'
  providerLabel: string
}

export const DEMO_MARATHI_PROMPT =
  'आज दोघांसाठी पनीरची भाजी करायची आहे. कांदे घरी आहेत. एक लिटर सूर्यफूल तेल पण हवंय.'

export const PHASE4_EXAMPLES = [
  {
    label: 'Paneer bhaji + oil (no onions)',
    text: DEMO_MARATHI_PROMPT,
    language: 'mr-IN' as Lang,
  },
  {
    label: 'Aloo matar (HI)',
    text: 'दो लोगों के लिए आलू मटर बनाना है।',
    language: 'hi-IN' as Lang,
  },
  {
    label: 'Fresh salad (EN)',
    text: 'A tomato and onion salad for two',
    language: 'en-IN' as Lang,
  },
  {
    label: 'Remove coriander (MR)',
    text: 'कोथिंबीर नको',
    language: 'mr-IN' as Lang,
  },
] as const

function normalize(text: string): string {
  return text.trim().replace(/\s+/g, ' ').toLowerCase()
}

export function simulateInterpret(
  text: string,
  previous: Draft | null = null,
  priorExcludedSkus: number[] = [],
  preferredLang?: Lang,
): SimulatedAssistResult {
  const clean = text.trim()
  const norm = normalize(clean)
  const label = 'Simulated provider · zero credits (live Sarvam disabled)'
  const c = analyzeAssistRequest(clean, priorExcludedSkus, preferredLang, previous?.language ?? 'en-IN')
  const excludedSet = new Set(c.excluded)

  let items = previous ? previous.items.map((x) => ({ ...x })) : []
  let matchedDish = false
  const addedSkus: number[] = []

  if (
    norm === normalize(DEMO_MARATHI_PROMPT) ||
    (/पनीरची\s+भाजी|paneer\s+bhaji/iu.test(c.positiveText) && !previous) ||
    (/पनीरची\s+भाजी/iu.test(c.positiveText) && /तेल|oil/iu.test(c.positiveText))
  ) {
    const baseIds = [0, 1, 2, 3, 6]
    if (/तेल|oil/iu.test(c.positiveText)) baseIds.push(7)
    items = baseIds
      .filter((sku) => !excludedSet.has(sku) && !c.forcedAmbiguous.has(sku))
      .map((sku) => ({ sku, qty: c.explicitQtyBySku.get(sku) ?? 1 }))
    matchedDish = true
  } else if (/आलू\s+मटर|aloo\s+matar/iu.test(c.positiveText)) {
    items = [4, 5, 1, 2, 6]
      .filter((sku) => !excludedSet.has(sku))
      .map((sku) => ({ sku, qty: c.explicitQtyBySku.get(sku) ?? 1 }))
    matchedDish = true
  } else if (/\bsalad\b|सॅलड|सलाद/iu.test(c.positiveText)) {
    items = [1, 2, 3]
      .filter((sku) => !excludedSet.has(sku))
      .map((sku) => ({ sku, qty: c.explicitQtyBySku.get(sku) ?? 1 }))
    matchedDish = true
  }

  if (!matchedDish) {
    for (const seg of c.positiveSegments) {
      for (const pat of ITEM_PATTERNS) {
        if (!pat.terms.test(seg) || excludedSet.has(pat.sku)) continue
        if (c.forcedAmbiguous.has(pat.sku)) continue
        const qty = c.explicitQtyBySku.get(pat.sku) ?? 1
        const existing = items.find((x) => x.sku === pat.sku)
        if (existing) existing.qty = qty
        else items.push({ sku: pat.sku, qty })
        addedSkus.push(pat.sku)
      }
    }
  }

  const guarded = applyAssistGuards(
    clean,
    { language: c.lang, question: '', items },
    priorExcludedSkus,
    preferredLang,
  )

  if (
    !matchedDish &&
    c.newlyExcluded.length === 0 &&
    guarded.ambiguousSkus.length === 0 &&
    addedSkus.length === 0 &&
    guarded.unsupportedItems.length === 0
  ) {
    const msg =
      c.lang === 'mr-IN'
        ? 'हा मजकूर सिम्युलेशनमध्ये समजला नाही. सध्याची बास्केट बदललेली नाही. कृपया नमुना विनंती वापरा किंवा यादीतून निवडा.'
        : c.lang === 'hi-IN'
          ? 'यह अनुरोध सिमुलेशन में समर्थित नहीं है। मौजूदा टोकरी बदली नहीं गई है। उदाहरण चुनें या सीधे सामान जोड़ें।'
          : 'This request is not supported in simulated mode. Your current basket was kept unchanged. Pick an example prompt or add items manually.'
    return {
      draft: { language: c.lang, question: msg, items: guarded.draft.items },
      excludedSkus: guarded.excludedSkus,
      unsupportedItems: [],
      ambiguousSkus: [],
      supported: false,
      providerMode: 'simulated',
      providerLabel: label,
    }
  }

  let question = guarded.draft.question
  if (guarded.ambiguousSkus.length === 0 && guarded.unsupportedItems.length === 0) {
    if (c.lang === 'mr-IN') {
      const excl = guarded.excludedSkus.map((s) => products[s][2]).join(', ')
      question = excl
        ? `प्रस्ताव तयार आहे (${excl} वगळले). लागू करण्यापूर्वी प्रमाण तपासा.`
        : 'दोघांसाठी प्रस्ताव तयार आहे. घरी काय आहे? लागू करण्यापूर्वी यादी तपासा.'
    } else if (c.lang === 'hi-IN') {
      const excl = guarded.excludedSkus.map((s) => products[s][3]).join(', ')
      question = excl
        ? `प्रस्ताव तैयार है (${excl} हटाया गया)। लागू करने से पहले मात्रा जाँचें।`
        : 'दो लोगों के लिए प्रस्ताव तैयार है। जो घर में है उसे हटा दें।'
    } else {
      const excl = guarded.excludedSkus.map((s) => products[s][0]).join(', ')
      question = excl
        ? `Proposal updated (excluding ${excl}). Review packs before applying.`
        : 'Proposal ready for two. Review or edit quantities before applying.'
    }
  }

  return {
    draft: { ...guarded.draft, question: question.slice(0, 340) },
    excludedSkus: guarded.excludedSkus,
    unsupportedItems: guarded.unsupportedItems,
    ambiguousSkus: guarded.ambiguousSkus,
    supported: true,
    providerMode: 'simulated',
    providerLabel: label,
  }
}

export function simulateExtractDocument(docKind: 'purchase_order' | 'invoice', hint?: string): {
  paper: Paper
  unresolved: boolean
  notice: string
  providerMode: 'simulated'
  sourceOrigin: 'simulated_provider'
} {
  if (hint === 'po_025' || (hint === 'auto' && docKind === 'purchase_order')) {
    return {
      paper: samples[0],
      unresolved: false,
      notice: 'Simulated extraction of fictional Marathi PO-025 (zero credits). Verify every pack and rate.',
      providerMode: 'simulated',
      sourceOrigin: 'simulated_provider',
    }
  }
  if (hint === 'st_118' || (hint === 'auto' && docKind === 'invoice')) {
    return {
      paper: samples[1],
      unresolved: false,
      notice: 'Simulated extraction of fictional English Invoice ST-118 (zero credits). Check tea pack size and oil count.',
      providerMode: 'simulated',
      sourceOrigin: 'simulated_provider',
    }
  }
  return {
    paper: {
      reference: '',
      total: null,
      rows: [{ name: '', size: '', quantity: null, rate: null }],
    },
    unresolved: true,
    notice:
      'Image saved privately for review. Auto-OCR is disabled in simulated mode (zero credits) — enter the printed rows, pack sizes and rates manually below.',
    providerMode: 'simulated',
    sourceOrigin: 'simulated_provider',
  }
}
