'use client'

// Shared consent-based audio recorder hook used across Home, Ask (RequestComposer), and Market (BuyerDashboard).
// Single-session state machine enforcing:
// - Synchronous acquisition guard BEFORE the first await (prevents double-tap dual recorders)
// - Explicit pending permission state ('requesting') with user cancellation
// - Per-session stream, recorder, chunks, timer, abort controller, preview URL & generation token
// - Zero automatic upload on stop; explicit preview/replay/discard/Use recording consent
// - PCM WAV normalization strictly <= 12 s and <= 2 MiB
// - Immediate capture release before preview, and full cleanup on Stop, edit, language/workspace
//   change, route unmount, Ask close, rejection, recorder error, cancel, and auto-stop timeout
// - Stale callbacks release their own media and never clobber a newer session

import { useEffect, useRef, useState } from 'react'
import { MAX_AUDIO_BYTES, MAX_AUDIO_DURATION_SECONDS } from '../../lib/audio-guard'
import { normalizeBlobToPcmWav, RECORDER_AUTO_STOP_MS } from '../../lib/audio-recorder'
import { SessionAudioCache } from '../../lib/session-audio-cache'

export type SharedMicState =
  | 'idle'
  | 'requesting'
  | 'listening'
  | 'processing'
  | 'recorded'
  | 'uploading'
  | 'denied'
  | 'unsupported'
  | 'disabled'
  | 'error'

type RecordingSession = {
  gen: number
  scopeKey: string
  inputVersion: number
  cancelled: boolean
  stopping: boolean
  stream: MediaStream | null
  recorder: MediaRecorder | null
  chunks: Blob[]
  timer: ReturnType<typeof setInterval> | null
  uploadAbort: AbortController | null
  previewUrl: string | null
  previewBlob: Blob | null
  durationSeconds: number
}

function stopStreamTracks(s: MediaStream | null) {
  if (!s) return
  for (const track of s.getTracks()) {
    try {
      if (track.readyState !== 'ended') track.stop()
    } catch {
      // ignore track stop failures
    }
  }
}

