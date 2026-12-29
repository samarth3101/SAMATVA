'use client'

import { useState, useRef } from 'react'

export function SarvamEnquiry({ text }: { text: string }) {
  const started = useRef(false)
  const [status, setStatus] = useState('')
  const [answer, setAnswer] = useState('')
  async function generate() {
    if (started.current) return
    started.current = true
    setStatus('Drafting your enquiry…')
    try {
      const res = await fetch('/api/sam-text', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, consent: true }), signal: AbortSignal.timeout(30000),
      })
      const data = await res.json()
      if (!res.ok) {
        setStatus(data.error || 'AI is unavailable. You can still use the catalogue.')
        return
      }
      setAnswer(data.answer)
      setStatus('')
    } catch {
      setStatus('AI is unavailable. You can still use the catalogue.')
    }
  }
  return (
    <section aria-label="Sarvam AI" style={{ display: 'grid', justifyItems: 'start', gap: 7, marginTop: 12, overflowWrap: 'anywhere' }}>
      {!answer && !status && <>
        <button type="button" className="p6-tool-btn" onClick={generate}>Draft enquiry with Sarvam AI</button>
        <small>Shares this message with Sarvam. Leave out private details. Up to 3 drafts per user.</small>
      </>}
      <div role="status" aria-live="polite">
        {status}
        {answer && <>
          <strong className="sam-speaker">Sarvam AI · Draft for review</strong>
          <p dir="auto" style={{ whiteSpace: 'pre-wrap' }}>{answer}</p>
          <small>Check the details before sharing. Nothing has been sent to a shop.</small>
        </>}
      </div>
    </section>
  )
}
