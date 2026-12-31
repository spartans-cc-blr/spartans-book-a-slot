import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { canTakeOneDayCupGame, computeSlotStatus } from '@/lib/validation'
import { createServiceClient } from '@/lib/supabase'
import { getWeekendHolidays } from '@/lib/holidayCalendar'
import { HOLIDAY_WEEKEND_MAX_GAMES, countHolidayGames, holidayWeekendLabel, holidayWeekends } from '@/lib/holidayWeekends'
import { buildWhatsAppLink } from '@/lib/whatsapp'
import { addDays, format, parseISO, formatDistanceToNow } from 'date-fns'
import type { SlotTime, SlotStatus, WeekAvailability, DayAvailability, SlotInfo } from '@/types'
import { isInformalFormat } from '@/types'

// Holidays are read through supabase-js; never serve them from Next's fetch cache.
export const dynamic = 'force-dynamic'

const SLOT_TIMES: SlotTime[] = ['07:30', '10:30', '12:30', '14:30']

const SLOT_LABELS: Record<SlotTime, string> = {
  '07:30': 'T20 / T30',
  '10:30': 'T20 only',
  '12:30': 'T20 / T30',
  '14:30': 'T20 only',
}

function formatExpiryLabel(reserved_until: string): string {
  const expiry = new Date(reserved_until)
  const now = new Date()
  const diffMs = expiry.getTime() - now.getTime()
  if (diffMs <= 0) return 'Expiring soon'
  // Show day + time e.g. "Sat 9:00pm"
  return `Expires ${format(expiry, 'EEE h:mma')}`
}

