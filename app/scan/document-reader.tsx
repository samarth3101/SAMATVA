'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { ArrowLeft, Camera, Copy, ScanLine } from 'lucide-react'
import { SamatvaLogo } from '../components/design-primitives'
import { prepare, readPrint } from '../components/device-ocr'
import base from '../components/welcome.module.css'
import s from './reader.module.css'

const signIn = '/login?next=/scan'
const ended = signIn + '&scan=ended'
const leave = () => window.location.replace(ended)

// Serialize cookie changes across tabs without holding a lock during OCR.
async function session(action: 'open' | 'complete', id = '') {
  const update = async () => {
    const response = await fetch('/scan/session', {
      method: 'POST',
      headers: { 'x-scan-action': action, 'x-scan-id': id },
      cache: 'no-store',
      signal: AbortSignal.timeout(10000),
    })
    if (response.status === 410) leave()
    if (!response.ok) throw Error()
    return response.json() as Promise<{ id?: string; remaining: number }>
  }
  return navigator.locks ? navigator.locks.request('samatva-guest-scan', update) : update()
}

function TimeLeft({ until }: { until: number }) {
  const secondsLeft = () => Math.max(0, Math.ceil((until - Date.now()) / 1000))
  const [seconds, setSeconds] = useState(secondsLeft)
  useEffect(() => {
    const tick = window.setInterval(() => setSeconds(secondsLeft()), 1000)
    return () => window.clearInterval(tick)
  }, [until])
  return (
    <span role="timer" className={s.time}>
      {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')} left
    </span>
  )
}

export function DocumentReader({ guest }: { guest: boolean }) {
  const picker = useRef<HTMLInputElement>(null)
  const active = useRef<AbortController | null>(null)
  const [ticket, setTicket] = useState('')
  const [until, setUntil] = useState(0)
  const [photo, setPhoto] = useState('')
  const [lang, setLang] = useState('eng')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [result, setResult] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    let mounted = true
    if (guest) {
      session('open')
        .then(({ id, remaining }) => {
          if (!mounted || !id) return
          setTicket(id)
          setUntil(Date.now() + remaining)
        })
        .catch(() => {
          if (mounted) setError('Could not start your guest session. Check your connection and reload.')
        })
    }
    return () => {
      mounted = false
      active.current?.abort()
    }
  }, [guest])

  useEffect(() => {
    if (!until) return
    const check = (event: PageTransitionEvent) => {
      if (event.persisted) window.location.reload()
      else if (Date.now() >= until) leave()
    }
    const timer = window.setTimeout(leave, Math.max(0, until - Date.now()))
    window.addEventListener('pageshow', check)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('pageshow', check)
    }
  }, [until])

  async function choose(file: File) {
    setError('')
    setBusy('Preparing photo…')
    setPhoto('')
    try {
      setPhoto(await prepare(file))
    } catch {
      setError('Choose a readable JPEG, PNG or WebP photo up to 12 MB. Your scan is still available.')
    } finally {
      setBusy('')
    }
  }

  async function scan() {
    if (busy || active.current) return
    const controller = new AbortController()
    active.current = controller
    setBusy('Reading on this device…')
    setError('')
    const timeout = setTimeout(() => controller.abort(), 45000)
    let read = false
    try {
      const text = (
        await Promise.race([
          readPrint(photo, lang, controller.signal),
          new Promise<never>((_, reject) =>
            controller.signal.addEventListener('abort', () => reject(Error()), { once: true }),
          ),
        ])
      ).trim()
      if (!/[\p{L}\p{N}]/u.test(text)) throw Error()
      read = true
      clearTimeout(timeout)
      if (guest) {
        await session('complete', ticket)
        // The ticket is spent. Keep a local review window even for a last-second scan.
        setUntil(Date.now() + 120000)
      }
      setResult(text)
      setPhoto('')
    } catch {
      setError(
        read
          ? 'Could not confirm your session. Check your connection and try again.'
          : 'No readable text found. Try a clearer photo or another language. Your scan is still available.',
      )
    } finally {
      clearTimeout(timeout)
      active.current = null
      setBusy('')
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(result ?? '')
      setCopied(true)
      setError('')
    } catch {
      setError('Select the text above and copy it with your device’s copy command.')
    }
  }

  const waiting = guest && !ticket
  return (
    <main className={`${base.page} ${base.info}`}>
      <nav className={base.nav} aria-label="Main">
        <SamatvaLogo href="/" />
        <Link href={guest ? '/info/scan-documents' : '/scan'}>
          <ArrowLeft aria-hidden size={16} /> {guest ? 'How to scan' : 'Back to Scan'}
        </Link>
      </nav>
      <div className={`${base.story} ${s.reader}`}>
        <p className={base.kicker}>
          {guest ? 'Guest session' : 'On this device'}
          {guest && until > 0 && <TimeLeft key={until} until={until} />}
        </p>
        <h1>{result === null ? 'Scan a document' : 'Review your text'}</h1>
        {result === null ? (
          <>
            <p>
              {guest && 'You have one guest scan. '}Your photo stays on this device. For best results, use a
              clear photo of printed text.
            </p>
            <input
              ref={picker}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0]
                if (file) void choose(file)
                e.target.value = ''
              }}
            />
            <button
              className={s.pick}
              type="button"
              disabled={waiting || !!busy}
              onClick={() => picker.current?.click()}
            >
              {photo ? (
                <img src={photo} alt="Selected document" />
              ) : (
                <Camera size={28} strokeWidth={1.5} aria-hidden />
              )}
              {photo ? 'Change photo' : 'Choose a photo'}
              {!photo && <small>JPEG, PNG or WebP · Up to 12 MB</small>}
            </button>
            <div className={s.row}>
              <button
                className={s.plain}
                disabled={waiting || !!busy}
                onClick={() => {
                  setPhoto('/invoice-en.png')
                  setLang('eng')
                  setError('')
                }}
              >
                Use sample invoice
              </button>
              <select
                aria-label="Printed language"
                value={lang}
                disabled={!!busy}
                onChange={(e) => setLang(e.target.value)}
              >
                <option value="eng">English</option>
                <option value="hin">हिंदी</option>
                <option value="mar">मराठी</option>
              </select>
            </div>
            <button className={s.primary} disabled={!photo || waiting || !!busy} onClick={scan}>
              <ScanLine size={18} aria-hidden />{' '}
              <span role="status">
                {busy || (waiting && !error ? 'Starting session…' : 'Scan on device')}
              </span>
            </button>
            {guest && (
              <Link className={s.plain} href={signIn}>
                Sign in instead
              </Link>
            )}
          </>
        ) : (
          <>
            <p>
              Check names, quantities and prices against the original.{' '}
              {guest &&
                'Copy the text before the timer ends. You’ll go to sign-in automatically and this scan won’t be saved.'}
            </p>
            <textarea
              aria-label="Scanned text"
              value={result}
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => {
                setResult(e.target.value)
                setCopied(false)
              }}
            />
            <button className={s.primary} onClick={copy} disabled={!result.trim()}>
              <Copy size={16} aria-hidden /> <span role="status">{copied ? 'Copied' : 'Copy text'}</span>
            </button>
            {guest ? (
              <>
                <Link className={s.plain} replace href={ended}>
                  Finish and sign in
                </Link>
                <Link className={s.plain} replace href="/register">
                  Create account
                </Link>
              </>
            ) : (
              <button
                className={s.plain}
                onClick={() => {
                  setResult(null)
                  setError('')
                  setCopied(false)
                }}
              >
                Scan another
              </button>
            )}
          </>
        )}
        {error && <p role="alert">{error}</p>}
      </div>
    </main>
  )
}
