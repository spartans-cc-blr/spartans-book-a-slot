// app/fixtures/page.tsx

import { createServiceClient } from '@/lib/supabase'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { SiteNav } from '@/components/ui/SiteNav'
import { FixturesCard } from '@/components/fixtures/FixturesCard'
import { FixturesWeekendGroup } from '@/components/fixtures/FixturesWeekend'
import { PushSubscribePrompt } from '@/components/fixtures/PushSubscribePrompt'
import { FixturesDateFilterBar } from '@/components/fixtures/FixturesDateFilterBar'
import { MatchesSegmentedTabs } from '@/components/matches/MatchesSegmentedTabs'
import { getEligibleTournamentIdsForPlayer } from '@/lib/knockoutEligibility'
import { singleGameDates } from '@/lib/singleGameDay'
import { parseISO, format, subDays } from 'date-fns'
import type { Metadata } from 'next'
import { getSyncedBookingIds } from '@/lib/matchCompletion'
import { splitOrganiserContact } from '@/lib/organiserContact'
import { isBlockedByDues } from '@/lib/duesOverride'
import { getPendingFeesForPlayer } from '@/lib/pendingPlayerFees'
import { getAverageMatchFee } from '@/lib/finance'
import { recommendTopUp } from '@/lib/walletTopUp'

export const dynamic = 'force-dynamic'

// Add this helper after the imports
function getMatchEndTime(gameDate: string, slotTime: string, format: string): Date {
  const [hours, minutes] = slotTime.split(':').map(Number)
  const end = new Date(`${gameDate}T${slotTime}:00+05:30`)
  const durationHours = format === 'T30' ? 5.5 : 3.5
  end.setTime(end.getTime() + durationHours * 60 * 60 * 1000)
  return end
}

function getMatchStatus(gameDate: string, slotTime: string, format: string): 'upcoming' | 'in_progress' | 'ended' {
  const now = new Date()
  const [hours, minutes] = slotTime.split(':').map(Number)
  const start = new Date(`${gameDate}T${slotTime}:00+05:30`)
  const end = getMatchEndTime(gameDate, slotTime, format)
  
  if (now < start) return 'upcoming'
  if (now >= start && now < end) return 'in_progress'
  return 'ended'
}

export const metadata: Metadata = {
  title: 'Matches — Spartans Cricket Club',
}

// Groups bookings for OYE validation purposes:
// - Sat + Sun of the same weekend share a key → validation applies across them
// - Weekday games get an isolated key → no cross-game validation
function validationGroupKey(dateStr: string): string {
  const d   = parseISO(dateStr)
  const day = d.getDay() // 0 = Sun, 6 = Sat

  if (day === 6) return `weekend-${dateStr}`                                    // Saturday — anchor
  if (day === 0) return `weekend-${format(subDays(d, 1), 'yyyy-MM-dd')}`       // Sunday — map to Saturday
  return `weekday-${dateStr}`                                                   // Mon–Fri — isolated
}