export async function GET(req: NextRequest) {
  const { searchParams } = req.nextUrl
  // ?admin=1 adds booking ids and full booking details to booked/reserved
  // slots so the admin calendar can link straight to Edit. Re-derived from
  // the session on every call — the flag alone grants nothing, and a
  // non-admin asking for it just gets the normal public payload.
  const adminView = searchParams.get('admin') === '1' &&
    !!((await getServerSession(authOptions))?.user as any)?.isAdmin
  const fromParam = searchParams.get('from')
  // If ?weeks is passed use it; otherwise auto-extend to cover last booked game's month
  let weeksParam = parseInt(searchParams.get('weeks') ?? '0')

  let from: Date
  if (fromParam) {
    from = parseISO(fromParam)
  } else {
    from = new Date()
    const day = from.getDay()
    if (day === 0) {
      from = addDays(from, -1)
    } else if (day === 6) {
      // today is Saturday — start from today
    } else {
      const daysUntilSat = 6 - day
      from = addDays(from, daysUntilSat)
    }
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!
  const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!

  // Deliberately no reserved_until filtering here — a soft_block is still an
  // active hold (still shown as reserved on /admin, still blocks R4 in
  // validateBooking()/getSuggestedOpenDates()) until expire-reservations
  // actually deletes the row. Filtering out "expired-but-not-yet-deleted"
  // holds here would let the public schedule show a slot as open hours
  // before the once-daily cron catches up, out of step with the rest of the
  // app. Matches this route's own documented contract in architecture.md
  // (`bookings` — confirmed + soft_block, non-cancelled).
  const response = await fetch(
    `${supabaseUrl}/rest/v1/bookings?status=neq.cancelled&order=game_date,slot_time&limit=1000&select=*,tournament:tournaments(name,is_one_day)`,
    {
      headers: {
        'apikey': supabaseKey,
        'Authorization': `Bearer ${supabaseKey}`,
        'Range-Unit': 'items',
        'Range': '0-999',
        'Prefer': 'count=none',
      },
      cache: 'no-store',
    }
  )
  const rawBookings = await response.json()
  const error = response.ok ? null : rawBookings

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  // T10/T25 are rare, informal, admin-only quick games — they're deliberately
  // never reflected on the public schedule (they aren't booked in advance the
  // way this grid assumes), so their slot reads as open here even though it's
  // actually occupied in the DB. See .claude/rules/architecture.md.
  const bookings = (rawBookings ?? []).filter((b: any) => !isInformalFormat(b.format))

  // Auto-compute weeks if not explicitly passed — extend to end of last booked month
  if (!searchParams.get('weeks')) {
    const lastBooking = [...(bookings ?? [])]
      .filter((b: any) => b.status === 'confirmed')
      .sort((a: any, b: any) => b.game_date.localeCompare(a.game_date))[0]
    if (lastBooking) {
      const lastDate  = parseISO(lastBooking.game_date)
      const monthEnd  = new Date(lastDate.getFullYear(), lastDate.getMonth() + 1, 0)
      const diffMs    = monthEnd.getTime() - from.getTime()
      const diffWeeks = Math.ceil(diffMs / (7 * 24 * 60 * 60 * 1000)) + 1
      weeksParam      = Math.max(diffWeeks, 4)
    } else {
      weeksParam = 15
    }
  }

  const longWeekends = new Map(
    holidayWeekends(await getWeekendHolidays(createServiceClient())).map(h => [h.saturday, h])
  )

  const weeks: WeekAvailability[] = []
  const now = new Date()

  for (let w = 0; w < weeksParam; w++) {
    const sat = addDays(from, w * 7)
    const sun = addDays(sat, 1)
    const satStr = format(sat, 'yyyy-MM-dd')
    const sunStr = format(sun, 'yyyy-MM-dd')

    const days: DayAvailability[] = [sat, sun].map((d, di) => {
      const dateStr = di === 0 ? satStr : sunStr
      const dayLabel = format(d, "EEEE d MMM")

      const slots: SlotInfo[] = SLOT_TIMES.map(time => {
        let status: SlotStatus = computeSlotStatus(dateStr, time, bookings ?? [])

        // An unbooked slot whose own start time has already passed can no
        // longer be enquired about — nobody can retroactively book it. Only
        // affects 'open'/'t20only' (a slot that was actually booked/reserved
        // still needs to render as such regardless of time).
        if (status === 'open' || status === 't20only') {
          const slotStart = new Date(`${dateStr}T${time}:00+05:30`)
          if (now >= slotStart) status = 'na'
        }

        const slotInfo: SlotInfo = { time, status }

        if (status === 'open' || status === 't20only') {
          slotInfo.waLink = buildWhatsAppLink({
            date:   dayLabel,
            time,
            format: SLOT_LABELS[time],
          })
        }

        if (adminView && status === 'clash' && canTakeOneDayCupGame(dateStr, time, bookings ?? [])) {
          slotInfo.one_day_cup = true
        }

        // Attach reservation details for soft_block (reserved) slots
        if (status === 'soft_block') {
          const booking = (bookings ?? []).find(
            (b: any) => b.game_date === dateStr && b.slot_time === time && b.status === 'soft_block'
          )
          if (booking) {
            if (adminView) {
              slotInfo.booking_id    = booking.id
              slotInfo.block_reason  = booking.block_reason ?? null
              slotInfo.opponent_name = booking.opponent_name ?? null
            }
            slotInfo.reserved_until  = booking.reserved_until ?? null
            slotInfo.organiser_name  = booking.organiser_name ?? null
            slotInfo.tournament_name = booking.tournament?.name ?? null
            }
        }

        if (status === 'booked') {
          const booking = (bookings ?? []).find(
            (b: any) => b.game_date === dateStr && b.slot_time === time && b.status === 'confirmed'
          )
          if (adminView && booking) {
            slotInfo.booking_id      = booking.id
            slotInfo.tournament_name = booking.tournament?.name ?? null
            slotInfo.opponent_name   = booking.opponent_name ?? null
            slotInfo.format          = booking.format ?? null
          }
          if (booking?.cricheroes_url) {
            slotInfo.cricheroes_url  = booking.cricheroes_url
            slotInfo.tournament_name = booking.tournament?.name ?? null
            slotInfo.opponent_name   = booking.opponent_name ?? null
            slotInfo.format          = booking.format ?? null
          }
        }

        return slotInfo
      })

      return { date: dateStr, label: dayLabel, slots }
    })

    const weekendGameCount = (bookings ?? []).filter(
      (b: any) => (b.game_date === satStr || b.game_date === sunStr) && b.status === 'confirmed'
    ).length

    // A holiday weekend is full at 2 games (R9), counting the holiday itself.
    const longWeekend = longWeekends.get(satStr)
    const holidayGames = longWeekend ? countHolidayGames(longWeekend, bookings ?? []) : 0
    const holidayFull = holidayGames >= HOLIDAY_WEEKEND_MAX_GAMES

    const satFmt = format(sat, 'd')
    const sunFmt = format(sun, 'd MMM yyyy')
    weeks.push({
      weekStart:   satStr,
      label:       `Weekend of ${satFmt}–${sunFmt}`,
      days,
      weekendFull: weekendGameCount >= 3 || holidayFull,
      gamesBooked: longWeekend ? holidayGames : weekendGameCount,
      gameCap:     longWeekend ? HOLIDAY_WEEKEND_MAX_GAMES : 3,
      ...(adminView && longWeekend ? { holidayLabel: holidayWeekendLabel(longWeekend) } : {}),
    })
  }

  return NextResponse.json(
    { weeks },
    { headers: { 'Cache-Control': 'no-store' } }
  )
}
