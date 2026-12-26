'use client'

import { useEffect, useId, useRef, useState } from 'react'
import Link from 'next/link'
import { Clock, Compass, Home, MessageSquarePlus, ScanLine, X } from 'lucide-react'
import { t, type UiLang } from '../../lib/i18n'
import { RequestComposer } from './request-composer'

export type NavSection =
  | 'home'
  | 'explore'
  | 'market'
  | 'procurement'
  | 'activity'
  | 'scan'
  | 'merchant'
  | 'supplier'
  | 'account'
  | 'onboarding'

export function FloatingIslandNav({
  active,
  language = 'en-IN',
  activeWorkspaceId = null,
  actingMode = 'personal',
}: {
  active: NavSection
  language?: UiLang
  activeWorkspaceId?: string | null
  actingMode?: string
}) {
  const titleId = useId()
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement | null>(null)

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.body.dataset.modalOpen = open ? 'true' : 'false'
    }
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false)
        triggerRef.current?.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      if (typeof document !== 'undefined') document.body.dataset.modalOpen = 'false'
    }
  }, [open])

  const isHome = active === 'home'
  const isExplore = active === 'explore' || active === 'market'
  const isActivity = active === 'activity' || active === 'procurement'
  const isScan = active === 'scan'

  return (
    <>
      <nav
        className="sam-island-wrap"
        aria-label="Mobile navigation"
        aria-hidden={open || undefined}
      >
        <div className="sam-island">
          <Link href="/home" className="sam-island-item" aria-current={isHome ? 'page' : undefined}>
            <Home size={20} strokeWidth={1.9} />
            <span>{t(language, 'nav_home')}</span>
          </Link>

          <Link href="/explore" className="sam-island-item" aria-current={isExplore ? 'page' : undefined}>
            <Compass size={20} strokeWidth={1.9} />
            <span>{t(language, 'nav_explore')}</span>
          </Link>

          <button
            ref={triggerRef}
            type="button"
            className="sam-island-voice"
            aria-label={t(language, 'nav_ask')}
            onClick={() => setOpen(true)}
          >
            <MessageSquarePlus size={22} strokeWidth={2} />
          </button>

          <Link href="/activity" className="sam-island-item" aria-current={isActivity ? 'page' : undefined}>
            <Clock size={20} strokeWidth={1.9} />
            <span>{t(language, 'nav_activity')}</span>
          </Link>

          <Link href="/scan" className="sam-island-item" aria-current={isScan ? 'page' : undefined}>
            <ScanLine size={20} strokeWidth={1.9} />
            <span>{t(language, 'nav_scan')}</span>
          </Link>
        </div>
      </nav>

      {open && (
        <div
          className="sam-sheet-backdrop"
          role="presentation"
          onClick={() => {
            setOpen(false)
            triggerRef.current?.focus()
          }}
        >
          <section
            className="sam-sheet"
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            style={{ maxHeight: '88dvh', overflowY: 'auto' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sam-sheet-head">
              <div>
                <h2 id={titleId} style={{ margin: 0 }}>
                  {t(language, 'nav_ask')}
                </h2>
              </div>
              <button
                type="button"
                className="sam-icon-btn"
                aria-label="Close request sheet"
                onClick={() => {
                  setOpen(false)
                  triggerRef.current?.focus()
                }}
              >
                <X size={20} />
              </button>
            </div>

            <RequestComposer
              language={language}
              activeWorkspaceId={activeWorkspaceId}
              actingMode={actingMode}
              isPersonal={!activeWorkspaceId || actingMode === 'personal'}
              autoFocus
              compact
              onClose={() => setOpen(false)}
            />
          </section>
        </div>
      )}
    </>
  )
}