export default async function FixturesPage() {
  const supabase = createServiceClient()
  const session  = await getServerSession(authOptions)
  const player   = session?.user as any
    // Fetch from yesterday so we can catch in-progress games that started today
  const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().split('T')[0]

  // `bookings`, `avail` (player's own responses), and `playerRow` (wallet/dues)
  // are all independent of each other — only the two below depend on the
  // signed-in player, and neither depends on `bookings` — so all three are
  // issued together instead of one-after-another.
  const [
    { data: bookings },
    { data: avail },
    { data: playerRow },
  ] = await Promise.all([
    supabase
      .from('bookings')
      .select(`
        id, game_date, slot_time, format, opponent_name, cricheroes_url, match_stage, match_time, availability_locked,
        match_fee_override, tournament_id, stage_type, organiser_name, organiser_phone,
        tournament:tournaments(name, ball_type, match_fee, cricheroes_points_table_url, organiser_name, organiser_contact, ground:grounds(name, maps_url, hospital_url)),
        ground:grounds(name, maps_url, hospital_url)
      `)
      .eq('status', 'confirmed')
      .gte('game_date', yesterday)
      .order('game_date', { ascending: true })
      .order('slot_time', { ascending: true }),

    player?.playerId
      ? supabase.from('availability').select('booking_id, response').eq('player_id', player.playerId)
      : Promise.resolve({ data: null as { booking_id: string; response: string }[] | null }),

    player?.playerId
      ? supabase.from('players').select('wallet_balance, dues_override, dues_override_at').eq('id', player.playerId).single()
      : Promise.resolve({ data: null as { wallet_balance: number; dues_override: boolean; dues_override_at: string | null } | null }),
  ])

  const existingResponses: Record<string, string> = player?.playerId
    ? Object.fromEntries((avail ?? []).map(r => [r.booking_id, r.response]))
    : {}

  const hasDues = player?.playerId ? isBlockedByDues(playerRow) : false
  const loggedInWalletBalance: number | null = player?.playerId ? (playerRow?.wallet_balance ?? null) : null

// Fetch announced squads for all active bookings
  const bookingIds = (bookings ?? []).map(b => b.id)

  // Both of these depend on `bookingIds` (so they wait on the query above),
  // but not on each other — issued together rather than sequentially.
  const [{ data: squadRows }, { data: yAvailRows }] = bookingIds.length
    ? await Promise.all([
        supabase
          .from('squad')
          .select('booking_id, status, is_captain, is_vc, is_wk, player:players(id, name, cricheroes_url, fee_exemptions(start_date, end_date))')
          .in('booking_id', bookingIds)
          .eq('status', 'announced'),
        // Y-response counts per booking — powers the "Slot underfilled" nudge on the upcoming weekend's cards
        supabase
          .from('availability')
          .select('booking_id')
          .in('booking_id', bookingIds)
          .eq('response', 'Y'),
      ])
    : [{ data: [] as any[] }, { data: [] as any[] }]

  const yCountMap: Record<string, number> = {}
  for (const row of yAvailRows ?? []) {
    yCountMap[row.booking_id] = (yCountMap[row.booking_id] ?? 0) + 1
  }

  const squadMap: Record<string, any[]> = {}

  for (const row of squadRows ?? []) {
    if (!squadMap[row.booking_id]) squadMap[row.booking_id] = []
    if (row.player) squadMap[row.booking_id].push({
      ...row.player,
      is_match_captain: row.is_captain,
      is_vc:            row.is_vc,
      is_wk:            row.is_wk,
    })
  }

  const isPlayer  = !!player?.playerId && player?.playerStatus !== 'expelled'
  const isCaptain = isPlayer && !!player?.isCaptain
  const isGC      = isPlayer && !!player?.isGC
  const isAdmin   = isPlayer && !!player?.isAdmin

  // Knockout-only availability eligibility — a knockout booking can only be
  // self-marked by a player who represented this tournament in a league
  // game (announced squad). Captains/GC/admins bypass, mirroring the freeze
  // bypass elsewhere on this page. Computed once, batched across every
  // knockout tournament appearing on this page — see
  // src/lib/knockoutEligibility.ts and features/knockout-day-protection.md §6.
  const bypassesKnockoutRestriction = isCaptain || isGC || isAdmin
  const knockoutTournamentIds = Array.from(
    new Set(
      (bookings ?? [])
        .filter((b: any) => b.stage_type === 'knockout' && b.tournament_id)
        .map((b: any) => b.tournament_id as string)
    )
  )
  const eligibleKnockoutTournamentIds =
    isPlayer && !bypassesKnockoutRestriction && knockoutTournamentIds.length > 0
      ? await getEligibleTournamentIdsForPlayer(supabase, knockoutTournamentIds, player?.playerId)
      : new Set<string>()

  // Helper — live exemption check (same logic as admin fee-apply route)
  function isCurrentlyExempt(exemptions: { start_date: string; end_date: string | null }[]): boolean {
    const today = new Date().toISOString().split('T')[0]
    return (exemptions ?? []).some(
      e => e.start_date <= today && (e.end_date === null || e.end_date >= today)
    )
  }

  // Filter out ended matches, tag in-progress ones
  // A game whose scorecard has already synced is over even if it finished
  // before the estimated end time — it shows on Past Matches instead
  // (shared rule: src/lib/matchCompletion.ts).
  const syncedRecent = await getSyncedBookingIds(supabase, (bookings ?? []).map(b => (b as any).id))
  const activeBookings = (bookings ?? []).filter(b => {
    if (syncedRecent.has((b as any).id)) return false
    const status = getMatchStatus((b as any).game_date, (b as any).slot_time, (b as any).format)
    return status !== 'ended'
  })

  const bookingsWithStatus = activeBookings.map(b => ({
    ...b,
    matchStatus: getMatchStatus((b as any).game_date, (b as any).slot_time, (b as any).format)
  }))

  // Per booking, compute fee_per_player and whether the logged-in player is exempt
  const feePerPlayerMap: Record<string, number | null> = {}
  const loggedInPlayerExemptMap: Record<string, boolean> = {}

  for (const booking of bookingsWithStatus) {
    const b = booking as any
    const baseFee: number | null = b.match_fee_override ?? b.tournament?.match_fee ?? null
    const squadRows = squadMap[b.id] ?? []

    // squadMap only contains rows already filtered to status = 'announced'
    if (baseFee && squadRows.length > 0) {
      const nonExemptCount = squadRows.filter(
        p => !isCurrentlyExempt((p as any).fee_exemptions ?? [])
      ).length
      feePerPlayerMap[b.id] = nonExemptCount > 0 ? Math.ceil(baseFee / nonExemptCount) : null
    } else {
      feePerPlayerMap[b.id] = null
    }

    if (isPlayer && player?.playerId) {
      const myRow = squadRows.find((p: any) => p.id === player.playerId)
      if (myRow) {
        loggedInPlayerExemptMap[b.id] = isCurrentlyExempt((myRow as any).fee_exemptions ?? [])
      }
    }
  }

  // Recommended top-up: one figure, on the nearest charged match. Only looked
  // up for a player with a selected match they pay for. See
  // features/fee-reminders.md §10.
  const chargedMatches = isPlayer && player?.playerId && loggedInWalletBalance !== null
    ? bookingsWithStatus
        .filter(b => b.id in loggedInPlayerExemptMap && !loggedInPlayerExemptMap[b.id] && feePerPlayerMap[b.id] !== null)
        .map(b => ({ bookingId: b.id as string, fee: feePerPlayerMap[b.id] as number }))
    : []
  let topUpRec: ReturnType<typeof recommendTopUp> = null
  if (chargedMatches.length > 0) {
    const [pending, oneMatchFee] = await Promise.all([
      getPendingFeesForPlayer(player.playerId),
      getAverageMatchFee(),
    ])
    topUpRec = recommendTopUp({ balance: loggedInWalletBalance!, matches: chargedMatches, pending, oneMatchFee })
  }

  // Counted from every confirmed booking, not just active ones, so a day's
  // second game doesn't lose its E once the first has finished.
  const oneGameDates = singleGameDates((bookings ?? []) as any[])

  // Group bookings by ISO weekend — preserving order
  const weekendOrder: string[] = []
  type BookingWithCard = {
    id:                      string
    game_date:               string
    slot_time:               string
    initialResponse:         string | null
    matchStatus:             'upcoming' | 'in_progress'
    squad:                   any[]
    cardData:                any
    hasDues:                 boolean
    slotLocked:              boolean
    squadAnnounced:          boolean
    knockoutIneligible:      boolean
    singleGameDay:           boolean
    feePerPlayer:            number | null
    isLoggedInPlayerInSquad: boolean
    isLoggedInPlayerExempt:  boolean
    loggedInWalletBalance:   number | null
  }
  const weekendMap: Record<string, BookingWithCard[]> = {}

  // The nearest upcoming Sat/Sun weekend group — the "Slot underfilled" nudge is scoped to it only,
  // never to a weekday game or a later weekend (bookingsWithStatus is already date-ascending)
  const upcomingWeekendKey = bookingsWithStatus
    .map(b => validationGroupKey((b as any).game_date))
    .find(k => k.startsWith('weekend-')) ?? null

    // Running balance for wallet projection — chains across matches chronologically
    // bookingsWithStatus is already sorted by game_date + slot_time ASC from the query
    let runningWalletBalance: number | null = loggedInWalletBalance

    for (const b of bookingsWithStatus) {
    const wk = validationGroupKey((b as any).game_date)
    if (!weekendMap[wk]) {
      weekendOrder.push(wk)
      weekendMap[wk] = []
    }

    const isInSquad = isPlayer && (squadMap[b.id] ?? []).some((p: any) => p.id === player?.playerId)
    const isExempt  = loggedInPlayerExemptMap[b.id] ?? false
    const fee       = feePerPlayerMap[b.id] ?? null
    const isKnockout = (b as any).stage_type === 'knockout'
    const knockoutIneligible =
      isPlayer &&
      isKnockout &&
      !bypassesKnockoutRestriction &&
      !eligibleKnockoutTournamentIds.has((b as any).tournament_id)

    // Organiser contact: only this match's captain/VC (announced squad) or GC/admin.
    // Raw organiser fields are stripped from the payload for everyone else.
    const isMatchCaptainOrVc = isPlayer && (squadMap[b.id] ?? []).some(
      (p: any) => p.id === player?.playerId && (p.is_match_captain || p.is_vc)
    )
    const { booking: safeBooking, organiserContact } = splitOrganiserContact(
      b as any,
      isMatchCaptainOrVc || isGC || isAdmin,
    )

    weekendMap[wk].push({
      id:                      b.id,
      game_date:               (b as any).game_date,
      slot_time:               (b as any).slot_time,
      initialResponse:         existingResponses[b.id] ?? null,
      matchStatus:             (b as any).matchStatus as 'upcoming' | 'in_progress',
      squad:                   squadMap[b.id] ?? [],
      cardData: {
        ...safeBooking,
        organiserContact,
        feePerPlayer:             feePerPlayerMap[b.id] ?? null,
        isLoggedInPlayerInSquad:  isInSquad,
        isLoggedInPlayerExempt:   isExempt,
        loggedInWalletBalance:    runningWalletBalance,
        walletTopUp:              topUpRec?.bookingId === b.id ? topUpRec!.topUp : null,
        yCount:                   yCountMap[b.id] ?? 0,
        isUpcomingWeekendSlot:    wk === upcomingWeekendKey,
      },
      hasDues:                 hasDues,
      slotLocked:              (b as any).availability_locked ?? false,
      squadAnnounced:          (squadMap[b.id] ?? []).length > 0,
      knockoutIneligible:      knockoutIneligible,
      singleGameDay:           oneGameDates.has((b as any).game_date),
      feePerPlayer:            feePerPlayerMap[b.id] ?? null,
      isLoggedInPlayerInSquad: isInSquad,
      isLoggedInPlayerExempt:  isExempt,
      loggedInWalletBalance:   runningWalletBalance,
    })
    // Deduct this match's fee from the running balance for subsequent cards
    if (isInSquad && !isExempt && fee !== null && runningWalletBalance !== null) {
      runningWalletBalance = runningWalletBalance - fee
    }
  }

  return (
    <div className="min-h-screen" style={{ background: 'var(--fx-shell-bg)' }}>
      <SiteNav activePage="fixtures" />
      {isPlayer && <PushSubscribePrompt />}

      <main>

      {/* Hero */}
      <div className="border-b px-5 md:px-8 lg:px-10 py-5 md:py-9 relative overflow-hidden"
        style={{ background: 'var(--fx-hero-bg)', borderColor: 'var(--fx-border)' }}>
        <div className="absolute -top-8 -right-8 w-48 h-48 rounded-full pointer-events-none"
          style={{ background: 'radial-gradient(circle, rgba(217,119,6,0.1) 0%, transparent 70%)' }} />
        <p className="text-xs font-rajdhani font-semibold tracking-[2px] uppercase mb-1.5 flex items-center gap-2" style={{ color: 'var(--fx-text-muted)' }}>
          <span className="w-4 h-px inline-block" style={{ background: 'var(--fx-accent)' }} />
          Spartans CC · Bengaluru
        </p>
        <h1 className="font-cinzel text-2xl md:text-3xl font-bold mb-1 tracking-wide" style={{ color: 'var(--fx-text)' }}>
          Matches
        </h1>
        <p className="text-sm md:text-base max-w-xl leading-relaxed font-rajdhani mb-3" style={{ color: 'var(--fx-text-2)' }}>
          Mark your availability below each card.
        </p>
        <MatchesSegmentedTabs active="upcoming" />
      </div>

      {/* Not registered */}
      {session && !player?.playerId && player?.playerStatus !== 'expelled' && (
        <div className="px-5 md:px-8 lg:px-10 py-3 border-b" style={{ background: 'var(--fx-badge-bg)', borderColor: 'var(--fx-badge-border)' }}>
          <p className="font-rajdhani text-sm" style={{ color: 'var(--fx-badge-text)' }}>
            You're signed in but not yet registered as a Spartans player.{' '}
            <a href="/join" className="underline" style={{ color: 'var(--fx-badge-text)' }}>Complete your registration →</a>
          </p>
        </div>
      )}

      {/* Expelled */}
      {player?.playerStatus === 'expelled' && (
        <div className="px-5 md:px-8 lg:px-10 py-3 border-b" style={{ background: 'var(--fx-danger-bg)', borderColor: 'var(--fx-danger-border)' }}>
          <p className="font-rajdhani text-sm" style={{ color: 'var(--fx-danger-text)' }}>
            Your account has been suspended. Contact the club admin for more information.
          </p>
        </div>
      )}

      {/* Legend */}
      {isPlayer && (
        <div className="px-5 md:px-8 lg:px-10 py-1.5 border-b flex gap-x-3 gap-y-0.5 flex-wrap" style={{ background: 'var(--fx-hero-bg)', borderColor: 'var(--fx-border)' }}>
          {[
            { code: 'Y', color: '#16a34a', label: 'Available' },
            { code: 'E', color: '#2563eb', label: 'Either game' },
            { code: 'O', color: '#d97706', label: 'One this weekend' },
            { code: 'L', color: '#9333ea', label: 'On leave' },
          ].map(item => (
            <div key={item.code} className="flex items-center gap-1.5">
              <span className="font-rajdhani text-xs font-bold" style={{ color: item.color }}>{item.code}</span>
              <span className="font-rajdhani text-xs" style={{ color: 'var(--fx-text-muted)' }}>{item.label}</span>
            </div>
          ))}
        </div>
      )}

      <div className="px-5 md:px-8 lg:px-10 py-6 max-w-5xl">
        {weekendOrder.length === 0 ? (
          <p className="font-rajdhani text-sm" style={{ color: 'var(--fx-text-muted)' }}>No upcoming fixtures confirmed yet. Check back soon.</p>
        ) : (
          <>
            <FixturesDateFilterBar
              groups={weekendOrder.map(wk => {
                const dates = Array.from(new Set(weekendMap[wk].map(b => b.game_date))).sort()
                return { key: dates[0], dates }
              })}
            />
            {weekendOrder.map((wk, idx) => (
              <div
                key={wk}
                data-dates={Array.from(new Set(weekendMap[wk].map(b => b.game_date))).sort().join(',')}
                className={idx > 0 ? 'mt-2 pt-6 border-t' : undefined}
                style={idx > 0 ? { borderColor: 'var(--fx-border)' } : undefined}
              >
                <FixturesWeekendGroup
                  isPlayer={isPlayer}
                  isCaptain={isCaptain}
                  isGC={isGC}
                  isAdmin={isAdmin}
                  bookings={weekendMap[wk]}
                  initialWeekendResponses={
                    Object.fromEntries(
                      weekendMap[wk]
                        .filter(b => b.initialResponse)
                        .map(b => [b.id, b.initialResponse!])
                    )
                  }
                />
              </div>
            ))}
          </>
        )}
      </div>

      </main>

      <footer className="border-t py-5 text-center font-rajdhani text-xs mt-8" style={{ borderColor: 'var(--fx-border)', color: 'var(--fx-text-faint)' }}>
        © 2026 <span style={{ color: 'var(--fx-accent-dim)' }}>Spartans Cricket Club</span> · Bengaluru · Est. 2014
      </footer>
    </div>
  )
}
