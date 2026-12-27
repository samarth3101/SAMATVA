'use client'

import { useLayoutEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { type UiLang } from '../../lib/i18n'

const messages = {
  'en-IN': {
    question: 'What can I help you with today?',
    greeting: 'Welcome to Samatva. I’m Sam, your digital partner.',
    stop: 'Stop greeting', play: 'Play greeting',
  },
  'hi-IN': {
    question: 'आज मैं आपकी क्या मदद कर सकती हूँ?',
    greeting: 'समत्व में आपका स्वागत है। मैं सैम हूँ, आपकी डिजिटल साथी।',
    stop: 'स्वागत संदेश रोकें', play: 'स्वागत संदेश सुनें',
  },
  'mr-IN': {
    question: 'आज मी तुम्हाला कशी मदत करू शकते?',
    greeting: 'समत्वमध्ये तुमचं स्वागत आहे. मी सॅम, तुमची डिजिटल सोबती.',
    stop: 'स्वागत संदेश थांबवा', play: 'स्वागत संदेश ऐका',
  },
}

// Start playback directly in the trusted click event, including on iOS.
// Only the fixed, pre-rendered greeting is fetched. No mic access on open.
export function startWelcome(trigger: HTMLButtonElement, language: UiLang) {
  const bounds = trigger.getBoundingClientRect()
  const audio = new Audio(`/voice/sam-${language}.wav`)
  void audio.play().catch(() => { /* The drop remains available for manual playback. */ })
  const x = bounds.left + bounds.width / 2
  const y = bounds.top + bounds.height / 2
  const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y))
  return { audio, x, y, radius: Math.ceil(radius) }
}

export function SamWelcome({ origin, language, close, children }: {
  origin: ReturnType<typeof startWelcome>
  language: UiLang
  close: () => void
  children: React.ReactNode
}) {
  const { audio, x, y, radius } = origin
  const copy = messages[language]
  const orb = useRef<HTMLButtonElement>(null)
  const [playing, setPlaying] = useState(!audio.paused)
  const [unavailable, setUnavailable] = useState(Boolean(audio.error))

  useLayoutEffect(() => {
    const sync = () => setPlaying(!audio.paused && !audio.ended)
    const failed = () => { setUnavailable(true); setPlaying(false) }
    const onVisibility = () => { if (document.hidden) audio.pause() }
    sync()
    audio.addEventListener('play', sync)
    audio.addEventListener('pause', sync)
    audio.addEventListener('ended', sync)
    audio.addEventListener('error', failed)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      audio.removeEventListener('play', sync)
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
    const flight = drop.animate([
      { transform: `translate(${dx}px,${dy}px) scale(.23,.32)`, opacity: .25 },
      { transform: 'translate(0,0) scale(1)', opacity: 1 },
    ], { duration: 900, easing: 'cubic-bezier(.26,.04,.15,1)' })
    return () => flight.cancel()
  }, [x, y])

  function toggleGreeting() {
    if (!audio.paused) {
      audio.pause()
      return
    }
    audio.currentTime = 0
    void audio.play().catch(() => { if (audio.error) setUnavailable(true) })
  }

  return (
    <div className="ask-plane" lang={language}
      style={{ '--ask-x': `${x}px`, '--ask-y': `${y}px`, '--ask-radius': `${radius}px` } as React.CSSProperties}>
      <div className="sam-water" aria-hidden="true" />
      <button className="sam-dismiss" type="button" onClick={close} aria-label="Close request sheet" data-initial-focus>
        <X size={21} aria-hidden />
      </button>
      <section className="sam-ask-content">
        <div className="sam-welcome-orb" data-speaking={playing}>
          <button type="button" ref={orb} className="sam-orb" onClick={toggleGreeting}
            title={playing ? copy.stop : copy.play} aria-label={playing ? copy.stop : copy.play}>
            <span className="sam-droplet" aria-hidden="true" />
          </button>
          {unavailable && <p role="status">{copy.greeting}</p>}
          <h2>{copy.question}</h2>
        </div>
        <div className="sam-ask-body" onInputCapture={() => audio.pause()} onClickCapture={() => audio.pause()}>
          {children}
        </div>
      </section>
    </div>
  )
}
