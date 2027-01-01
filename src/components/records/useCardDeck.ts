'use client'
// What both year-in-review decks share: the scroll-snap deck and the confetti.
// See .claude/rules/features/year-in-review.md.

import { useCallback, useEffect, useRef, useState } from 'react'
import { createConfetti } from '@/lib/confetti'
import { prefersReducedMotion } from '@/lib/motion'

// One burst, played at about 60 steps a second. Returns a stop function.
export function throwConfetti(canvas: HTMLCanvasElement): () => void {
  const ctx = canvas.getContext('2d')
  if (!ctx || prefersReducedMotion()) return () => {}
  const dpr = Math.min(2, window.devicePixelRatio || 1)
  const w = canvas.clientWidth, h = canvas.clientHeight
  canvas.width = w * dpr
  canvas.height = h * dpr
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  const confetti = createConfetti(w, h)
  let last = 0, raf = 0
  const frame = (t: number) => {
    if (t - last >= 15) {   // the cap matters on 120Hz screens
      last = t
      confetti.step()
      ctx.clearRect(0, 0, w, h)
      confetti.draw(ctx)
    }
    if (!confetti.done()) raf = requestAnimationFrame(frame)
    else ctx.clearRect(0, 0, w, h)
  }
  raf = requestAnimationFrame(frame)
  return () => { cancelAnimationFrame(raf); ctx.clearRect(0, 0, w, h) }
}

/** Slides 0..last in a native horizontal scroller. `cur` follows the scroll position. */
export function useCardDeck(last: number) {
  const [cur, setCur] = useState(0)
  const deck = useRef<HTMLDivElement>(null)

  const go = useCallback((i: number) => {
    const to = Math.max(0, Math.min(last, i))
    const el = deck.current
    if (!el) return
    const smooth = Math.abs(to * el.clientWidth - el.scrollLeft) < el.clientWidth * 1.5 && !prefersReducedMotion()
    el.scrollTo({ left: to * el.clientWidth, behavior: smooth ? 'smooth' : 'auto' })
  }, [last])

  // Swipes, buttons and keys all just scroll; the visible slide sets the state.
  useEffect(() => {
    const el = deck.current
    if (!el) return
    const slides = Array.from(el.children)
    const io = new IntersectionObserver(entries => {
      for (const e of entries) if (e.isIntersecting) { setCur(slides.indexOf(e.target)) }
    }, { root: el, threshold: 0.61 })
    slides.forEach(x => io.observe(x))
    return () => io.disconnect()
  }, [])

  // Off-screen slides leave the tab order and the accessibility tree.
  useEffect(() => {
    Array.from(deck.current?.children ?? []).forEach((x, i) => { (x as HTMLElement).inert = i !== cur })
  }, [cur])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return
      e.preventDefault()
      go(cur + (e.key === 'ArrowRight' ? 1 : -1))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [cur, go])

  return { deck, cur, go }
}
