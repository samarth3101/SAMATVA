'use client'

import { useEffect, useRef, useState } from 'react'
import { Camera, X } from 'lucide-react'
import { fromPrint, localCheck, type Check, type PhotoKind, type PhotoResult } from '../../lib/assist'
import type { UiLang } from '../../lib/i18n'

async function assist(input: object, signal?: AbortSignal) {
  const res = await fetch('/api/assist', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
    signal,
  })
  if (!res.ok) throw Error('Unavailable')
  return res.json()
}

// Only the target is sent during discovery. Cloud processing requires a separate action.
function useCloud(kind: PhotoKind | 'check', workspace: string | null, open: boolean) {
  const [available, setAvailable] = useState(false)
  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    assist({ action: 'status', target: { kind, workspace } }, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setAvailable(data.available === true)
      })
      .catch(() => setAvailable(false))
    return () => controller.abort()
  }, [kind, workspace, open])
  return available
}

async function prepare(file: File) {
  if (file.size > 12 * 1024 * 1024 || !/^image\/(png|jpeg|webp)$/.test(file.type)) throw Error()
  const bitmap = await createImageBitmap(file)
  try {
    if (bitmap.width * bitmap.height > 50_000_000) throw Error()
    const ratio = Math.min(1, 1500 / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * ratio))
    canvas.height = Math.max(1, Math.round(bitmap.height * ratio))
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/jpeg', 0.86)
  } finally {
    bitmap.close()
  }
}

async function readPrint(src: string, lang: string, signal: AbortSignal) {
  const { createWorker, OEM } = await import('tesseract.js')
  const base = location.origin + '/ocr'
  signal.throwIfAborted()
  const worker = await createWorker(lang === 'eng' ? lang : [lang, 'eng'], OEM.LSTM_ONLY, {
    workerPath: base + '/worker.min.js',
    workerBlobURL: false,
    corePath: base + '/core.wasm.js',
    langPath: base,
    gzip: true,
    errorHandler: () => {},
  })
  const stop = () => {
    void worker.terminate()
  }
  try {
    signal.throwIfAborted()
    signal.addEventListener('abort', stop)
    const { data } = await worker.recognize(src)
    return data.text
  } finally {
    signal.removeEventListener('abort', stop)
    stop()
  }
}

type Props = {
  kind: PhotoKind
  workspace?: string | null
  language?: UiLang
  remaining?: number
  onApply: (result: PhotoResult) => void
  onClose: () => void
}

