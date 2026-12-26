'use client'

// Phase 7B — Session-only client audio object URL cache & safe playback teardown.
// Ensures:
//   - Replaying unchanged audio in the same session spends zero provider requests.
//   - Edits, discards, sign-out, workspace switch, or unmount immediately cancel playback
//     and revoke object URLs so stale prices/terms can never play back.

export type AudioCacheEntry = {
  summaryKey: string
  objectUrl: string
  origin: 'browser_voice' | 'server_audio'
  createdAt: number
}

export class SessionAudioCache {
  private entries = new Map<string, AudioCacheEntry>()
  private activeAudio: HTMLAudioElement | null = null

  get(summaryKey: string): AudioCacheEntry | null {
    return this.entries.get(summaryKey) ?? null
  }

  put(summaryKey: string, blob: Blob, origin: 'browser_voice' | 'server_audio'): AudioCacheEntry {
    const existing = this.entries.get(summaryKey)
    if (existing) return existing
    const objectUrl = URL.createObjectURL(blob)
    const entry: AudioCacheEntry = { summaryKey, objectUrl, origin, createdAt: Date.now() }
    this.entries.set(summaryKey, entry)
    return entry
  }

  cancelPlayback(): void {
    if (this.activeAudio) {
      try {
        this.activeAudio.pause()
        this.activeAudio.currentTime = 0
      } catch {
        // ignore audio teardown edge cases
      }
      this.activeAudio = null
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel()
    }
  }

  playUrl(objectUrl: string, onEnd: () => void, onError: () => void): void {
    this.cancelPlayback()
    const el = new Audio(objectUrl)
    this.activeAudio = el
    el.onended = () => {
      if (this.activeAudio === el) this.activeAudio = null
      onEnd()
    }
    el.onerror = () => {
      if (this.activeAudio === el) this.activeAudio = null
      onError()
    }
    void el.play().catch(() => {
      if (this.activeAudio === el) this.activeAudio = null
      onError()
    })
  }

  revokeAll(): void {
    this.cancelPlayback()
    for (const entry of this.entries.values()) {
      try {
        URL.revokeObjectURL(entry.objectUrl)
      } catch {
        // ignore double revoke
      }
    }
    this.entries.clear()
  }

  get size(): number {
    return this.entries.size
  }
}
