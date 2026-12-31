// src/components/ui/Dialog.tsx
//
// Shared modal dialog. Styled to match the site's actual shipped theme
// (ink/gold dark tokens — see tailwind.config.ts), not the Warm Light
// palette described in ui-theme.md, which is approved but not yet rolled
// out across pages (see that doc's "Status" line). Once that migration
// happens this component's tokens should move with it.
'use client'

import { useEffect, useRef } from 'react'
import { usePresence, MOTION_MS } from '@/lib/motion'

interface DialogProps {
  open: boolean
  onClose: () => void
  title?: string
  children: React.ReactNode
  actions?: React.ReactNode
  closeOnOverlayClick?: boolean
  size?: 'md' | 'lg'
  // For dialogs the user opens themselves: move focus in, keep Tab inside,
  // and give focus back on close. Off by default because several dialogs
  // open on their own and must not take focus from whatever is being typed.
  manageFocus?: boolean
}

export function Dialog({ open, onClose, title, children, actions, closeOnOverlayClick = true, size = 'md', manageFocus = false }: DialogProps) {
  // Stays mounted briefly after close so the exit animation can play
  // (ui-theme.md "Motion").
  const { mounted, closing } = usePresence(open, MOTION_MS.fast)

  useEffect(() => {
    if (!open) return
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKeyDown)
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.body.style.overflow = prevOverflow
    }
  }, [open, onClose])

  const panelRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open || !mounted || !manageFocus) return
    const panel = panelRef.current
    if (!panel) return
    const opener = document.activeElement as HTMLElement | null
    panel.focus()
    function onTab(e: KeyboardEvent) {
      if (e.key !== 'Tab' || !panel) return
      const items = panel.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled])')
      if (items.length === 0) { e.preventDefault(); return }
      const first = items[0], last = items[items.length - 1]
      const active = document.activeElement
      const outside = !panel.contains(active)
      if (e.shiftKey && (outside || active === first || active === panel)) { e.preventDefault(); last.focus() }
      else if (!e.shiftKey && (outside || active === last)) { e.preventDefault(); first.focus() }
    }
    document.addEventListener('keydown', onTab)
    return () => {
      document.removeEventListener('keydown', onTab)
      opener?.focus({ preventScroll: true })
    }
  }, [open, mounted, manageFocus])

  if (!mounted) return null

  return (
    <div
      className={`fixed inset-0 z-[60] flex items-center justify-center px-4 py-8 ${closing ? 'pointer-events-none' : ''}`}
      onMouseDown={e => {
        if (closeOnOverlayClick && e.target === e.currentTarget) onClose()
      }}
    >
      <div className={`absolute inset-0 bg-black/60 backdrop-blur-sm ${closing ? 'animate-fade-out' : 'animate-fade-in'}`} />
      <div
        ref={panelRef}
        tabIndex={manageFocus ? -1 : undefined}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? 'dialog-title' : undefined}
        className={`relative bg-white dark:bg-ink-2 border border-gold-dim rounded-lg shadow-2xl w-full ${size === 'lg' ? 'max-w-2xl' : 'max-w-md'} max-h-[85vh] overflow-y-auto focus:outline-none ${closing ? 'animate-dialog-out' : 'animate-dialog-in'}`}
      >
        {title && (
          <div className="px-5 py-4 border-b border-[#D4C9B0] dark:border-ink-5 flex items-start justify-between gap-4">
            <h2 id="dialog-title" className="font-cinzel text-base font-semibold text-[#1C1917] dark:text-parchment">
              {title}
            </h2>
            <button
              onClick={onClose}
              aria-label="Close"
              className="text-[#78716C] dark:text-zinc-500 hover:text-[#1C1917] dark:hover:text-parchment transition-colors text-xl leading-none -mt-0.5"
            >
              ×
            </button>
          </div>
        )}
        <div className="px-5 py-5">{children}</div>
        {actions && (
          <div className="px-5 py-4 border-t border-[#D4C9B0] dark:border-ink-5 flex items-center justify-end gap-3">
            {actions}
          </div>
        )}
      </div>
    </div>
  )
}
