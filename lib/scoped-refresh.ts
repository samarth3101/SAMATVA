// Realtime, manual reloads and mutation acknowledgements can coincide. Keep one
// read in flight and one trailing read, so a busy channel cannot starve the UI.
export function scopedRefresh<T>(read: (signal: AbortSignal) => Promise<T>, apply: (data: T) => void) {
  const lifetime = new AbortController()
  let pending: Promise<void> | undefined
  let dirty = false
  async function drain() {
    try {
      while (dirty && !lifetime.signal.aborted) {
        dirty = false
        try {
          const data = await read(lifetime.signal)
          if (!lifetime.signal.aborted) apply(data)
        } catch {
          // Keep the last known state and any drafts while disconnected.
        }
      }
    } finally {
      pending = undefined
    }
  }
  return {
    refresh() {
      if (lifetime.signal.aborted) return Promise.resolve()
      dirty = true
      return (pending ??= Promise.resolve().then(drain))
    },
    dispose() {
      lifetime.abort()
    },
  }
}
