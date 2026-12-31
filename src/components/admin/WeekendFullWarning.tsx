'use client'

import { useEffect, useState } from 'react'

type Kind = 'reserve' | 'block' | 'knockout'

const MESSAGE: Record<Kind, string> = {
  reserve:  'You can still hold this slot, but confirming it as a game will need an R1 override.',
  block:    'You can still block this slot. If it is for a game, confirming it will need an R1 override.',
  knockout: 'A knockout hold follows the booking rules, so it will be refused while the weekend is full.',
}

// Saturday of the date's weekend, or null for a weekday. Worked out in UTC so
// the browser's time zone can't shift the day.
function saturdayOf(date: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null
  const d = new Date(`${date}T00:00:00Z`)
  if (isNaN(d.getTime())) return null
  const day = d.getUTCDay()
  if (day !== 0 && day !== 6) return null
  if (day === 0) d.setUTCDate(d.getUTCDate() - 1)
  return d.toISOString().slice(0, 10)
}

// Shown when holding a slot on a weekend that already has its 3 confirmed
// games: reservations and plain soft blocks skip R1, so nothing else says so.
// Advisory only. If the lookup fails, nothing is shown.
export function WeekendFullWarning({ date, kind }: { date: string; kind: Kind }) {
  const saturday = saturdayOf(date)
  const [full, setFull] = useState<{ saturday: string; games: number } | null>(null)

  useEffect(() => {
    if (!saturday) return
    let stale = false
    fetch(`/api/availability?from=${saturday}&weeks=1`)
      .then(r => (r.ok ? r.json() : null))
      .then(d => {
        const week = d?.weeks?.[0]
        if (!stale) setFull(week?.weekendFull ? { saturday, games: week.gamesBooked } : null)
      })
      .catch(() => { if (!stale) setFull(null) })
    return () => { stale = true }
  }, [saturday])

  if (!full || full.saturday !== saturday) return null
  return (
    <div role="status" className="bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 text-amber-700 dark:text-amber-300 font-rajdhani text-sm px-4 py-3 rounded">
      <p className="font-bold">⚠ This weekend already has {full.games} confirmed games</p>
      <p>{MESSAGE[kind]}</p>
    </div>
  )
}