export function useConsentAudioRecorder({
  scopeKey,
  inputVersionRef,
  deniedMessage,
  unsupportedMessage,
  onTranscript,
  onBeforeStart,
  businessNote,
}: {
  scopeKey: string
  inputVersionRef: React.MutableRefObject<number>
  deniedMessage: string
  unsupportedMessage: string
  onTranscript: (text: string) => void
  onBeforeStart?: () => void
  businessNote?: { workspace:string; language:string; review:(raw:string,rawOnly:boolean)=>void }
}) {
  const [micState, setMicState] = useState<SharedMicState>('idle')
  const [micMessage, setMicMessage] = useState('')
  const [recordSeconds, setRecordSeconds] = useState(0)
  const [recordedUrl, setRecordedUrl] = useState<string | null>(null)
  const [recordedDuration, setRecordedDuration] = useState<number>(0)

  const mountedRef = useRef(true)
  const genRef = useRef(0)
  const pendingPermissionRef = useRef(false)
  const sessionRef = useRef<RecordingSession | null>(null)
  const scopeKeyRef = useRef(scopeKey)
  const prevScopeRef = useRef(scopeKey)
  const audioCacheRef = useRef<SessionAudioCache | null>(null)
  if (!audioCacheRef.current) audioCacheRef.current = new SessionAudioCache()

  scopeKeyRef.current = scopeKey

  function isCurrent(s: RecordingSession): boolean {
    return (
      mountedRef.current &&
      !s.cancelled &&
      sessionRef.current === s &&
      genRef.current === s.gen &&
      scopeKeyRef.current === s.scopeKey &&
      inputVersionRef.current === s.inputVersion
    )
  }

  function releaseCaptureOnly(s: RecordingSession) {
    if (s.timer) {
      clearInterval(s.timer)
      s.timer = null
    }
    const rec = s.recorder
    s.recorder = null
    if (rec) {
      rec.ondataavailable = null
      rec.onstop = null
      rec.onerror = null
      if (rec.state !== 'inactive') {
        try {
          rec.stop()
        } catch {
          // ignore teardown errors
        }
      }
    }
    const st = s.stream
    s.stream = null
    stopStreamTracks(st)
  }

  function destroySession(s: RecordingSession | null) {
    if (!s) return
    s.cancelled = true
    if (s.uploadAbort) {
      s.uploadAbort.abort()
      s.uploadAbort = null
    }
    releaseCaptureOnly(s)
    s.chunks = []
    if (s.previewUrl) {
      try {
        URL.revokeObjectURL(s.previewUrl)
      } catch {
        // ignore double revoke
      }
      s.previewUrl = null
    }
    s.previewBlob = null
    s.durationSeconds = 0
    if (sessionRef.current === s) {
      sessionRef.current = null
      pendingPermissionRef.current = false
    }
  }

  function cancelActive(reasonMessage = '') {
    genRef.current += 1
    pendingPermissionRef.current = false
    const active = sessionRef.current
    sessionRef.current = null
    destroySession(active)
    audioCacheRef.current?.revokeAll()
    if (!mountedRef.current) return
    setRecordedUrl(null)
    setRecordedDuration(0)
    setRecordSeconds(0)
    setMicState('idle')
    setMicMessage(reasonMessage)
  }

  // Cancel cleanly whenever scopeKey changes (language, workspace, acting mode).
  useEffect(() => {
    if (prevScopeRef.current !== scopeKey) {
      prevScopeRef.current = scopeKey
      const hadActive = Boolean(sessionRef.current || pendingPermissionRef.current)
      if (hadActive) {
        cancelActive('')
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopeKey])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      genRef.current += 1
      pendingPermissionRef.current = false
      const active = sessionRef.current
      sessionRef.current = null
      destroySession(active)
      audioCacheRef.current?.revokeAll()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function stopListeningSession(s: RecordingSession) {
    if (s.stopping || s.cancelled) return
    s.stopping = true
    if (s.timer) {
      clearInterval(s.timer)
      s.timer = null
    }
    const rec = s.recorder
    if (!rec || rec.state === 'inactive') {
      releaseCaptureOnly(s)
      if (isCurrent(s)) {
        destroySession(s)
        setMicState('idle')
        setMicMessage('No audio captured. Record again or type your request below.')
        setRecordSeconds(0)
      }
      return
    }
    // Trigger recorder.stop() so Chromium flushes the final dataavailable chunk, then onstop releases tracks BEFORE preview.
    try {
      rec.stop()
    } catch {
      releaseCaptureOnly(s)
      if (isCurrent(s)) {
        destroySession(s)
        setMicState('error')
        setMicMessage('Could not stop recording cleanly. Your request stays editable below.')
      }
    }
  }

  async function toggleRecord() {
    const existing = sessionRef.current

    // Pending permission -> second tap cancels cleanly without creating a second request!
    if (pendingPermissionRef.current || (existing && existing.recorder === null && !existing.previewBlob && !existing.uploadAbort)) {
      cancelActive('Recording cancelled.')
      return
    }

    // Active recording -> stop this exact session!
    if (existing && existing.recorder && existing.recorder.state !== 'inactive') {
      stopListeningSession(existing)
      return
    }

    // Already decoding or uploading -> ignore duplicate start tap!
    if (existing && (existing.stopping || existing.uploadAbort)) {
      return
    }

    // Prior preview present -> dispose cleanly before starting a fresh recording
    if (existing) {
      destroySession(existing)
      audioCacheRef.current?.revokeAll()
      setRecordedUrl(null)
      setRecordedDuration(0)
      setRecordSeconds(0)
    }

    onBeforeStart?.()

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setMicState('unsupported')
      setMicMessage(unsupportedMessage)
      return
    }

    // SYNCHRONOUS acquisition guard BEFORE the first await!
    const s: RecordingSession = {
      gen: ++genRef.current,
      scopeKey: scopeKeyRef.current,
      inputVersion: inputVersionRef.current,
      cancelled: false,
      stopping: false,
      stream: null,
      recorder: null,
      chunks: [],
      timer: null,
      uploadAbort: null,
      previewUrl: null,
      previewBlob: null,
      durationSeconds: 0,
    }
    sessionRef.current = s
    pendingPermissionRef.current = true
    setMicState('requesting')
    setMicMessage('Waiting for microphone permission… tap Cancel to stop.')
    setRecordSeconds(0)

    let acquiredStream: MediaStream | null = null
    try {
      acquiredStream = await navigator.mediaDevices.getUserMedia({ audio: true })
      if (sessionRef.current === s) {
        pendingPermissionRef.current = false
      }
      if (!isCurrent(s)) {
        stopStreamTracks(acquiredStream)
        return
      }
      s.stream = acquiredStream
      s.chunks = []

      const preferredMime = ['audio/wav', 'audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find((m) => {
        try {
          return typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(m)
        } catch {
          return false
        }
      })
      const recorder = preferredMime
        ? new MediaRecorder(acquiredStream, { mimeType: preferredMime })
        : new MediaRecorder(acquiredStream)
      s.recorder = recorder

      recorder.ondataavailable = (ev) => {
        if (!isCurrent(s)) {
          s.chunks = []
          return
        }
        if (ev.data && ev.data.size > 0) s.chunks.push(ev.data)
      }

      recorder.onerror = () => {
        releaseCaptureOnly(s)
        if (!isCurrent(s)) return
        destroySession(s)
        setMicState('error')
        setMicMessage('Recording error occurred. Your request stays editable below.')
        setRecordSeconds(0)
      }

      recorder.onstop = () => {
        const rawType = recorder.mimeType || preferredMime || 'audio/webm'
        const rawChunks = s.chunks
        s.chunks = []
        // Release ALL capture resources (timer, recorder, tracks) BEFORE building preview!
        releaseCaptureOnly(s)
        if (!isCurrent(s)) {
          return
        }
        const rawBlob = new Blob(rawChunks, { type: rawType })
        if (rawBlob.size === 0) {
          destroySession(s)
          setMicState('idle')
          setMicMessage('No audio captured. Record again or type your request below.')
          setRecordSeconds(0)
          return
        }
        s.stopping = true
        setMicState('processing')
        setMicMessage('Preparing recording preview…')
        void (async () => {
          const normalized = await normalizeBlobToPcmWav(rawBlob)
          if (!isCurrent(s)) return
          if (!normalized.ok) {
            destroySession(s)
            setMicState('error')
            setMicMessage(normalized.message)
            setRecordSeconds(0)
            return
          }
          if (normalized.blob.size > MAX_AUDIO_BYTES) {
            destroySession(s)
            setMicState('error')
            setMicMessage('Recording exceeded the 2 MiB pilot limit. Try a shorter clip or type below.')
            setRecordSeconds(0)
            return
          }
          const url = URL.createObjectURL(normalized.blob)
          s.stopping = false
          s.previewUrl = url
          s.previewBlob = normalized.blob
          s.durationSeconds = normalized.durationSeconds
          setRecordedUrl(url)
          setRecordedDuration(normalized.durationSeconds)
          setMicState('recorded')
          setMicMessage(
            `Preview ready (${normalized.durationSeconds.toFixed(1)} s WAV). Nothing has been uploaded — replay, discard, or choose “Use recording”.`,
          )
        })()
      }

      recorder.start()
      setMicState('listening')
      setMicMessage(`Recording (max ${MAX_AUDIO_DURATION_SECONDS} s)… tap Stop when finished.`)
      const startedAt = Date.now()
      s.timer = setInterval(() => {
        if (!isCurrent(s)) {
          releaseCaptureOnly(s)
          return
        }
        const elapsedMs = Date.now() - startedAt
        setRecordSeconds(Math.min(MAX_AUDIO_DURATION_SECONDS, Math.floor(elapsedMs / 1000)))
        if (elapsedMs >= RECORDER_AUTO_STOP_MS) {
          stopListeningSession(s)
        }
      }, 200)
    } catch (err) {
      stopStreamTracks(acquiredStream)
      if (sessionRef.current === s) {
        destroySession(s)
      }
      // Never let a stale rejected promise overwrite a newer session or reset UI!
      if (!mountedRef.current || genRef.current !== s.gen || scopeKeyRef.current !== s.scopeKey) {
        return
      }
      const name = (err as { name?: string })?.name ?? ''
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        setMicState('denied')
        setMicMessage(deniedMessage)
      } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        setMicState('unsupported')
        setMicMessage(unsupportedMessage)
      } else {
        setMicState('error')
        setMicMessage('Could not start microphone capture. Type your request below instead.')
      }
      setRecordSeconds(0)
    }
  }

  async function useRecording() {
    const s = sessionRef.current
    if (!s || !s.previewBlob || s.uploadAbort) return
    const ctrl = new AbortController()
    s.uploadAbort = ctrl

    const fd = new FormData()
    fd.set('clip', s.previewBlob, 'clip.wav')
    fd.set('durationSeconds', String(s.durationSeconds > 0 ? s.durationSeconds.toFixed(3) : Math.max(0.1, recordSeconds)))
    setMicState('uploading')
    setMicMessage('Checking recording…')
    try {
      if (businessNote) {
        fd.set('workspace', businessNote.workspace)
        fd.set('language', businessNote.language)
      }
      const res = await fetch(businessNote ? '/api/dictate' : '/api/buyer/assist', { method: 'POST', body: fd, signal: ctrl.signal })
      const data = await res.json().catch(() => ({}))
      if (!isCurrent(s)) return
      if (!res.ok) {
        const msg =
          typeof data.error === 'string' && data.error
            ? data.error
            : 'Live transcription is disabled (zero credits). Use “Try sample transcript” or type your request below.'
        destroySession(s)
        setRecordedUrl(null)
        setRecordedDuration(0)
        setRecordSeconds(0)
        setMicState(res.status === 503 ? 'disabled' : 'error')
        setMicMessage(msg)
        return
      }
      if (typeof data.text === 'string' && data.text.trim()) {
        const nextText = data.text.trim()
        destroySession(s)
        setRecordedUrl(null)
        setRecordedDuration(0)
        setRecordSeconds(0)
        setMicState('idle')
        setMicMessage('Transcript ready to edit above. Review before continuing.')
        businessNote?.review(data.transcript,data.rawOnly)
        onTranscript(nextText)
      } else {
        destroySession(s)
        setRecordedUrl(null)
        setRecordedDuration(0)
        setRecordSeconds(0)
        setMicState('error')
        setMicMessage('No speech text returned. Try again or type your request below.')
      }
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') return
      if (!isCurrent(s)) return
      destroySession(s)
      setRecordedUrl(null)
      setRecordedDuration(0)
      setRecordSeconds(0)
      setMicState('error')
      setMicMessage('Could not upload recording. Your request stays editable below.')
    }
  }

  function onInputEdited() {
    inputVersionRef.current += 1
    if (sessionRef.current || pendingPermissionRef.current) {
      cancelActive('')
    }
  }

  function abortInFlightUpload(clearCheckingMsg = true) {
    const s = sessionRef.current
    if (s && s.uploadAbort) {
      cancelActive(clearCheckingMsg ? '' : micMessage)
    }
  }

  function discardClip() {
    cancelActive('')
  }

  function cancelRecording() {
    cancelActive('Recording cancelled.')
  }

  function replayClip() {
    if (!recordedUrl) return
    audioCacheRef.current?.playUrl(recordedUrl, () => undefined, () => undefined)
  }

  function resetMic() {
    cancelActive('')
  }

  function clearRecordedClip() {
    cancelActive('')
  }

  return {
    micState,
    micMessage,
    recordSeconds,
    recordedUrl,
    recordedDuration,
    isRequesting: micState === 'requesting',
    isListening: micState === 'listening',
    isBusy: micState === 'processing' || micState === 'uploading',
    toggleRecord,
    cancelRecording,
    useRecording,
    discardClip,
    replayClip,
    onInputEdited,
    abortInFlightUpload,
    resetMic,
    setMicState,
    setMicMessage,
    clearRecordedClip,
  }
}
