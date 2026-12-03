// src/components/ui/Expand.tsx
//
// Height animation for content that is mounted when a panel opens
// (ui-theme.md "Motion"). Animates grid-template-rows 0fr → 1fr once on mount.
// Clipping is applied only while the animation runs, so popovers or
// dropdowns inside the content are never cut off afterwards. Browsers that
// can't interpolate grid rows simply show the content at once.
'use client'

import { useState } from 'react'

export function Expand({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  const [animating, setAnimating] = useState(true)
  return (
    <div
      className={`grid ${animating ? 'animate-expand' : ''} ${className}`.trim()}
      onAnimationEnd={e => { if (e.target === e.currentTarget) setAnimating(false) }}
    >
      <div className={animating ? 'min-h-0 overflow-hidden' : 'min-w-0'}>{children}</div>
    </div>
  )
}
