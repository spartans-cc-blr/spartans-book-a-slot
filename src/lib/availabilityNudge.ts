// src/lib/availabilityNudge.ts
//
// Core logic for the Sun 8pm → Wed 8pm availability nudge cadence.
// Reminds players to mark availability for `nextLockWeekend` — the Sat/Sun
// pair that the upcoming Thursday 08:00 IST lock-availability cron will freeze.
//
// Shared by:
//   - src/app/api/cron/availability-nudge/route.ts (sends pushes, writes the log)
//   - src/app/(home)/page.tsx (read-only "matches your pattern" dashboard section)
//
// Copy rules (hard constraints — see push_notifications spec):
//   - Always name the explicit date, never "this weekend"
//   - No scarcity / social-proof / comparative language, no raw counts
//   - Deadline framing ("locks tomorrow at 8am") is the one factual exception
//
// Out of scope for this pass: the "discovery" themes (format stretch / novel
// slot) — the spec describes them as an at-most-once-per-cycle addition with
// no defined trigger day, separate from this Sun–Wed cadence.

import { createServiceClient } from '@/lib/supabase'
import { NO_MUTES, isNudgeDayMuted, isNudgeThemeMuted, type MutedSet } from '@/lib/notificationPrefs'
import { getMutedKeys } from '@/lib/notificationPrefsServer'
import type { BookingLeaderInfo, LeaderMetric } from '@/lib/nudgeLeaderboard'
import { attachGroundTournamentInfo, getBookingLeaders } from '@/lib/nudgeLeaderboard'
import type { RematchRecallInfo } from '@/lib/nudgeRematch'
import { getRematchRecalls } from '@/lib/nudgeRematch'
import { fetchAllPages } from '@/lib/fetchAllPages'

type ServiceClient = ReturnType<typeof createServiceClient>

export const MIN_HISTORY_SAMPLE = 6

export type NudgeTheme =
  | 'habitual'
  | 'same_format_new_slot'
  | 'tournament_eligibility'
  | 'gap_reminder'
  | 'leaderboard_leader'
  | 'rematch_recall'
  | 'rematch_ready'
  | 'reactivation_1'
  | 'reactivation_2'
  | 'deadline'

// Priority order tried fresh each day for active players with enough
// history — replaces the old fixed dow-locked mapping (Fix 7). Themes
// already used this week are skipped; gap_reminder is the unconditional
// fallback (matches any remaining gap), which is what guarantees a nudge
// every day rather than going silent when today's "expected" theme happens
// not to match any current gap.
const ACTIVE_THEME_PRIORITY: readonly Exclude<NudgeTheme, 'deadline' | 'reactivation_1' | 'reactivation_2' | 'leaderboard_leader' | 'rematch_recall' | 'rematch_ready'>[] = [
  'habitual',
  'same_format_new_slot',
  'tournament_eligibility',
  'gap_reminder',
]

export interface NudgeBooking {
  id: string
  game_date: string          // YYYY-MM-DD
  slot_time: string
  match_time: string  // DB-guaranteed non-null — see src/lib/matchStatus.ts
  format: string
  tournament_id: string | null
  tournament_name: string | null
  // Opponent master identity (migration 077 — see features/team-stats.md
  // §5). opponent_id is the resolved `opponents.id` when this booking has
  // one (via the bookings.opponent_id FK); opponent_name is the display
  // name to use regardless — the opponent master's own name when linked,
  // falling back to the booking's free-text opponent_name otherwise. Only
  // the 'rematch_recall' theme reads opponent_id.
  opponent_id: string | null
  opponent_name: string | null
  // Populated by nudgeLeaderboard.ts's attachGroundTournamentInfo() only —
  // fetchNextLockWeekendBookings() leaves these null/false so every other
  // theme's code path doesn't have to pull leaderboard-only fields it
  // doesn't need. Only the 'leaderboard_leader' theme reads them.
  ground_id: string | null
  ground_name: string | null
  // Despite the name (kept as-is to avoid a wider rename), this is the
  // combined practice signal — this booking's own is_practice flag OR its
  // tournament's, resolved together by attachGroundTournamentInfo(). See
  // features/practice-games.md.
  tournament_is_practice: boolean
}

export interface NudgeCandidate {
  playerId: string
  booking: NudgeBooking
  theme: Exclude<NudgeTheme, 'deadline' | 'leaderboard_leader' | 'rematch_recall' | 'rematch_ready'>
}

// A player who's the leading MVP/run-scorer/wicket-taker/dismissals at this
// booking's ground and/or tournament — see nudgeLeaderboard.ts. Kept as its
// own candidate shape (same precedent as DeadlineNudgeCandidate) because it
// carries `leaderInfo`, which buildNudgeCopy()'s theme+booking-only switch
// has no use for.
export interface LeaderboardLeaderCandidate {
  playerId: string
  theme: 'leaderboard_leader'
  booking: NudgeBooking
  leaderInfo: BookingLeaderInfo
}

// A player's own best past performance against this specific upcoming
// opponent — see nudgeRematch.ts. Same precedent as LeaderboardLeaderCandidate:
// carries `info`, which buildNudgeCopy()'s theme+booking-only switch has no
// use for.
export interface RematchRecallCandidate {
  playerId: string
  theme: 'rematch_recall'
  booking: NudgeBooking
  info: RematchRecallInfo
}