export function PhotoReview({
  kind: initial,
  workspace = null,
  language,
  remaining = 650,
  onApply,
  onClose,
}: Props) {
  const local = (en: string, hi: string, mr: string) =>
    language === 'hi-IN' ? hi : language === 'mr-IN' ? mr : en
  const dialog = useRef<HTMLDialogElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const active = useRef<AbortController | null>(null)
  const [kind, setKind] = useState(initial)
  const [lang, setLang] = useState(language === 'hi-IN' ? 'hin' : language === 'mr-IN' ? 'mar' : 'eng')
  const [src, setSrc] = useState('')
  const [result, setResult] = useState<PhotoResult | null>(null)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const cloud = useCloud(kind, workspace, true)
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => {
      active.current?.abort()
      el.close()
    }
  }, [])

  async function choose(file: File) {
    setBusy('Preparing photo…')
    setSrc('')
    setResult(null)
    setError('')
    try {
      setSrc(await prepare(file))
    } catch {
      setError(
        local(
          'Choose a JPEG, PNG or WebP photo up to 12 MB.',
          '12 MB तक की JPEG, PNG या WebP फ़ोटो चुनें।',
          '12 MB पर्यंतचा JPEG, PNG किंवा WebP फोटो निवडा.',
        ),
      )
    } finally {
      setBusy('')
    }
  }

  async function read(remote: boolean) {
    setBusy(
      remote
        ? 'Reading with Sarvam…'
        : local('Reading on this device…', 'डिवाइस पर पढ़ रहे हैं…', 'डिव्हाइसवर वाचत आहे…'),
    )
    setError('')
    const controller = new AbortController()
    active.current = controller
    const timer = setTimeout(() => controller.abort(), 45000)
    try {
      const reading = remote
        ? assist({ action: 'read', target: { kind, workspace }, jpeg: src.split(',')[1] }, controller.signal)
        : readPrint(src, lang, controller.signal).then((text) => fromPrint(text, kind))
      const data = await Promise.race([
        reading,
        new Promise<never>((_, reject) =>
          controller.signal.addEventListener('abort', () => reject(Error()), { once: true }),
        ),
      ])
      setResult(data)
    } catch {
      setError(
        remote
          ? 'Sarvam could not read this photo. Try reading on device.'
          : local(
              'Couldn’t read the text. Try a closer photo with clear print or enter it manually.',
              'टेक्स्ट पढ़ नहीं पाए। साफ़ फ़ोटो लें या खुद लिखें।',
              'मजकूर वाचता आला नाही. स्पष्ट फोटो घ्या किंवा स्वतः लिहा.',
            ),
      )
    } finally {
      clearTimeout(timer)
      setBusy('')
    }
  }

  const tooLong =
    result &&
    (result.text.trim().length + (result.unit ? result.unit.length + 1 : 0) > remaining ||
      (kind !== 'list' && result.text.trim().length > 120))
  return (
    <dialog className="sam-photo" ref={dialog} onCancel={onClose} aria-labelledby="photo-title">
      <div className="photo-row">
        <h2 id="photo-title">
          {initial === 'list'
            ? local('Add from a photo', 'फ़ोटो से जोड़ें', 'फोटोमधून जोडा')
            : initial === 'product'
              ? 'Find a product'
              : 'Read product label'}
        </h2>
        <button type="button" onClick={onClose} aria-label="Close photo review">
          <X size={20} />
        </button>
      </div>
      <p>
        {result
          ? local(
              'Check the text and correct any mistakes.',
              'पढ़ा गया टेक्स्ट जाँचें और गलतियाँ सुधारें।',
              'मजकूर तपासा आणि चुका दुरुस्त करा.',
            )
          : local(
              'Use a clear photo of printed text. On-device reading keeps your photo private.',
              'छपी हुई सूची या लेबल का साफ़ फ़ोटो चुनें। डिवाइस पर पढ़ने से फ़ोटो निजी रहता है।',
              'छापील यादी किंवा लेबलचा स्पष्ट फोटो निवडा. डिव्हाइसवर वाचल्यास फोटो खाजगी राहतो.',
            )}
      </p>
      <input
        type="file"
        accept="image/jpeg,image/png,image/webp"
        hidden
        ref={picker}
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) void choose(file)
          e.target.value = ''
        }}
      />
      <button type="button" disabled={!!busy} className="photo-pick" onClick={() => picker.current?.click()}>
        {src ? <img alt="Selected photo" src={src} /> : <Camera size={21} />}
        {src
          ? local('Change photo', 'फ़ोटो बदलें', 'फोटो बदला')
          : local('Choose photo', 'फ़ोटो चुनें', 'फोटो निवडा')}
      </button>
      {!result && src && !busy && (
        <>
          <div className="photo-row">
            {initial === 'list' && (
              <select aria-label="Photo type" value={kind} onChange={(e) => setKind(e.target.value as PhotoKind)}>
                <option value="list">{local('Shopping list', 'खरीदारी सूची', 'खरेदी यादी')}</option>
                <option value="product">{local('Product label', 'उत्पाद का लेबल', 'उत्पादनाचे लेबल')}</option>
              </select>
            )}
            <select aria-label="Printed language" value={lang} onChange={(e) => setLang(e.target.value)}>
              <option value="eng">English</option>
              <option value="hin">हिंदी</option>
              <option value="mar">मराठी</option>
            </select>
          </div>
          <button className="photo-action" type="button" onClick={() => read(false)}>
            {local('Read on device', 'डिवाइस पर पढ़ें', 'डिव्हाइसवर वाचा')}
          </button>
          {cloud && (
            <button type="button" onClick={() => read(true)}>
              Send photo to Sarvam for reading
            </button>
          )}
        </>
      )}
      {busy && <p role="status">{busy}</p>}
      {error && <p role="alert">{error}</p>}
      {!busy && !result && (
        <button
          type="button"
          onClick={() => {
            setError('')
            setResult({ text: '', unit: '', aliases: [], category: '' })
          }}
        >
          {local('Enter manually', 'खुद लिखें', 'स्वतः लिहा')}
        </button>
      )}
      {result && (
        <>
          <label>
            {kind === 'list'
              ? local('Shopping list', 'खरीदारी सूची', 'खरेदी यादी')
              : local('Product name', 'उत्पाद का नाम', 'उत्पादनाचे नाव')}
            <textarea
              rows={kind === 'list' ? 3 : 1}
              value={result.text}
              dir="auto"
              maxLength={kind === 'list' ? 600 : 120}
              onChange={(e) => setResult({ ...result, text: e.target.value })}
            />
          </label>
          {kind !== 'list' && initial !== 'product' && (
            <label>
              {local('Pack size', 'पैक का आकार', 'पॅकचा आकार')}
              <input
                value={result.unit}
                maxLength={48}
                onChange={(e) => setResult({ ...result, unit: e.target.value })}
              />
            </label>
          )}
          {tooLong && (
            <p role="alert">
              Shorten the text before adding it. Up to{' '}
              {Math.min(kind === 'list' ? 600 : 120, Math.max(remaining, 0))} characters available including pack
              size.
            </p>
          )}
          {kind === 'listing' && (
            <p>Review the category, aliases, price and stock in the form before publishing.</p>
          )}
          <button
            type="button"
            className="photo-action"
            disabled={!result.text.trim() || !!tooLong}
            onClick={() => {
              onApply({ ...result, text: result.text.trim() })
              onClose()
            }}
          >
            {kind === 'listing'
              ? 'Fill product details'
              : initial === 'product'
                ? 'Search products'
                : local('Add to message', 'संदेश में जोड़ें', 'संदेशात जोडा')}
          </button>
        </>
      )}
    </dialog>
  )
}

