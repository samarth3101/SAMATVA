import type { ActingMode, WorkspaceDTO } from './types.ts'

export function deskModes(workspace: WorkspaceDTO): ActingMode[] {
  const caps = workspace.capabilities
  if (!caps?.length) return [workspace.kind === 'supplier' ? 'sell_wholesale' : 'sell_retail']
  return (['sell_retail', 'sell_wholesale', 'service_provider', 'procure'] as const)
    .filter(mode => caps.includes(mode))
}

export function businessDesk(w: WorkspaceDTO, preferred?: ActingMode) {
  const modes = deskModes(w)
  const mode = preferred && modes.includes(preferred) ? preferred : modes[0]
  const org = encodeURIComponent(w.organization_id)
  switch (mode) {
    case 'sell_wholesale': return `/supplier?org=${org}`
    case 'sell_retail': return `/merchant?org=${org}`
    case 'service_provider': return `/procurement?org=${org}&mode=service_provider#services`
    case 'procure': return `/procurement?org=${org}&mode=procure`
    default: return '/account'
  }
}