// The counterpart to RematchRecallCandidate for a player who has ALREADY
// marked themselves available (Y/O/E) for the booking in question — see
// pickRematchReadyCandidate() below. Never produced for a booking that's
// still a gap; a player either gets asked to mark availability
// ('rematch_recall') or, once they already have, hyped up to repeat the
// performance ('rematch_ready') — never both for the same booking.
export interface RematchReadyCandidate {
  playerId: string
  theme: 'rematch_ready'
  booking: NudgeBooking
  info: RematchRecallInfo
}

// Wednesday is a last-chance warning, not an invitation to one opportunity —
// it must name every booking the player still has a gap on, not just one.
// `representativeBooking` exists only so the caller has a single booking_id
// to write to availability_nudge_log (the idempotency guard is per-day, not
// per-booking) and a single deep link for the push; the actual copy is built
// from the full `gapBookings` list via buildDeadlineCopy().
export interface DeadlineNudgeCandidate {
  playerId: string
  theme: 'deadline'
  representativeBooking: NudgeBooking
  gapBookings: NudgeBooking[]
}

interface PlayerHistory {
  hasEnoughSample: boolean
  favoriteDow: number | null     // 0=Sun..6=Sat
  favoriteSlot: string | null
  favoriteFormat: string | null
  tournamentIdsWithResponse: Set<string>
}

export interface PriorNudge {
  bookingId: string
  slotTime: string
}

// ── Date / label helpers ────────────────────────────────────────────────────

function formatReportingTime(matchTime: string): string {
  const [h, m] = matchTime.split(':').map(Number)
  const totalMinutes = h * 60 + m - 15   // reporting time is 15 min before kickoff
  const rh = Math.floor(totalMinutes / 60)
  const rm = totalMinutes % 60
  const period = rh >= 12 ? 'PM' : 'AM'
  const hour12 = rh % 12 || 12
  return `${hour12}${rm > 0 ? `:${String(rm).padStart(2, '0')}` : ''} ${period}`
}

function formatNudgeDateOnly(booking: NudgeBooking): string {
  const d = new Date(booking.game_date + 'T00:00:00')
  return d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })
}

export function formatNudgeDateTime(booking: NudgeBooking): string {
  const timeLabel = formatReportingTime(booking.match_time)
  return `${formatNudgeDateOnly(booking)}, ${timeLabel}`
}

// ── nextLockWeekend — mirrors lock-availability cron's own Sat/Sun calc ────
// Thursday cron: saturday = thursday+2, sunday = thursday+3.
// From any day Sun(0)..Wed(3), the next Thursday is (4 - dow) days out.
export function getNextLockWeekendDates(now = new Date()) {
  const dow = now.getDay()
  const daysUntilThursday = ((4 - dow) % 7 + 7) % 7 || 7
  const thursday = new Date(now)
  thursday.setDate(now.getDate() + daysUntilThursday)
  const saturday = new Date(thursday)
  saturday.setDate(thursday.getDate() + 2)
  const sunday = new Date(saturday)
  sunday.setDate(saturday.getDate() + 1)
  return {
    saturday: saturday.toISOString().split('T')[0],
    sunday: sunday.toISOString().split('T')[0],
    dow,
  }
}

// ── Historical frequency — Y/O/E responses only (genuine-willingness signal) ─
// L (deliberate unavailability) and blank (no data) are excluded.
export async function buildPlayerHistories(
  supabase: ServiceClient,
  playerIds: string[]
): Promise<Map<string, PlayerHistory>> {
  const map = new Map<string, PlayerHistory>()
  if (!playerIds.length) return map

  // bookings.status filtered to 'confirmed' — otherwise a cancelled
  // (rescheduled-away) booking's availability response still counts toward
  // this player's habitual day/slot/format pattern, skewing which theme
  // pickNudgeCandidate() picks off a game that never actually happened.
  //
  // Paged, not one request (fixed Dec 2026): roster-wide this is ~1,500+
  // rows and PostgREST silently caps a response at 1000, which dropped a
  // third of every history (wrong "you haven't featured in X yet" nudges,
  // and real regulars pushed under MIN_HISTORY_SAMPLE into reactivation
  // copy). A query error now throws instead of reading as "no history"; the
  // cron route catches it and alerts GC.
  type Row = {
    player_id: string
    bookings: { slot_time: string; format: string; game_date: string; tournament_id: string | null }
  }

  const data = await fetchAllPages<Row>(() => supabase
    .from('availability')
    .select('player_id, response, bookings!inner(slot_time, format, game_date, tournament_id)')
    .in('player_id', playerIds)
    .in('response', ['Y', 'O', 'E'])
    .eq('bookings.status', 'confirmed')
    .order('id', { ascending: true }),
    'buildPlayerHistories')

  const byPlayer = new Map<string, Row[]>()
  for (const row of data) {
    const list = byPlayer.get(row.player_id) ?? []
    list.push(row)
    byPlayer.set(row.player_id, list)
  }

  for (const playerId of playerIds) {
    const rows = byPlayer.get(playerId) ?? []
    const dowSlotCounts = new Map<string, number>()
    const formatCounts = new Map<string, number>()
    const tournamentIds = new Set<string>()

    for (const row of rows) {
      const dow = new Date(row.bookings.game_date + 'T00:00:00').getDay()
      const key = `${dow}|${row.bookings.slot_time}`
      dowSlotCounts.set(key, (dowSlotCounts.get(key) ?? 0) + 1)
      formatCounts.set(row.bookings.format, (formatCounts.get(row.bookings.format) ?? 0) + 1)
      if (row.bookings.tournament_id) tournamentIds.add(row.bookings.tournament_id)
    }

    let favoriteDow: number | null = null
    let favoriteSlot: string | null = null
    let bestDowSlotCount = 0
    dowSlotCounts.forEach((count, key) => {
      if (count > bestDowSlotCount) {
        bestDowSlotCount = count
        const [dowStr, slot] = key.split('|')
        favoriteDow = Number(dowStr)
        favoriteSlot = slot
      }
    })

    let favoriteFormat: string | null = null
    let bestFormatCount = 0
    formatCounts.forEach((count, format) => {
      if (count > bestFormatCount) {
        bestFormatCount = count
        favoriteFormat = format
      }
    })

    map.set(playerId, {
      hasEnoughSample: rows.length >= MIN_HISTORY_SAMPLE,
      favoriteDow,
      favoriteSlot,
      favoriteFormat,
      tournamentIdsWithResponse: tournamentIds,
    })
  }

  return map
}

