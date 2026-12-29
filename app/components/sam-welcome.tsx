'use client'

import { SamDrop, type Mode } from './sam-drop'
import { createContext, useLayoutEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { type UiLang } from '../../lib/i18n'

export const SamAudio = createContext<{
  setAgentMode: (mode: Mode) => void
} | null>(null)

const messages = {
  'en-IN': {
    question: 'What can I help you with today?',
    greeting: 'Welcome to Samatva. I’m Sam, your digital partner.',
    stop: 'Stop greeting',
    play: 'Play greeting',
  },
  'hi-IN': {
    question: 'आज मैं आपकी क्या मदद कर सकती हूँ?',
    greeting: 'समत्व में आपका स्वागत है। मैं सैम हूँ, आपकी डिजिटल साथी।',
    stop: 'स्वागत संदेश रोकें',
    play: 'स्वागत संदेश सुनें',
  },
  'mr-IN': {
    question: 'आज मी तुम्हाला कशी मदत करू शकते?',
    greeting: 'समत्वमध्ये तुमचं स्वागत आहे. मी सॅम, तुमची डिजिटल सोबती.',
    stop: 'स्वागत संदेश थांबवा',
    play: 'स्वागत संदेश ऐका',
  },
}

// Only remember that the introduction actually started. Never store chat text here.
const welcomed = new Set<string>()
export function startWelcome(trigger: HTMLButtonElement, language: UiLang, userId?: string) {
  const bounds = trigger.getBoundingClientRect()
  const key = 'samatva:welcome:' + (userId ?? 'guest')
  let returning = welcomed.has(key)
  try {
    returning ||= sessionStorage.getItem(key) === '1'
  } catch { /* Use in-memory state if tab storage is unavailable. */ }
  const question = `/voice/question-${language}.wav`
  const audio = new Audio(returning ? question : `/voice/sam-${language}.wav`)
  if (!returning) {
    audio.addEventListener('playing', () => {
      welcomed.add(key)
      try { sessionStorage.setItem(key, '1') } catch { /* In-memory only. */ }
    }, { once: true })
  }
  // Start directly in the trusted click, including on iOS.
  void audio.play().catch(() => { /* The bubble remains available. */ })
  const x = bounds.left + bounds.width / 2
  const y = bounds.top + bounds.height / 2
  const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y))
  return { audio, question, x, y, radius: Math.ceil(radius) }
}

export function SamWelcome({
  origin,
  language,
  close,
  children,
}: {
  origin?: ReturnType<typeof startWelcome>
  language: UiLang
  close: () => void
  children: React.ReactNode
}) {
  const audio = origin?.audio
  const { x, y, radius } = origin ?? { x: 0, y: 0, radius: 0 }
  const copy = messages[language]
  const orb = useRef<HTMLButtonElement>(null)
  const [agentMode, setAgentMode] = useState<Mode>('idle')
  const [playing, setPlaying] = useState(!!audio && !audio.paused && audio.readyState >= 3)
  const [unavailable, setUnavailable] = useState(Boolean(audio?.error))

  useLayoutEffect(() => {
    if (!audio) return
    const sync = () => setPlaying(!audio.paused && !audio.ended && audio.readyState >= 3)
    const failed = () => {
      setUnavailable(true)
      setPlaying(false)
    }
    const onVisibility = () => {
      if (document.hidden) audio.pause()
    }
    sync()
    audio.addEventListener('playing', sync)
    audio.addEventListener('waiting', sync)
    audio.addEventListener('pause', sync)
    audio.addEventListener('ended', sync)
    audio.addEventListener('error', failed)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      audio.removeEventListener('playing', sync)
      audio.removeEventListener('waiting', sync)
      audio.removeEventListener('pause', sync)
      audio.removeEventListener('ended', sync)
      audio.removeEventListener('error', failed)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [audio])

  useLayoutEffect(() => {
    const drop = orb.current
    if (!drop || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const box = drop.getBoundingClientRect()
    const dx = x - box.left - box.width / 2
    const dy = y - box.top - box.height / 2
    const flight = drop.animate(
      [
        { transform: `translate(${dx}px,${dy}px) scale(.23,.32)`, opacity: 0.25 },
        { transform: 'translate(0,0) scale(1)', opacity: 1 },
      ],
      { duration: 900, easing: 'cubic-bezier(.26,.04,.15,1)' },
    )
    return () => flight.cancel()
  }, [x, y])

  function toggleGreeting() {
    if (!origin || !audio) return
    if (!audio.paused) {
      audio.pause()
      return
    }
    // A stopped introduction is never resumed mid-sentence.
    if (audio.getAttribute('src') !== origin.question || audio.error) audio.src = origin.question
    else audio.currentTime = 0
    setUnavailable(false)
    void audio.play().catch(() => {
      if (audio.error) setUnavailable(true)
    })
  }

  return (
    <div
      className="ask-plane"
      data-handoff={!origin || undefined}
      lang={language}
      style={{ '--ask-x': `${x}px`, '--ask-y': `${y}px`, '--ask-radius': `${radius}px` } as React.CSSProperties}
    >
      <div className="sam-water" aria-hidden="true" />
      <button
        className="sam-dismiss"
        type="button"
        onClick={close}
        aria-label="Close request sheet"
        data-initial-focus
      >
        <X size={21} aria-hidden />
      </button>
      <section className="sam-ask-content">
        {origin && <div className="sam-welcome-orb" data-speaking={playing}>
          <button
            type="button"
            ref={orb}
            className="sam-orb"
            disabled={agentMode !== 'idle'}
            onClick={toggleGreeting}
            title={playing ? copy.stop : copy.play}
            aria-label={playing ? copy.stop : copy.play}
          >
            <SamDrop mode={playing ? 'speaking' : agentMode} />
          </button>
          {unavailable && <p role="status">{copy.greeting}</p>}
          <h2>{copy.question}</h2>
        </div>}
        <div
          className="sam-ask-body"
          onSubmitCapture={() => audio?.pause()}
          onInputCapture={() => audio?.pause()}
          onClickCapture={() => audio?.pause()}
        >
          <SamAudio.Provider value={{ setAgentMode }}>
            {children}
          </SamAudio.Provider>
        </div>
      </section>
    </div>
  )
}
