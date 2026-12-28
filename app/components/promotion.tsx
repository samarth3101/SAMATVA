'use client'
import { useEffect, useRef, useState } from 'react'
import { Clapperboard, X } from 'lucide-react'
import { captions, subtitle, type Language } from '../../lib/promotion'
import type { WorkspaceDTO } from '../../lib/types'

export function Promotion({ workspaces }: { workspaces: WorkspaceDTO[] }) {
  const [open, setOpen] = useState(false)
  const allowed = workspaces.filter((w) => ['owner', 'manager'].includes(w.role))
  return (
    <div>
      <button type="button" className="sam-quiet" onClick={() => setOpen(true)}>
        <Clapperboard size={17} />
        Create promotion
      </button>
      {open && <Editor businesses={allowed} close={() => setOpen(false)} />}
    </div>
  )
}
function Editor({ businesses, close }: { businesses: WorkspaceDTO[]; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const [org, setOrg] = useState(businesses[0]?.organization_id ?? '')
  const [target, setTarget] = useState<Language>('mr-IN')
  const [source, setSource] = useState<Language>('en-IN')
  const [edited, setEdited] = useState<string>()
  const [file, setFile] = useState<File>()
  const [available, setAvailable] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [duration, setDuration] = useState(0)
  const [job, setJob] = useState('')
  const [exported, setExported] = useState('')
  const [consent, setConsent] = useState(false)
  const [preview, setPreview] = useState('')
  const title = businesses.find((b) => b.organization_id === org)?.name
  const text = edited ?? [title, captions[target][1]].filter(Boolean).join('\n')
  const locked = busy || !!job
  const langs = Object.entries(captions).map(([id, [label]]) => (
    <option key={id} value={id}>
      {label}
    </option>
  ))
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    return () => el.close()
  }, [])
  useEffect(() => {
    if (!org) return
    const c = new AbortController()
    fetch('/api/assist', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'status', target: { kind: 'dubbing', workspace: org } }),
      signal: c.signal,
    })
      .then((r) => r.json())
      .then((d) => {
        if (d.available && !c.signal.aborted) setAvailable(org)
      })
      .catch(() => {})
    return () => c.abort()
  }, [org])
  useEffect(() => {
    if (!file) return
    const url = URL.createObjectURL(file)
    setPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [file])
  async function generate() {
    if (!org || !file || busy || !consent) return
    const form = new FormData()
    form.set('workspace', org)
    form.set('target', target)
    if (job) form.set('ticket', job)
    else {
      form.set('clip', file)
      form.set('source', source)
      form.set('consent', 'yes')
    }
    setBusy(true)
    setError('')
    try {
      const res = await fetch('/api/dub', { method: 'POST', body: form })
      if (!res.ok) throw Error()
      const data = await res.json()
      if (data.ticket) setJob(data.ticket)
      if (data.url) setExported(data.url)
      else if (job) setError('Export is still pending. Check again shortly.')
    } catch {
      setError('Couldn’t verify the video. You can still save the caption.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <dialog className="sam-photo" ref={ref} onCancel={close} aria-label="Create promotion">
      <div className="photo-row">
        <h2>Create promotion</h2>
        <button aria-label="Close promotion" onClick={close}>
          <X size={18} />
        </button>
      </div>
      <p>
        {org ? '' : 'Personal preview · '}Choose a caption template and edit it before sharing. Nothing is
        published.
      </p>
      {businesses.length > 0 && (
        <label>
          Business
          <select
            disabled={locked}
            value={org}
            onChange={(e) => {
              setOrg(e.target.value)
              setEdited(undefined)
              setConsent(false)
              setAvailable('')
            }}
          >
            {businesses.map((b) => (
              <option key={b.organization_id} value={b.organization_id}>
                {b.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        Your video · MP4, up to 6 seconds and 4 MB
        <input
          type="file"
          accept="video/mp4"
          disabled={locked}
          onChange={(e) => {
            const f = e.target.files?.[0]
            setDuration(0)
            setConsent(false)
            setError('')
            setFile(undefined)
            setPreview('')
            if (f && (f.size > 4000000 || f.type !== 'video/mp4')) setError('Choose an MP4 up to 4 MB.')
            else setFile(f)
          }}
        />
      </label>
      {preview && (
        <video
          key={preview}
          playsInline
          controls
          preload="metadata"
          src={preview}
          onLoadedMetadata={(e) => {
            const d = e.currentTarget.duration
            if (d > 0 && d <= 6) setDuration(d)
            else setError('Choose a clip up to 6 seconds.')
          }}
          onError={() => setError('Choose a playable MP4.')}
        />
      )}
      <label>
        Caption language
        <select
          disabled={locked}
          value={target}
          onChange={(e) => {
            setTarget(e.target.value as Language)
            setEdited(undefined)
            setConsent(false)
          }}
        >
          {langs}
        </select>
      </label>
      <label>
        Preview and edit
        <textarea maxLength={160} rows={3} dir="auto" value={text} onChange={(e) => setEdited(e.target.value)} />
      </label>
      {text.trim() && (!file || duration > 0) && (
        <a
          className="sam-quiet"
          href={'data:text/plain;charset=utf-8,' + encodeURIComponent(subtitle(text, duration || 6))}
          download={'promotion-' + target + '.srt'}
        >
          Download subtitles (.srt)
        </a>
      )}
      {org && available === org ? (
        <>
          <label>
            Spoken language
            <select
              disabled={locked}
              value={source}
              onChange={(e) => {
                setSource(e.target.value as Language)
                setConsent(false)
              }}
            >
              {langs}
            </select>
          </label>
          <p>
            Dubbing translates the spoken audio with a preset voice. Caption edits apply only to the subtitle file.
          </p>
          <label className="sam-consent">
            <input
              type="checkbox"
              disabled={locked}
              checked={consent}
              onChange={(e) => setConsent(e.target.checked)}
            />
            I have permission to send this single-speaker clip to Sarvam for dubbing.
          </label>
          {!exported ? (
            <button
              className="photo-action"
              disabled={busy || !duration || source === target || !consent}
              onClick={generate}
            >
              {busy ? 'Checking…' : job ? 'Check video' : 'Generate dub'}
            </button>
          ) : (
            <>
              <video controls playsInline src={exported} />
              <a href={exported} download rel="noreferrer" target="_blank">
                Open dubbed video to save
              </a>
            </>
          )}
          {job && !exported && <p role="status">Keep this window open to retrieve the video within one hour.</p>}
        </>
      ) : (
        <p>Local preview only. Your file stays on this device. Dubbing is off.</p>
      )}
      {error && <p role="alert">{error}</p>}
    </dialog>
  )
}
