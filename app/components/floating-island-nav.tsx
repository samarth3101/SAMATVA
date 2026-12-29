'use client'

import { useAskSam, type HomeRequest } from './island-host'
import { useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { useModalFocus } from './use-modal-focus'
import Link, { useLinkStatus } from 'next/link'
import { Activity, Compass, Home, ScanLine } from 'lucide-react'
import { t, type UiLang } from '../../lib/i18n'
import { SamatvaBrandMark } from './design-primitives'
import { SamWelcome, startWelcome } from './sam-welcome'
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

// Link status is scoped to each Next.js link, including slow and superseded transitions.
function TabLabel({ index, label, onPending }: {
  index: number
  label: string
  onPending: Dispatch<SetStateAction<number | null>>
}) {
  const { pending } = useLinkStatus()
  useLayoutEffect(() => {
    if (!pending) return
    onPending(index)
    return () => onPending(current => current === index ? null : current)
  }, [pending, index, onPending])
  return <span>{label}</span>
}

function SamLabel({ label, language }: { label: string; language: UiLang }) {
  return (
    <span className="sam-ask-label" aria-hidden="true">
      {language === 'en-IN'
        ? Array.from(label, (letter, index) => (
            <span className="sam-ask-letter" key={index} style={{ animationDelay: `${index * 105}ms` }}>{letter}</span>
          ))
        : label}
    </span>
  )
}

// Measure the actual grid tracks, including the narrow mobile layouts. Animate
// from the current on-screen position even if another tab interrupts a glide.
function useIslandMotion(selected: number, language: UiLang) {
  const island = useRef<HTMLDivElement>(null)
  const previous = useRef<{ width: number; icons: number[] } | null>(null)
  useLayoutEffect(() => {
    const root = island.current
    const lens = root?.querySelector<HTMLElement>('.sam-lens')
    if (!root || !lens) return
    const tabs = Array.from(root.querySelectorAll<HTMLElement>('.sam-tab'))
    const target = tabs[selected]
    const motion = matchMedia('(prefers-reduced-motion: reduce)')
    const sync = (animate: boolean) => {
      const bounds = root.getBoundingClientRect()
      if (!bounds.width) return
      const prior = previous.current
      const glide = animate && prior?.width === bounds.width && !motion.matches
      const from = lens.getBoundingClientRect()
      const to = target.getBoundingClientRect()
      const left = to.left - bounds.left
      const options = { duration: 310, easing: 'cubic-bezier(.22,.9,.28,1)' }
      lens.getAnimations().forEach(animation => animation.cancel())
      lens.style.transform = `translateX(${left}px)`
      lens.style.width = `${to.width}px`
      if (glide && Math.abs(from.left - to.left) > 0.1) {
        lens.animate([
          { transform: `translateX(${from.left - bounds.left}px)`, width: `${from.width}px` },
          { transform: lens.style.transform, width: lens.style.width },
        ], options)
      }
      const icons = tabs.map((tab, i) => {
        const icon = tab.querySelector('svg')
        if (!icon) return 0
        const transform = getComputedStyle(icon).transform
        const offset = transform === 'none' ? 0 : new DOMMatrix(transform).m41
        icon.getAnimations().forEach(animation => animation.cancel())
        const x = icon.getBoundingClientRect().left - bounds.left
        if (glide && prior) {
          const delta = prior.icons[i] + offset - x
          if (Math.abs(delta) > 0.1) {
            icon.animate([{ transform: `translateX(${delta}px)` }, { transform: 'translateX(0)' }], options)
          }
        }
        return x
      })
      previous.current = { width: bounds.width, icons }
    }
    sync(true)
    // Ignore the observer's initial delivery so it doesn't cancel the entrance motion.
    const resize = new ResizeObserver(() => {
      if (previous.current?.width !== root.getBoundingClientRect().width) sync(false)
    })
    const reset = () => sync(false)
    resize.observe(root)
    motion.addEventListener('change', reset)
    return () => {
      resize.disconnect()
      motion.removeEventListener('change', reset)
    }
  }, [selected, language])
  return island
}

// The island persists across routes. Only a committed screen change should
// move the page, never a pending click, a filter update or an Ask Sam toggle.
function useScreenMotion(active: NavSection, index: number) {
  const previous = useRef({ active, index })
  useLayoutEffect(() => {
    const from = previous.current
    previous.current = { active, index }
    if (from.active === active) return

    const page = document.querySelector<HTMLElement>('#sam-page-content main')
    const reduced = matchMedia('(prefers-reduced-motion: reduce)')
    if (!page || reduced.matches) return

    const direction = Math.sign(index - from.index)
    const offset = direction ? `${direction * 16}px 0` : '0 10px'
    const entrance = page.animate(
      [{ opacity: 0.3, translate: offset }, { opacity: 1, translate: '0 0' }],
      { id: 'sam-screen-enter', duration: 320, easing: 'cubic-bezier(.22,.8,.25,1)' },
    )
    const cancel = () => entrance.cancel()
    reduced.addEventListener('change', cancel)
    return () => {
      reduced.removeEventListener('change', cancel)
      cancel()
    }
  }, [active, index])
}

export function FloatingIslandNav({
  active,
  language = 'en-IN',
  activeWorkspaceId = null,
  actingMode = 'personal',
  userId,
}: {
  active: NavSection
  language?: UiLang
  activeWorkspaceId?: string | null
  actingMode?: string
  userId?: string
}) {
  const [pending, setPending] = useState<number | null>(null)
  const scope = JSON.stringify([active, userId, activeWorkspaceId, actingMode])
  const submit = useAskSam()
  const [welcome, setWelcome] = useState<{
    scope: string
    origin?: ReturnType<typeof startWelcome>
    request?: HomeRequest
  } | null>(null)
  useLayoutEffect(() => {
    if (!submit || active !== 'home' || welcome) return
    submit.current = request => {
      submit.current = null
      setWelcome({ scope, request })
      return true
    }
    return () => { submit.current = null }
  }, [submit, active, scope, welcome])
  const open = welcome?.scope === scope
  const close = () => setWelcome(null)
  useLayoutEffect(() => {
    if (!welcome) return
    if (!open) setWelcome(null)
    // The persistent island owns playback across the dialog's development remount.
    return () => welcome.origin?.audio.pause()
  }, [welcome, open])
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const modal = useModalFocus(open, triggerRef, welcome?.request?.opener)
  const current = active === 'explore' || active === 'market' ? 1
    : active === 'activity' || active === 'procurement' ? 3 : active === 'scan' ? 4 : 0
  const selected = open ? 2 : pending ?? current
  const island = useIslandMotion(selected, language)
  useScreenMotion(active, current)

  const tabs = [
    {href:'/home', label:t(language, 'nav_home'), icon:Home},
    {href:'/explore', label:t(language, 'nav_explore'), icon:Compass},
    {href:'', label:t(language, 'nav_ask'), icon:null},
    {href:'/activity', label:t(language, 'nav_activity'), icon:Activity},
    {href:'/scan', label:t(language, 'nav_scan'), icon:ScanLine},
  ]
  return (
    <div ref={modal} className="sam-island-layer"
      data-navigating={pending !== null && pending !== current ? 'true' : undefined}
      onKeyDown={event => {
        if (welcome?.request && event.key === 'Escape' && !event.nativeEvent.isComposing &&
            !event.defaultPrevented && !event.currentTarget.querySelector('dialog[open]')) close()
      }}
      role={open ? 'dialog' : undefined}
      aria-modal={open || undefined}
      aria-label={open ? t(language, 'nav_ask') : undefined}
    >
      <nav inert={open} className="sam-island-wrap" aria-label="Primary navigation">
        <div className="sam-island contour" ref={island} data-selected={selected}>
          <span className="sam-lens" aria-hidden="true" />
          {tabs.map(({href, label, icon: Icon}, index) => Icon ? (
            <Link key={href} href={href} onNavigate={close} className="sam-tab sam-island-item"
              data-selected={index === selected} aria-label={label} title={label}
              aria-current={href === '/' + active ? 'page' : undefined}>
              <Icon size={21} strokeWidth={1.7} aria-hidden="true" />
              <TabLabel index={index} label={label} onPending={setPending} />
            </Link>
          ) : (
            <button key="ask" ref={triggerRef} type="button" className="sam-tab sam-island-voice"
              data-selected={open} aria-label={label} title={label} aria-expanded={open}
              aria-haspopup="dialog" onClick={event => !open && setWelcome({ scope, origin: startWelcome(event.currentTarget, language, userId) })}>
              <SamatvaBrandMark variant="indigo" size={27} />
              <SamLabel language={language} label={label} />
            </button>
          ))}
        </div>
      </nav>

      {open && (
        <SamWelcome origin={welcome.origin} language={language} close={close}>
          <RequestComposer
            userId={userId}
            language={language}
            activeWorkspaceId={activeWorkspaceId}
            actingMode={actingMode}
            isPersonal={!activeWorkspaceId || actingMode === 'personal'}
            compact
            homeRequest={welcome.request}
            onClose={close}
          />
        </SamWelcome>
      )}
    </div>
  )
}
