export type Mode = 'idle' | 'speaking' | 'thinking' | 'listening'

export function SamDrop({ mode }: { mode: Mode }) {
  return <span className="sam-droplet" aria-hidden="true" data-mode={mode} />
}
