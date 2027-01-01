'use client'
// FixturesWeekend.tsx
// Exports FixturesWeekendGroup — renders all cards + availability rows for one weekend.
// Owns a single shared weekendResponses state so validation is live across all cards.

import { useState } from 'react'
import { FixturesCard, FixtureShareButton } from '@/components/fixtures/FixturesCard'
import { FixturesAvailability } from '@/components/fixtures/FixturesAvailability'
import { useTheme } from '@/components/ui/ThemeProvider'

type AvailKey = 'Y' | 'O' | 'E' | 'L'

// Light/Dark tokens for the "outstanding dues" banner rendered in place of
// FixturesAvailability — see FixturesCard.tsx's own note. DARK preserves the
// original always-dark values byte-for-byte; LIGHT reuses the same amber
// warning combo the "not registered" banner on /fixtures already uses.
const DUES_LIGHT = { bg: '#FEF3C7', border: '#F5D9A8', text: '#92400E' }
const DUES_DARK  = { bg: '#0A0A0A', border: '#27272A', text: '#92400e' }

interface SquadPlayer {
  id: string
  name: string
  is_match_captain: boolean
  is_vc: boolean
  is_wk: boolean
}

interface BookingEntry {
  id:              string
  game_date:       string
  slot_time:       string
  initialResponse: string | null
  matchStatus:     'upcoming' | 'in_progress'   // add this
  squad:           SquadPlayer[]
  cardData:        any
  hasDues:         boolean
  slotLocked:      boolean
  squadAnnounced:  boolean
  knockoutIneligible?: boolean
  singleGameDay?: boolean
}

interface Props {
  isPlayer:                boolean
  isCaptain:               boolean
  isGC?:                   boolean
  isAdmin?:                boolean
  bookings:                BookingEntry[]
  initialWeekendResponses: Record<string, string>
}

export function FixturesWeekendGroup({
  isPlayer,
  isCaptain,
  isGC,
  isAdmin,
  bookings,
  initialWeekendResponses,
}: Props) {
  const { resolvedTheme } = useTheme()
  const duesTokens = resolvedTheme === 'dark' ? DUES_DARK : DUES_LIGHT

  // Single shared responses map — all cards in this weekend read/write here
  const [weekendResponses, setWeekendResponses] = useState<Record<string, string>>(
    initialWeekendResponses
  )
  const [savingMap, setSavingMap] = useState<Record<string, boolean>>({})
  const [errorMap,  setErrorMap]  = useState<Record<string, string | null>>({})

  // Live Y-count per booking — drives the "Slot underfilled" flag (shown while under 12).
  // Seeded from the server-rendered value, then nudged optimistically whenever this
  // player's own response crosses in/out of Y, so the card doesn't need a full page
  // reload to reflect a just-saved change.
  const [yCountMap, setYCountMap] = useState<Record<string, number>>(() =>
    Object.fromEntries(bookings.map(b => [b.id, b.cardData?.yCount ?? 0]))
  )

  // weekendBookings = slim version used for validation context
  const weekendBookings = bookings.map(b => ({
    id:        b.id,
    game_date: b.game_date,
    slot_time: b.slot_time,
  }))

  // Nudges the live Y-count when this player's own response crosses in/out of Y
  function adjustYCount(bookingId: string, oldResponse: AvailKey | null, newResponse: AvailKey | null) {
    const wasY = oldResponse === 'Y'
    const isY  = newResponse === 'Y'
    if (wasY === isY) return
    setYCountMap(prev => ({
      ...prev,
      [bookingId]: Math.max(0, (prev[bookingId] ?? 0) + (isY ? 1 : -1)),
    }))
  }

  async function handleSelect(bookingId: string, code: AvailKey | null) {
    if (!isPlayer) return

    const current     = (weekendResponses[bookingId] ?? null) as AvailKey | null
    const newResponse = current === code ? null : code   // tap active = clear

    setErrorMap(prev  => ({ ...prev,  [bookingId]: null  }))
    setSavingMap(prev => ({ ...prev, [bookingId]: true }))

    try {
      if (newResponse === null) {
        const res = await fetch('/api/player-availability', {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ booking_id: bookingId }),
        })
        if (res.ok) {
          setWeekendResponses(prev => {
            const n = { ...prev }; delete n[bookingId]; return n
          })
          adjustYCount(bookingId, current, null)
        } else {
          const d = await res.json().catch(() => ({}))
          setErrorMap(prev => ({ ...prev, [bookingId]: d.error ?? `Save failed (${res.status})` }))
        }
      } else {
        const res = await fetch('/api/player-availability', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ booking_id: bookingId, response: newResponse }),
        })
        if (res.ok) {
          setWeekendResponses(prev => ({ ...prev, [bookingId]: newResponse }))
          adjustYCount(bookingId, current, newResponse)
          // Contextual moment to offer push: the player just did the thing notifications help with.
          window.dispatchEvent(new Event('hub:availability-saved'))
        } else {
          const d = await res.json().catch(() => ({}))
          setErrorMap(prev => ({ ...prev, [bookingId]: d.error ?? `Save failed (${res.status})` }))
        }
      }
    } catch {
      setErrorMap(prev => ({ ...prev, [bookingId]: 'Network error — check connection' }))
    } finally {
      setSavingMap(prev => ({ ...prev, [bookingId]: false }))
    }
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-x-4 items-start">
      {bookings.map((b, i) => (
        // Rise-in on load, lightly staggered within the weekend (ui-theme.md "Motion").
        <div key={b.id} className="mb-4 animate-rise-in" style={{ animationDelay: `${Math.min(i, 4) * 40}ms` }}>
          <FixturesCard attachedBelow booking={{ ...b.cardData, squad: b.squad, yCount: yCountMap[b.id] ?? b.cardData?.yCount ?? 0 }} />
                    {b.hasDues ? (
            <div style={{
              padding: '10px 16px',
             background: duesTokens.bg, border: `1px solid ${duesTokens.border}`,
              borderTop: 'none', borderRadius: '0 0 12px 12px',
              display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px',
            }}>
              <p style={{ fontSize: '11px', color: duesTokens.text, fontFamily: "'DM Sans', sans-serif" }}>
                ⚠ Outstanding dues — contact admin to update availability
              </p>
              <FixtureShareButton bookingId={b.id} />
            </div>
          ) : (
          <FixturesAvailability
            bookingId={b.id}
            slotDate={b.game_date}
            isPlayer={isPlayer}
            isCaptain={isCaptain}
            isGC={isGC}
            isAdmin={isAdmin}
            response={(weekendResponses[b.id] ?? null) as AvailKey | null}
            saving={savingMap[b.id] ?? false}
            error={errorMap[b.id]  ?? null}
            weekendResponses={weekendResponses}
            weekendBookings={weekendBookings}
            onSelect={handleSelect}
            hasDues={b.hasDues}
            slotLocked={b.slotLocked}
            squadAnnounced={b.squadAnnounced}
            knockoutIneligible={b.knockoutIneligible}
            singleGameDay={b.singleGameDay}
          />
)}
        </div>
      ))}
    </div>
  )
}