// Returns every gap booking that satisfies `theme`'s condition, or null if
// none do. gap_reminder has no condition beyond "a gap exists" — it always
// matches every remaining gap booking, which is what makes it a true
// fallback of last resort in the priority loop below.
function matchThemesCandidates(
  theme: Exclude<NudgeTheme, 'deadline' | 'reactivation_1' | 'reactivation_2' | 'leaderboard_leader' | 'rematch_recall' | 'rematch_ready'>,
  gapBookings: NudgeBooking[],
  history: PlayerHistory
): NudgeBooking[] {
  switch (theme) {
    case 'habitual':
      return gapBookings.filter(b =>
        new Date(b.game_date + 'T00:00:00').getDay() === history.favoriteDow &&
        b.slot_time === history.favoriteSlot
      )
    case 'same_format_new_slot':
      return gapBookings.filter(b => b.format === history.favoriteFormat)
    case 'tournament_eligibility':
      return gapBookings.filter(b => !!b.tournament_id && !history.tournamentIdsWithResponse.has(b.tournament_id))
    case 'gap_reminder':
      return gapBookings
  }
}

// Among a theme's matching bookings, prefer one not yet referenced by an
// earlier nudge this week — spreads coverage across a player's gaps instead
// of repeatedly naming the same booking under different themes when
// alternatives exist. Soft preference: falls back to a previously-
// referenced booking once every match has already been mentioned once.
function pickPreferredBooking(matches: NudgeBooking[], referencedBookingIds: Set<string>): NudgeBooking {
  return matches.find(b => !referencedBookingIds.has(b.id)) ?? matches[0]
}

