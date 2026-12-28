'use client'

import { useEffect, useRef } from 'react'
import envelope from './greeting-levels.json'
import type { UiLang } from '../../lib/i18n'

export type Mode = 'idle' | 'speaking' | 'thinking' | 'listening'

export function SamDrop({ mode, audio, language }: { mode: Mode; audio?: HTMLAudioElement; language?: UiLang }) {
  const surface = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = surface.current
    if (!canvas || mode === 'idle') return
    const context = canvas.getContext('2d')
    if (!context) return
    const ctx = context
    const motion = matchMedia('(prefers-reduced-motion: reduce)')
    const levels = language && audio ? envelope.levels[language] : undefined
    const thinking = mode === 'thinking'
    const colors = ['#4c74ec', '#9e6ae7', '#20cbe2']
    const inks = colors.map((color) => {
      const ink = ctx.createLinearGradient(0, -40, 0, 40)
      ink.addColorStop(0, color + '0a')
      ink.addColorStop(0.48, color + 'bb')
      ink.addColorStop(1, color + '20')
      return ink
    })
    let frame = 0,
      phase = 0,
      level = 0,
      last = 0
    function paint(now: number) {
      const dt = last ? Math.min((now - last) / 1000, 0.06) : 0.016
      last = now
      const time = audio?.currentTime ?? 0
      const volume = levels
        ? (levels[Math.floor(time * envelope.hz)] ?? 0) / 100
        : 0.55 + 0.22 * Math.sin(phase * 1.8)
      const target = motion.matches ? 0.5 : thinking ? 0.65 : mode === 'listening' ? 0.25 : volume
      // Faster attack than release, so syllables lift the water without flicker.
      level += (target - level) * (1 - Math.exp(-dt * (target > level ? 24 : 8)))
      phase += dt * (thinking ? 1.55 : 1.4 + level * 2.3)
      ctx.setTransform(2.4, 0, 0, 2.4, 120, 120)
      ctx.clearRect(-50, -50, 100, 100)
      ctx.globalAlpha = 0.48 + level * 0.48
      inks.forEach((ink, i) => {
        const angle = phase + (2 * Math.PI * i) / 3
        const lift = (thinking ? 24 : 5 + 29 * level) * Math.sin(angle)
        const crest = 6 + level * 14
        ctx.save()
        ctx.rotate(thinking ? phase * 0.9 + i * 2.09 : 0.12 * Math.cos(angle))
        ctx.beginPath()
        ctx.moveTo(-54, 0)
        ctx.bezierCurveTo(-24, lift - crest, 8, -lift - crest, 54, 0)
        ctx.bezierCurveTo(17, -lift + crest, -12, lift + crest, -54, 0)
        ctx.fillStyle = ink
        ctx.fill()
        ctx.strokeStyle = 'rgba(255,255,255,.64)'
        ctx.lineWidth = 0.65
        ctx.stroke()
        ctx.restore()
      })
      if (!motion.matches) frame = requestAnimationFrame(paint)
    }
    function run() {
      cancelAnimationFrame(frame)
      last = 0
      if (motion.matches) level = 0.5
      if (!document.hidden) paint(performance.now())
    }
    run()
    motion.addEventListener('change', run)
    document.addEventListener('visibilitychange', run)
    return () => {
      cancelAnimationFrame(frame)
      motion.removeEventListener('change', run)
      document.removeEventListener('visibilitychange', run)
    }
  }, [mode, audio, language])
  return (
    <span className="sam-droplet" aria-hidden="true" data-mode={mode}>
      <canvas width="240" height="240" ref={surface} />
    </span>
  )
}
