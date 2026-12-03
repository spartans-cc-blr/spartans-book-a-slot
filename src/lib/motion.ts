// src/lib/motion.ts
//
// Client helpers for the motion system (ui-theme.md "Motion").
'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

/** Matches --motion-slow / --motion-base in globals.css. */
export const MOTION_MS = { fast: 120, base: 200, slow: 320 } as const

export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/**
 * Keeps an element mounted for `exitMs` after `open` turns false, so it can
 * play an exit animation. `closing` is true during that window. With reduced
 * motion the element unmounts immediately.
 */
export function usePresence(open: boolean, exitMs: number = MOTION_MS.slow) {
  const [mounted, setMounted] = useState(open)
  const [closing, setClosing] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null }
    if (open) {
      setMounted(true)
      setClosing(false)
      return
    }
    if (!mounted) return
    if (prefersReducedMotion()) {
      setMounted(false)
      setClosing(false)
      return
    }
    setClosing(true)
    timer.current = setTimeout(() => {
      setMounted(false)
      setClosing(false)
      timer.current = null
    }, exitMs)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, exitMs])

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])

  return { mounted, closing }
}

/** A short haptic tick on devices that support it (Android). No-op elsewhere. */
export function hapticTick(ms = 10) {
  try {
    if (prefersReducedMotion()) return
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') navigator.vibrate(ms)
  } catch { /* ignore */ }
}

/**
 * Positions a highlight behind (or under) the selected option of a switch so
 * it slides between options instead of jumping. The container must be
 * `position: relative`; the selected child is found by aria-pressed or
 * aria-selected. `ready` is false until the first measurement: render the
 * selected option's own background/border until then, so the switch reads
 * correctly before hydration and without JavaScript.
 */
export function useSlidingIndicator<T extends HTMLElement = HTMLDivElement>(activeKey: string) {
  // Callback ref (not useRef) so a container that mounts later — e.g. after
  // data loads — still gets measured.
  const [node, setNode] = useState<T | null>(null)
  const containerRef = useCallback((el: T | null) => setNode(el), [])
  const [box, setBox] = useState<{ left: number; width: number } | null>(null)
  const [animate, setAnimate] = useState(false)

  useEffect(() => {
    const el = node
    if (!el) return
    const measure = () => {
      const active = el.querySelector<HTMLElement>('[aria-pressed="true"],[aria-selected="true"]')
      if (!active) { setBox(null); return }
      setBox({ left: active.offsetLeft, width: active.offsetWidth })
    }
    measure()
    // Enable the transition only after the first placement, so the
    // highlight doesn't slide in from the left edge on load.
    const raf = requestAnimationFrame(() => setAnimate(true))
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null
    ro?.observe(el)
    return () => { cancelAnimationFrame(raf); ro?.disconnect() }
  }, [activeKey, node])

  const style: React.CSSProperties = box
    ? {
        width: box.width,
        transform: `translateX(${box.left}px)`,
        transitionProperty: animate ? 'transform, width' : 'none',
        transitionDuration: 'var(--motion-base)',
        transitionTimingFunction: 'var(--ease-standard)',
      }
    : { display: 'none' }

  return { containerRef, indicatorStyle: style, ready: box !== null }
}