// ── Candidate selection — one theme/booking per player per day ─────────────
// dow: 0=Sun, 1=Mon, 2=Tue, 3=Wed. gapBookings must already be filtered to
// bookings this player has NOT responded to (any of Y/O/E/L counts as answered).
export function pickNudgeCandidate(
  dow: number,
  playerId: string,
  playerStatus: 'active' | 'inactive',
  gapBookings: NudgeBooking[],
  history: PlayerHistory,
  priorNudgeThisWeek: PriorNudge | null,
  usedThemesThisWeek: Set<NudgeTheme>,
  referencedBookingIds: Set<string>,
  bookingLeaders: Map<string, BookingLeaderInfo[]>,
  rematchRecalls: Map<string, RematchRecallInfo[]>,
  // Notification kinds this player has switched off in My Notifications.
  // A muted theme is skipped (never "used up"), so the next applicable one
  // is tried. Reminder DAYS (Sun–Tue) are handled by the callers.
  muted: MutedSet = NO_MUTES
): NudgeCandidate | DeadlineNudgeCandidate | LeaderboardLeaderCandidate | RematchRecallCandidate | null {
  if (!gapBookings.length) return null

  // Wednesday — always fires if still unanswered, overrides theme choice,
  // and must cover every remaining gap booking (not just one): this is the
  // last nudge before the irreversible Thursday 8am lock, so unlike the
  // invitational Sun/Mon/Tue priority list below, it can't afford to warn
  // about only one of several open bookings. representativeBooking carries
  // the same reference used earlier in the week where possible, purely so
  // the daily log row / push deep-link has one concrete booking to point
  // at — the actual copy is built from the full gapBookings list.
  if (dow === 3) {
    if (isNudgeThemeMuted('deadline', muted)) return null
    const carried = priorNudgeThisWeek
      ? gapBookings.find(b => b.id === priorNudgeThisWeek.bookingId)
      : undefined
    const representativeBooking = carried ?? gapBookings[0]
    return { playerId, theme: 'deadline', representativeBooking, gapBookings }
  }

  // Ground/tournament leaderboard recognition — checked before the
  // reactivation/priority-list branches below since it applies regardless
  // of activity or history depth: being the club's leading wicket-taker at
  // a ground is a compelling hook on its own, not conditioned on recent
  // availability engagement. Still respects the once-per-week cap like
  // every other theme, and the same soft "prefer an unreferenced booking"
  // preference if the player leads at more than one of this week's gaps.
  if (!usedThemesThisWeek.has('leaderboard_leader') && !isNudgeThemeMuted('leaderboard_leader', muted)) {
    const leadingBookings = gapBookings.filter(b =>
      bookingLeaders.get(b.id)?.some(l => l.playerId === playerId)
    )
    if (leadingBookings.length) {
      const booking = pickPreferredBooking(leadingBookings, referencedBookingIds)
      const leaderInfo = bookingLeaders.get(booking.id)!.find(l => l.playerId === playerId)!
      return { playerId, booking, theme: 'leaderboard_leader', leaderInfo }
    }
  }

  // Rematch recall — a player's own best past performance against this
  // specific upcoming opponent (see nudgeRematch.ts). Same tier as
  // leaderboard_leader above: checked regardless of activity/history
  // depth, since it's an achievement callout rather than a habit-based
  // hook, and respects the same once-per-week cap and soft
  // unreferenced-booking preference.
  if (!usedThemesThisWeek.has('rematch_recall') && !isNudgeThemeMuted('rematch_recall', muted)) {
    const rematchBookings = gapBookings.filter(b =>
      rematchRecalls.get(b.id)?.some(r => r.playerId === playerId)
    )
    if (rematchBookings.length) {
      const booking = pickPreferredBooking(rematchBookings, referencedBookingIds)
      const info = rematchRecalls.get(booking.id)!.find(r => r.playerId === playerId)!
      return { playerId, booking, theme: 'rematch_recall', info }
    }
  }

  // Deliberate: inactive players always get generic reactivation copy,
  // regardless of how much habitual-pattern history they have. Presuming a
  // lapsed player still wants their old slot back is presumptuous — a plain
  // "come back anytime" is the safer re-engagement hook. Do not change this
  // to `playerStatus === 'inactive' && !history.hasEnoughSample` without a
  // product decision — see availability-nudge follow-up spec, Fix 3 Option A.
  // Unaffected by the Fix 7 priority list below — "first vs subsequent" is
  // derived from usedThemesThisWeek rather than dow, so it works no matter
  // which day this player's first nudge of the week actually lands on.
  const noHistory = playerStatus === 'inactive' || !history.hasEnoughSample
  if (noHistory) {
    if (isNudgeThemeMuted('reactivation_1', muted)) return null
    const booking = gapBookings[0]
    const theme = usedThemesThisWeek.size === 0 ? 'reactivation_1' : 'reactivation_2'
    return { playerId, booking, theme }
  }

  // Fix 7: try each theme in priority order, skipping whatever's already
  // been sent this week. Replaces the old fixed dow-locked mapping, which
  // returned null (no nudge at all that day) whenever today's "expected"
  // theme didn't happen to match any current gap.
  for (const theme of ACTIVE_THEME_PRIORITY) {
    if (usedThemesThisWeek.has(theme)) continue
    if (isNudgeThemeMuted(theme, muted)) continue
    const matches = matchThemesCandidates(theme, gapBookings, history)
    if (!matches.length) continue
    const booking = pickPreferredBooking(matches, referencedBookingIds)
    return { playerId, booking, theme }
  }

  // Only reachable if every applicable theme — including the unconditional
  // gap_reminder — has already been used on this player this week.
  return null
}

// ── rematch_ready — the counterpart to the rematch_recall branch inside
// pickNudgeCandidate() above, for a player who has ALREADY marked
// themselves available (Y/O/E — never L) for a booking they're a rematch
// recall performer on. Deliberately a separate, standalone function rather
// than another branch inside pickNudgeCandidate(): that function only ever
// receives gapBookings (unanswered), and this one only ever receives the
// opposite — bookings the player has already responded to positively — so
// the two can never fire for the same booking. Callers run this only once
// pickNudgeCandidate() has returned null for the player (no gap-driven
// nudge today), preserving the one-notification-per-day rule. ─────────────
export function pickRematchReadyCandidate(
  playerId: string,
  respondedBookings: NudgeBooking[],
  rematchRecalls: Map<string, RematchRecallInfo[]>,
  usedThemesThisWeek: Set<NudgeTheme>,
  referencedBookingIds: Set<string>,
  muted: MutedSet = NO_MUTES
): RematchReadyCandidate | null {
  if (!respondedBookings.length) return null
  if (usedThemesThisWeek.has('rematch_ready')) return null
  if (isNudgeThemeMuted('rematch_ready', muted)) return null

  const matches = respondedBookings.filter(b =>
    rematchRecalls.get(b.id)?.some(r => r.playerId === playerId)
  )
  if (!matches.length) return null

  const booking = pickPreferredBooking(matches, referencedBookingIds)
  const info = rematchRecalls.get(booking.id)!.find(r => r.playerId === playerId)!
  return { playerId, theme: 'rematch_ready', booking, info }
}

// ── Copy — self-referential only, explicit date always, no counts/scarcity ─
// 'deadline' is handled by the dedicated buildDeadlineCopy() below — it needs
// every remaining gap booking, not just one, so it isn't part of this switch.
export function buildNudgeCopy(theme: NudgeCandidate['theme'], booking: NudgeBooking): { title: string; body: string } {
  const dt = formatNudgeDateTime(booking)
  switch (theme) {
    case 'habitual':
      return {
        title: '🏏 Your usual slot is open',
        body: `Your usual slot — ${dt} — is open. You haven't marked your availability yet.`,
      }
    case 'same_format_new_slot':
      return {
        title: `🏏 ${booking.format} slot open`,
        body: `A ${booking.format} slot is open on ${dt} — same format you usually play.`,
      }
    case 'tournament_eligibility':
      return {
        title: '🏏 Stay eligible',
        body: `You haven't featured in ${booking.tournament_name ?? 'this tournament'} yet — ${dt} keeps you eligible if we reach the knockouts.`,
      }
    case 'reactivation_1':
      return {
        title: '🏏 Jump back in',
        body: `It's been a while, Spartans! A game's open on ${dt} — jump back in anytime.`,
      }
    case 'reactivation_2':
      return {
        title: '🏏 Still open',
        body: `Still open: ${dt}. Whenever you're ready to play again.`,
      }
    case 'gap_reminder':
      return {
        title: '🏏 Slot still open',
        body: `${dt} is still open — you haven't marked your availability yet.`,
      }
  }
}