const guidance: Record<UiLang, Record<Check, string>> = {
  'hi-IN': {
    clarify_price: 'दर एक इकाई की है या पूरे पैक की? भेजने से पहले कुल राशि जाँचें।',
    clarify_pack: 'पैक की संख्या और हर पैक में कितनी इकाइयाँ हैं, जाँचें।',
    check_exclusion: 'जो चीज़ पहले से है या नहीं चाहिए, उसे हटा दें।',
    availability: 'सिर्फ़ दाम या उपलब्धता जाननी है तो पहले पूछताछ करें।',
    review: 'पुष्टि से पहले वस्तु, मात्रा और दाम जाँचें।',
  },
  'mr-IN': {
    clarify_price: 'दर एका नगाचा आहे की संपूर्ण पॅकचा? पाठवण्यापूर्वी एकूण रक्कम तपासा.',
    clarify_pack: 'पॅकची संख्या आणि प्रत्येक पॅकमधील नग तपासा.',
    check_exclusion: 'आधीच असलेल्या किंवा नको असलेल्या वस्तू काढा.',
    availability: 'फक्त किंमत किंवा उपलब्धता जाणून घ्यायची असल्यास आधी चौकशी करा.',
    review: 'पुष्टी करण्यापूर्वी वस्तू, प्रमाण आणि किंमत तपासा.',
  },
  'en-IN': {
    clarify_price: 'Does the rate apply to one item or a whole pack? Confirm the basis and total before sending.',
    clarify_pack: 'Check how many packs you need and how many items are in each pack.',
    check_exclusion: 'Remove anything you already have or asked to leave out.',
    availability: 'If you only need availability or a price, send an enquiry before ordering.',
    review: 'Check the item, quantity and price before confirming.',
  },
}

export function WordingCheck({
  text,
  workspace,
  ambiguous,
  language,
}: {
  language: UiLang
  text: string
  workspace: string | null
  ambiguous: boolean
}) {
  const [open, setOpen] = useState(false)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const cloud = useCloud('check', workspace, open)
  const local = ambiguous ? 'clarify_price' : localCheck(text)
  async function check() {
    setBusy(true)
    try {
      const data = await assist({ action: 'check', target: { kind: 'check', workspace }, text })
      setNote('Prism · ' + guidance[language][data.check as Check])
    } catch {
      setNote('Prism unavailable. Use the local check above.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="sam-wording">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        {language === 'hi-IN' ? 'अनुरोध जाँचें' : language === 'mr-IN' ? 'विनंती तपासा' : 'Check wording'}
      </button>
      {open && (
        <>
          <p>{guidance[language][local]}</p>
          {cloud && !ambiguous && !note && (
            <button type="button" disabled={busy} onClick={check}>
              {busy ? 'Checking…' : 'Send wording to Prism for a second check'}
            </button>
          )}
          {note && <p role="status">{note}</p>}
        </>
      )}
    </div>
  )
}
