'use client'

import { useLayoutEffect, useRef, type RefObject } from 'react'

// The island and sheet share one focus scope, so tabs stay interactive while Ask is open.
// Explicit wrapping also keeps Tab away from browser chrome at either end.
export function useModalFocus(open: boolean, trigger: RefObject<HTMLButtonElement | null>) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const modal = ref.current
    if (!open || !modal) return
    const opener = trigger.current
    const priorOverflow = document.body.style.overflow
    const page = document.getElementById('sam-page-content')
    const wasInert = page?.inert ?? false
    if (page) page.inert = true
    document.body.style.overflow = 'hidden'
    const focusables = () => Array.from(modal.querySelectorAll<HTMLElement>(
      'a[href],button,input,select,textarea,[tabindex]',
    )).filter(el => el.tabIndex >= 0 && !el.matches(':disabled') && el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden')
    const initial = modal.querySelector<HTMLElement>('textarea') ?? focusables()[0]
    initial?.focus({ preventScroll: true })
    const wrap = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return
      const elements = focusables()
      const edge = event.shiftKey ? elements[0] : elements.at(-1)
      if (document.activeElement === edge || document.activeElement === modal) {
        event.preventDefault()
        const target = event.shiftKey ? elements.at(-1) : elements[0]
        target?.focus()
      }
    }
    modal.addEventListener('keydown', wrap)
    return () => {
      modal.removeEventListener('keydown', wrap)
      document.body.style.overflow = priorOverflow
      if (page) page.inert = wasInert
      requestAnimationFrame(() => {
        if (opener?.isConnected && !document.querySelector('[aria-modal=true]') &&
            (document.activeElement === document.body || modal.contains(document.activeElement))) {
          opener.focus({ preventScroll: true })
        }
      })
    }
  }, [open, trigger])
  return ref
}