const METRIC_LABELS: Record<LeaderMetric, string> = {
  mvp:        'MVP',
  runs:       'run-scorer',
  wickets:    'wicket-taker',
  dismissals: 'dismissals leader',
}

function joinWithAnd(items: string[]): string {
  if (items.length <= 1) return items[0] ?? ''
  if (items.length === 2) return `${items[0]} and ${items[1]}`
  return `${items.slice(0, -1).join(', ')}, and ${items[items.length - 1]}`
}

// Ground/tournament leaderboard recognition — deliberately an exception to
// the self-referential/no-comparison rule every other theme follows. Every
// other theme compares a player only to their own history; this one names
// an achievement relative to the rest of the club on purpose, the same way
// the separate Milestone Recognition feature does — "leading wicket-taker
// at X" is a flattering, specific hook, not the others'-response-count
// scarcity pattern the no-comparison rule was written to prevent.
export function buildLeaderCopy(booking: NudgeBooking, leaderInfo: BookingLeaderInfo): { title: string; body: string } {
  const dt = formatNudgeDateTime(booking)
  const clauses = leaderInfo.scopes.map(s => {
    const metrics = joinWithAnd(s.metrics.map(m => METRIC_LABELS[m]))
    const preposition = s.scope === 'ground' ? 'at' : 'in'
    return `${metrics} ${preposition} ${s.label}`
  })
  return {
    title: "🏆 You're the one to beat",
    body: `You're the leading ${joinWithAnd(clauses)} — ${dt} is coming up. Mark your availability!`,
  }
}

function formatRematchDateLabel(dateStr: string | null): string | null {
  if (!dateStr) return null
  const d = new Date(dateStr + 'T00:00:00')
  if (Number.isNaN(d.getTime())) return null
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })
}

// Rematch recall — deliberately an exception to the self-referential/
// no-comparison rule every other theme follows, same posture as
// buildLeaderCopy() above: this names a specific past achievement against
// a specific upcoming opponent, not an others'-response-count comparison.
// When a player has both a qualifying batting and bowling highlight
// (possibly from two different past meetings), both are named but only one
// scorecard is linked — the batting one takes precedence, since it's named
// first in the sentence either way. No URL in the body (removed November
// 2026): links in a push body are a spam signal for Chrome's notification
// filter, and tapping the push already opens the Hub.
export function buildRematchCopy(booking: NudgeBooking, info: RematchRecallInfo): { title: string; body: string } {
  const dt = formatNudgeDateTime(booking)
  const clauses: string[] = []
  let scorecardDateLabel: string | null = null
  let scorecardGround: string | null = null

  if (info.batting) {
    clauses.push(`scored ${info.batting.runs}${info.batting.notOut ? '*' : ''} off ${info.batting.balls} balls`)
    scorecardDateLabel = formatRematchDateLabel(info.batting.gameDate)
    scorecardGround = info.batting.ground
  }
  if (info.bowling) {
    clauses.push(`picked up a ${info.bowling.wickets}-wicket haul`)
    if (!info.batting) {
      scorecardDateLabel = formatRematchDateLabel(info.bowling.gameDate)
      scorecardGround = info.bowling.ground
    }
  }

  const whereWhen = [scorecardGround, scorecardDateLabel].filter(Boolean).join(', ')

  const body = [
    `${info.opponentName} are back on the calendar — and you've got history with them!`,
    `You ${joinWithAnd(clauses)} last time we met${whereWhen ? ` at ${whereWhen}` : ''}!`,
    `${dt} is coming up. Mark your availability!`,
  ].filter(Boolean).join(' ')

  return { title: '🔄 Rematch time!', body }
}

// rematch_ready — same achievement callout as buildRematchCopy() above,
// for a player who's already marked themselves available. No "mark your
// availability" CTA (they already have) — the ask here is psychological,
// not logistical: get them picturing themselves doing it again.
export function buildRematchReadyCopy(booking: NudgeBooking, info: RematchRecallInfo): { title: string; body: string } {
  const dt = formatNudgeDateTime(booking)
  const clauses: string[] = []
  let scorecardDateLabel: string | null = null
  let scorecardGround: string | null = null

  if (info.batting) {
    clauses.push(`scored ${info.batting.runs}${info.batting.notOut ? '*' : ''} off ${info.batting.balls} balls`)
    scorecardDateLabel = formatRematchDateLabel(info.batting.gameDate)
    scorecardGround = info.batting.ground
  }
  if (info.bowling) {
    clauses.push(`picked up a ${info.bowling.wickets}-wicket haul`)
    if (!info.batting) {
      scorecardDateLabel = formatRematchDateLabel(info.bowling.gameDate)
      scorecardGround = info.bowling.ground
    }
  }

  const whereWhen = [scorecardGround, scorecardDateLabel].filter(Boolean).join(', ')

  const body = [
    `You're already in for ${dt} against ${info.opponentName} —`,
    `last time we met${whereWhen ? ` at ${whereWhen}` : ''} you ${joinWithAnd(clauses)}.`,
    `Get out there and do it again!`,
  ].filter(Boolean).join(' ')

  return { title: '🔥 Get ready to repeat it!', body }
}

