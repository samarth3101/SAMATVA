'use client'
import { SamAudio } from './sam-welcome'
import { useContext, useEffect, useRef, useState } from 'react'
import { Mic, X } from 'lucide-react'
import { useConsentAudioRecorder } from './use-consent-audio-recorder'
import {
  applyQuotePriceBasis,
  parseSupplierQuoteDraftText,
  type SupplierQuoteDraftPreview,
} from '../../lib/request-draft'
import { formatRupees, type UiLang } from '../../lib/i18n'

type Config = { org_id: string; workspace_id: string; app_id: string }
async function capability(
  kind: string,
  workspace: string | null,
  signal: AbortSignal,
): Promise<{ available: boolean; agent?: Config }> {
  const res = await fetch('/api/assist', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'status', target: { kind, workspace } }),
    signal,
  })
  if (!res.ok) throw Error()
  return res.json()
}

type NoteProps = {
  workspace: string
  value?: string
  disabled?: boolean
  onApply?: (s: string) => void
  onQuote?: (q: SupplierQuoteDraftPreview) => void
}
export function DictateNote(props: NoteProps) {
  const [open, setOpen] = useState(false)
  return (
    <div className="sam-note">
      <button type="button" className="sam-quiet" disabled={props.disabled} onClick={() => setOpen(true)}>
        <Mic size={16} />
        {props.onQuote ? 'Dictate quote' : 'Dictate note'}
      </button>
      {open && <NoteEditor key={props.workspace} {...props} close={() => setOpen(false)} />}
    </div>
  )
}
function NoteEditor({
  workspace,
  value = '',
  disabled,
  onApply,
  onQuote,
  close,
}: NoteProps & { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const original = useRef(value)
  const [text, setText] = useState(value)
  const [raw, setRaw] = useState('')
  const [source, setSource] = useState('')
  const [lang, setLang] = useState('en-IN')
  const [available, setAvailable] = useState(false)
  const version = useRef(0)
  const recorder = useConsentAudioRecorder({
    inputVersionRef: version,
    scopeKey: workspace + lang,
    deniedMessage: 'Microphone access denied. Type below.',
    unsupportedMessage: 'Recording unavailable. Type below.',
    onTranscript: setText,
    businessNote: {
      workspace,
      language: lang,
      review: (s, fallback) => {
        setRaw(s)
        setSource(fallback ? 'Original transcript · check carefully' : 'Dictate · review against original')
      },
    },
  })
  useEffect(() => {
    const node = dialog.current!
    node.showModal()
    const c = new AbortController()
    capability('dictate', workspace, c.signal)
      .then((d) => setAvailable(d.available))
      .catch(() => {})
    return () => {
      c.abort()
      node.close()
    }
  }, [workspace])
  const quote = onQuote ? parseSupplierQuoteDraftText(text) : null
  const sample = onQuote
    ? 'Two packs of six at ₹30 each, ₹50 delivery'
    : 'Please confirm the missing items before dispatch.'
  const stale = disabled || value !== original.current
  const busy = recorder.isListening || recorder.isRequesting || recorder.isBusy
  function change(next: string) {
    recorder.onInputEdited()
    version.current++
    setText(next)
  }
  const bases: ('per_pack' | 'per_unit')[] =
    quote?.priceBasis === 'ambiguous' ? ['per_unit', 'per_pack'] : quote ? [quote.priceBasis] : []
  return (
    <dialog className="sam-photo" ref={dialog} onCancel={close} aria-label="Business dictation">
      <div className="photo-row">
        <h2>{onQuote ? 'Quote details' : 'Business note'}</h2>
        <button type="button" aria-label="Close dictation" onClick={close}>
          <X size={19} />
        </button>
      </div>
      {available ? (
        <>
          <p>Record up to 12 seconds. Review the clip before sharing it with Sarvam.</p>
          <div className="photo-row">
            <select
              aria-label="Recording language"
              value={lang}
              disabled={busy || !!recorder.recordedUrl}
              onChange={(e) => setLang(e.target.value)}
            >
              <option value="en-IN">English</option>
              <option value="hi-IN">हिंदी</option>
              <option value="mr-IN">मराठी</option>
            </select>
            {!recorder.recordedUrl && (
              <button type="button" disabled={recorder.isBusy} onClick={() => recorder.toggleRecord()}>
                {recorder.isListening ? 'Stop' : recorder.isRequesting ? 'Cancel' : 'Record'}
              </button>
            )}
          </div>
          {recorder.recordedUrl && (
            <>
              <audio controls src={recorder.recordedUrl} />
              <div className="photo-row">
                <button type="button" onClick={recorder.discardClip}>
                  Discard
                </button>
                <button type="button" disabled={busy} onClick={recorder.useRecording}>
                  Send clip to Dictate
                </button>
              </div>
            </>
          )}
          <p role="status">{recorder.micMessage}</p>
        </>
      ) : (
        <>
          <p>Live dictation is off. Type or try a sample.</p>
          {!text && (
            <button
              type="button"
              onClick={() => {
                change(sample)
                setSource('Sample transcript')
              }}
            >
              Try sample transcript
            </button>
          )}
        </>
      )}
      {source && <p role="status">{source}</p>}
      {raw && <p dir="auto">Original · {raw}</p>}
      <label>
        {onQuote ? 'Quote wording' : 'Note'}
        <textarea
          rows={3}
          dir="auto"
          maxLength={240}
          disabled={busy}
          value={text}
          onChange={(e) => change(e.target.value)}
        />
      </label>
      {stale && <p role="alert">The original changed. Close and reopen to review.</p>}
      {onQuote ? (
        <>
          <p>
            {quote
              ? 'Check the price basis and total. Arrival and expiry stay manual.'
              : 'Include packs, units per pack, rate and delivery. For example, “2 packs of 6 at ₹30 per unit, ₹50 delivery”.'}
          </p>
          {quote &&
            bases.map((basis) => {
              const q = applyQuotePriceBasis(quote, basis)
              return (
                <button
                  type="button"
                  className="photo-action"
                  key={basis}
                  disabled={busy || stale || !!q.rateDivisionRemainderPaise}
                  onClick={() => {
                    onQuote(q)
                    close()
                  }}
                >
                  Use per {basis === 'per_pack' ? 'pack' : 'unit'} · {formatRupees(q.deliveredTotalPaise)}
                </button>
              )
            })}
        </>
      ) : (
        <button
          className="photo-action"
          type="button"
          disabled={busy || stale || !text.trim() || text.length > 240}
          onClick={() => {
            onApply?.(text.trim())
            close()
          }}
        >
          Use note
        </button>
      )}
    </dialog>
  )
}

type Session = { stop: () => Promise<void> }
export function Conversation({
  children,
  record,
  language,
  apply,
  hasText,
  recording,
  clearMicStatus,
  disabled,
}: {
  children: React.ReactNode
  record: () => void
  language: UiLang
  apply: (s: string) => void
  hasText: boolean
  recording: boolean
  clearMicStatus: () => void
  disabled: boolean
}) {
  const [open, setOpen] = useState(false)
  const [config, setConfig] = useState<Config | null>(null)
  const [state, setState] = useState('idle')
  const [turns, setTurns] = useState<{ user: boolean; text: string }[]>([])
  const [draft, setDraft] = useState('')
  const session = useRef<Session | null>(null)
  const ticket = useRef(0)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const playback = useContext(SamAudio)
  const setAgentMode = playback?.setAgentMode
  useEffect(() => {
    if (!setAgentMode) return
    if (recording) {
      setAgentMode('listening')
      return () => setAgentMode('idle')
    }
    if (!open) return
    setAgentMode(
      state === 'listening' || state === 'speaking' || state === 'thinking'
        ? state
        : state === 'connecting' || state === 'connected'
          ? 'thinking'
          : 'idle',
    )
    return () => setAgentMode('idle')
  }, [state, open, recording, setAgentMode])
  function release() {
    ticket.current++
    clearTimeout(timer.current)
    const s = session.current
    session.current = null
    if (s) void s.stop().catch(() => {})
  }
  useEffect(() => {
    const c = new AbortController()
    capability('conversation', null, c.signal)
      .then((d) => {
        if (!c.signal.aborted) setConfig(d.agent ?? null)
      })
      .catch(() => {})
    const end = () => {
      if (document.hidden && session.current) {
        release()
        setState('ended')
      }
    }
    document.addEventListener('visibilitychange', end)
    return () => {
      document.removeEventListener('visibilitychange', end)
      c.abort()
      release()
    }
  }, [])
  useEffect(() => {
    if ((recording || disabled || hasText) && open) reset()
  }, [disabled, hasText, recording, open])
  function reset() {
    release()
    setOpen(false)
    setState('idle')
    setTurns([])
    setDraft('')
  }
  async function start() {
    if (!config || session.current) return
    const current = ++ticket.current
    setState('connecting')
    try {
      const { BrowserAudioInterface, ConversationAgent, InteractionType } = await import(
        '@sarvam/voice-agents-sdk/browser'
      )
      if (current !== ticket.current) return
      const audio = new BrowserAudioInterface()
      const agent = new ConversationAgent({
        apiKey: 'samatva-session',
        baseUrl: location.origin + '/api/conversation/',
        audioInterface: audio,
        config: {
          ...config,
          interaction_type: InteractionType.CALL,
          user_identifier: crypto.randomUUID(),
          user_identifier_type: 'custom',
          input_sample_rate: 16000,
          output_sample_rate: 16000,
        },
        stateCallback: (next) => {
          if (current === ticket.current) {
            if (next === 'error') {
              release()
              setState('error')
            } else setState(next)
          }
        },
        endCallback: async () => {
          if (current === ticket.current) {
            release()
            setState('ended')
          }
        },
        transcriptCallback: async (msg) => {
          if (current !== ticket.current) return
          const user = msg.role === 'user'
          setTurns((prev) => [...prev, { user, text: msg.content }])
          if (user) {
            setDraft((prev) => [prev, msg.content].filter(Boolean).join(' '))
            setState('thinking')
          }
        },
      })
      session.current = {
        stop: async () => {
          try {
            await agent.stop()
          } finally {
            await audio.stop()
          }
        },
      }
      timer.current = setTimeout(() => {
        release()
        setState('ended')
      }, 54000)
      await agent.start()
      if (current !== ticket.current) {
        await agent.stop()
        await audio.stop()
      }
    } catch {
      if (current === ticket.current) {
        release()
        setState('error')
      }
    }
  }
  const active = !['idle', 'ended', 'error'].includes(state)
  // The regular microphone stays unchanged unless a live agent was explicitly assigned.
  if (!config || recording || hasText || disabled) return children
  const label = language === 'hi-IN' ? 'आवाज़' : language === 'mr-IN' ? 'आवाज' : 'Voice chat'
  return (
    <>
      <button
        className="p6-tool-btn"
        type="button"
        aria-label={label}
        title={label}
        aria-expanded={open}
        onClick={() => {
          if (open) reset()
          else {
            clearMicStatus()
            setOpen(true)
          }
        }}
      >
        <Mic size={16} aria-hidden />
      </button>
      {open && (
        <div className="sam-conversation" data-voice={state}>
          <div role="status" className="sam-conversation-text">
            {state === 'idle' && (
              <small>
                Share live audio with Sarvam for up to one minute. Review the transcript before sending.
              </small>
            )}
            {active && <small>{state}</small>}
            {state === 'error' && <small>Voice unavailable. You can still type.</small>}
            {turns.map((t, i) => (
              <p key={i} dir="auto">
                <b>{t.user ? 'You' : 'Sam'}</b> · {t.text}
              </p>
            ))}
          </div>
          <div className="sam-row">
            {state === 'idle' && (
              <>
                <button type="button" className="sam-quiet" onClick={() => { reset(); record() }}>
                  Record a note
                </button>
                <button type="button" className="sam-quiet" onClick={start}>
                  Start voice
                </button>
              </>
            )}
            {active && (
              <button
                type="button"
                className="sam-quiet"
                onClick={() => {
                  release()
                  setState('ended')
                }}
              >
                Stop
              </button>
            )}
            {draft.length > 650 && !active && (
              <small>Transcript too long. Copy the part you need into Ask Sam.</small>
            )}
            {draft && !active && (
              <button
                type="button"
                disabled={disabled || draft.length > 650}
                className="sam-quiet"
                onClick={() => {
                  apply(draft)
                  reset()
                }}
              >
                Use draft
              </button>
            )}
            <button type="button" className="sam-quiet" onClick={reset}>
              Close voice
            </button>
          </div>
        </div>
      )}
    </>
  )
}
