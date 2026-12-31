import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { createServiceClient } from '@/lib/supabase'
import Link from 'next/link'
import type { Booking } from '@/types'
import { ScheduleGrid } from '@/components/schedule/ScheduleGrid'
import { DashboardBookingsTabs, type DashboardBookingRow } from '@/components/admin/DashboardBookingsTabs'
import { istToday, isCompletedMatch, getSyncedBookingIds } from '@/lib/matchCompletion'
import { getWeekendHolidays } from '@/lib/holidayCalendar'
import { HOLIDAY_WEEKEND_MAX_GAMES, countHolidayGames, holidayWeekendLabel, holidayWeekends, shiftDate } from '@/lib/holidayWeekends'

export const revalidate = 0  // Always fresh for admin

function toDashboardRow(b: any, applyFeeEligible?: boolean): DashboardBookingRow {
  return {
    id:                b.id,
    game_date:         b.game_date,
    slot_time:         b.slot_time,
    format:            b.format ?? null,
    status:            b.status,
    block_reason:      b.block_reason ?? null,
    captain_name:      b.tournament?.captains?.name ?? null,
    tournament_name:   b.tournament?.name ?? null,
    apply_fee_eligible: applyFeeEligible ?? false,
  }
}

export default async function AdminDashboard({
  searchParams,
}: {
  searchParams?: { view?: string; saved?: string; booked?: string; reserved?: string; blocked?: string }
}) {
  const session  = await getServerSession(authOptions)
  const view     = searchParams?.view === 'calendar' ? 'calendar' : 'list'
  const supabase = createServiceClient()
  const today    = istToday()

  const tournamentSelect = `
    id, game_date, slot_time, format, status, venue, opponent_name, block_reason, notes, created_at, updated_at, tournament_id,
    tournament:tournaments!bookings_tournament_id_fkey(
      id, name, captains!tournaments_captain_id_fkey(id, name)
    )
  `

  // Upcoming confirmed bookings + soft blocks
  const { data: bookingsRaw } = await supabase
    .from('bookings')
    .select(tournamentSelect)
    .neq('status', 'cancelled')
    .gte('game_date', today)
    .order('game_date')
    .order('slot_time')
    .limit(100) as { data: Booking[] | null }

  // Same rule as /fixtures: a game played today drops out of Upcoming once
  // it has ended, or as soon as its scorecard has synced — it then shows
  // under Past (see /api/admin/bookings/past).
  const todayIds = (bookingsRaw ?? []).filter(b => b.game_date === today).map(b => b.id)
  const syncedToday = await getSyncedBookingIds(supabase, todayIds)
  const bookings = (bookingsRaw ?? []).filter(b => !isCompletedMatch(b, today, syncedToday))

  // Past bookings are no longer fetched here — the "Past" tab
  // (DashboardBookingsTabs / AdminPastMatchesPanel) now paginates them
  // itself month-by-month via GET /api/admin/bookings/past, so a booking's
  // admin edit page (Post-Match panel: reset upload, sync stats, apply
  // fees) stays reachable from that tab no matter how far back its match
  // was played — the old `.limit(100)` fetch here silently capped both the
  // list and the "(100)" tab count once history grew past 100 bookings.

  // This weekend's games, or the coming weekend's on a weekday. Fetched on its
  // own so games already played this weekend still count. A holiday weekend
  // holds 2 games, reservations and the holiday itself included (R9).
  const day = new Date(`${today}T00:00:00Z`).getUTCDay()
  const sat = shiftDate(today, day === 0 ? -1 : 6 - day)
  const holidayWeekend = holidayWeekends(await getWeekendHolidays(supabase)).find(w => w.saturday === sat)
  const weekendDays = holidayWeekend?.days ?? [sat, shiftDate(sat, 1)]
  const { data: weekendRows } = await supabase
    .from('bookings')
    .select('game_date, status, reserved_until')
    .in('game_date', weekendDays)
    .neq('status', 'cancelled')
  const weekendCap = holidayWeekend ? HOLIDAY_WEEKEND_MAX_GAMES : 3
  const weekendCount = holidayWeekend
    ? countHolidayGames(holidayWeekend, weekendRows ?? [])
    : (weekendRows ?? []).filter(b => b.status === 'confirmed').length
  const weekendLeft = Math.max(0, weekendCap - weekendCount)
  const softBlocks = (bookings ?? []).filter(b => b.status === 'soft_block')

  return (
    <div>
      <div className="mb-6">
        <h1 className="font-cinzel text-xl font-bold text-amber-700 dark:text-gold">Matches</h1>
        <p className="font-rajdhani text-[#78716C] dark:text-zinc-500 text-sm mt-1">
          Welcome back, {session?.user?.name?.split(' ')[0]}. Here's your weekend at a glance.
        </p>
      </div>

      {/* Alert if weekend near capacity */}
      {weekendLeft <= 1 && (
        <div className="bg-red-50 dark:bg-red-950/50 border border-red-300 dark:border-red-900 border-l-4 border-l-crimson px-4 py-3 rounded mb-5 flex items-center gap-3 font-rajdhani text-sm text-red-700 dark:text-red-300">
          ⚠️ <span><strong>{holidayWeekend ? holidayWeekendLabel(holidayWeekend) : 'This weekend'}</strong> has {weekendCount} of {weekendCap} game slots filled.{weekendLeft === 0 ? ' Weekend is full.' : holidayWeekend ? ' A second game is a risk, as many players may be away.' : ' 1 slot remaining.'}</span>
        </div>
      )}

      {searchParams?.saved && (
        <div className="bg-emerald-50 dark:bg-emerald-950 border border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-400 font-rajdhani text-sm px-4 py-3 rounded mb-5 flex items-center gap-3">
          ✓ Booking saved successfully.
        </div>
      )}

      {/* Stat cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-8">
        {[
          { label: 'This Weekend',  value: `${weekendCount}/${weekendCap}`, sub: holidayWeekend ? 'Booked or reserved' : 'Games booked', alert: weekendLeft === 0 },
          { label: 'Upcoming',      value: (bookings ?? []).filter(b=>b.status==='confirmed').length, sub: 'Confirmed games', alert: false },
          { label: 'Soft Blocks',   value: softBlocks.length, sub: 'Active reservations',       alert: false },
          { label: 'Open Slots',    value: weekendLeft, sub: 'This weekend',         alert: false },
        ].map(card => (
          <div key={card.label} className={`bg-white dark:bg-ink-3 border rounded p-4 border-t-2 ${card.alert ? 'border-t-crimson border-[#D4C9B0] dark:border-ink-5' : 'border-t-gold-dim border-[#D4C9B0] dark:border-ink-5'}`}>
            <p className="font-rajdhani text-[10px] font-bold tracking-[2px] uppercase text-[#78716C] dark:text-zinc-600 mb-1">{card.label}</p>
            <p className={`font-cinzel text-3xl font-bold ${card.alert ? 'text-crimson' : 'text-amber-700 dark:text-gold'}`}>{card.value}</p>
            <p className="font-rajdhani text-xs text-[#78716C] dark:text-zinc-600 mt-1">{card.sub}</p>
          </div>
        ))}
      </div>

      <div className="flex items-center justify-between flex-wrap gap-2 mb-3">
        <div className="inline-flex rounded-full border border-[#D4C9B0] dark:border-ink-5 bg-parchment-2 dark:bg-ink-4 p-0.5">
          {([['list', '📋 List', '/admin'], ['calendar', '📅 Calendar', '/admin?view=calendar']] as const).map(([key, label, href]) => (
            <Link key={key} href={href} replace
              className={`font-rajdhani text-xs font-bold tracking-wide px-4 py-1.5 rounded-full transition-colors ${
                view === key ? 'bg-gold/20 text-amber-700 dark:text-gold border border-gold-dim' : 'text-[#78716C] dark:text-zinc-500 border border-transparent'}`}>
              {label}
            </Link>
          ))}
        </div>
        <div className="flex gap-2">
          <Link href="/admin/soft-blocks/new"
            className="font-rajdhani text-xs font-bold tracking-wide border border-gold-dim text-amber-700 dark:text-gold px-3 py-1.5 rounded hover:bg-gold/10 transition-colors">
            🔒 Soft Block
          </Link>
          <Link href="/admin/bookings/new"
            className="font-rajdhani text-xs font-bold tracking-wide bg-crimson hover:bg-crimson-dark text-white px-3 py-1.5 rounded transition-colors">
            ＋ New Booking
          </Link>
        </div>
      </div>

      {view === 'calendar' ? (
        <ScheduleGrid adminMode />
      ) : (
        <DashboardBookingsTabs
          upcoming={(bookings ?? []).map(b => toDashboardRow(b))}
        />
      )}
    </div>
  )
}
