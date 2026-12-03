// src/components/ui/Confetti.tsx
//
// One short CSS confetti burst for celebration moments (ui-theme.md
// "Motion"). Fixed, full-screen, pointer-events none, plays once and
// unmounts. Hidden entirely when the viewer prefers reduced motion.
'use client'

import { useEffect, useState } from 'react'
import { prefersReducedMotion } from '@/lib/motion'

const COLOURS = ['#F59E0B', '#B45309', '#059669', '#2563EB', '#DC2626', '#FBBF24']
const PIECES = 28
const DURATION_MS = 1800

export function Confetti() {
  const [show, setShow] = useState(true)
  useEffect(() => {
    if (prefersReducedMotion()) { setShow(false); return }
    const t = setTimeout(() => setShow(false), DURATION_MS + 400)
    return () => clearTimeout(t)
  }, [])
  if (!show) return null

  return (
    <div aria-hidden="true" className="confetti fixed inset-0 z-[61] pointer-events-none overflow-hidden">
      {Array.from({ length: PIECES }, (_, i) => {
        // Deterministic spread (no Math.random) so every burst looks the same.
        const left = (i * 37) % 100
        const drift = ((i * 53) % 41) - 20
        const delay = (i % 7) * 60
        const size = 6 + (i % 3) * 2
        return (
          <span
            key={i}
            className="confetti-piece"
            style={{
              left: `${left}%`,
              width: size,
              height: size * 0.45,
              background: COLOURS[i % COLOURS.length],
              animationDelay: `${delay}ms`,
              animationDuration: `${DURATION_MS - delay}ms`,
              ['--drift' as string]: `${drift}vw`,
              ['--spin' as string]: `${(i % 2 ? 1 : -1) * (360 + (i * 47) % 360)}deg`,
            }}
          />
        )
      })}
    </div>
  )
}
