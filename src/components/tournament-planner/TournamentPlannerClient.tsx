'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { parseISO, differenceInDays, format } from 'date-fns'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { PlayerNameLink } from '@/lib/playerLink'
import { TournamentShareButton } from './TournamentShareButton'
import { ResultBadge } from '@/components/shared/ResultBadge'
import type { PlayerStatsTotals } from '@/types'

// ── Types ──────────────────────────────────────────────────────────
interface Booking {
  id: string
  game_date: string
  slot_time: string
  format: string | null
  cricheroes_url: string | null
  opponent_name: string | null
  // 'league' | 'knockout' | null (null = league). Knockouts never count toward
  // a tournament's league-game target.
  stage_type: string | null
  // Free-text round label ("Qualifier 1", "Semi Final"…) — display and final-detection only.
  match_stage: string | null
  // Resolved server-side from match_stats_cache — null until a scorecard is
  // synced for this match, even for a game that's already been played.
  match_result: string | null
  // Game is over: ended, or its scorecard has synced (server-computed,
  // src/lib/matchCompletion.ts). Use this, not a game_date comparison.
  played: boolean
  tournament: {
    id: string
    name: string
    organiser_name: string | null
    organiser_contact: string | null
    total_league_games: number | null
    cricheroes_points_table_url: string | null
    captain_id: string | null
    captains: { id: string; name: string; player_id: string | null } | null
    // Admin-declared format(s) — used only as the slot-target fallback for
    // a tournament with zero confirmed games yet (see resolveActiveFormats
    // in src/lib/slotTargets.ts and the local activeFormats calc below).
    intended_formats: string[] | null
    // Every game on one day: no pace/knockout prompts, and page.tsx fills
    // completed_at once that day has passed.
    is_one_day: boolean
    // Otherwise admin-set, never automatic — see assessPace() and features/tournament-planner.md §12.
    completed_at: string | null
    // Admin said "still in the running, waiting on the next stage" on this date.
    awaiting_next_stage_since: string | null
  } | null
}

// Shared alias for the tournament shape embedded in a booking — also used
// standalone for a tournament with zero confirmed bookings (see
// `emptyTournaments` below).
type TournamentInfo = NonNullable<Booking['tournament']>

interface Captain { id: string; name: string }

interface TournamentPlayer { id: string; name: string; cricheroes_url: string | null }

interface SquadCaptain { id: string; name: string; cricheroes_url: string | null }

interface ViewerRole {
  isCaptain: boolean
  isGC: boolean
  isAdmin: boolean
  captainId: string | null
}

interface Props {
  bookings: Booking[]
  announcedBookingIds: string[]
  captains: Captain[]
  today: string
  viewerRole: ViewerRole
  tournamentPlayersMap: Record<string, TournamentPlayer[]>
  // Keyed by real Hub player_id (reconciled — see src/lib/playerIdentityResolution.ts),
  // scoped purely to this tournament's own matches via getLeaderboard({ tournamentId }).
  // Never career-wide stats.
  tournamentStatsMap: Record<string, Record<string, PlayerStatsTotals>>
  bookingCaptainMap: Record<string, SquadCaptain>
  // Admin-only awareness — an existing Knockout-reason soft-block hold
  // linked to this tournament, if one exists. Read-only here; creation
  // happens on /admin/soft-blocks/new, not in this view.
  knockoutHoldsByTournament: Record<string, { game_date: string; slot_time: string }>
  // Active, non-practice tournaments with zero confirmed bookings. This page
  // is otherwise entirely booking-driven (see `tournamentMap` below) — a
  // brand-new tournament with nothing scheduled yet would never appear,
  // even though that's exactly when a coordinator most wants its share link
  // (organiser self-service) handy. Merged into `tournamentMap` as
  // zero-game entries so it still shows up under "By Tournament".
  emptyTournaments: TournamentInfo[]
}

// ── Slot definitions ───────────────────────────────────────────────
const ALL_SLOTS = [
   { day: 'Sat', time: '07:30', formats: 'T20 / T30', validFor: ['T20', 'T30'] },
   { day: 'Sat', time: '10:30', formats: 'T20 only',  validFor: ['T20']        },
   { day: 'Sat', time: '12:30', formats: 'T30 only',  validFor: ['T30']        },
   { day: 'Sat', time: '14:30', formats: 'T20 only',  validFor: ['T20']        },
   { day: 'Sun', time: '07:30', formats: 'T20 / T30', validFor: ['T20', 'T30'] },
   { day: 'Sun', time: '10:30', formats: 'T20 only',  validFor: ['T20']        },
   { day: 'Sun', time: '12:30', formats: 'T30 only',  validFor: ['T30']        },
   { day: 'Sun', time: '14:30', formats: 'T20 only',  validFor: ['T20']        },
 ] as const

type SlotKey = `${'Sat' | 'Sun'}-${'07:30' | '10:30' | '12:30' | '14:30'}`

function slotKey(game_date: string, slot_time: string): SlotKey {
  const d = parseISO(game_date)
  const day = d.getDay() === 6 ? 'Sat' : 'Sun'
  return `${day}-${slot_time}` as SlotKey
}

// Splits totalLeague games evenly across every slot valid for this
// tournament's format(s) — e.g. 10 games / 3 valid slots → 4/3/3. The
// remainder (games that don't divide evenly) goes to the earliest slots in
// display order (Sat 07:30 → Sun 14:30), which is an arbitrary but stable
// tie-break, not a scheduling preference.
function distributeSlotTargets(validKeys: SlotKey[], totalLeague: number): Record<SlotKey, number> {
  const n = validKeys.length
  const targets = {} as Record<SlotKey, number>
  if (n === 0) return targets
  const base      = Math.floor(totalLeague / n)
  const remainder = totalLeague % n
  validKeys.forEach((k, i) => {
    targets[k] = base + (i < remainder ? 1 : 0)
  })
  return targets
}

// Alternates a 0/1 row for consecutive positions closer together than
// thresholdPct — used to keep rotated labels from overlapping when their
// anchor points are nearly on top of each other. Rotation alone only
// narrows a label's own footprint; it doesn't stop two labels centred on
// nearly the same point from landing on top of each other.
function staggerRows(pcts: number[], thresholdPct: number): number[] {
  let lastPct = -100, row = 0
  return pcts.map(pct => {
    row = (pct - lastPct < thresholdPct) ? (row === 0 ? 1 : 0) : 0
    lastPct = pct
    return row
  })
}

// Same helper as CaptainsCornerGrid.tsx's ContextStatsTable — null stats render
// as a dash rather than a misleading zero. `decimals` is only set for
// columns whose value is a genuine rate/points figure (mvpPoints) — integer
// counts (matches/runs/wickets/dismissals) must stay bare, not "5.00".
function statCell(v: number | null | undefined, decimals = false): { text: string; dash: boolean } {
  return v == null ? { text: '—', dash: true } : { text: decimals ? v.toFixed(2) : String(v), dash: false }
}

// Same rolled-up figure as LeaderboardTable.tsx's fielding/MVP "Dismissals"
// column — catches, run outs, and stumpings are all fielding dismissals.
function dismissals(s: PlayerStatsTotals): number {
  return s.catches + s.runOuts + s.stumpings
}

// Player Stats board column config — single source of truth for both the
// sortable header row and each player row's cell order. Kept to the five
// headline numbers (no Avg/SR/Econ) so the table stays scannable at a
// glance — MVP is the default sort since it's the one figure meant to rank
// players against each other, the rest are supporting detail.
type StatsSortKey = 'name' | 'matches' | 'runs' | 'wickets' | 'dismissals' | 'mvpPoints'
const STAT_COLUMNS: { key: Exclude<StatsSortKey, 'name'>; label: string; value: (s: PlayerStatsTotals) => number | null; decimals?: boolean }[] = [
  { key: 'matches',    label: 'M',   value: s => s.matches },
  { key: 'runs',       label: 'R',   value: s => s.runs },
  { key: 'wickets',    label: 'Wk',  value: s => s.wickets },
  { key: 'dismissals', label: 'Dis', value: dismissals },
  { key: 'mvpPoints',  label: 'MVP', value: s => s.mvpPoints, decimals: true },
]

// Same abbreviation CaptainsCornerGrid.tsx's MatrixView uses for its mobile
// column headers ("First L.") — keeps the name column narrow enough that a
// right-aligned M/R/Wk/Dis/MVP row fits a portrait phone width without
// horizontal scroll.
function mobileMatrixName(name: string): string {
  const parts = name.trim().split(' ').filter(Boolean)
  if (parts.length === 1) return parts[0]
  return parts[0] + ' ' + parts[parts.length - 1][0] + '.'
}

function scrollToTournament(tournamentId: string) {
  document.getElementById(`tournament-block-${tournamentId}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

// ── Pace helpers ───────────────────────────────────────────────────
function avgGapWeeks(dates: string[]): number | null {
  if (dates.length < 2) return null
  const sorted = [...dates].sort()
  let totalDays = 0
  for (let i = 1; i < sorted.length; i++) {
    totalDays += differenceInDays(parseISO(sorted[i]), parseISO(sorted[i - 1]))
  }
  return Math.round(totalDays / 7 / (sorted.length - 1))
}

function paceSignal(
  weeks: number | null,
  unbooked: number,
  lastGameDate: string,
  today: string
): { label: string; bg: string; txt: string; waLabel: string } {
  if (weeks === null) return {
    label: 'Not enough data', bg: 'bg-stone-100 dark:bg-ink-4', txt: 'text-stone-600 dark:text-zinc-400', waLabel: '',
  }
  // Nearly done — no action needed regardless of gap
  if (unbooked <= 1) return {
    label: 'Good pace', bg: 'bg-emerald-50 dark:bg-emerald-950/40', txt: 'text-emerald-700 dark:text-emerald-400', waLabel: '',
  }
  // Too fast
  if (weeks <= 1) return {
    label: 'Ask to slow down',
    bg: 'bg-red-50 dark:bg-red-950/40', txt: 'text-red-700 dark:text-red-400',
    waLabel: `Hi! We've been playing every week for this tournament — could we space the remaining games out a bit more? Ideally 2 games a month works well for us.`,
  }
  // Nudge only if organiser has gone quiet (last game is past and >21 days ago, 2+ unbooked)
  const daysSinceLastGame = Math.round(
    differenceInDays(parseISO(today), parseISO(lastGameDate))
  )
  const hasGoneQuiet = lastGameDate < today && daysSinceLastGame > 21
  if (hasGoneQuiet && unbooked >= 2) return {
    label: 'Nudge to schedule',
    bg: 'bg-amber-50 dark:bg-amber-950/40', txt: 'text-amber-700 dark:text-amber-400',
    waLabel: `Hi! It's been a few weeks since our last game in this tournament. Could we get the next couple of fixtures on the calendar? We're targeting 2 games a month.`,
  }
  return {
    label: 'Good pace', bg: 'bg-emerald-50 dark:bg-emerald-950/40', txt: 'text-emerald-700 dark:text-emerald-400', waLabel: '',
  }
}

