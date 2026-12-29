'use client'

import { useLayoutEffect, useRef, type RefObject } from 'react'

// Skip the island while it slides offscreen. Its trigger gets focus back on close.
// Explicit wrapping also keeps Tab away from browser chrome at either end.
export function useModalFocus(open: boolean, trigger: RefObject<HTMLElement | null>, returnTo?: HTMLElement) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const modal = ref.current
    if (!open || !modal) return
    const opener = returnTo ?? trigger.current
    const priorOverflow = document.body.style.overflow
    const page = document.getElementById('sam-page-content')
    const wasInert = page?.inert ?? false
    if (page) page.inert = true
    document.body.style.overflow = 'hidden'
    const focusables = () => Array.from(modal.querySelectorAll<HTMLElement>(
      'a[href],button,input,select,textarea,summary,[tabindex]',
    )).filter(el => el.tabIndex >= 0 && !el.closest('[inert]') && !el.matches(':disabled, details:not([open]) > :not(summary) *') && el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden')
    // Avoid covering the welcome and controls with the touch keyboard on open.
    const initial = modal.querySelector<HTMLElement>(matchMedia('(pointer: coarse)').matches ? '[data-initial-focus]' : 'textarea') ?? focusables()[0]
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
  }, [open, trigger, returnTo])
  return ref
}