// Wednesday's last-chance warning — must name every booking the player still
// has a gap on. Naming a player's own count/list of outstanding items is
// consistent with the existing Pending Availability dashboard card (which
// already states a personal number) — this is not the others'-response-count
// scarcity pattern the no-counts rule was written to prevent.
export function buildDeadlineCopy(gapBookings: NudgeBooking[]): { title: string; body: string } {
  const title = '⏰ Locks tomorrow at 8am'
  if (!gapBookings.length) return { title, body: 'Availability locks tomorrow at 8am.' }

  // nextLockWeekend only ever spans Sat + Sun, but dedupe by game_date first
  // regardless — two unresponded slots on the same day must not repeat the
  // same date twice in the copy.
  const uniqueDates = Array.from(new Set(gapBookings.map(b => b.game_date))).sort()
  const dateLabels = uniqueDates.map(gameDate =>
    formatNudgeDateOnly(gapBookings.find(b => b.game_date === gameDate)!)
  )

  if (dateLabels.length === 1) {
    return {
      title,
      body: `Availability for ${dateLabels[0]} locks tomorrow at 8am — you haven't marked yours yet.`,
    }
  }
  if (dateLabels.length === 2) {
    return {
      title,
      body: `Availability locks tomorrow at 8am — you haven't marked ${dateLabels[0]} or ${dateLabels[1]} yet.`,
    }
  }
  return {
    title,
    body: `Availability locks tomorrow at 8am — you still have slots open on ${dateLabels.join(', ')} that you haven't marked yet.`,
  }
}

// ── Shared booking fetch — nextLockWeekend, confirmed, not yet locked ──────
export async function fetchNextLockWeekendBookings(
  supabase: ServiceClient,
  now = new Date()
): Promise<NudgeBooking[]> {
  const { saturday, sunday } = getNextLockWeekendDates(now)

  const { data } = await supabase
    .from('bookings')
    .select('id, game_date, slot_time, match_time, format, tournament_id, tournament:tournaments(name), opponent_id, opponent_name, opponent:opponents(name)')
    .in('game_date', [saturday, sunday])
    .eq('status', 'confirmed')
    .eq('availability_locked', false)

  return (data ?? [])
    .map(b => ({
      id: b.id,
      game_date: b.game_date,
      slot_time: b.slot_time,
      match_time: b.match_time,
      format: b.format,
      tournament_id: b.tournament_id,
      tournament_name: (b.tournament as any)?.name ?? null,
      opponent_id: b.opponent_id ?? null,
      opponent_name: (b.opponent as any)?.name ?? b.opponent_name ?? null,
      // Populated by attachGroundTournamentInfo() (nudgeLeaderboard.ts) —
      // only the 'leaderboard_leader' theme needs these, so they're not
      // part of this base fetch.
      ground_id: null,
      ground_name: null,
      tournament_is_practice: false,
    }))
    .sort((a, b) => (a.game_date === b.game_date
      ? a.slot_time.localeCompare(b.slot_time)
      : a.game_date.localeCompare(b.game_date)))
}

// ── Most recent nudge already sent to this player earlier in the current
// Sun–Wed cycle (used by Wednesday's carried-booking rule — see Fix 6).
// ────────────────────────────────────────────────────────────────────────
export async function getPriorNudgeThisWeek(
  supabase: ServiceClient,
  playerId: string,
  bookingSlotMap: Map<string, string>,
  now = new Date()
): Promise<PriorNudge | null> {
  const dow = now.getDay()
  const today = now.toISOString().split('T')[0]
  const thisSunday = new Date(now)
  thisSunday.setDate(now.getDate() - dow)
  const thisSundayStr = thisSunday.toISOString().split('T')[0]

  const { data } = await supabase
    .from('availability_nudge_log')
    .select('booking_id, nudge_date')
    .eq('player_id', playerId)
    .gte('nudge_date', thisSundayStr)
    .lt('nudge_date', today)
    .order('nudge_date', { ascending: false })
    .limit(1)

  const row = data?.[0]
  if (!row) return null
  return { bookingId: row.booking_id, slotTime: bookingSlotMap.get(row.booking_id) ?? '' }
}