// One assessment per tournament, shared by the "Needs attention" panel, the
// captain cards, the block header pill and the By Tournament sort so they can
// never disagree. Nothing here ever completes a tournament — that is an
// explicit admin action (tournaments.completed_at), except a one-day cup,
// which closes once its day has passed and never needs attention. Knockouts are excluded
// from the league-game count, since their shape (qualifiers, quarters,
// semis, a direct final) varies per tournament.
//
// kind / rank (lower = more urgent). The first four are admin only:
//   knockout_won  0  last game was a knockout we won — ask about the next stage
//   knockout_lost 1  last game was a knockout we lost — is there still a path?
//   awaiting_next 2  admin answered "still in the running" — waiting on the next stage
//   dormant       3  nothing scheduled, quiet > DORMANT_DAYS
//   league_done   4  league games all played, nothing scheduled, no knockout yet
//   nudge         5  organiser has gone quiet (3–8 weeks)
//   slow          6  playing too fast
//   null          7  fine / completed
type AttentionKind = 'awaiting_next' | 'knockout_won' | 'knockout_lost' | 'dormant' | 'league_done' | 'nudge' | 'slow' | null
const FINE_RANK = 7
const DORMANT_DAYS = 56

function assessPace(tournament: TournamentInfo, games: Booking[], today: string, isAdmin: boolean) {
  const leagueGames  = games.filter(g => g.stage_type !== 'knockout')
  const totalLeague  = tournament.total_league_games ?? leagueGames.length
  const dates        = games.map(g => g.game_date).sort()
  const gap          = avgGapWeeks(dates)
  const unbooked     = Math.max(0, totalLeague - leagueGames.length)
  const lastGameDate = dates.length > 0 ? dates[dates.length - 1] : today
  const hasUpcoming  = games.some(g => !g.played)
  const nextGameDate = games.filter(g => !g.played).map(g => g.game_date).sort()[0] ?? null
  const daysQuiet    = lastGameDate < today ? differenceInDays(parseISO(today), parseISO(lastGameDate)) : 0
  const weeksQuiet   = Math.round(daysQuiet / 7)
  const leagueDone   = tournament.total_league_games != null
    && leagueGames.filter(g => g.played).length >= totalLeague
  const dormant      = dates.length > 0 && !hasUpcoming && daysQuiet > DORMANT_DAYS
  const pace         = paceSignal(gap, unbooked, lastGameDate, today)

  // Latest game, if it is a knockout we have already played, and how it went
  // (match_result comes from the synced scorecard; null until synced).
  const lastGame = [...games].sort((a, b) => a.game_date.localeCompare(b.game_date) || a.slot_time.localeCompare(b.slot_time)).pop()
  const koPlayed = !!lastGame && lastGame.stage_type === 'knockout' && lastGame.played
  const koResult = koPlayed ? (lastGame!.match_result ?? '').toLowerCase() : ''
  const koWon    = koResult.includes('won')
  const koLost   = koResult.includes('lost')
  const koStage  = (lastGame?.match_stage ?? '').trim() || 'knockout'
  // A final (not a semi/quarter-final) has no "next stage".
  const koIsFinal = /\bfinal\b/i.test(koStage) && !/semi|quarter/i.test(koStage)
  const koOpp    = lastGame?.opponent_name ? ` against ${lastGame.opponent_name}` : ''

  // The admin's "still in the running" answer only holds until a newer game is played.
  const awaiting = !!tournament.awaiting_next_stage_since && !!lastGame
    && lastGame.game_date <= tournament.awaiting_next_stage_since

  let kind: AttentionKind = null
  if (!tournament.completed_at && !tournament.is_one_day) {
    if (isAdmin && !hasUpcoming && awaiting) kind = 'awaiting_next'
    else if (isAdmin && !hasUpcoming && koPlayed && koWon) kind = 'knockout_won'
    else if (isAdmin && !hasUpcoming && koPlayed && koLost) kind = 'knockout_lost'
    else if (isAdmin && !hasUpcoming && leagueDone) kind = 'league_done'
    else if (isAdmin && dormant) kind = 'dormant'
    else if (!dormant) {
      kind = pace.label === 'Nudge to schedule' ? 'nudge' : pace.label === 'Ask to slow down' ? 'slow' : null
    }
  }
  const RANKS: Record<NonNullable<AttentionKind>, number> = { knockout_won: 0, knockout_lost: 1, awaiting_next: 2, dormant: 3, league_done: 4, nudge: 5, slow: 6 }
  const rank = kind ? RANKS[kind] : FINE_RANK

  const BLUE  = { bg: 'bg-blue-50 dark:bg-blue-950/40', txt: 'text-blue-700 dark:text-blue-400' }
  const STONE = { bg: 'bg-stone-100 dark:bg-ink-4', txt: 'text-stone-600 dark:text-zinc-400' }
  const pill = tournament.completed_at ? { label: 'Completed', bg: 'bg-emerald-50 dark:bg-emerald-950/40', txt: 'text-emerald-700 dark:text-emerald-400' }
    : tournament.is_one_day ? { label: 'One-day cup', ...BLUE }
    : kind === 'awaiting_next' ? { label: 'Awaiting next stage', ...BLUE }
    : kind === 'knockout_won' ? { label: 'Won knockout', bg: 'bg-emerald-50 dark:bg-emerald-950/40', txt: 'text-emerald-700 dark:text-emerald-400' }
    : kind === 'knockout_lost' ? { label: 'Lost knockout', bg: 'bg-rose-50 dark:bg-rose-950/40', txt: 'text-rose-700 dark:text-rose-400' }
    : kind === 'league_done' ? { label: 'League done', ...BLUE }
    : kind === 'dormant' || dormant ? { label: kind === 'dormant' ? 'Dormant' : 'Inactive', ...STONE }
    : pace

  let title = pace.label
  let reason = ''
  const ago = weeksQuiet > 0 ? ` (${weeksQuiet} weeks ago)` : ''
  if (kind === 'awaiting_next') {
    title = 'Still in the running — waiting on the next stage'
    reason = `${weeksQuiet > 0 ? `Last game was ${weeksQuiet} weeks ago. ` : ''}When is the next game? Reserve the date as soon as the organiser confirms it — this stays here until a game is booked. If the run turns out to be over, mark it completed.`
  } else if (kind === 'knockout_won') {
    title = koIsFinal ? `🏆 Congratulations — we won the ${koStage}!` : `Congratulations — we won the ${koStage}${koOpp}! 🎉`
    reason = koIsFinal
      ? `That was the final${ago}. Mark the tournament completed when you're ready to close it.`
      : `${ago ? `Played${ago}. ` : ''}When is the next stage? Reserve the date as soon as the organiser confirms it — it stays here until the next game is booked.`
  } else if (kind === 'knockout_lost') {
    title = koIsFinal ? `So close — we lost the ${koStage}${koOpp}` : `Tough luck — we lost the ${koStage}${koOpp}`
    reason = koIsFinal
      ? `That was the final${ago}. Mark the tournament completed when you're ready to close it.`
      : `${ago ? `Played${ago}. ` : ''}Is there still a chance to progress (a second qualifier, eliminator or similar)? If so, leave it open and book the next stage when the organiser confirms. If the run is over, mark it completed.`
  } else if (kind === 'league_done') {
    title = koPlayed ? `A knockout was played${koOpp} — how did it go?` : 'League stage finished — did we qualify for knockouts?'
    reason = koPlayed
      ? `Its result isn't in the Hub yet (sync the scorecard and this will update). Mark it completed if the run is over.`
      : `All ${totalLeague} league games played${weeksQuiet > 0 ? `, last game ${weeksQuiet} weeks ago` : ''}. If we qualified, leave it open until the knockouts are done. If the run is over, mark it completed.`
  } else if (kind === 'dormant') {
    title = `No game for ${weeksQuiet} weeks — is this tournament over?`
    reason = `${unbooked} league ${unbooked === 1 ? 'game' : 'games'} still unbooked. Mark it completed if it has finished; otherwise it stays here until games are booked.`
  } else if (kind === 'nudge') {
    reason = `No game for ${weeksQuiet} weeks${hasUpcoming ? '' : ' and nothing scheduled'} — ${unbooked} still to book`
  } else if (kind === 'slow') {
    reason = `Playing roughly every week — ${unbooked} still to book, ask to space them out`
  }
  return { pace, pill, kind, rank, title, reason, unbooked, lastGameDate, nextGameDate, isFinal: koIsFinal }
}

