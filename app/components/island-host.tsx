'use client'

import { createContext, useContext, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react'

// The layout owns one island. A connected page supplies its current scope;
// public pages and signed-out sessions supply nothing.
const SetIsland = createContext<Dispatch<SetStateAction<ReactNode>> | null>(null)

export function IslandHost({ children }: { children: ReactNode }) {
  const [island, setIsland] = useState<ReactNode>(null)
  return (
    <SetIsland.Provider value={setIsland}>
      <div id="sam-page-content" style={{ display: 'contents' }}>{children}</div>
      {island}
    </SetIsland.Provider>
  )
}

export function useIslandHost() {
  const setIsland = useContext(SetIsland)
  if (!setIsland) throw new Error('Missing IslandHost')
  return setIsland
}
