'use client'
// What both year-in-review decks share: the scroll-snap deck and the confetti.
// See .claude/rules/features/year-in-review.md.

import { useCallback, useEffect, useRef, useState } from 'react'
import { prefersReducedMotion } from '@/lib/motion'

const COLOURS = ['#fbbf24', '#ffffff', '#ef4444', '#60a5fa', '#34d399']

// One burst from both lower corners. Returns a stop function.
export function throwConfetti(canvas: HTMLCanvasElement): () => void {
  const ctx = canvas.getContext('2d')
  if (!ctx || prefersReducedMotion()) return () => {}
  const dpr = Math.min(2, window.devicePixelRatio || 1)
  const w = canvas.clientWidth, h = canvas.clientHeight
  canvas.width = w * dpr
  canvas.height = h * dpr
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  const bits = Array.from({ length: 130 }, (_, i) => ({
    x: i % 2 ? 0 : w, y: h * 0.75,
    vx: (i % 2 ? 1 : -1) * (2 + Math.random() * w / 75), vy: -(7 + Math.random() * h / 62),
    spin: Math.random() * 6, size: 6 + Math.random() * 7, colour: COLOURS[i % COLOURS.length],
  }))
  let frame = 0, last = 0, raf = 0
  const draw = (t: number) => {
    if (t - last >= 15) {   // cap near 60 steps a second on 120Hz screens
      last = t
      frame++
      ctx.clearRect(0, 0, w, h)
      for (const b of bits) {
        b.x += b.vx; b.y += b.vy; b.vy += 0.32; b.vx *= 0.985; b.spin += 0.14
        ctx.save()
        ctx.translate(b.x, b.y)
        ctx.rotate(b.spin)
        ctx.scale(1, Math.cos(b.spin * 2))
        ctx.fillStyle = b.colour
        ctx.fillRect(-b.size / 2, -b.size / 4, b.size, b.size / 2)
        ctx.restore()
      }
    }
    if (frame < 190) raf = requestAnimationFrame(draw)
    else ctx.clearRect(0, 0, w, h)
  }
  raf = requestAnimationFrame(draw)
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
