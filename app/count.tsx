'use client'
import { useRef, useState, useEffect } from 'react'
import { Mic, CircleStop } from 'lucide-react'
import { spokenNumber } from '../lib/count'
export default function SpeakCount({
  label,
  apply,
}: {
  label: string
  apply: (n: string) => void
}) {
  const [hint, show] = useState(''),
    [active, set] = useState(false),
    [busy, wait] = useState(false)
  const recorder = useRef<MediaRecorder | null>(null),
    alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      const r = recorder.current
      if (r) {
        r.onstop = null
        r.stream.getTracks().forEach((t) => t.stop())
      }
    }
  }, [])
  async function run() {
    const prev = recorder.current
    if (prev?.state === 'recording') {
      prev.stop()
      return
    }
    wait(true)
    let stream
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      if (!alive.current) {
        stream.getTracks().forEach((t) => t.stop())
        return
      }
      const r = new MediaRecorder(stream)
      recorder.current = r
      const chunks: Blob[] = []
      r.ondataavailable = (e) => chunks.push(e.data)
      r.onstop = async () => {
        r.stream.getTracks().forEach((t) => t.stop())
        set(false)
        wait(true)
        try {
          const data = new FormData()
          data.set(
            'clip',
            new Blob(chunks, { type: r.mimeType.split(';')[0] }),
            'count.' + r.mimeType.split(';')[0].split('/')[1],
          )
          const res = await fetch('/api/voice', { method: 'POST', body: data })
          if (!res.ok) throw Error()
          const { text } = await res.json()
          if (!alive.current) return
          const n = spokenNumber(text)
          show(
            'Heard “' +
              text +
              '”. ' +
              (n === null ? 'Enter the count manually.' : 'Check the count.'),
          )
          if (n !== null) apply(n)
        } catch {
          show('Could not hear a number. Type it instead.')
        } finally {
          wait(false)
        }
      }
      r.start()
      set(true)
      show('Say one number, then stop.')
      setTimeout(() => {
        if (r.state === 'recording') r.stop()
      }, 6500)
    } catch {
      stream?.getTracks().forEach((t) => t.stop())
      show('Microphone unavailable. Type the count.')
    } finally {
      wait(false)
    }
  }
  return (
    <div className="count-mic">
      <button
        className="outline"
        aria-label={(active ? 'Stop count ' : 'Speak count ') + label}
        onClick={run}
        disabled={busy}
      >
        {active ? <CircleStop size={16} /> : <Mic size={16} />}
        {active ? 'Stop' : busy ? '…' : 'Speak'}
      </button>
      <small role="status">{hint}</small>
    </div>
  )
}