// ── Captain bandwidth section ──────────────────────────────────────
function BandwidthSection({
  captains, bookings, today, viewerCaptainId, isAdmin, onViewTournament,
}: {
  captains: Captain[]
  bookings: Booking[]
  announcedSet: Set<string>
  today: string
  viewerCaptainId: string | null
  isAdmin: boolean
  onViewTournament: (tournamentId: string) => void
}) {
  const tourneyBookings = bookings.filter(b => b.tournament)
  const isCaptainView   = !!viewerCaptainId
  const myCaptain       = isCaptainView ? captains.find(c => c.id === viewerCaptainId) : null
  const otherCaptains   = isCaptainView ? captains.filter(c => c.id !== viewerCaptainId) : captains

  function renderCaptainCard(captain: Captain, isOwn: boolean) {
    const allMine = tourneyBookings.filter(b => b.tournament?.captain_id === captain.id)

    // Group by tournament first, to work out which tournaments are still
    // "ongoing" (something outstanding or unbooked) vs fully wrapped up.
    const byTournament = new Map<string, { tournament: NonNullable<Booking['tournament']>; games: Booking[] }>()
    allMine.forEach(b => {
      if (!b.tournament) return
      const tid = b.tournament.id
      if (!byTournament.has(tid)) byTournament.set(tid, { tournament: b.tournament, games: [] })
      byTournament.get(tid)!.games.push(b)
    })
    const tournamentBreakdown = Array.from(byTournament.values())
      .map(({ tournament: t, games }) => {
        const played      = games.filter(g => g.played).length
        const outstanding = games.filter(g => !g.played).length
        const assessment  = assessPace(t, games, today, isAdmin)
        return { tournament: t, played, outstanding, unbooked: assessment.unbooked, assessment }
      })
      // Hide tournaments with nothing left to play — total games === played means
      // no scheduled or unbooked games remain. Whether that counts as "completed"
      // is a separate decision for later; for now just keep these out of view.
      .filter(({ tournament: t, outstanding, unbooked }) => !t.completed_at && (outstanding > 0 || unbooked > 0))
      // Tournaments needing attention first, then A–Z.
      .sort((a, b) => a.assessment.rank - b.assessment.rank || a.tournament.name.localeCompare(b.tournament.name))

    // Headline stats (count line, bar, timeline) are scoped to ongoing
    // tournaments only, matching the breakdown list above — a tournament
    // that wrapped up months ago shouldn't inflate today's workload picture.
    // Made explicit in the UI caption below so this isn't a silent filter.
    const ongoingTournamentIds = new Set(tournamentBreakdown.map(({ tournament }) => tournament.id))
    const mine      = allMine.filter(b => ongoingTournamentIds.has(b.tournament!.id))
    const completed = mine.filter(b => b.played)
    const scheduled = mine.filter(b => !b.played)

    // Summed per-tournament (each clamped at 0 individually) rather than a
    // single aggregate subtraction — an aggregate sum lets one over-booked
    // tournament's negative delta silently cancel out another tournament's
    // genuine unbooked count. This must match tournamentBreakdown's own
    // per-tournament unbooked values above.
    const unbooked = tournamentBreakdown.reduce((sum, t) => sum + t.unbooked, 0)
    const total = mine.length + unbooked

    const isLowLoad = total <= 4 && unbooked <= 1

    return (
      <div
        key={captain.id}
        className={`bg-white dark:bg-ink-3 rounded-2xl border p-4 transition-opacity ${
          isOwn
            ? 'border-gold-dim ring-1 ring-gold/20'
            : isCaptainView
            ? `${isLowLoad ? 'border-emerald-300 dark:border-emerald-800' : 'border-parchment-3 dark:border-ink-5'} opacity-60`
            : isLowLoad ? 'border-emerald-300 dark:border-emerald-800' : 'border-parchment-3 dark:border-ink-5'
        }`}
      >
        <div className="flex items-center gap-3 mb-3">
          <div className="w-9 h-9 rounded-full bg-gold/20 flex items-center justify-center font-cinzel text-gold-dim text-sm font-bold flex-shrink-0">
            {captain.name.slice(0, 2).toUpperCase()}
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-cinzel text-sm font-bold text-ink dark:text-parchment">{captain.name}</span>
              {isLowLoad && (
                <span className="font-rajdhani text-[10px] px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800">
                  Bandwidth available — can take new tournament
                </span>
              )}
            </div>
            <p className="font-rajdhani text-xs text-stone-500 dark:text-zinc-400 mt-0.5">
              <span className="text-ink dark:text-parchment font-semibold">{total}</span> total &nbsp;·&nbsp;
              <span className="text-amber-700 dark:text-amber-400 font-semibold">{scheduled.length}</span> upcoming &nbsp;·&nbsp;
              <span className="text-emerald-700 dark:text-emerald-400 font-semibold">{completed.length}</span> past matches &nbsp;·&nbsp;
              <span className="text-stone-600 dark:text-zinc-400 font-semibold">{unbooked}</span> unbooked
            </p>
            {/* Counts are colour-coded to match the bar below (see the page-level
                legend above), repeated per-card since that legend is easy to lose
                track of a few cards down. Explicitly scoped to ongoing tournaments
                only — a captain's finished tournaments don't count toward this. */}
            <p className="font-rajdhani text-[10px] text-stone-400 dark:text-zinc-500 mt-0.5">Ongoing tournaments only</p>
          </div>
        </div>

        {/* Upcoming / Unbooked cards — replaced the old 3-segment stacked bar.
            Past matches already shows in the count line above and doesn't
            need a second, more prominent home here; upcoming vs. unbooked is
            the pair that actually matters for bandwidth planning. A "Matches"
            eyebrow precedes them since the page also has tournament-count
            cards (the Show filter below) using the same visual language —
            without it, these two numbers could be misread as tournament
            counts rather than match counts. */}
        <p className="font-rajdhani text-[10px] font-bold tracking-[2px] uppercase text-stone-400 dark:text-zinc-500 mb-1.5">Matches</p>
        <div className="grid grid-cols-2 gap-2 mb-2">
          <div className="rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 px-3 py-2">
            <p className="font-cinzel text-lg font-bold text-amber-700 dark:text-amber-400 leading-tight">{scheduled.length}</p>
            <p className="font-rajdhani text-[10px] font-bold tracking-widest uppercase text-amber-700/80 dark:text-amber-400/80">Upcoming</p>
          </div>
          <div className="rounded-lg bg-parchment-2 dark:bg-ink-3 border border-parchment-3 dark:border-ink-5 px-3 py-2">
            <p className="font-cinzel text-lg font-bold text-stone-600 dark:text-zinc-400 leading-tight">{unbooked}</p>
            <p className="font-rajdhani text-[10px] font-bold tracking-widest uppercase text-stone-500 dark:text-zinc-400">Unbooked</p>
          </div>
        </div>

        {/* Availability timeline — today through the latest already-booked game
            across all this captain's ongoing tournaments, so gaps between games
            read as "free" at a glance. Additive to the bar above (which shows
            proportional load), not a replacement — the bar answers "how much is
            left," the timeline answers "when are they actually free." */}
        {tournamentBreakdown.length > 0 && (() => {
          const upcoming = [...scheduled].sort((a, b) => a.game_date.localeCompare(b.game_date))
          if (upcoming.length === 0) {
            return (
              <p className="font-rajdhani text-[11px] text-emerald-700 dark:text-emerald-400 mt-1 mb-2">
                ✓ Free from today — no games booked yet.
              </p>
            )
          }
          const todayMs = parseISO(today).getTime()
          const lastGame = upcoming[upcoming.length - 1]
          const lastMs   = parseISO(lastGame.game_date).getTime()
          const totalMs  = lastMs - todayMs || 1

          // "Today" is folded into the same points/stagger array as the games
          // themselves (not handled as a one-off at a fixed row), so it
          // collides and staggers with a same-week first game exactly like
          // 5 Sep/6 Sep already do with each other.
          type Point = { key: string; label: string; ms: number; isToday: boolean }
          const points: Point[] = [
            { key: 'today', label: 'Today', ms: todayMs, isToday: true },
            ...upcoming.map(g => ({ key: g.id, label: format(parseISO(g.game_date), 'd MMM'), ms: parseISO(g.game_date).getTime(), isToday: false })),
          ]
          const pcts = points.map(p => Math.max(0, ((p.ms - todayMs) / totalMs) * 100))
          const dateRows = staggerRows(pcts, 10)
          // Week gap between each consecutive pair, including Today → first
          // game, labelled at the midpoint between their two dots.
          const gaps = points.slice(1).map((p, i) => ({
            pct: (pcts[i] + pcts[i + 1]) / 2,
            weeks: Math.round((p.ms - points[i].ms) / (1000 * 60 * 60 * 24 * 7)),
          }))

          return (
            <div className="mt-2 mb-1">
              <p className="font-rajdhani text-[10px] font-bold tracking-[2px] uppercase text-stone-500 dark:text-zinc-400 mb-2">
                Schedule — today onward
              </p>
              <div className="relative" style={{ height: 16 }}>
                <div className="absolute top-[5px] left-0 right-0 h-[2px] bg-parchment-3 dark:bg-ink-4" />
                {points.map((p, i) => (
                  <div key={p.key} className="absolute top-0" style={{ left: `${pcts[i]}%`, transform: 'translateX(-50%)' }}>
                    <div className={`rounded-full border-2 border-white ${p.isToday ? 'w-2.5 h-2.5 bg-stone-400' : 'w-3 h-3 bg-amber-600'}`}
                      style={{ boxShadow: '0 0 0 1px var(--app-surface-deep)' }} />
                  </div>
                ))}
              </div>
              <div className="relative" style={{ height: 12 }}>
                {gaps.map((g, i) => g.weeks > 2 && (
                  <div key={i} className="absolute whitespace-nowrap text-[8px] font-semibold text-stone-400 dark:text-zinc-500"
                    style={{ left: `${g.pct}%`, transform: 'translateX(-50%)' }}>
                    {g.weeks}w
                  </div>
                ))}
              </div>
              {/* Date labels angled at -45° — a compromise between fully
                  horizontal (collides easily) and fully vertical (needs the
                  entire label length as height). At 45° the footprint splits
                  roughly evenly between both axes, so it needs about half
                  the vertical room 270° did while still resisting collision
                  almost as well. Rotation alone still doesn't stop two
                  labels centred on nearly the same point from landing on
                  top of each other (e.g. Today coinciding with an imminent
                  first game, or 5 Sep/6 Sep on consecutive days) — still
                  staggered onto a second row whenever two points land
                  closer than the threshold. */}
              <div className="relative mt-1" style={{ height: 54 }}>
                {points.map((p, i) => (
                  <div key={p.key} className="absolute" style={{ left: `${pcts[i]}%`, top: dateRows[i] === 0 ? '30%' : '80%', transform: 'translate(-50%, -50%)' }}>
                    <span className={`inline-block whitespace-nowrap text-[9px] font-semibold ${p.isToday ? 'text-stone-500 dark:text-zinc-400' : 'text-amber-700 dark:text-amber-400'}`}
                      style={{ transform: 'rotate(-45deg)' }}>
                      {p.label}
                    </span>
                  </div>
                ))}
              </div>
              <p className="text-[10px] text-stone-400 dark:text-zinc-500 mt-1">
                Free beyond {format(parseISO(lastGame.game_date), 'd MMM')} unless more games get booked.
              </p>
            </div>
          )
        })()}

        {/* Per-tournament breakdown — played / outstanding / unbooked, click through to the tournament below */}
        {tournamentBreakdown.length > 0 && (
          <div className="mt-4 pt-4 border-t border-parchment-3 dark:border-ink-5">
            <p className="font-rajdhani text-[10px] font-bold tracking-[2px] uppercase text-stone-500 dark:text-zinc-400 mb-3">
              By tournament
            </p>
            <div className="flex flex-col gap-2">
              {tournamentBreakdown.map(({ tournament: t, played, outstanding, unbooked: tUnbooked, assessment }) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => onViewTournament(t.id)}
                  className="w-full text-left bg-parchment-2 dark:bg-ink-3 border border-parchment-3 dark:border-ink-5 hover:border-gold-dim rounded-lg px-3 py-2.5 transition-colors"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-cinzel text-xs font-bold text-ink dark:text-parchment truncate">{t.name}</span>
                    <span className="flex items-center gap-2 flex-shrink-0">
                      {assessment.rank < FINE_RANK && (
                        <span className={`font-rajdhani text-[10px] px-2 py-0.5 rounded-full ${assessment.pill.bg} ${assessment.pill.txt}`}>{assessment.pill.label}</span>
                      )}
                      <span className="font-rajdhani text-[10px] text-stone-500 dark:text-zinc-400">↓ view</span>
                    </span>
                  </div>
                  <p className="font-rajdhani text-[11px] text-stone-500 dark:text-zinc-400 mt-1">
                    <span className="text-amber-700 dark:text-amber-400 font-semibold">{outstanding}</span> upcoming &nbsp;·&nbsp;
                    <span className="text-emerald-700 dark:text-emerald-400 font-semibold">{played}</span> past matches &nbsp;·&nbsp;
                    <span className="text-stone-600 dark:text-zinc-400 font-semibold">{tUnbooked}</span> unbooked
                  </p>
                </button>
              ))}
            </div>
          </div>
        )}

      </div>
    )
  }

  return (
    <section className="mb-10">
      <p className="font-rajdhani text-[10px] font-bold tracking-[3px] uppercase text-stone-500 dark:text-zinc-400 mb-1">
        Tournament Planner
      </p>
      <h1 className="font-cinzel text-xl font-bold text-gold-dim mb-1">Captain Bandwidth</h1>
      <p className="font-rajdhani text-sm text-stone-500 dark:text-zinc-400 mb-5">
        {isCaptainView
          ? 'Your tournament load — followed by other captains.'
          : 'Total tournament game load per captain — upcoming, past matches, and unbooked.'}
      </p>

      {/* Legend */}
      <div className="flex gap-5 mb-4 flex-wrap">
        {[
          { color: 'bg-amber-600',   label: 'Upcoming (booked)' },
          { color: 'bg-emerald-600', label: 'Past matches (past date)' },
          { color: 'bg-stone-400',   label: 'Unbooked (remaining league games)' },
        ].map(({ color, label }) => (
          <div key={label} className="flex items-center gap-2">
            <div className={`w-3 h-3 rounded-sm ${color}`} />
            <span className="font-rajdhani text-xs text-stone-600 dark:text-zinc-400">{label}</span>
          </div>
        ))}
      </div>

      <div className="flex flex-col gap-4">
        {isCaptainView && myCaptain && (
          <>
            <p className="font-rajdhani text-[10px] uppercase tracking-widest text-stone-500 dark:text-zinc-400">Your bandwidth</p>
            {renderCaptainCard(myCaptain, true)}
            {otherCaptains.length > 0 && (
              <p className="font-rajdhani text-[10px] uppercase tracking-widest text-stone-500 dark:text-zinc-400 mt-2">Other captains</p>
            )}
          </>
        )}
        {(isCaptainView ? otherCaptains : captains).map(captain => renderCaptainCard(captain, false))}
      </div>
    </section>
  )
}

