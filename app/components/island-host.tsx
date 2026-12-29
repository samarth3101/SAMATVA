'use client'

import { createContext, useContext, useRef, useState, type RefObject, type Dispatch, type ReactNode, type SetStateAction } from 'react'

// The layout owns one island. A connected page supplies its current scope;
// public pages and signed-out sessions supply nothing.
export type HomeRequest = {
  text: string
  source: 'typed' | 'transcript' | 'reviewed_document'
  opener: HTMLInputElement
}

// One synchronous handoff per mounted layout. No URL, storage or global event bus.
type Submit = (request: HomeRequest) => boolean
const AskSam = createContext<RefObject<Submit | null> | null>(null)
export function useAskSam() {
  return useContext(AskSam)
}

const SetIsland = createContext<Dispatch<SetStateAction<ReactNode>> | null>(null)

export function IslandHost({ children }: { children: ReactNode }) {
  const submit = useRef<Submit | null>(null)
  const [island, setIsland] = useState<ReactNode>(null)
  return (
    <SetIsland.Provider value={setIsland}>
      <AskSam.Provider value={submit}>
        <div id="sam-page-content" style={{ display: 'contents' }}>{children}</div>
        {island}
      </AskSam.Provider>
    </SetIsland.Provider>
  )
}

export function useIslandHost() {
  const setIsland = useContext(SetIsland)
  if (!setIsland) throw new Error('Missing IslandHost')
  return setIsland
}
