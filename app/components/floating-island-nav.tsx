'use client'

import { useEffect, useId, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
  Clock,
  Compass,
  Home,
  Mic,
  MicOff,
  ScanLine,
  Send,
  X,
} from 'lucide-react'

type VoiceState = 'idle' | 'listening' | 'processing' | 'review' | 'disabled' | 'error'

export type NavSection =
  | 'home'
  | 'explore'
  | 'market'
  | 'procurement'
  | 'activity'
  | 'scan'
  | 'merchant'
  | 'supplier'
  | 'account'
  | 'onboarding'

export function FloatingIslandNav({ active }: { active: NavSection }) {
  const router = useRouter()
  const titleId = useId()
  const [open, setOpen] = useState(false)
  const [voiceState, setVoiceState] = useState<VoiceState>('idle')
  const [prompt, setPrompt] = useState('')
  const [note, setNote] = useState('')

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  function handleVoiceTap() {
    setOpen(true)
    setVoiceState('disabled')
    setNote(
      'Simulation mode · Live microphone capture is off (zero credits). Type what you need below in English, हिंदी or मराठी.',
    )
  }

  function handleRoutePrompt(e: React.FormEvent) {
    e.preventDefault()
    const q = prompt.trim()
    if (!q) {
      setVoiceState('error')
      setNote('Enter a product, meal or service request first.')
      return
    }
    setVoiceState('processing')
    setNote('')
    const lower = q.toLowerCase()
    const looksGrocery =
      /paneer|tomato|onion|oil|tea|potato|peas|masala|पनीर|कांदे|तेल|चहा|टमाटर|आलू|मटर/.test(lower)
    setOpen(false)
    setVoiceState('idle')
    if (looksGrocery) {
      router.push(`/market?ask=${encodeURIComponent(q)}`)
    } else {
      router.push(`/explore?q=${encodeURIComponent(q)}`)
    }
  }

  const isHome = active === 'home'
  const isExplore = active === 'explore' || active === 'market'
  const isActivity = active === 'activity' || active === 'procurement'
  const isScan = active === 'scan'

  return (
    <>
      <nav
        className="sam-island-wrap"
        aria-label="Mobile navigation"
      >
        <div className="sam-island">
          <Link
            href="/home"
            className="sam-island-item"
            aria-current={isHome ? 'page' : undefined}
          >
            <Home size={20} strokeWidth={1.9} />
            <span>Home</span>
          </Link>

          <Link
            href="/explore"
            className="sam-island-item"
            aria-current={isExplore ? 'page' : undefined}
          >
            <Compass size={20} strokeWidth={1.9} />
            <span>Explore</span>
          </Link>

          <button
            type="button"
            className="sam-island-voice"
            aria-label="Voice and text request assistant"
            onClick={handleVoiceTap}
          >
            <Mic size={22} strokeWidth={2.1} />
          </button>

          <Link
            href="/activity"
            className="sam-island-item"
            aria-current={isActivity ? 'page' : undefined}
          >
            <Clock size={20} strokeWidth={1.9} />
            <span>Activity</span>
          </Link>

          <Link
            href="/scan"
            className="sam-island-item"
            aria-current={isScan ? 'page' : undefined}
          >
            <ScanLine size={20} strokeWidth={1.9} />
            <span>Scan</span>
          </Link>
        </div>
      </nav>

      {open && (
        <div
          className="sam-sheet-backdrop"
          role="presentation"
          onClick={() => setOpen(false)}
        >
          <section
            className="sam-sheet"
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sam-sheet-head">
              <div>
                <span className="sam-eyebrow">VOICE &amp; TEXT ENTRY</span>
                <h2 id={titleId}>What do you need?</h2>
              </div>
              <button
                type="button"
                className="sam-icon-btn"
                aria-label="Close voice sheet"
                onClick={() => setOpen(false)}
              >
                <X size={20} />
              </button>
            </div>

            <div className="sam-voice-status" data-state={voiceState} role="status" aria-live="polite">
              <MicOff size={18} aria-hidden />
              <span>{note}</span>
            </div>

            <form className="sam-voice-form" onSubmit={handleRoutePrompt}>
              <label htmlFor="island-voice-prompt" className="sam-sr-only">
                Type your request in English, Hindi or Marathi
              </label>
              <input
                id="island-voice-prompt"
                type="text"
                autoFocus
                placeholder="e.g. 30 A5 ruled notebooks, or 2 L sunflower oil"
                value={prompt}
                onChange={(e) => {
                  setPrompt(e.target.value)
                  if (voiceState === 'error') setVoiceState('disabled')
                }}
              />
              <button type="submit" className="sam-btn-primary">
                <Send size={16} /> Continue
              </button>
            </form>

            <div className="sam-quick-chips">
              <button
                type="button"
                className="sam-chip"
                onClick={() => {
                  setOpen(false)
                  router.push('/market')
                }}
              >
                Grocery basket assistant
              </button>
              <button
                type="button"
                className="sam-chip"
                onClick={() => {
                  setOpen(false)
                  router.push('/explore?q=notebook')
                }}
              >
                A5 ruled notebooks
              </button>
              <button
                type="button"
                className="sam-chip"
                onClick={() => {
                  setOpen(false)
                  router.push('/explore?tab=services')
                }}
              >
                Document binding service
              </button>
            </div>
          </section>
        </div>
      )}
    </>
  )
}