// ── Inline game count editor — admin only ─────────────────────────
function InlineGameCountEditor({
  tournamentId, currentValue, onSaved,
}: {
  tournamentId: string
  currentValue: number | null
  onSaved: (newVal: number) => void
}) {
  const [editing, setEditing] = useState(false)
  const [val, setVal]         = useState(String(currentValue ?? ''))
  const [saving, setSaving]   = useState(false)
  const [error, setError]     = useState('')

  async function handleSave() {
    const parsed = parseInt(val, 10)
    if (isNaN(parsed) || parsed < 1 || parsed > 99) {
      setError('Enter a number between 1–99'); return
    }
    setSaving(true); setError('')
    const res = await fetch('/api/tournaments', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: tournamentId, total_league_games: parsed }),
    })
    if (res.ok) { onSaved(parsed); setEditing(false) }
    else setError('Save failed — try again')
    setSaving(false)
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Enter')  handleSave()
    if (e.key === 'Escape') { setEditing(false); setError('') }
  }

  if (!editing) {
    return (
      <button
        onClick={() => { setVal(String(currentValue ?? '')); setEditing(true) }}
        className="group flex items-center gap-1 font-bold text-ink dark:text-parchment hover:text-gold-dim transition-colors"
        title="Edit total league games"
      >
        {currentValue ?? '?'}
        <span className="text-stone-400 dark:text-zinc-500 group-hover:text-gold-dim text-[10px] opacity-0 group-hover:opacity-100 transition-opacity">✎</span>
      </button>
    )
  }

  return (
    <div className="flex items-center gap-1">
      <input
        type="number" min={1} max={99} value={val} autoFocus
        onChange={e => setVal(e.target.value)}
        onKeyDown={handleKeyDown}
        className="w-12 bg-white dark:bg-ink-3 border border-gold text-ink dark:text-parchment text-xs font-bold text-center rounded px-1 py-0.5 focus:outline-none"
      />
      <button onClick={handleSave} disabled={saving}
        className="text-[10px] font-bold text-emerald-700 dark:text-emerald-400 hover:text-emerald-800 dark:hover:text-emerald-400 px-1 py-0.5 border border-emerald-300 dark:border-emerald-800 rounded disabled:opacity-50">
        {saving ? '…' : '✓'}
      </button>
      <button onClick={() => { setEditing(false); setError('') }}
        className="text-[10px] text-stone-500 dark:text-zinc-400 hover:text-stone-700 dark:hover:text-zinc-300 px-1 py-0.5">✕</button>
      {error && <span className="text-[9px] text-red-700 dark:text-red-400 ml-1">{error}</span>}
    </div>
  )
}

// ── Gap stats — shared by the pace insight card and the timeline ────
function computeGapStats(sortedGames: Booking[]) {
  const gaps: (number | null)[] = sortedGames.map((g, i) => {
    if (i === 0) return null
    return Math.round(
      differenceInDays(parseISO(g.game_date), parseISO(sortedGames[i - 1].game_date)) / 7
    )
  })
  const nums       = gaps.filter((g): g is number => g !== null)
  const fastestGap = nums.length ? Math.min(...nums) : null
  const slowestGap = nums.length ? Math.max(...nums) : null
  const isUneven   = nums.length > 1 && slowestGap! - fastestGap! > 2
  return { gaps, fastestGap, slowestGap, isUneven }
}

// ── Game timeline (pace view) — warm-light, tap-friendly ─────────────
function GameTimelineCard({ sortedGames, gaps, avgGap }: {
  sortedGames: Booking[]
  gaps: (number | null)[]
  avgGap: number | null
}) {
  const [legendOpen, setLegendOpen] = useState(true)

  if (sortedGames.length < 2) return null

  const start   = parseISO(sortedGames[0].game_date).getTime()
  const end     = parseISO(sortedGames[sortedGames.length - 1].game_date).getTime()
  const totalMs = end - start || 1
  const pcts    = sortedGames.map(g => ((parseISO(g.game_date).getTime() - start) / totalMs) * 100)

  function gapColors(gap: number | null): { dot: string; text: string } {
    if (gap === null)                            return { dot: 'bg-stone-300', text: 'text-stone-500 dark:text-zinc-400' }
    if (gap <= 1)                                return { dot: 'bg-red-600',    text: 'text-red-700 dark:text-red-400'   }
    if (avgGap !== null && gap > avgGap + 2)      return { dot: 'bg-amber-600', text: 'text-amber-700 dark:text-amber-400' }
    return { dot: 'bg-emerald-600', text: 'text-emerald-700 dark:text-emerald-400' }
  }

  // Stagger labels that would overlap (within 9% horizontally) onto a second row
  let lastPct = -100, row = 0
  const rows = pcts.map(pct => {
    row = (pct - lastPct < 9) ? (row === 0 ? 1 : 0) : 0
    lastPct = pct
    return row
  })

  return (
    <div className="px-4 pt-5 pb-1">
      <div className="flex items-center justify-between gap-2 mb-3">
        <p className="text-[15px] font-bold text-ink dark:text-parchment flex-1">Game timeline — pace view</p>
        <button type="button" onClick={() => setLegendOpen(v => !v)}
          className="text-[12.5px] font-bold text-blue-700 dark:text-blue-400">
          {legendOpen ? 'Hide legend' : 'Show legend'}
        </button>
      </div>
      {legendOpen && (
        <div className="flex gap-3.5 flex-wrap mb-3.5">
          {[
            { dot: 'bg-red-600',     label: 'Too fast' },
            { dot: 'bg-emerald-600', label: 'On pace' },
            { dot: 'bg-amber-600',   label: 'Slower' },
          ].map(({ dot, label }) => (
            <div key={label} className="flex items-center gap-1.5 text-xs text-stone-600 dark:text-zinc-400">
              <span className={`w-2 h-2 rounded-full ${dot}`} />{label}
            </div>
          ))}
        </div>
      )}
      <div className="relative" style={{ height: 16 }}>
        <div className="absolute top-[5px] left-0 right-0 h-[2px] bg-parchment-3 dark:bg-ink-4" />
        {sortedGames.map((g, i) => (
          <div key={g.id} className="absolute top-0" style={{ left: `${pcts[i]}%`, transform: 'translateX(-50%)' }}>
            <div className={`w-3 h-3 rounded-full border-2 border-white ${gapColors(gaps[i]).dot}`}
              style={{ boxShadow: '0 0 0 1px var(--app-surface-deep)' }} />
          </div>
        ))}
      </div>
      <div className="relative mt-1" style={{ height: 34 }}>
        {sortedGames.map((g, i) => (
          <div key={g.id}
            className={`absolute whitespace-nowrap text-[9.5px] font-semibold ${gapColors(gaps[i]).text}`}
            style={{ left: `${pcts[i]}%`, transform: 'translateX(-50%)', top: rows[i] * 16 }}>
            {format(parseISO(g.game_date), 'd MMM')}
          </div>
        ))}
      </div>
    </div>
  )
}