// ── Batched version of getPriorNudgeThisWeek — one round-trip for the whole
// roster instead of one query per player. Used by the cron's main loop;
// getPriorNudgeThisWeek() itself stays as-is for the single-player dashboard
// pipeline (getNudgeForPlayer), which only ever needs one player's data. ──
export async function getPriorNudgesThisWeek(
  supabase: ServiceClient,
  playerIds: string[],
  bookingSlotMap: Map<string, string>,
  now = new Date()
): Promise<Map<string, PriorNudge>> {
  const result = new Map<string, PriorNudge>()
  if (!playerIds.length) return result

  const dow = now.getDay()
  const today = now.toISOString().split('T')[0]
  const thisSunday = new Date(now)
  thisSunday.setDate(now.getDate() - dow)
  const thisSundayStr = thisSunday.toISOString().split('T')[0]

  // Paged: a week of roster-wide nudges is already ~540 rows by Wednesday
  // and grows with the roster (PostgREST caps a response at 1000).
  const data = await fetchAllPages<{ player_id: string; booking_id: string; nudge_date: string }>(() => supabase
    .from('availability_nudge_log')
    .select('player_id, booking_id, nudge_date')
    .in('player_id', playerIds)
    .gte('nudge_date', thisSundayStr)
    .lt('nudge_date', today)
    .order('nudge_date', { ascending: false })
    .order('id', { ascending: true }),
    'getPriorNudgesThisWeek')

  // Rows arrive most-recent-first — keep only the first (i.e. most recent)
  // row seen per player.
  for (const row of data) {
    if (result.has(row.player_id)) continue
    result.set(row.player_id, {
      bookingId: row.booking_id,
      slotTime: bookingSlotMap.get(row.booking_id) ?? '',
    })
  }

  return result
}

// ── Fix 7 — which themes this player has already been nudged with this
// week (powers the priority list's skip-already-used rule). ───────────────
export async function getThemesUsedThisWeek(
  supabase: ServiceClient,
  playerId: string,
  now = new Date()
): Promise<Set<NudgeTheme>> {
  const dow = now.getDay()
  const today = now.toISOString().split('T')[0]
  const thisSunday = new Date(now)
  thisSunday.setDate(now.getDate() - dow)
  const thisSundayStr = thisSunday.toISOString().split('T')[0]

  const { data } = await supabase
    .from('availability_nudge_log')
    .select('theme')
    .eq('player_id', playerId)
    .gte('nudge_date', thisSundayStr)
    .lt('nudge_date', today)

  return new Set((data ?? []).map(r => r.theme as NudgeTheme))
}

// ── Fix 7 — which booking_ids have already been referenced by a nudge to
// this player this week (powers the soft "prefer an unreferenced booking"
// preference in the priority loop, so repeated nudges spread across a
// player's gaps instead of always naming the same one). ───────────────────
export async function getReferencedBookingIdsThisWeek(
  supabase: ServiceClient,
  playerId: string,
  now = new Date()
): Promise<Set<string>> {
  const dow = now.getDay()
  const today = now.toISOString().split('T')[0]
  const thisSunday = new Date(now)
  thisSunday.setDate(now.getDate() - dow)
  const thisSundayStr = thisSunday.toISOString().split('T')[0]

  const { data } = await supabase
    .from('availability_nudge_log')
    .select('booking_id')
    .eq('player_id', playerId)
    .gte('nudge_date', thisSundayStr)
    .lt('nudge_date', today)

  return new Set((data ?? []).map(r => r.booking_id))
}

export interface WeeklyNudgeHistoryEntry {
  usedThemes: Set<NudgeTheme>
  referencedBookingIds: Set<string>
}

// ── Batched version combining getThemesUsedThisWeek + getReferencedBookingIdsThisWeek
// into one round-trip for the whole roster (both are the same query window,
// just different columns) — same rationale as getPriorNudgesThisWeek in Fix 4:
// the cron's main loop must not do two more per-player queries on top of the
// ones Fix 4 already batched. The single-player helpers above stay as
// specified for getNudgeForPlayer's dashboard pipeline, which only ever
// needs one player's data. ──────────────────────────────────────────────────
export async function getWeeklyNudgeHistoryForPlayers(
  supabase: ServiceClient,
  playerIds: string[],
  now = new Date()
): Promise<Map<string, WeeklyNudgeHistoryEntry>> {
  const result = new Map<string, WeeklyNudgeHistoryEntry>()
  if (!playerIds.length) return result

  const dow = now.getDay()
  const today = now.toISOString().split('T')[0]
  const thisSunday = new Date(now)
  thisSunday.setDate(now.getDate() - dow)
  const thisSundayStr = thisSunday.toISOString().split('T')[0]

  // Paged for the same reason as getPriorNudgesThisWeek above.
  const data = await fetchAllPages<{ player_id: string; theme: string; booking_id: string }>(() => supabase
    .from('availability_nudge_log')
    .select('player_id, theme, booking_id')
    .in('player_id', playerIds)
    .gte('nudge_date', thisSundayStr)
    .lt('nudge_date', today)
    .order('id', { ascending: true }),
    'getWeeklyNudgeHistoryForPlayers')

  for (const row of data) {
    let entry = result.get(row.player_id)
    if (!entry) {
      entry = { usedThemes: new Set(), referencedBookingIds: new Set() }
      result.set(row.player_id, entry)
    }
    entry.usedThemes.add(row.theme as NudgeTheme)
    entry.referencedBookingIds.add(row.booking_id)
  }

  return result
}

