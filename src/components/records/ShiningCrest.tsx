'use client'
// The club crest with light running along its swords. Decorative: the pages
// around it already name the club. Its box is the crest; the sparkles on the
// sword tips spill a little outside it.

import { useEffect, useRef } from 'react'
import { CREST_LOOP_MS, CREST_SETTLED_MS, CREST_SRC, drawCrest } from '@/lib/crest'
import { prefersReducedMotion } from '@/lib/motion'
import s from './YearReviewDeck.module.css'

const PX = 750, CREST_PX = PX / 1.25   // matches the 125% in the stylesheet

let image: Promise<HTMLImageElement> | null = null
function loadCrest() {
  if (!image) {
    const img = new Image()
    img.src = CREST_SRC
    image = img.decode().then(() => img)
    image.catch(() => { image = null })
  }
  return image
}

/** Shines while `on`: a few times and then still, or for as long as it is on with `loop`. `startAt` skips the opening wait. */
export function ShiningCrest({ on, loop = false, startAt = 0 }: { on: boolean; loop?: boolean; startAt?: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    let raf = 0, off = false
    loadCrest().then(img => {
      const ctx = ref.current?.getContext('2d')
      if (off || !ctx) return
      const draw = (ms: number) => {
        ctx.clearRect(0, 0, PX, PX)
        drawCrest(ctx, img, PX / 2, PX / 2, CREST_PX, ms)
      }
      if (!on) return draw(0)
      if (prefersReducedMotion()) return draw(Infinity)
      let start = 0
      const step = (t: number) => {
        start ||= t
        const ms = t - start + startAt
        draw(loop ? ms % CREST_LOOP_MS : ms)
        if (loop || ms < CREST_SETTLED_MS) raf = requestAnimationFrame(step)
      }
      raf = requestAnimationFrame(step)
    }, () => {})
    return () => { off = true; cancelAnimationFrame(raf) }
  }, [on, loop, startAt])
  return <span className={s.logo} aria-hidden="true"><canvas ref={ref} width={PX} height={PX} /></span>
}