// ── Tournament block ───────────────────────────────────────────────
function TournamentBlock({
  tournament, games, announcedSet, today, isAdmin, isGC, players, stats, bookingCaptainMap, knockoutHold, forceOpenToken, onSetCompleted, busy,
}: {
  tournament: NonNullable<Booking['tournament']>
  games: Booking[]
  announcedSet: Set<string>
  today: string
  isAdmin: boolean
  isGC: boolean
  players: TournamentPlayer[]
  stats: Record<string, PlayerStatsTotals>
  bookingCaptainMap: Record<string, SquadCaptain>
  knockoutHold?: { game_date: string; slot_time: string } | null
  forceOpenToken?: number
  onSetCompleted?: (id: string, done: boolean) => void
  busy?: boolean
}) {
  const [open, setOpen]               = useState(false)
  const [playersOpen, setPlayersOpen] = useState(false)
  const [statsSortKey, setStatsSortKey] = useState<StatsSortKey>('mvpPoints')
  const [statsSortDir, setStatsSortDir] = useState<'asc' | 'desc'>('desc')

  function handleStatsSort(key: StatsSortKey) {
    if (key === statsSortKey) {
      setStatsSortDir(d => d === 'asc' ? 'desc' : 'asc')
    } else {
      setStatsSortKey(key)
      // Name defaults A→Z; every numeric column defaults highest-first —
      // that's the direction someone clicking a stat header actually wants.
      setStatsSortDir(key === 'name' ? 'asc' : 'desc')
    }
  }

  // A "view" click from the Captain Bandwidth cards bumps forceOpenToken —
  // expand this block even if the viewer had previously collapsed it manually
  useEffect(() => {
    if (forceOpenToken !== undefined) setOpen(true)
  }, [forceOpenToken])

  const completed = games.filter(g => g.played)
  const scheduled = games.filter(g => !g.played)
  const [totalLeagueGames, setTotalLeagueGames] = useState<number | null>(
    tournament.total_league_games ?? null
  )
  const totalLeague = totalLeagueGames ?? games.length
  const unbooked    = Math.max(0, totalLeague - games.filter(g => g.stage_type !== 'knockout').length)

  // Admin-only knockout-candidate nudge — purely informational, mirrors the
  // same "won"/"lost" matching ResultBadge uses. Doesn't gate or create
  // anything; the actual hold is created on /admin/soft-blocks/new.
  const wins = games.filter(g => g.match_result?.toLowerCase().includes('won')).length
  const showKnockoutNudge = isAdmin && !knockoutHold && unbooked > 0 && wins > 0 && wins >= Math.ceil(totalLeague / 2)

  const allDates    = games.map(g => g.game_date).sort()
  const gap         = avgGapWeeks(allDates)

  // Slot balance counts
  const slotCounts = Object.fromEntries(
    ALL_SLOTS.map(s => [`${s.day}-${s.time}`, 0])
  ) as Record<SlotKey, number>
  games.forEach(g => {
    const k = slotKey(g.game_date, g.slot_time)
    if (slotCounts[k] !== undefined) slotCounts[k]++
  })
  const maxSlotCount  = Math.max(...Object.values(slotCounts), 1)
  const dominantSlot  = Object.entries(slotCounts).reduce((a, b) => b[1] > a[1] ? b : a, ['', 0])[0]
  const isSlotImbalanced = maxSlotCount > Math.ceil(games.length / 2) && games.length >= 3

  const sortedGames = [...games].sort((a, b) => a.game_date.localeCompare(b.game_date))
  const { gaps, fastestGap, slowestGap, isUneven } = computeGapStats(sortedGames)

  const lastGameDate = sortedGames.length > 0
    ? sortedGames[sortedGames.length - 1].game_date
    : today

  const pace = assessPace({ ...tournament, total_league_games: totalLeagueGames }, games, today, isAdmin).pill

  // Tournament format mix — use Array.from instead of spread on Set (downlevel compat)
  const tournamentFormats = Array.from(
    new Set(games.map(g => g.format).filter((f): f is string => !!f))
  )
  const activeFormats = tournamentFormats.length === 0
    ? (tournament.intended_formats?.length ? tournament.intended_formats : ['T20', 'T30'])
    : tournamentFormats

  // Even split of totalLeague across every slot valid for this tournament's
  // format(s) — drives the "2/3" per-slot target shown in SlotBalanceByDay.
  const validSlotKeys = ALL_SLOTS
    .filter(s => s.validFor.some(f => activeFormats.includes(f)))
    .map(s => `${s.day}-${s.time}` as SlotKey)
  const slotTargets = distributeSlotTargets(validSlotKeys, totalLeague)

  // Players with no synced stats always sort to the bottom, regardless of
  // direction or column — "No stats synced" isn't a value on any stat's
  // scale, so it shouldn't jump to the top under a descending numeric sort.
  const sortedPlayers = [...players].sort((a, b) => {
    const factor = statsSortDir === 'asc' ? 1 : -1
    if (statsSortKey === 'name') return factor * a.name.localeCompare(b.name)
    const aStat = stats[a.id] ?? null
    const bStat = stats[b.id] ?? null
    if (!aStat && !bStat) return a.name.localeCompare(b.name)
    if (!aStat) return 1
    if (!bStat) return -1
    const col = STAT_COLUMNS.find(c => c.key === statsSortKey)!
    const aVal = col.value(aStat) ?? -Infinity
    const bVal = col.value(bStat) ?? -Infinity
    return factor * (aVal - bVal) || a.name.localeCompare(b.name)
  })

  return (
    <div id={`tournament-block-${tournament.id}`} className="bg-white dark:bg-ink-3 border border-parchment-3 dark:border-ink-5 rounded-2xl mb-4 overflow-hidden scroll-mt-24">

      {/* Header — a div (not <button>) since it now contains the nested
          interactive Share button; role/tabIndex/onKeyDown keep it keyboard
          operable the same way a <button> would be. */}
      <div role="button" tabIndex={0}
        className="w-full text-left px-4 py-3 hover:bg-parchment-2 dark:hover:bg-ink-3 transition-colors cursor-pointer"
        onClick={() => setOpen(v => !v)}
        onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpen(v => !v) } }}>
        <div className="flex items-start gap-3">
          <span className="text-amber-500 mt-0.5">🏆</span>
          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 flex-wrap min-w-0">
                {tournament.cricheroes_points_table_url ? (
                  <a
                    href={tournament.cricheroes_points_table_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-cinzel text-sm font-bold text-ink dark:text-parchment underline decoration-gold underline-offset-2"
                  >
                    {tournament.name}
                  </a>
                  ) : (
                  <span className="font-cinzel text-sm font-bold text-ink dark:text-parchment">{tournament.name}</span>
                )}
                {tournamentFormats.length > 0 && (
                  <span className="font-rajdhani text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-400">
                    {tournamentFormats.join(' / ')}
                  </span>
                )}
                <span className={`font-rajdhani text-[10px] px-2 py-0.5 rounded-full ${pace.bg} ${pace.txt}`}>{pace.label}</span>
                {/* A finished one-day cup closes itself, so Reopen would do nothing. */}
                {isAdmin && onSetCompleted && !(tournament.is_one_day && tournament.completed_at) && (
                  <button type="button" disabled={busy}
                    onClick={e => { e.stopPropagation(); onSetCompleted(tournament.id, !tournament.completed_at) }}
                    className="font-rajdhani text-[10px] font-bold px-2 py-0.5 rounded-full border border-parchment-3 dark:border-ink-5 text-stone-600 dark:text-zinc-400 hover:border-gold-dim disabled:opacity-50">
                    {tournament.completed_at ? 'Reopen' : 'Mark completed'}
                  </button>
                )}
              </div>
              {(isAdmin || isGC) && (
                <TournamentShareButton
                  tournamentId={tournament.id}
                  className="flex-shrink-0 text-stone-400 dark:text-zinc-500 hover:text-emerald-700 dark:hover:text-emerald-400 transition-colors"
                />
              )}
            </div>
            <p className="font-rajdhani text-xs text-stone-500 dark:text-zinc-400 mt-0.5">
              {tournament.captains && <>Captain: <PlayerNameLink name={tournament.captains.name} playerId={tournament.captains.player_id} className="text-blue-700 dark:text-blue-400" /> &nbsp;·&nbsp;</>}
              Avg gap: <span className="text-ink dark:text-parchment font-semibold">{gap !== null ? `${gap} week${gap !== 1 ? 's' : ''}` : 'N/A'}</span>
            </p>
            <div className="flex gap-1.5 flex-wrap mt-2">
              <span className="font-rajdhani text-[10px] px-2 py-0.5 rounded-full bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-400">{scheduled.length} upcoming</span>
              <span className="font-rajdhani text-[10px] px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400">{completed.length} past</span>
              {unbooked > 0 && (
                <span className="font-rajdhani text-[10px] px-2 py-0.5 rounded-full bg-stone-100 dark:bg-ink-4 text-stone-600 dark:text-zinc-400">{unbooked} unbooked</span>
              )}
            </div>
          </div>
          <span className="text-stone-400 dark:text-zinc-500 flex-shrink-0">{open ? '▲' : '▼'}</span>
        </div>
      </div>

      {/* Collapsed mini bar */}
      {!open && (
        <div className="px-4 pb-3">
          <div className="flex gap-0.5 h-2 rounded-full overflow-hidden bg-parchment-3 dark:bg-ink-4 mt-1">
            {sortedGames.map(g => (
              <div key={g.id} className={`flex-1 ${g.played ? 'bg-emerald-600' : 'bg-amber-600'}`} />
            ))}
            {Array.from({ length: unbooked }).map((_, i) => (
              <div key={`u${i}`} className="flex-1 bg-stone-400 opacity-50" />
            ))}
          </div>
        </div>
      )}

      {open && (
        <div className="bg-parchment dark:bg-ink">

          {/* Admin-only, read-only knockout awareness. Never a creation UI —
              that lives on /admin/soft-blocks/new. */}
          {isAdmin && knockoutHold && (
            <div className="mx-4 mt-4 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-3 py-2.5">
              <p className="text-xs font-semibold text-amber-800 dark:text-amber-400">
                🏆 Knockout hold reserved — {format(parseISO(knockoutHold.game_date), 'EEE d MMM')} · {knockoutHold.slot_time}
              </p>
            </div>
          )}
          {showKnockoutNudge && (
            <div className="mx-4 mt-4 rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50/60 dark:bg-amber-950/40 px-3 py-2.5">
              <p className="text-xs text-amber-800 dark:text-amber-400">
                🏆 {wins} of {totalLeague} league games won — this is starting to look like a knockout candidate.
                Reserve a hold from <span className="font-semibold">Soft Block Slots</span> once the organiser gives a date.
              </p>
            </div>
          )}

          {/* Matches — tabbed (Upcoming / Past Matches / Unbooked), replacing the old 4-card stat grid */}
          <div className="px-4 pt-4">
            <div className="flex items-center justify-between gap-2 mb-2.5">
              <p className="text-[15px] font-bold text-ink dark:text-parchment">Matches</p>
              {isAdmin ? (
                <div className="flex items-center gap-1 text-xs text-stone-500 dark:text-zinc-400">
                  <InlineGameCountEditor tournamentId={tournament.id} currentValue={totalLeagueGames} onSaved={setTotalLeagueGames} /> league games
                </div>
              ) : (
                <span className="text-xs text-stone-500 dark:text-zinc-400">{totalLeague} league games</span>
              )}
            </div>
            <MatchTabsSection
              upcoming={scheduled}
              pastMatches={completed}
              unbooked={unbooked}
              sortedGames={sortedGames}
              bookingCaptainMap={bookingCaptainMap}
              showFormatOnRow={tournamentFormats.length > 1}
            />

            {/* Pace insight — also carries the organiser name, moved down from the header.
                The old WhatsApp "ping about pace" nudge was dropped in favour of the more actionable
                Suggest-slots WhatsApp nudge on the Unbooked tab, which covers the same need. The
                share-tournament-card action lives in the header now (top-right, next to the title). */}
            {(gap !== null || tournament.organiser_name) && (
              <div className="mt-2.5 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-2xl p-4">
                <div className="flex items-start justify-between gap-3 flex-wrap">
                  <div className="flex gap-5 flex-wrap">
                    {gap !== null && (
                      <div>
                        <p className="text-[10px] font-bold uppercase tracking-wide text-amber-700 dark:text-amber-400">Avg gap</p>
                        <p className="font-cinzel text-xl font-extrabold text-amber-800 dark:text-amber-400 mt-0.5">{gap}w</p>
                      </div>
                    )}
                    {fastestGap !== null && (
                      <div>
                        <p className="text-[10px] font-bold uppercase tracking-wide text-stone-500 dark:text-zinc-400">Fastest</p>
                        <p className="font-cinzel text-xl font-extrabold text-red-700 dark:text-red-400 mt-0.5">{fastestGap}w</p>
                      </div>
                    )}
                    {slowestGap !== null && (
                      <div>
                        <p className="text-[10px] font-bold uppercase tracking-wide text-stone-500 dark:text-zinc-400">Slowest</p>
                        <p className="font-cinzel text-xl font-extrabold text-amber-700 dark:text-amber-400 mt-0.5">{slowestGap}w</p>
                      </div>
                    )}
                  </div>
                  {tournament.organiser_name && (
                    <span className="text-xs text-stone-600 dark:text-zinc-400 flex-shrink-0">
                      Organiser: <span className="text-stone-800 dark:text-zinc-300 font-semibold">{tournament.organiser_name}</span>
                    </span>
                  )}
                </div>
                {gap !== null && (
                  <p className="text-[13px] leading-relaxed text-amber-900 dark:text-amber-400 mt-3">
                    {isUneven
                      ? `Games are unevenly spaced (${fastestGap}w–${slowestGap}w) — ask the organiser to smooth scheduling closer to the ${gap}w average.`
                      : `Games are evenly paced around the ${gap}w average — no action needed.`}
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Pace timeline */}
          <GameTimelineCard sortedGames={sortedGames} gaps={gaps} avgGap={gap} />

          {/* Slot balance — grouped by day */}
          <SlotBalanceByDay
            slotCounts={slotCounts}
            slotTargets={slotTargets}
            maxSlotCount={maxSlotCount}
            activeFormats={activeFormats}
            isSlotImbalanced={isSlotImbalanced}
            dominantSlot={dominantSlot}
            gamesLength={games.length}
          />

          {/* Player Stats — collapsible, sourced from announced squads.
              Stats are aggregated purely from THIS tournament's own synced
              matches via getLeaderboard({ tournamentId }) — never
              career-wide analytics. Trimmed to M/R/Wk/Dis/MVP — the
              headline numbers — rather than Captains Corner's fuller
              M/R/Avg/SR/Wk/Econ/Ct "Form" panel (ContextStatsTable in
              CaptainsCornerGrid.tsx), sorted by MVP descending by default
              since that's the one figure meant to rank players against
              each other. A player can be represented here (they were in an
              announced squad) but still show "No stats synced" if none of
              their matches in this tournament have a scorecard reconciled
              yet — those rows always sort to the bottom. */}
          <div className="px-4 py-4 border-t border-parchment-3 dark:border-ink-5 mt-2">
            <button
              onClick={() => setPlayersOpen(v => !v)}
              className="flex items-center gap-1 text-xs font-bold uppercase tracking-wide text-stone-500 dark:text-zinc-400 mb-2 w-full text-left"
            >
              <span>{playersOpen ? '▲' : '▶'}</span>
              <span>Player Stats — {players.length}</span>
            </button>
            {playersOpen && (
              players.length > 0 ? (
                <div className="rounded-lg border border-parchment-3 dark:border-ink-5 bg-white dark:bg-ink-3 overflow-x-auto">
                  <table className="w-full" style={{ fontVariantNumeric: 'tabular-nums' }}>
                    <thead>
                      <tr className="border-b border-parchment-3 dark:border-ink-5">
                        <th
                          className="font-rajdhani text-[9px] font-bold uppercase tracking-wide text-right pl-3 pr-1 py-1.5 text-stone-500 dark:text-zinc-400 whitespace-nowrap"
                        >
                          #
                        </th>
                        <th
                          onClick={() => handleStatsSort('name')}
                          className="font-rajdhani text-[9px] font-bold uppercase tracking-wide text-right pr-2 py-1.5 cursor-pointer select-none text-stone-500 dark:text-zinc-400 hover:text-gold-dim whitespace-nowrap"
                        >
                          Player{statsSortKey === 'name' && (statsSortDir === 'asc' ? ' ▲' : ' ▼')}
                        </th>
                        {STAT_COLUMNS.map(col => (
                          <th
                            key={col.key}
                            onClick={() => handleStatsSort(col.key)}
                            className="font-rajdhani text-[9px] font-bold uppercase tracking-wide text-right pr-2 py-1.5 cursor-pointer select-none text-stone-500 dark:text-zinc-400 hover:text-gold-dim whitespace-nowrap"
                          >
                            {col.label}{statsSortKey === col.key && (statsSortDir === 'asc' ? ' ▲' : ' ▼')}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {sortedPlayers.map((p, idx) => {
                        const stat = stats[p.id] ?? null
                        return (
                          <tr key={p.id} className="border-t border-parchment-3 dark:border-ink-5 first:border-t-0">
                            <td className="font-rajdhani text-[11px] text-stone-400 dark:text-zinc-500 text-right pl-3 pr-1 py-1.5 whitespace-nowrap">
                              {idx + 1}
                            </td>
                            <td className="font-rajdhani text-[11px] font-semibold text-ink dark:text-parchment text-right pr-2 py-1.5 whitespace-nowrap">
                              <span className="hidden sm:inline">
                                <PlayerNameLink name={p.name} playerId={p.id} cricHeroesUrl={p.cricheroes_url} className="text-blue-700 dark:text-blue-400" />
                              </span>
                              <span className="sm:hidden">
                                <PlayerNameLink name={mobileMatrixName(p.name)} playerId={p.id} cricHeroesUrl={p.cricheroes_url} className="text-blue-700 dark:text-blue-400" />
                              </span>
                            </td>
                            {stat == null ? (
                              <td colSpan={STAT_COLUMNS.length} className="text-[10.5px] italic text-stone-400 dark:text-zinc-500 pr-2 py-1.5 text-right">No stats synced</td>
                            ) : (
                              STAT_COLUMNS.map(col => {
                                const display = statCell(col.value(stat), col.decimals).text
                                return (
                                  <td key={col.key} className={`font-cinzel text-[11.5px] font-bold text-right pr-2 py-1.5 ${
                                    display === '—' ? 'text-stone-400 dark:text-zinc-500' : 'text-ink dark:text-parchment'
                                  }`}>
                                    {display}
                                  </td>
                                )
                              })
                            )}
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="text-xs text-stone-500 dark:text-zinc-400">No announced squads yet for this tournament.</p>
              )
            )}
            <p className="text-center text-[13px] font-semibold text-stone-500 dark:text-zinc-400 mt-4">
              {players.length} player{players.length !== 1 ? 's' : ''} represented across this tournament
            </p>
          </div>
        </div>
      )}
    </div>
  )
}

// ── Tabs — Upcoming / Past Matches / Unbooked (warm-light cards) ────
// Naming mirrors /fixtures ("Upcoming" / "Past Matches"). Upcoming is first
// since that's what captains care about most day-to-day.
function MatchTabsSection({
  upcoming, pastMatches, unbooked, sortedGames, bookingCaptainMap,
  showFormatOnRow,
}: {
  upcoming: Booking[]
  pastMatches: Booking[]
  unbooked: number
  sortedGames: Booking[]
  bookingCaptainMap: Record<string, SquadCaptain>
  // Format is shown once at the tournament header now (see TournamentBlock).
  // Only repeat it per-row when this tournament actually mixes formats —
  // otherwise it's the same value on every row and just adds noise.
  showFormatOnRow: boolean
}) {
  type TabKey = 'upcoming' | 'past' | 'unbooked'
  // Upcoming or Unbooked — whichever is actionable — take priority over
  // Past Matches, which is read-only and the least useful default view.
  const [activeTab, setActiveTab] = useState<TabKey>(
    upcoming.length > 0 ? 'upcoming' : unbooked > 0 ? 'unbooked' : 'past'
  )

  function gapLabelFor(g: Booking): string {
    const idx = sortedGames.findIndex(x => x.id === g.id)
    if (idx <= 0) return '—'
    return `${Math.round(
      differenceInDays(parseISO(sortedGames[idx].game_date), parseISO(sortedGames[idx - 1].game_date)) / 7
    )}w`
  }

  function gapColors(gapStr: string): { bg: string; text: string } {
    const n = parseInt(gapStr)
    if (isNaN(n))  return { bg: 'bg-stone-100 dark:bg-ink-4', text: 'text-stone-600 dark:text-zinc-400' }
    if (n <= 1)    return { bg: 'bg-red-50 dark:bg-red-950/40',    text: 'text-red-700 dark:text-red-400'   }
    if (n >= 3)    return { bg: 'bg-amber-50 dark:bg-amber-950/40',  text: 'text-amber-700 dark:text-amber-400' }
    return { bg: 'bg-emerald-50 dark:bg-emerald-950/40', text: 'text-emerald-700 dark:text-emerald-400' }
  }

  const tabs: Array<{ key: TabKey; label: string; count: number }> = [
    { key: 'upcoming', label: 'Upcoming',     count: upcoming.length },
    { key: 'past',     label: 'Past Matches', count: pastMatches.length },
    { key: 'unbooked', label: 'Unbooked',     count: unbooked },
  ]

  return (
    <div>
      <div className="flex bg-parchment-2 dark:bg-ink-3 rounded-xl p-1 gap-1">
        {tabs.map(t => {
          const disabled = t.key === 'unbooked' && t.count === 0
          return (
            <button key={t.key} type="button" disabled={disabled}
              onClick={() => setActiveTab(t.key)}
              className={`flex-1 rounded-lg py-2.5 text-[12.5px] font-bold transition-colors ${
                disabled
                  ? 'text-stone-300 dark:text-zinc-600 cursor-not-allowed'
                  : activeTab === t.key ? 'bg-white dark:bg-ink-3 text-ink dark:text-parchment shadow-sm' : 'text-stone-500 dark:text-zinc-400'
              }`}>
              {t.label} [{t.count}]
            </button>
          )
        })}
      </div>

      <div className="flex flex-col gap-2.5 mt-3">
        {activeTab === 'past' && (
          pastMatches.length === 0
            ? <p className="text-xs text-stone-500 dark:text-zinc-400 py-3">No past matches yet.</p>
            : pastMatches.map(g => {
                const d = parseISO(g.game_date)
                const captain = bookingCaptainMap[g.id] ?? null
                const gs = gapLabelFor(g)
                const c  = gapColors(gs)
                const inner = (
                  <div className="flex items-center gap-3.5">
                    <div className="text-center w-11 flex-shrink-0">
                      <p className="font-cinzel text-xl font-extrabold text-ink dark:text-parchment leading-none">{format(d, 'd')}</p>
                      <p className="text-[11px] font-semibold text-stone-500 dark:text-zinc-400 uppercase mt-1">{format(d, 'MMM')}</p>
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-[13.5px] font-bold text-ink dark:text-parchment">{format(d, 'EEE')} · {g.slot_time}</p>
                      <div className="mt-0.5 flex items-center gap-2 flex-wrap">
                        {g.match_result && <ResultBadge result={g.match_result} />}
                        <span className="text-xs text-stone-500 dark:text-zinc-400">vs <span className="text-ink dark:text-parchment font-semibold">{g.opponent_name || 'TBD'}</span></span>
                      </div>
                      <p className="text-xs text-stone-500 dark:text-zinc-400 mt-0.5">
                        {showFormatOnRow && <>{g.format} · </>}Captain{' '}
                        {captain
                          ? <PlayerNameLink name={captain.name} playerId={captain.id} cricHeroesUrl={captain.cricheroes_url} className="text-blue-700 dark:text-blue-400" />
                          : 'Unassigned'}
                      </p>
                    </div>
                    <span className={`${c.bg} ${c.text} text-[11.5px] font-bold px-2.5 py-1 rounded-full flex-shrink-0 text-center`}>
                      {gs === '—' ? 'first' : `${gs} gap`}
                    </span>
                  </div>
                )
                // Links into the Hub's own match page (scorecard synced there) rather
                // than out to CricHeroes — keeps captains self-reliant on the Hub.
                return (
                  <Link key={g.id} href={`/matches/history/${g.id}`}
                    className="block bg-white dark:bg-ink-3 border border-parchment-3 dark:border-ink-5 rounded-2xl px-4 py-3.5 hover:border-gold-dim transition-colors">
                    {inner}
                  </Link>
                )
              })
        )}
        {activeTab === 'upcoming' && (
          upcoming.length === 0
            ? <p className="text-xs text-stone-500 dark:text-zinc-400 py-3">No upcoming games yet.</p>
            : upcoming.map(g => {
                const d  = parseISO(g.game_date)
                const gs = gapLabelFor(g)
                const c  = gapColors(gs)
                const inner = (
                  <div className="flex items-center gap-3.5">
                    <div className="text-center w-11 flex-shrink-0">
                      <p className="font-cinzel text-xl font-extrabold text-ink dark:text-parchment leading-none">{format(d, 'd')}</p>
                      <p className="text-[11px] font-semibold text-stone-500 dark:text-zinc-400 uppercase mt-1">{format(d, 'MMM')}</p>
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-[13.5px] font-bold text-ink dark:text-parchment">{format(d, 'EEE')} · {g.slot_time}</p>
                      <p className="text-xs text-stone-500 dark:text-zinc-400 mt-0.5">vs <span className="text-ink dark:text-parchment font-semibold">{g.opponent_name || 'TBD'}</span></p>
                      {showFormatOnRow && <p className="text-xs text-stone-500 dark:text-zinc-400 mt-0.5">{g.format}</p>}
                    </div>
                    <span className={`${c.bg} ${c.text} text-[11.5px] font-bold px-2.5 py-1 rounded-full flex-shrink-0 text-center`}>
                      {gs === '—' ? 'first' : `${gs} gap`}
                    </span>
                  </div>
                )
                return g.cricheroes_url ? (
                  <a key={g.id} href={g.cricheroes_url} target="_blank" rel="noopener noreferrer"
                    className="block bg-white dark:bg-ink-3 border border-parchment-3 dark:border-ink-5 rounded-2xl px-4 py-3.5 hover:border-gold-dim transition-colors">
                    {inner}
                  </a>
                ) : (
                  <div key={g.id} className="bg-white dark:bg-ink-3 border border-parchment-3 dark:border-ink-5 rounded-2xl px-4 py-3.5">
                    {inner}
                  </div>
                )
              })
        )}
        {activeTab === 'unbooked' && (
          unbooked === 0
            ? <p className="text-xs text-stone-500 dark:text-zinc-400 py-3">No unbooked games — fully booked.</p>
            : (
              <div className="bg-parchment-2 dark:bg-ink-3 border border-parchment-3 dark:border-ink-5 rounded-2xl px-4 py-3">
                <p className="text-xs font-semibold text-stone-600 dark:text-zinc-400">
                  ○ {unbooked} unbooked game{unbooked !== 1 ? 's' : ''} — date &amp; slot not yet booked.
                  See the organiser share page for suggested open dates.
                </p>
              </div>
            )
        )}
      </div>
    </div>
  )
}

// ── Slot balance — grouped by day (warm-light cards) ─────────────────
function SlotBalanceByDay({
  slotCounts, slotTargets, maxSlotCount, activeFormats, isSlotImbalanced, dominantSlot, gamesLength,
}: {
  slotCounts: Record<SlotKey, number>
  slotTargets: Record<SlotKey, number>
  maxSlotCount: number
  activeFormats: string[]
  isSlotImbalanced: boolean
  dominantSlot: string
  gamesLength: number
}) {
  const days: Array<'Sat' | 'Sun'> = ['Sat', 'Sun']
  return (
    <div className="px-4 pt-6 pb-2">
      <p className="text-[15px] font-bold text-ink dark:text-parchment mb-3">Slot balance across this tournament</p>
      <p className="text-[11.5px] text-stone-500 dark:text-zinc-400 -mt-2 mb-3">
        Target per slot is the league's total games split evenly across every valid slot.
      </p>
      <div className="flex flex-col gap-3">
        {days.map(day => {
          // Only slots valid for this tournament's actual format(s) — cuts N/A rows to save space
          const rows = ALL_SLOTS.filter(s => s.day === day && s.validFor.some(f => activeFormats.includes(f)))
          return (
            <div key={day} className="bg-white dark:bg-ink-3 border border-parchment-3 dark:border-ink-5 rounded-2xl px-3.5 pb-1">
              <p className="text-xs font-bold uppercase tracking-wide text-stone-500 dark:text-zinc-400 pt-2.5 pb-1.5">{day}</p>
              {rows.map(s => {
                const k: SlotKey = `${s.day}-${s.time}`
                const count      = slotCounts[k]
                const target     = slotTargets[k] ?? 0
                const metTarget  = target > 0 && count >= target
                const pct        = target > 0
                  ? Math.max(count > 0 ? 12 : 0, Math.round((Math.min(count, target) / target) * 100))
                  : (count > 0 ? Math.max(12, Math.round((count / maxSlotCount) * 100)) : 0)
                return (
                  <div key={k} className="flex items-center gap-3 py-1.5 border-t border-parchment-2 first:border-t-0">
                    <span className="w-[52px] flex-shrink-0 text-[12.5px] font-semibold text-stone-700 dark:text-zinc-300">{s.time}</span>
                    <div className="flex-1 h-2 bg-parchment-2 dark:bg-ink-3 rounded-full overflow-hidden">
                      {count > 0 && (
                        <div className={`h-full rounded-full ${metTarget ? 'bg-emerald-600' : 'bg-amber-600'}`}
                          style={{ width: `${pct}%` }} />
                      )}
                    </div>
                    <span className="w-[42px] flex-shrink-0 text-sm font-extrabold text-ink dark:text-parchment text-right" style={{ fontVariantNumeric: 'tabular-nums' }}>
                      {target > 0 ? `${count}/${target}` : count}
                    </span>
                  </div>
                )
              })}
            </div>
          )
        })}
      </div>
      {isSlotImbalanced && (
        <p className="text-xs text-blue-700 dark:text-blue-400 mt-2.5">
          ↗ {dominantSlot} has {maxSlotCount} of {gamesLength} games — unbooked games should favour other slots
        </p>
      )}
    </div>
  )
}

type TournamentTab = 'ongoing' | 'upcoming' | 'completed'
const TOURNAMENT_TABS: { key: TournamentTab; label: string }[] = [
  { key: 'ongoing', label: 'Ongoing' },
  { key: 'upcoming', label: 'Upcoming' },
  { key: 'completed', label: 'Completed' },
]

// ── Root client component ──────────────────────────────────────────
type SortKey = 'az' | 'quiet' | 'league_left' | 'unbooked' | 'captain' | 'recent'
const SORT_OPTIONS: { key: SortKey; label: string }[] = [
  { key: 'az',          label: 'Name (A–Z)' },
  { key: 'quiet',       label: 'Longest without a game' },
  { key: 'league_left', label: 'Fewest league games left' },
  { key: 'unbooked',    label: 'Most games still to book' },
  { key: 'captain',     label: 'Captain (A–Z)' },
  { key: 'recent',      label: 'Most recently played' },
]

export function TournamentPlannerClient({
  bookings, announcedBookingIds, captains, today, viewerRole, tournamentPlayersMap, tournamentStatsMap, bookingCaptainMap,
  knockoutHoldsByTournament, emptyTournaments,
}: Props) {
  const announcedSet = useMemo(() => new Set(announcedBookingIds), [announcedBookingIds])
  const router = useRouter()
  const [busyId, setBusyId] = useState<string | null>(null)
  const [actionError, setActionError] = useState('')

  // Admin answer to "did we qualify / still a chance?" — keeps the tournament
  // open and switches the card to "waiting on the next stage".
  async function setAwaiting(id: string) {
    setBusyId(id); setActionError('')
    const res = await fetch('/api/tournaments', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, awaiting_next_stage_since: today }),
    })
    if (res.ok) router.refresh()
    else setActionError((await res.json().catch(() => ({}))).error ?? 'Could not update the tournament.')
    setBusyId(null)
  }

  // Admin-only. Completion is a deliberate call, never inferred (one-day cups aside).
  async function setCompleted(id: string, done: boolean) {
    const name = tournamentMap.get(id)?.tournament.name ?? 'this tournament'
    const msg = done ? `Mark "${name}" as completed? It will leave Needs Attention.` : `Reopen "${name}"?`
    if (!window.confirm(msg)) return
    // Completed date = the tournament's last game, not the day it was closed.
    const dates = (tournamentMap.get(id)?.games ?? []).map(g => g.game_date).sort()
    const lastGameDate = dates.length > 0 ? dates[dates.length - 1] : today
    setBusyId(id); setActionError('')
    const res = await fetch('/api/tournaments', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, completed_at: done ? lastGameDate : null }),
    })
    if (res.ok) router.refresh()
    else setActionError((await res.json().catch(() => ({}))).error ?? 'Could not update the tournament.')
    setBusyId(null)
  }
  // null = not chosen yet; resolves to Ongoing, or the first non-empty tab.
  const [chosenTab, setChosenTab] = useState<TournamentTab | null>(null)
  const [chosenSort, setChosenSort] = useState<SortKey | null>(null)

  // "view" click from a Captain Bandwidth tournament card — scrolls to and expands
  // the matching TournamentBlock below. Token bumps on every click (even repeat
  // clicks on the same tournament) so a manually re-collapsed block reopens too.
  const [expandRequest, setExpandRequest] = useState<{ id: string; token: number } | null>(null)
  const expandTokenRef = useRef(0)

  const tournamentMap = useMemo(() => {
    const map = new Map<string, { tournament: TournamentInfo; games: Booking[] }>()
    bookings.forEach(b => {
      if (!b.tournament) return
      const tid = b.tournament.id
      if (!map.has(tid)) map.set(tid, { tournament: b.tournament, games: [] })
      map.get(tid)!.games.push(b)
    })
    // Zero-booking tournaments never appear in `bookings` at all — add them
    // as empty entries so a brand-new tournament still shows up below.
    emptyTournaments.forEach(t => {
      if (!map.has(t.id)) map.set(t.id, { tournament: t, games: [] })
    })
    return map
  }, [bookings, emptyTournaments])

  // Classified + sorted independent of the show/hide filters, so the filter
  // cards below can display a true count per bucket regardless of which
  // buckets are currently shown.
  const classifiedTournaments = useMemo(() =>
    Array.from(tournamentMap.values())
      .map(({ tournament, games }) => {
        const playedGames = games.filter(g => g.played)
        // Set by the admin, or by page.tsx for a one-day cup whose day has passed.
        const tab: TournamentTab = tournament.completed_at ? 'completed' : playedGames.length === 0 ? 'upcoming' : 'ongoing'
        const assessment = assessPace(tournament, games, today, viewerRole.isAdmin)
        const needsAttention = tab !== 'completed' && assessment.rank < FINE_RANK

        return { tournament, games, tab, assessment, needsAttention }
      }),
    [tournamentMap, today, viewerRole.isAdmin]
  )

  const tournamentCounts = useMemo(() => ({
    ongoing:   classifiedTournaments.filter(t => t.tab === 'ongoing').length,
    upcoming:  classifiedTournaments.filter(t => t.tab === 'upcoming').length,
    completed: classifiedTournaments.filter(t => t.tab === 'completed').length,
  }), [classifiedTournaments])

  const attentionList = useMemo(() =>
    classifiedTournaments
      .filter(t => t.needsAttention)
      .sort((a, b) => a.assessment.rank - b.assessment.rank || a.assessment.lastGameDate.localeCompare(b.assessment.lastGameDate)),
    [classifiedTournaments]
  )

  const activeTab: TournamentTab = chosenTab
    ?? (tournamentCounts.ongoing > 0 ? 'ongoing' : tournamentCounts.upcoming > 0 ? 'upcoming' : tournamentCounts.completed > 0 ? 'completed' : 'ongoing')

  const sortKey: SortKey = chosenSort ?? (activeTab === 'completed' ? 'recent' : 'az')

  // Within a tab: the admin's chosen order, ties broken by name. A tournament
  // missing the sorted value (no games yet, no captain, no league target)
  // always goes last.
  const sortedTournaments = useMemo(() => {
    const NONE = Number.POSITIVE_INFINITY
    const leagueLeft = (t: typeof classifiedTournaments[number]) => {
      const total = t.tournament.total_league_games
      if (total == null) return NONE
      const played = t.games.filter(g => g.stage_type !== 'knockout' && g.played).length
      return Math.max(0, total - played)
    }
    const byName = (a: typeof classifiedTournaments[number], b: typeof classifiedTournaments[number]) =>
      a.tournament.name.localeCompare(b.tournament.name)
    const hasGames = (t: typeof classifiedTournaments[number]) => t.games.length > 0
    return classifiedTournaments
      .filter(t => t.tab === activeTab)
      .sort((a, b) => {
        switch (sortKey) {
          case 'quiet':
            // oldest last game first; never-played tournaments last
            if (hasGames(a) !== hasGames(b)) return hasGames(a) ? -1 : 1
            return a.assessment.lastGameDate.localeCompare(b.assessment.lastGameDate) || byName(a, b)
          case 'recent':
            if (hasGames(a) !== hasGames(b)) return hasGames(a) ? -1 : 1
            return b.assessment.lastGameDate.localeCompare(a.assessment.lastGameDate) || byName(a, b)
          case 'league_left': {
            const x = leagueLeft(a), y = leagueLeft(b)
            return x === y ? byName(a, b) : x < y ? -1 : 1
          }
          case 'unbooked':
            return b.assessment.unbooked - a.assessment.unbooked || byName(a, b)
          case 'captain': {
            const an = a.tournament.captains?.name, bn = b.tournament.captains?.name
            if (!an !== !bn) return an ? -1 : 1
            return (an ?? '').localeCompare(bn ?? '') || byName(a, b)
          }
          default:
            return byName(a, b)
        }
      })
  }, [classifiedTournaments, activeTab, sortKey, today])

  function handleViewTournament(tournamentId: string) {
    // Make sure the tab holding this tournament is the one showing, so the
    // block exists to scroll to.
    const entry = classifiedTournaments.find(t => t.tournament.id === tournamentId)
    if (entry) setChosenTab(entry.tab)

    expandTokenRef.current += 1
    setExpandRequest({ id: tournamentId, token: expandTokenRef.current })
    requestAnimationFrame(() => scrollToTournament(tournamentId))
  }

  const isCaptainView    = viewerRole.isCaptain && !!viewerRole.captainId
  const myTournaments    = isCaptainView
    ? sortedTournaments.filter(({ tournament }) => tournament?.captain_id === viewerRole.captainId)
    : sortedTournaments
  const otherTournaments = isCaptainView
    ? sortedTournaments.filter(({ tournament }) => tournament?.captain_id !== viewerRole.captainId)
    : []

  return (
    <div>
      {attentionList.length > 0 && (
        <section className="mb-8">
          <h2 className="font-cinzel text-xl font-bold text-gold-dim mb-1">Needs Attention</h2>
          <p className="font-rajdhani text-sm text-stone-500 dark:text-zinc-400 mb-3">
            {viewerRole.isAdmin
              ? 'Pace issues, finished league stages and dormant tournaments. Nothing closes automatically — close a tournament when you decide it is over.'
              : 'Tournaments not moving at a good pace — tap one to open it.'}
          </p>
          {actionError && <p className="font-rajdhani text-sm text-red-600 dark:text-red-400 mb-2">{actionError}</p>}
          <div className="flex flex-col gap-2">
            {attentionList.map(({ tournament, assessment }) => (
              <div key={tournament.id}
                className={`rounded-xl border px-4 py-3 ${assessment.pill.bg} ${
                  assessment.kind === 'slow' ? 'border-red-300 dark:border-red-800'
                  : assessment.kind === 'league_done' || assessment.kind === 'awaiting_next' ? 'border-blue-300 dark:border-blue-800'
                  : assessment.kind === 'knockout_won' ? 'border-emerald-300 dark:border-emerald-800'
                  : assessment.kind === 'knockout_lost' ? 'border-rose-300 dark:border-rose-800'
                  : assessment.kind === 'dormant' ? 'border-stone-300 dark:border-ink-5'
                  : 'border-amber-300 dark:border-amber-800'}`}>
                <button type="button" onClick={() => handleViewTournament(tournament.id)} className="w-full text-left">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-cinzel text-sm font-bold text-ink dark:text-parchment truncate">{tournament.name}</span>
                    <span className={`font-rajdhani text-[10px] font-bold uppercase tracking-widest flex-shrink-0 ${assessment.pill.txt}`}>{assessment.pill.label}</span>
                  </div>
                  <p className="font-rajdhani text-sm font-semibold text-ink dark:text-parchment mt-1">{assessment.title}</p>
                  <p className="font-rajdhani text-xs text-stone-600 dark:text-zinc-400 mt-0.5">
                    {tournament.captains ? `${tournament.captains.name} · ` : ''}{assessment.reason}
                  </p>
                </button>
                {viewerRole.isAdmin && assessment.kind && ['league_done', 'dormant', 'knockout_won', 'knockout_lost', 'awaiting_next'].includes(assessment.kind) && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {(assessment.kind === 'league_done' || (assessment.kind === 'knockout_lost' && !assessment.isFinal)) && (
                      <button type="button" disabled={busyId === tournament.id} onClick={() => setAwaiting(tournament.id)}
                        className="font-rajdhani text-xs font-bold px-3 py-1.5 rounded-full border border-emerald-600 text-emerald-700 dark:text-emerald-400 disabled:opacity-50">
                        {assessment.kind === 'league_done' ? 'Yes, qualified — waiting for knockouts' : 'Still a chance — keep open'}
                      </button>
                    )}
                    {((assessment.kind === 'knockout_won' && !assessment.isFinal) || assessment.kind === 'awaiting_next') && (
                      <Link href="/admin/soft-blocks/new"
                        className="font-rajdhani text-xs font-bold px-3 py-1.5 rounded-full border border-emerald-600 text-emerald-700 dark:text-emerald-400">
                        Reserve next stage
                      </Link>
                    )}
                    <button type="button" disabled={busyId === tournament.id} onClick={() => setCompleted(tournament.id, true)}
                      className="font-rajdhani text-xs font-bold px-3 py-1.5 rounded-full bg-amber-600 text-white disabled:opacity-50">
                      {busyId === tournament.id ? 'Saving…'
                        : assessment.kind === 'league_done' ? 'No — run is over, mark completed'
                        : (assessment.kind === 'knockout_won' && !assessment.isFinal) || assessment.kind === 'knockout_lost' || assessment.kind === 'awaiting_next' ? 'Run is over — mark completed'
                        : 'Mark completed'}
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      <BandwidthSection
        captains={captains}
        bookings={bookings}
        announcedSet={announcedSet}
        today={today}
        viewerCaptainId={viewerRole.captainId}
        isAdmin={viewerRole.isAdmin}
        onViewTournament={handleViewTournament}
      />

      <section>
        <h2 className="font-cinzel text-xl font-bold text-gold-dim mb-1">By Tournament</h2>
        <p className="font-rajdhani text-sm text-stone-500 dark:text-zinc-400 mb-4">
          Tournaments that need attention are listed under Needs Attention above.
        </p>

        {/* Segmented tabs — same pill control as Upcoming / Past Matches */}
        <div className="flex rounded-full p-1 gap-1 max-w-md mb-5 bg-parchment-2 dark:bg-ink-3 border border-parchment-3 dark:border-ink-5">
          {TOURNAMENT_TABS.map(({ key, label }) => {
            const active = activeTab === key
            const attn = attentionList.filter(t => t.tab === key).length
            return (
              <button key={key} type="button" onClick={() => setChosenTab(key)}
                className={`flex-1 text-center font-rajdhani text-sm font-bold py-2 rounded-full transition-colors ${
                  active ? 'bg-amber-600 text-white' : 'text-stone-500 dark:text-zinc-400'
                }`}>
                {label} · {tournamentCounts[key]}
                {attn > 0 && <span className={`ml-1 ${active ? 'text-white' : 'text-red-600 dark:text-red-400'}`}>●</span>}
              </button>
            )
          })}
        </div>
        <div className="flex items-center gap-2 mb-4">
          <label htmlFor="tp-sort" className="font-rajdhani text-[10px] uppercase tracking-widest text-stone-500 dark:text-zinc-400">Sort by</label>
          <select id="tp-sort" value={sortKey} onChange={e => setChosenSort(e.target.value as SortKey)}
            className="font-rajdhani text-sm font-semibold rounded-lg px-3 py-1.5 bg-white dark:bg-ink-3 text-ink dark:text-parchment border border-parchment-3 dark:border-ink-5">
            {SORT_OPTIONS.map(o => <option key={o.key} value={o.key}>{o.label}</option>)}
          </select>
        </div>
        {sortedTournaments.length === 0 ? (
          <p className="font-rajdhani text-sm text-stone-500 dark:text-zinc-400">
            No {activeTab} tournaments.
          </p>
        ) : (
          <>
            {isCaptainView && myTournaments.length > 0 && (
              <>
                <p className="font-rajdhani text-[10px] uppercase tracking-widest text-stone-500 dark:text-zinc-400 mb-3">Your tournaments</p>
                {myTournaments.map(({ tournament, games }) => (
                  <TournamentBlock key={tournament.id} tournament={tournament} games={games}
                    announcedSet={announcedSet} today={today}
                    isAdmin={viewerRole.isAdmin} isGC={viewerRole.isGC}
                    players={tournamentPlayersMap[tournament.id] ?? []}
                    stats={tournamentStatsMap[tournament.id] ?? {}}
                    bookingCaptainMap={bookingCaptainMap}
                    knockoutHold={knockoutHoldsByTournament[tournament.id] ?? null}
                    forceOpenToken={expandRequest?.id === tournament.id ? expandRequest.token : undefined}
                    onSetCompleted={viewerRole.isAdmin ? setCompleted : undefined} busy={busyId === tournament.id} />
                ))}
                {otherTournaments.length > 0 && (
                  <p className="font-rajdhani text-[10px] uppercase tracking-widest text-stone-500 dark:text-zinc-400 mt-6 mb-3">Other tournaments</p>
                )}
              </>
            )}
            {(isCaptainView ? otherTournaments : sortedTournaments).map(({ tournament, games }) => (
              <TournamentBlock key={tournament.id} tournament={tournament} games={games}
                announcedSet={announcedSet} today={today}
                isAdmin={viewerRole.isAdmin} isGC={viewerRole.isGC}
                players={tournamentPlayersMap[tournament.id] ?? []}
                stats={tournamentStatsMap[tournament.id] ?? {}}
                bookingCaptainMap={bookingCaptainMap}
                forceOpenToken={expandRequest?.id === tournament.id ? expandRequest.token : undefined}
                    onSetCompleted={viewerRole.isAdmin ? setCompleted : undefined} busy={busyId === tournament.id} />
            ))}
          </>
        )}
      </section>
    </div>
  )
}