// ── Day-agnostic weekend gap check — powers the first-open-of-day greeting
// dialog on the home page. Unlike getNudgeForPlayer() below, this has no
// Sun–Wed window and no theme/copy selection — it just answers "does this
// player still have an unanswered nextLockWeekend booking, right now." Once
// the Thursday lock cron fires, fetchNextLockWeekendBookings() naturally
// stops returning that weekend's rows (availability_locked = true), so the
// dialog stops prompting for a weekend nothing can be done about anymore.
export async function getWeekendGapForPlayer(
  supabase: ServiceClient,
  playerId: string,
  playerStatus: string | null | undefined
): Promise<NudgeBooking[]> {
  if (playerStatus === 'expelled') return []

  const bookingList = await fetchNextLockWeekendBookings(supabase)
  if (!bookingList.length) return []

  const { data: responded } = await supabase
    .from('availability')
    .select('booking_id')
    .eq('player_id', playerId)
    .in('booking_id', bookingList.map(b => b.id))

  const respondedIds = new Set((responded ?? []).map(r => r.booking_id))
  return bookingList.filter(b => !respondedIds.has(b.id))
}

// ── Single-player pipeline — used for the read-only dashboard section ──────
export async function getNudgeForPlayer(
  supabase: ServiceClient,
  playerId: string,
  playerStatus: string | null | undefined
): Promise<{ theme: NudgeTheme; booking: NudgeBooking; title: string; body: string } | null> {
  if (playerStatus === 'expelled') return null

  const now = new Date()
  const dow = now.getDay()
  if (dow > 3) return null   // outside the Sun 8pm–Wed 8pm nudge window

  // The player's own My Notifications choices: a muted reminder day means no
  // nudge (and no Home banner) that day; muted kinds are skipped by the picker.
  const muted = await getMutedKeys(supabase, playerId)
  if (isNudgeDayMuted(dow, muted)) return null

  const bookingList = await fetchNextLockWeekendBookings(supabase, now)
  if (!bookingList.length) return null
  const bookingIds = bookingList.map(b => b.id)

  const { data: responded } = await supabase
    .from('availability')
    .select('booking_id, response')
    .eq('player_id', playerId)
    .in('booking_id', bookingIds)

  const respondedRows = responded ?? []
  const respondedIds = new Set(respondedRows.map(r => r.booking_id))
  const positiveIds = new Set(respondedRows.filter(r => ['Y', 'O', 'E'].includes(r.response)).map(r => r.booking_id))

  const gapBookings = bookingList.filter(b => !respondedIds.has(b.id))
  // Nothing left to answer AND nothing already answered positively —
  // genuinely nothing for this player today (e.g. every booking marked L).
  if (!gapBookings.length && !positiveIds.size) return null

  const histories = await buildPlayerHistories(supabase, [playerId])
  const history = histories.get(playerId)!

  const bookingSlotMap = new Map(bookingList.map(b => [b.id, b.slot_time]))
  const prior = await getPriorNudgeThisWeek(supabase, playerId, bookingSlotMap, now)
  const usedThemesThisWeek = await getThemesUsedThisWeek(supabase, playerId, now)
  const referencedBookingIds = await getReferencedBookingIdsThisWeek(supabase, playerId, now)

  // Ground/tournament/opponent context for the whole weekend, not just the
  // gap bookings — the rematch_ready fallback below needs it for bookings
  // this player has already answered, so this is one enrichment pass over
  // everything rather than two. Trivial cost either way for the
  // single-player dashboard pipeline (1-2 bookings), unlike the cron's
  // roster-wide call which is what actually needs to dedupe by unique
  // ground/tournament (see nudgeLeaderboard.ts).
  const enrichedBookingList = await attachGroundTournamentInfo(supabase, bookingList)
  const enrichedGapBookings = enrichedBookingList.filter(b => !respondedIds.has(b.id))
  const positivelyRespondedBookings = enrichedBookingList.filter(b => positiveIds.has(b.id))

  const bookingLeaders = await getBookingLeaders(enrichedGapBookings)
  const rematchRecalls = await getRematchRecalls(supabase, enrichedBookingList)

  const candidate = enrichedGapBookings.length
    ? pickNudgeCandidate(
        dow,
        playerId,
        playerStatus === 'inactive' ? 'inactive' : 'active',
        enrichedGapBookings,
        history,
        prior,
        usedThemesThisWeek,
        referencedBookingIds,
        bookingLeaders,
        rematchRecalls,
        muted
      )
    : null

  if (candidate) {
    if (candidate.theme === 'deadline') {
      const { title, body } = buildDeadlineCopy(candidate.gapBookings)
      return { theme: candidate.theme, booking: candidate.representativeBooking, title, body }
    }

    if (candidate.theme === 'leaderboard_leader') {
      const { title, body } = buildLeaderCopy(candidate.booking, candidate.leaderInfo)
      return { theme: candidate.theme, booking: candidate.booking, title, body }
    }

    if (candidate.theme === 'rematch_recall') {
      const { title, body } = buildRematchCopy(candidate.booking, candidate.info)
      return { theme: candidate.theme, booking: candidate.booking, title, body }
    }

    const { title, body } = buildNudgeCopy(candidate.theme, candidate.booking)
    return { theme: candidate.theme, booking: candidate.booking, title, body }
  }

  // No gap-driven nudge today (nothing left to answer, or every applicable
  // theme this week is already used) — a rematch-recall performer who has
  // already marked themselves available still gets a hype "get ready to
  // repeat it" ping instead of going quiet.
  const readyCandidate = pickRematchReadyCandidate(playerId, positivelyRespondedBookings, rematchRecalls, usedThemesThisWeek, referencedBookingIds, muted)
  if (!readyCandidate) return null

  const { title, body } = buildRematchReadyCopy(readyCandidate.booking, readyCandidate.info)
  return { theme: readyCandidate.theme, booking: readyCandidate.booking, title, body }
}
