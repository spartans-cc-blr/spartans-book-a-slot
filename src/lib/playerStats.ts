// Shared, server-only query library for player performance stats — career,
// season, leaderboard, and Captains' Corner recent-form. Never import into
// a 'use client' file: every function here reads the analytics DB directly
// via ANALYTICS_SUPABASE_KEY (see src/lib/matchStatsSync.ts for the same
// access pattern) and the Hub DB via the service-role client.
//
// This is a read-time query library, not a cache — match_stats_cache is a
// separate per-match display cache for /matches/history and is untouched
// here. If aggregate-query latency ever becomes a real problem, that's a
// separate caching task; not attempted as part of this feature.
//
// Column names below match spartans-python/scripts/import_to_supabase.py's
// COLUMN_TYPES exactly (that repo populates the analytics DB, not this
// one) — unlike ScorecardTables.tsx's defensive pickField() guesswork,
// which predates knowing the real schema.
//
// player_id on every analytics row is only populated once a scorecard name
// has been reconciled — see src/lib/playerIdentityResolution.ts. Rows with
// player_id IS NULL are never surfaced by any function here; that gap is
// what /admin/player-reconciliation exists to close.
import { matchesEvent, matchesStage, type EventFilter, type StageFilter } from './leaderboardScope'
import { createServiceClient } from '@/lib/supabase'
import { cachedStats } from '@/lib/statsCache'
import { createAnalyticsClient } from '@/lib/playerIdentityResolution'
import type { CareerHighlights } from '@/lib/playerHighlights'
import { findCapHolders } from '@/lib/capHolders'
import { computePartnerships } from '@/lib/partnerships'
import { aggregatePartnershipLeaders, type MatchPartnerships } from '@/lib/partnershipLeaders'
import { computeBreakthroughs, oversToBalls as oversToBallsStr } from '@/lib/breakthroughs'
import { buildStandBaselines, classifyStand, type StandBaselines } from '@/lib/standBaselines'
import { aggregateBreakthroughLeaders, type MatchBreakthroughs } from '@/lib/breakthroughLeaders'
import { aggregatePhaseBowlers, type BowlingPhaseData } from '@/lib/bowlingPhaseLeaders'
import type { PlayerStatsTotals, LeaderboardRow, RecentForm, BookingContextStats, PlayerMatchHistoryRow, MonthlyInnings, MonthlyBowlingInnings, BattingPositionLeader, MvpRankEntry, PitchType, PartnershipLeaders, BreakthroughLeaders } from '@/types'

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

function num(v: any): number {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

function groupBy<T>(rows: T[], key: (row: T) => string | null | undefined): Map<string, T[]> {
  const map = new Map<string, T[]>()
  for (const row of rows) {
    const k = key(row)
    if (!k) continue
    if (!map.has(k)) map.set(k, [])
    map.get(k)!.push(row)
  }
  return map
}

// PostgREST caps an unpaginated `.select()` response at a fixed row limit
// (this project's default is 1000) — silently, with no error surfaced to
// the caller. Any analytics-DB read here that isn't scoped to a single
// player can realistically exceed that as the season's synced-match count
// grows: confirmed live on 2026-08-22 at 1,045 rows per table for the
// current season's scope alone, which was silently truncating
// getLeaderboard()'s season totals for every player, not just the one that
// happened to surface it (a milestone crossed per getPlayerSeasonStats(),
// which is single-player-scoped and never hits the cap, while the Honor
// Board built off this same match scope quietly undercounted). Every
// multi-row analytics fetch in this file pages through with `.range()`
// instead of trusting one request to return everything.
const ANALYTICS_PAGE_SIZE = 1000

export async function fetchAllRows<T = any>(buildQuery: () => any): Promise<T[]> {
  const rows: T[] = []
  let from = 0
  for (;;) {
    const { data, error } = await buildQuery().range(from, from + ANALYTICS_PAGE_SIZE - 1)
    if (error) throw new Error(error.message)
    if (!data || data.length === 0) break
    rows.push(...data)
    if (data.length < ANALYTICS_PAGE_SIZE) break
    from += ANALYTICS_PAGE_SIZE
  }
  return rows
}

// Cricket overs notation ("3.4" = 3 overs + 4 balls) is NOT decimal — the
// digit after the point is balls bowled in the current over, not tenths of
// an over. Converting to a common balls unit before summing avoids a
// silently-wrong aggregate economy (naively adding 3.4 + 2.5 as floats
// would give 6.9, not the correct 38 balls / 6.2 overs).
function oversToBalls(overs: number): number {
  if (!overs) return 0
  const whole = Math.trunc(overs)
  const rem   = Math.round((overs - whole) * 10)
  return whole * 6 + rem
}

function ballsToOversString(balls: number): string {
  return `${Math.floor(balls / 6)}.${balls % 6}`
}

// analytics DB match_stats.toss_won is always relative to *our* team (the
// Spartans variant that played — spartans-python's extractor resolves
// "team" that way regardless of which specific house/branch it was), and
// toss_decision ('bat'|'field') is what the toss winner chose. Combining
// them tells us whether our team batted first, independent of who won the
// toss. Returns null when either field is missing/blank — older parses
// predate this extraction, and a blank toss_decision is valid (CSV writer
// leaves it '' when the toss text didn't contain "bat"/"field"/"bowl").
function deriveBattedFirst(m: any): boolean | null {
  const tossWon = m?.toss_won
  const tossDecision = m?.toss_decision
  if (tossWon !== 'Y' && tossWon !== 'N') return null
  if (tossDecision !== 'bat' && tossDecision !== 'field') return null
  return (tossWon === 'Y') === (tossDecision === 'bat')
}

function emptyTotals(): PlayerStatsTotals {
  return {
    matches: 0, battingInnings: 0, bowlingInnings: 0, runs: 0, balls: 0, notOuts: 0,
    battingAverage: null, strikeRate: null, fours: 0, sixes: 0,
    wickets: 0, ballsBowled: 0, oversBowled: '0.0', runsConceded: 0, economy: null,
    bowlingStrikeRate: null,
    catches: 0, runOuts: 0, stumpings: 0, mvpPoints: 0,
    battingMvp: 0, bowlingMvp: 0, fieldingMvp: 0,
    highestScore: null, bestBowling: null,
  }
}

function aggregate(matchIds: Set<string>, batting: any[], bowling: any[], fielding: any[]): PlayerStatsTotals {
  const t = emptyTotals()
  t.matches = matchIds.size

  // batting_stats/bowling_stats carry a zero-filled placeholder row for
  // every squad member regardless of whether they actually got an innings
  // (see analytics-db/migrations/003_batting_bowling_innings_flags.sql) —
  // batted/did_bowl are the explicit ground-truth flags for that, written
  // by spartans-python at parse time. Filtering on them here mirrors what
  // ScorecardTables.tsx does with the same placeholder rows for display.
  const battingRows = batting.filter(r => r.batted)
  // Highest score: most runs; a not-out beats an out on equal runs, then
  // fewer balls faced. Same tie-break as getCareerHighlightsByPlayer()'s
  // (now-removed) standalone copy of this logic.
  let highestScore: PlayerStatsTotals['highestScore'] = null
  for (const r of battingRows) {
    t.runs  += num(r.runs)
    t.balls += num(r.balls)
    t.fours += num(r.fours)
    t.sixes += num(r.sixes)
    if (r.not_out === 'Y') t.notOuts += 1
    const cand = { runs: num(r.runs), balls: num(r.balls), notOut: r.not_out === 'Y' }
    if (!highestScore
      || cand.runs > highestScore.runs
      || (cand.runs === highestScore.runs && cand.notOut && !highestScore.notOut)
      || (cand.runs === highestScore.runs && cand.notOut === highestScore.notOut && cand.balls < highestScore.balls)) {
      highestScore = cand
    }
  }
  t.highestScore = highestScore
  t.battingInnings = battingRows.length
  const dismissals = battingRows.length - t.notOuts
  t.battingAverage = dismissals > 0 ? round2(t.runs / dismissals) : null
  t.strikeRate     = t.balls > 0 ? round2((t.runs / t.balls) * 100) : null

  const bowlingRows = bowling.filter(r => r.did_bowl)
  // Best bowling: most wickets, then fewest runs conceded.
  let bestBowling: PlayerStatsTotals['bestBowling'] = null
  for (const r of bowlingRows) {
    t.wickets      += num(r.wickets)
    t.runsConceded += num(r.runs)
    t.ballsBowled  += oversToBalls(num(r.overs))
    t.bowlDots  = (t.bowlDots  ?? 0) + num(r.dots)
    t.bowlFours = (t.bowlFours ?? 0) + num(r.fours)
    t.bowlSixes = (t.bowlSixes ?? 0) + num(r.sixes)
    const cand = { wickets: num(r.wickets), runs: num(r.runs) }
    if (!bestBowling || cand.wickets > bestBowling.wickets
      || (cand.wickets === bestBowling.wickets && cand.runs < bestBowling.runs)) {
      bestBowling = cand
    }
  }
  t.bestBowling = bestBowling
  t.bowlingInnings = bowlingRows.length
  t.oversBowled = ballsToOversString(t.ballsBowled)
  t.economy = t.ballsBowled > 0 ? round2(t.runsConceded / (t.ballsBowled / 6)) : null
  t.bowlingStrikeRate = t.wickets > 0 ? round2(t.ballsBowled / t.wickets) : null

  // catches + caught_behind are both genuine catch dismissals (the latter
  // specifically behind the stumps) — combined into one "catches" figure
  // for display; stumpings and run-outs are kept separate.
  for (const r of fielding) {
    t.catches   += num(r.catches) + num(r.caught_behind)
    t.runOuts   += num(r.run_outs)
    t.stumpings += num(r.stumpings)
  }

  // mvp_score is present (and zero) on every row including did_not_bat /
  // never-bowled placeholders, so summing the unfiltered arrays is safe.
  let battingMvp = 0, bowlingMvp = 0, fieldingMvp = 0
  for (const r of batting)  battingMvp  += num(r.mvp_score)
  for (const r of bowling)  bowlingMvp  += num(r.mvp_score)
  for (const r of fielding) fieldingMvp += num(r.mvp_score)
  t.battingMvp  = round2(battingMvp)
  t.bowlingMvp  = round2(bowlingMvp)
  t.fieldingMvp = round2(fieldingMvp)
  t.mvpPoints   = round2(battingMvp + bowlingMvp + fieldingMvp)

  return t
}

// Tournaments flagged tournaments.is_practice (currently just the single
// "Practice games" umbrella tournament — see migration
// 054_tournament_is_practice.sql). Practice games are not real tournament
// fixtures, so they're excluded from every stats aggregate by default; only
// callers that explicitly scope to one tournament (that tournament's own
// stats, whichever it is) or that pass `includePractice` (the personal
// stats page's opt-in toggle) see through the exclusion.
async function getPracticeTournamentIds(): Promise<Set<string>> {
  const hub = createServiceClient()
  const { data, error } = await hub.from('tournaments').select('id').eq('is_practice', true)
  if (error) throw new Error(error.message)
  return new Set<string>((data ?? []).map((t: any) => t.id))
}

// Tournaments carrying a given tournaments.pitch_type (migration 079 — see
// features/team-stats.md §6). Same "resolve ids from a separate table,
// filter bookings in code" shape as getPracticeTournamentIds() above —
// pitch_type lives on the tournament, not the booking, so there's no
// column on `bookings` itself to filter on directly.
async function getPitchTournamentIds(pitchType: PitchType): Promise<Set<string>> {
  const hub = createServiceClient()
  const { data, error } = await hub.from('tournaments').select('id').eq('pitch_type', pitchType)
  if (error) throw new Error(error.message)
  return new Set<string>((data ?? []).map((t: any) => t.id))
}

// Tournaments played start to finish on one day (tournaments.is_one_day,
// migration 093 — see features/team-stats.md §4.1).
async function getOneDayTournamentIds(): Promise<Set<string>> {
  const hub = createServiceClient()
  const { data, error } = await hub.from('tournaments').select('id').eq('is_one_day', true)
  if (error) throw new Error(error.message)
  return new Set<string>((data ?? []).map((t: any) => t.id))
}

// Resolves a {year|month, tournamentId, groundId, formats} filter to a
// concrete list of Hub bookings.match_id values. Returns null when nothing
// is set — the caller should treat null as "no restriction" (all-time, all
// tournaments, all grounds, all formats). Returns [] when filters are set
// but match nothing; the caller MUST short-circuit on an empty array rather
// than passing it to `.in()`, since an empty `.in()` array does not behave
// as "match nothing" in every Supabase/PostgREST version and this is safer
// made explicit.
//
// `formats` only restricts when it names a strict subset (length 1 today,
// since there are only two known formats) — callers pass undefined/empty
// for "no restriction" rather than the full ['T20','T30'] list, so this
// never has to special-case "all formats explicitly named".
//
// `month` ('YYYY-MM', for the leaderboard's Monthly view) and `year` are
// never combined by any caller today — Monthly scopes by month alone, every
// other view scopes by year alone — so `month` simply takes precedence
// when both happen to be set, rather than trying to intersect the two.
async function getScopedMatchIds(filters: { year?: number; month?: string; tournamentId?: string; groundId?: string; formats?: string[]; stage?: StageFilter; event?: EventFilter; includePractice?: boolean; pitchType?: PitchType }): Promise<string[] | null> {
  const hasFormatRestriction = !!filters.formats && filters.formats.length > 0

  // Excluding practice games is itself a restriction, so the "nothing is
  // set, return null (fully unrestricted)" shortcut below can't apply
  // whenever the exclusion is in effect — an explicit tournamentId always
  // wins (that's a deliberate, narrow request, not a default aggregate).
  const excludePractice = !filters.tournamentId && !filters.includePractice
  const hasAnyFilter = !!filters.year || !!filters.month || !!filters.tournamentId || !!filters.groundId || hasFormatRestriction || !!filters.pitchType || !!filters.stage || !!filters.event
  if (!hasAnyFilter && !excludePractice) return null

  const hub = createServiceClient()
  const practiceIds = excludePractice ? await getPracticeTournamentIds() : new Set<string>()
  const pitchTournamentIds = filters.pitchType ? await getPitchTournamentIds(filters.pitchType) : null

  const oneDayTournamentIds = filters.event ? await getOneDayTournamentIds() : null

  // A booking's own is_practice flag (additive to the tournament-level one
  // above) — lets a single game under any real tournament be marked
  // practice without routing it through the "Practice games" umbrella
  // tournament. Gated by the same excludePractice predicate as the
  // tournament flag, so an explicit tournamentId filter or includePractice
  // opt-in reveals it exactly the same way it already reveals a
  // practice-tournament match — see features/practice-games.md.
  function withoutPractice(rows: any[]): any[] {
    return excludePractice ? rows.filter(b => !practiceIds.has(b.tournament_id) && !b.is_practice) : rows
  }

  // pitch_type lives on tournaments, not bookings — narrow to whichever
  // tournaments carry the requested surface, resolved once above via
  // getPitchTournamentIds(). Only ever set by /leaderboard's Detailed →
  // Bat/Bowl pitch tabs, and only while no Tournament/Ground is already
  // selected (see src/app/leaderboard/page.tsx) — a tournament already
  // pins a specific pitch_type (or none), so combining the two would be
  // redundant at best; this filter still composes correctly if a future
  // caller ever does combine them.
  function withPitchType(rows: any[]): any[] {
    return pitchTournamentIds ? rows.filter(b => pitchTournamentIds!.has(b.tournament_id)) : rows
  }

  // League/Knockout is per booking, One Day is per tournament — see
  // leaderboardScope.ts for how unclassified rows are treated.
  function withStageAndEvent(rows: any[]): any[] {
    return rows.filter(b =>
      matchesStage(b.stage_type, filters.stage)
      && (!oneDayTournamentIds || matchesEvent(oneDayTournamentIds.has(b.tournament_id), filters.event)))
  }

  function baseQuery() {
    // Cancelled bookings are excluded — a rescheduled match's old slot is
    // cancelled rather than deleted, but keeps the same match_id, so
    // without this a match can leak into every month/year/tournament its
    // now-stale cancelled attempts happened to be booked for, on top of
    // the one it actually got played in. Confirmed, real incident: see
    // getPerformances()'s comment below.
    let q = hub.from('bookings').select('match_id, tournament_id, is_practice, stage_type').not('match_id', 'is', null).eq('status', 'confirmed')
    if (filters.tournamentId) q = q.eq('tournament_id', filters.tournamentId)
    if (filters.month) {
      const [y, m] = filters.month.split('-').map(Number)
      const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate() // day 0 of next month = last day of this month
      q = q.gte('game_date', `${filters.month}-01`).lte('game_date', `${filters.month}-${String(lastDay).padStart(2, '0')}`)
    } else if (filters.year) {
      q = q.gte('game_date', `${filters.year}-01-01`).lte('game_date', `${filters.year}-12-31`)
    }
    if (hasFormatRestriction) q = q.in('format', filters.formats!)
    return q
  }

  if (!filters.groundId) {
    const { data, error } = await baseQuery()
    if (error) throw new Error(error.message)
    return Array.from(new Set<string>(withStageAndEvent(withPitchType(withoutPractice(data ?? []))).map((b: any) => b.match_id).filter(Boolean)))
  }

  // Each booking now carries its own ground_id directly (migration 066) —
  // snapshotted from its tournament at creation time but independently
  // overridable, which is exactly what a ground-less umbrella tournament
  // like "Practice games" needs (its matches span many physical grounds,
  // so there's no single tournament-level ground_id to fall back on). A
  // direct filter on bookings.ground_id captures that in one query.
  //
  // Deliberately no free-text venue fallback — venue is never a reliable
  // proxy for ground identity (real incident: several Glanz-tournament
  // bookings carried venue = "Glanz Cricket Ground - 1, Bengaluru
  // (Bangalore)", which never matched the plain ground name via an exact
  // ilike, silently hiding those matches from every ground-filtered view;
  // see features/leaderboard.md §8.3 for the full incident writeup).
  // Every confirmed, synced booking is expected to carry a real ground_id
  // by now (backfilled from its tournament where one was missing) — a
  // booking with no ground_id at all just doesn't match any ground filter,
  // rather than being guessed at from venue text.
  const { data, error } = await baseQuery().eq('ground_id', filters.groundId)
  if (error) throw new Error(error.message)
  return Array.from(new Set<string>(withStageAndEvent(withPitchType(withoutPractice(data ?? []))).map((b: any) => b.match_id).filter(Boolean)))
}

// Tournament and ground option lists for the /leaderboard filter bar,
// scoped by the currently-selected Format(s). Unrestricted (both formats,
// or the param omitted) returns the same "every tournament/ground" list as
// before this feature existed — no bookings scan needed. Restricted to a
// single format, only tournaments/grounds that actually have a synced
// match (match_id set) in that format are returned, so the Tournament/
// Ground dropdowns never offer a combination the leaderboard would then
// show as empty.
//
// The "Practice games" umbrella tournament (tournaments.is_practice) is
// excluded from this list entirely — practice games aren't counted towards
// leaderboard stats at all (see getScopedMatchIds()), so offering it as a
// selectable Tournament filter here would be misleading.
async function getFilterOptionsUncached(formats?: string[]): Promise<{
  tournaments: { id: string; name: string; isOneDay: boolean }[]
  grounds:     { id: string; name: string }[]
}> {
  const hub = createServiceClient()

  if (!formats || formats.length === 0) {
    const [{ data: tournaments, error: tErr }, { data: grounds, error: gErr }] = await Promise.all([
      hub.from('tournaments').select('id, name, is_one_day').eq('is_practice', false).order('name', { ascending: true }),
      hub.from('grounds').select('id, name').order('name', { ascending: true }),
    ])
    if (tErr) throw new Error(tErr.message)
    if (gErr) throw new Error(gErr.message)
    return {
      tournaments: (tournaments ?? []).map((t: any) => ({ id: t.id, name: t.name, isOneDay: !!t.is_one_day })),
      grounds: grounds ?? [],
    }
  }

  const { data: bookings, error } = await hub
    .from('bookings')
    .select('tournament:tournaments(id, name, is_practice, is_one_day, ground:grounds(id, name))')
    .in('format', formats)
    .not('match_id', 'is', null)
    .not('tournament_id', 'is', null)
    .eq('status', 'confirmed')
  if (error) throw new Error(error.message)

  const tournamentMap = new Map<string, { id: string; name: string; isOneDay: boolean }>()
  const groundMap = new Map<string, { id: string; name: string }>()
  for (const row of bookings ?? []) {
    const t = (row as any).tournament
    if (!t || t.is_practice) continue
    tournamentMap.set(t.id, { id: t.id, name: t.name, isOneDay: !!t.is_one_day })
    if (t.ground) groundMap.set(t.ground.id, { id: t.ground.id, name: t.ground.name })
  }

  return {
    tournaments: Array.from(tournamentMap.values()).sort((a, b) => a.name.localeCompare(b.name)),
    grounds:     Array.from(groundMap.values()).sort((a, b) => a.name.localeCompare(b.name)),
  }
}

async function fetchAnalyticsRows(opts: {
  playerId?:  string
  playerIds?: string[]
  matchIds?:  string[] | null // null = unrestricted
}) {
  const analytics = createAnalyticsClient()
  if (!analytics) throw new Error('Analytics database is not configured')

  function scope(table: string) {
    return () => {
      // .order() on the table's own composite primary key (match_id,
      // player_name) — required for fetchAllRows()'s .range() pagination
      // to be stable; without a deterministic order, Postgres offers no
      // guarantee that two successive pages don't skip or repeat rows.
      let q = analytics!.from(table).select('*').order('match_id').order('player_name')
      if (opts.playerId)  q = q.eq('player_id', opts.playerId)
      if (opts.playerIds) q = q.in('player_id', opts.playerIds)
      if (!opts.playerId && !opts.playerIds) q = q.not('player_id', 'is', null)
      if (opts.matchIds)  q = q.in('match_id', opts.matchIds)
      return q
    }
  }

  const [batting, bowling, fielding, team] = await Promise.all([
    fetchAllRows(scope('batting_stats')),
    fetchAllRows(scope('bowling_stats')),
    fetchAllRows(scope('fielding_stats')),
    fetchAllRows(scope('team_list')),
  ])

  return {
    batting,
    bowling,
    fielding,
    team,
  }
}

// General-purpose scoped aggregate — getPlayerCareerStats and
// getPlayerSeasonStats are thin wrappers over this for their existing
// call shapes; the full stats page (/players/[id]/stats) uses this
// directly since it needs year, ground, AND format filters combined.
export async function getPlayerStats(
  playerId: string,
  filters: { year?: number; tournamentId?: string; groundId?: string; formats?: string[]; asCaptain?: boolean; innings?: 'defending' | 'chasing'; includePractice?: boolean } = {}
): Promise<PlayerStatsTotals> {
  let scoped = await getScopedMatchIds(filters)
  if (scoped && scoped.length === 0) return emptyTotals()
  scoped = await applyCaptainFilter(playerId, scoped, filters.asCaptain)
  if (scoped && scoped.length === 0) return emptyTotals()
  scoped = await applyInningsFilter(scoped, filters.innings)
  if (scoped && scoped.length === 0) return emptyTotals()
  const { batting, bowling, fielding, team } = await fetchAnalyticsRows({ playerId, matchIds: scoped })
  const matchIds = new Set<string>(team.map((r: any) => r.match_id).filter(Boolean))
  return aggregate(matchIds, batting, bowling, fielding)
}

export async function getPlayerCareerStats(playerId: string): Promise<PlayerStatsTotals> {
  return getPlayerStats(playerId)
}

export async function getPlayerSeasonStats(playerId: string, year: number): Promise<PlayerStatsTotals> {
  return getPlayerStats(playerId, { year })
}

// One row per match this player appeared in (via team_list), for the full
// stats page's match-by-match breakdown. Batting/bowling/fielding lines are
// per-match, not aggregated — a player with no batting/bowling/fielding row
// for a given match (e.g. did not bat, never bowled) simply has that field
// null, mirroring the did_not_bat/zero-overs filtering used elsewhere in
// this file rather than showing a misleading 0.
export async function getPlayerMatchHistory(
  playerId: string,
  filters: { year?: number; tournamentId?: string; groundId?: string; formats?: string[]; asCaptain?: boolean; innings?: 'defending' | 'chasing'; includePractice?: boolean } = {}
): Promise<PlayerMatchHistoryRow[]> {
  let scoped = await getScopedMatchIds(filters)
  if (scoped && scoped.length === 0) return []
  scoped = await applyCaptainFilter(playerId, scoped, filters.asCaptain)
  if (scoped && scoped.length === 0) return []
  scoped = await applyInningsFilter(scoped, filters.innings)
  if (scoped && scoped.length === 0) return []

  const { batting, bowling, fielding, team } = await fetchAnalyticsRows({ playerId, matchIds: scoped })
  const matchIds = Array.from(new Set<string>(team.map((r: any) => r.match_id).filter(Boolean)))
  if (matchIds.length === 0) return []

  const analytics = createAnalyticsClient()
  if (!analytics) throw new Error('Analytics database is not configured')
  const { data: matchRows, error: matchErr } = await analytics
    .from('match_stats').select('*').in('match_id', matchIds)
  if (matchErr) throw new Error(matchErr.message)
  const matchById = new Map((matchRows ?? []).map((m: any) => [m.match_id, m]))

  const hub = createServiceClient()
  // .eq('status', 'confirmed') — a match_id can be shared with an old,
  // cancelled (rescheduled-away) booking; without this, whichever row
  // Postgres happens to return last for that match_id wins the Map below,
  // which can silently swap in the wrong date/tournament.
  // match_time is fetched purely to break ties on the date+time sort below
  // (a single day can have more than one game) — it isn't part of the
  // returned row shape. DB-guaranteed non-null — see matchStatus.ts.
  const { data: bookingRows, error: bookingErr } = await hub
    .from('bookings')
    .select('id, match_id, game_date, format, match_time, tournament:tournaments(name, pitch_type)')
    .in('match_id', matchIds)
    .eq('status', 'confirmed')
  if (bookingErr) throw new Error(bookingErr.message)
  const bookingByMatchId = new Map((bookingRows ?? []).map((b: any) => [b.match_id, b]))

  const battingByMatch  = new Map(batting.map((r: any) => [r.match_id, r]))
  const bowlingByMatch  = new Map(bowling.map((r: any) => [r.match_id, r]))
  const fieldingByMatch = new Map(fielding.map((r: any) => [r.match_id, r]))

  // Stands broken (features/partnerships.md §13): the opponent's FOW rows
  // credit a dismissing bowler by scorecard name, so match this player's own
  // bowling_stats names (an alias can leave two rows in one match) against it.
  const bowledMatchIds = Array.from(new Set<string>(
    bowling.filter((r: any) => r.did_bowl).map((r: any) => r.match_id)))
  const bowlerNamesByMatch = new Map<string, Set<string>>()
  for (const r of bowling as any[]) {
    if (!r.did_bowl) continue
    const set = bowlerNamesByMatch.get(r.match_id) ?? new Set<string>()
    set.add(String(r.player_name ?? '').trim().toLowerCase().replace(/\s+/g, ' '))
    bowlerNamesByMatch.set(r.match_id, set)
  }
  const fowByMatch = new Map<string, any[]>()
  if (bowledMatchIds.length > 0) {
    const fowRows = await fetchAllRows<any>(() => analytics
      .from('opponent_fall_of_wickets')
      .select('match_id, wicket_number, team_score, over, player_name, bowler_name, dismissal_type')
      .in('match_id', bowledMatchIds)
      .order('match_id').order('wicket_number'))
    for (const r of fowRows) {
      const list = fowByMatch.get(r.match_id) ?? []
      list.push(r)
      fowByMatch.set(r.match_id, list)
    }
  }
  const standBaselines = bowledMatchIds.length > 0 ? await getStandBaselines() : null
  function standsFor(matchId: string, m: any) {
    const format = (bookingByMatchId.get(matchId) as any)?.format ?? null
    const names = bowlerNamesByMatch.get(matchId)
    let broken = 0, bigBreaks = 0, standRuns = 0
    if (names) {
      const stands = computeBreakthroughs(fowByMatch.get(matchId), m
        ? { total: num(m.opponent_total), overs: m.opponent_overs ?? 0, wickets: m.opponent_wickets != null ? num(m.opponent_wickets) : null }
        : null)
      for (const s of stands) {
        if (!s.bowlerName) continue
        if (!names.has(s.bowlerName.trim().toLowerCase().replace(/\s+/g, ' '))) continue
        broken++; standRuns += s.runs
        if (classifyStand(standBaselines, format, s.wicketNumber, s.runs).big) bigBreaks++
      }
    }
    return { standsBroken: broken, bigBreaks, standRuns }
  }

  // Sort match_ids by date+time (most recent first) before building the
  // final rows — game_date alone can't break a tie between two matches
  // played the same day.
  const sortedMatchIds = [...matchIds].sort((a, b) => {
    const ba = bookingByMatchId.get(a) as any
    const bb = bookingByMatchId.get(b) as any
    const dateA = ba?.game_date ?? matchById.get(a)?.match_date ?? ''
    const dateB = bb?.game_date ?? matchById.get(b)?.match_date ?? ''
    const timeA = ba?.match_time ?? ''
    const timeB = bb?.match_time ?? ''
    return `${dateB} ${timeB}`.localeCompare(`${dateA} ${timeA}`)
  })

  const rows: PlayerMatchHistoryRow[] = sortedMatchIds.map(matchId => {
    const m = matchById.get(matchId) as any
    const booking = bookingByMatchId.get(matchId) as any
    const bat = battingByMatch.get(matchId) as any
    const bowl = bowlingByMatch.get(matchId) as any
    const field = fieldingByMatch.get(matchId) as any

    const battedThisMatch = bat && bat.batted
    const bowledThisMatch = bowl && bowl.did_bowl

    return {
      matchId,
      bookingId:       booking?.id ?? null,
      gameDate:        booking?.game_date ?? m?.match_date ?? null,
      format:          booking?.format ?? null,
      tournamentName:  Array.isArray(booking?.tournament) ? booking?.tournament[0]?.name : booking?.tournament?.name ?? m?.tournament_name ?? null,
      opponentName:    m?.opponent_name ?? null,
      matchResult:     m?.match_result ?? null,
      battedFirst:     deriveBattedFirst(m),
      pitchType:       (Array.isArray(booking?.tournament) ? booking?.tournament[0]?.pitch_type : booking?.tournament?.pitch_type) ?? null,
      batting: battedThisMatch ? {
        runs: num(bat.runs), balls: num(bat.balls), fours: num(bat.fours), sixes: num(bat.sixes),
        notOut: bat.not_out === 'Y',
        strikeRate: num(bat.balls) > 0 ? round2((num(bat.runs) / num(bat.balls)) * 100) : null,
        howOut: bat.dismissal_method ?? null,
        battingOrder: bat.batting_order != null ? num(bat.batting_order) : null,
        mvpScore: num(bat.mvp_score),
      } : null,
      bowling: bowledThisMatch ? {
        overs: bowl.overs, dots: num(bowl.dots), wickets: num(bowl.wickets), runsConceded: num(bowl.runs),
        economy: oversToBalls(num(bowl.overs)) > 0 ? round2(num(bowl.runs) / (oversToBalls(num(bowl.overs)) / 6)) : null,
        bowled: num(bowl.bowled), caught: num(bowl.caught), caughtBehind: num(bowl.caught_behind),
        lbw: num(bowl.lbw), stumping: num(bowl.stumping), other: num(bowl.other),
        mvpScore: num(bowl.mvp_score),
        ...standsFor(matchId, m),
      } : null,
      fielding: field ? {
        catches: num(field.catches) + num(field.caught_behind),
        runOuts: num(field.run_outs), stumpings: num(field.stumpings),
        mvpScore: num(field.mvp_score),
      } : null,
    }
  })

  return rows
}

async function getLeaderboardUncached(filters: { year?: number; month?: string; tournamentId?: string; groundId?: string; formats?: string[]; stage?: StageFilter; event?: EventFilter; innings?: 'defending' | 'chasing'; pitchType?: PitchType } = {}): Promise<LeaderboardRow[]> {
  let scoped = await getScopedMatchIds(filters)
  if (scoped && scoped.length === 0) return []
  scoped = await applyInningsFilter(scoped, filters.innings)
  if (scoped && scoped.length === 0) return []

  const { batting, bowling, fielding, team } = await fetchAnalyticsRows({ matchIds: scoped })

  const battingByPlayer  = groupBy(batting,  (r: any) => r.player_id)
  const bowlingByPlayer  = groupBy(bowling,  (r: any) => r.player_id)
  const fieldingByPlayer = groupBy(fielding, (r: any) => r.player_id)
  const teamByPlayer     = groupBy(team,     (r: any) => r.player_id)

  const playerIds = new Set<string>()
  for (const id of Array.from(battingByPlayer.keys()))  playerIds.add(id)
  for (const id of Array.from(bowlingByPlayer.keys()))  playerIds.add(id)
  for (const id of Array.from(fieldingByPlayer.keys())) playerIds.add(id)
  for (const id of Array.from(teamByPlayer.keys()))     playerIds.add(id)
  if (playerIds.size === 0) return []

  const hub = createServiceClient()
  const ids = Array.from(playerIds)
  const { data: players, error } = await hub.from('players').select('id, name, cricheroes_url, photo_url').in('id', ids)
  if (error) throw new Error(error.message)
  const playerById = new Map((players ?? []).map((p: any) => [p.id, p]))

  const rows: LeaderboardRow[] = []
  for (const playerId of ids) {
    const player = playerById.get(playerId)
    // Reconciled to a player_id that no longer exists in Hub (e.g. the
    // player row was deleted) — skip rather than attribute stats to a
    // name that can't be verified.
    if (!player) continue

    const matchIds = new Set<string>((teamByPlayer.get(playerId) ?? []).map((r: any) => r.match_id).filter(Boolean))
    const playerBatting = battingByPlayer.get(playerId) ?? []
    const stats = aggregate(
      matchIds,
      playerBatting,
      bowlingByPlayer.get(playerId)  ?? [],
      fieldingByPlayer.get(playerId) ?? [],
    )
    if (stats.matches === 0) continue

    // Innings-level milestones — placeholder (batted = false) rows
    // excluded the same way aggregate() excludes them from runs/balls
    // totals.
    let centuries = 0
    let halfCenturies = 0
    for (const r of playerBatting) {
      if (!(r as any).batted) continue
      const runs = num((r as any).runs)
      if (runs >= 100) centuries++
      else if (runs >= 50) halfCenturies++
    }

    rows.push({ playerId, playerName: player.name, cricheroesUrl: player.cricheroes_url ?? null, photoUrl: player.photo_url ?? null, stats, centuries, halfCenturies })
  }
  return rows
}

// Career highlights for every player at once — feeds the /players
// directory's per-card "best" stat (features/player-directory.md). Same
// match scope as the leaderboard's "All time" view and a player's own
// career stats: confirmed Hub bookings only, practice games excluded.
// One analytics round trip (4 paginated tables) for the whole roster,
// never one per player. pickHighlights() (src/lib/playerHighlights.ts)
// then decides which of these numbers each card leads with.
async function getCareerHighlightsByPlayerUncached(): Promise<Record<string, CareerHighlights>> {
  const scoped = await getScopedMatchIds({})
  if (scoped && scoped.length === 0) return {}
  const { batting, bowling, fielding, team } = await fetchAnalyticsRows({ matchIds: scoped })

  const battingByPlayer  = groupBy(batting,  (r: any) => r.player_id)
  const bowlingByPlayer  = groupBy(bowling,  (r: any) => r.player_id)
  const fieldingByPlayer = groupBy(fielding, (r: any) => r.player_id)
  const teamByPlayer     = groupBy(team,     (r: any) => r.player_id)

  const result: Record<string, CareerHighlights> = {}
  for (const [playerId, teamRows] of Array.from(teamByPlayer.entries())) {
    const bat  = battingByPlayer.get(playerId)  ?? []
    const bowl = bowlingByPlayer.get(playerId)  ?? []
    const fld  = fieldingByPlayer.get(playerId) ?? []
    const matchIds = new Set<string>(teamRows.map((r: any) => r.match_id).filter(Boolean))
    const t = aggregate(matchIds, bat, bowl, fld)
    if (t.matches === 0) continue

    result[playerId] = {
      matches: t.matches,
      runs: t.runs,
      battingInnings: t.battingInnings,
      battingAverage: t.battingAverage,
      wickets: t.wickets,
      bowlingAverage: t.wickets > 0 ? round2(t.runsConceded / t.wickets) : null,
      dismissals: t.catches + t.runOuts + t.stumpings,
      // Same highest-score/best-bowling derivation aggregate() already did
      // above — no need to recompute it here.
      bestInnings: t.highestScore,
      bestBowling: t.bestBowling,
    }
  }
  return result
}

// Season Orange/Purple Cap holders (all tournaments, practice excluded — same
// scope as the default /leaderboard view). Used by /players and /profile; the
// per-table caps on /leaderboard follow that page's own filters instead.
// Tie-breaks live in src/lib/capHolders.ts. See features/leaderboard.md §6.2.1.
async function getSeasonCapHoldersUncached(year: number = new Date().getFullYear()): Promise<{ year: number; orange: string[]; purple: string[] }> {
  const rows = await getLeaderboard({ year })
  return {
    year,
    orange: Array.from(findCapHolders(rows, 'orange')),
    purple: Array.from(findCapHolders(rows, 'purple')),
  }
}

// Batched sibling of getLeaderboard({ tournamentId }) — computes the exact
// same per-player aggregates for many tournaments in ONE round trip to the
// analytics DB instead of one full fetchAnalyticsRows() (4 tables, each
// paginated) per tournament. /tournament-planner used to call
// getLeaderboard() once per tournament with players represented — a classic
// N+1 pattern that scaled the page's analytics-DB round trips linearly with
// the number of tournaments the club has ever played, and was the dominant
// cause of that page's slow load. See features/tournament-planner.md.
//
// Also, not incidentally, not filtered by bookings.stage_type — a
// tournament's MVP total already includes both its league and knockout
// matches, which is exactly what Captains' Corner's knockout squad-
// selection aid (features/squad-selection.md §11) wants: a captain picking
// a knockout XI sees form built up across the whole tournament to date, not
// just its league leg.
export async function getLeaderboardsByTournament(tournamentIds: string[]): Promise<Record<string, LeaderboardRow[]>> {
  const result: Record<string, LeaderboardRow[]> = {}
  for (const tid of tournamentIds) result[tid] = []
  if (tournamentIds.length === 0) return result

  const hub = createServiceClient()
  const { data: bookingRows, error: bookErr } = await hub
    .from('bookings')
    .select('match_id, tournament_id')
    .in('tournament_id', tournamentIds)
    .eq('status', 'confirmed')
    .not('match_id', 'is', null)
  if (bookErr) throw new Error(bookErr.message)

  // A match_id should belong to exactly one confirmed tournament booking;
  // last-write-wins here is a non-issue in practice, same assumption
  // getLeaderboard({ tournamentId }) already made implicitly (one tournament
  // at a time).
  const tournamentByMatch = new Map<string, string>()
  const allMatchIds: string[] = []
  for (const row of bookingRows ?? []) {
    const matchId = (row as any).match_id as string
    const tournamentId = (row as any).tournament_id as string
    if (!tournamentByMatch.has(matchId)) allMatchIds.push(matchId)
    tournamentByMatch.set(matchId, tournamentId)
  }
  if (allMatchIds.length === 0) return result

  const { batting, bowling, fielding, team } = await fetchAnalyticsRows({ matchIds: allMatchIds })

  // Partition each table's rows by resolved tournament up front, then run
  // the identical per-tournament grouping/aggregation getLeaderboard() does
  // — just against an in-memory slice instead of a fresh fetch.
  function bucketByTournament(rows: any[]): Map<string, any[]> {
    const byTournament = new Map<string, any[]>()
    for (const r of rows) {
      const tid = tournamentByMatch.get(r.match_id)
      if (!tid) continue
      if (!byTournament.has(tid)) byTournament.set(tid, [])
      byTournament.get(tid)!.push(r)
    }
    return byTournament
  }

  const battingByT  = bucketByTournament(batting)
  const bowlingByT  = bucketByTournament(bowling)
  const fieldingByT = bucketByTournament(fielding)
  const teamByT     = bucketByTournament(team)

  const allPlayerIds = new Set<string>()
  for (const r of team) if ((r as any).player_id) allPlayerIds.add((r as any).player_id)
  if (allPlayerIds.size === 0) return result

  const { data: players, error: pErr } = await hub.from('players').select('id, name, cricheroes_url, photo_url').in('id', Array.from(allPlayerIds))
  if (pErr) throw new Error(pErr.message)
  const playerById = new Map((players ?? []).map((p: any) => [p.id, p]))

  for (const tid of tournamentIds) {
    const tBatting  = battingByT.get(tid)  ?? []
    const tBowling  = bowlingByT.get(tid)  ?? []
    const tFielding = fieldingByT.get(tid) ?? []
    const tTeam     = teamByT.get(tid)     ?? []
    if (tBatting.length === 0 && tBowling.length === 0 && tFielding.length === 0 && tTeam.length === 0) continue

    const battingByPlayer  = groupBy(tBatting,  (r: any) => r.player_id)
    const bowlingByPlayer  = groupBy(tBowling,  (r: any) => r.player_id)
    const fieldingByPlayer = groupBy(tFielding, (r: any) => r.player_id)
    const teamByPlayer     = groupBy(tTeam,     (r: any) => r.player_id)

    const playerIds = new Set<string>()
    for (const id of Array.from(battingByPlayer.keys()))  playerIds.add(id)
    for (const id of Array.from(bowlingByPlayer.keys()))  playerIds.add(id)
    for (const id of Array.from(fieldingByPlayer.keys())) playerIds.add(id)
    for (const id of Array.from(teamByPlayer.keys()))     playerIds.add(id)

    const rows: LeaderboardRow[] = []
    for (const playerId of Array.from(playerIds)) {
      const player = playerById.get(playerId)
      if (!player) continue

      const matchIds = new Set<string>((teamByPlayer.get(playerId) ?? []).map((r: any) => r.match_id).filter(Boolean))
      const playerBatting = battingByPlayer.get(playerId) ?? []
      const stats = aggregate(
        matchIds,
        playerBatting,
        bowlingByPlayer.get(playerId)  ?? [],
        fieldingByPlayer.get(playerId) ?? [],
      )
      if (stats.matches === 0) continue

      let centuries = 0
      let halfCenturies = 0
      for (const r of playerBatting) {
        if (!(r as any).batted) continue
        const runs = num((r as any).runs)
        if (runs >= 100) centuries++
        else if (runs >= 50) halfCenturies++
      }

      rows.push({ playerId, playerName: player.name, cricheroesUrl: player.cricheroes_url ?? null, photoUrl: player.photo_url ?? null, stats, centuries, halfCenturies })
    }
    result[tid] = rows
  }

  return result
}

// Ground counterpart of getLeaderboardsByTournament() above — same batched
// shape (one analytics-DB round trip for every ground requested, instead of
// one getLeaderboard({ groundId }) call per ground), computing the exact
// same per-player aggregates but grouped by bookings.ground_id instead of
// tournament_id. Feeds Captains' Corner's league-game squad selection aid
// (features/squad-selection.md §11.1): a league game has no "league stage"
// of its own to rank by the way a knockout's tournament does, so it ranks
// eligible players by how they've performed at this specific ground
// instead.
//
// Deliberately NOT filtered by bookings.stage_type — a ground's MVP total
// includes every confirmed, non-practice match played there, knockout
// bookings included, not just league ones. Ground is a property of a
// place, not of a competition stage, so a player's knockout-day form at
// this ground is just as relevant to "how do they do here" as their league
// form is. Do not add a `stage_type != 'knockout'` filter here — that would
// silently narrow the ground total to less than what a captain actually
// sees reflected on the ground's own real-world record.
//
// Unlike getLeaderboardsByTournament() — always called with real,
// non-practice tournament ids to begin with — a ground can host both real
// fixtures and practice games, so practice bookings are excluded here the
// same way getScopedMatchIds()'s withoutPractice() excludes them everywhere
// else (a booking's own is_practice flag, additively OR'd with its
// tournament's — see features/practice-games.md).
export async function getLeaderboardsByGround(groundIds: string[]): Promise<Record<string, LeaderboardRow[]>> {
  const result: Record<string, LeaderboardRow[]> = {}
  for (const gid of groundIds) result[gid] = []
  if (groundIds.length === 0) return result

  const hub = createServiceClient()
  const [{ data: bookingRows, error: bookErr }, practiceTournamentIds] = await Promise.all([
    hub
      .from('bookings')
      .select('match_id, ground_id, tournament_id, is_practice')
      .in('ground_id', groundIds)
      .eq('status', 'confirmed')
      .not('match_id', 'is', null),
    getPracticeTournamentIds(),
  ])
  if (bookErr) throw new Error(bookErr.message)

  // Same assumption getLeaderboardsByTournament() makes for tournament_id —
  // a match_id belongs to exactly one confirmed booking's ground_id in
  // practice, so last-write-wins here is a non-issue.
  const groundByMatch = new Map<string, string>()
  const allMatchIds: string[] = []
  for (const row of bookingRows ?? []) {
    const matchId  = (row as any).match_id as string
    const groundId = (row as any).ground_id as string
    const isPractice = !!(row as any).is_practice || practiceTournamentIds.has((row as any).tournament_id)
    if (isPractice) continue
    if (!groundByMatch.has(matchId)) allMatchIds.push(matchId)
    groundByMatch.set(matchId, groundId)
  }
  if (allMatchIds.length === 0) return result

  const { batting, bowling, fielding, team } = await fetchAnalyticsRows({ matchIds: allMatchIds })

  // Partition each table's rows by resolved ground up front, then run the
  // identical per-ground grouping/aggregation getLeaderboard({ groundId })
  // does — just against an in-memory slice instead of a fresh fetch.
  function bucketByGround(rows: any[]): Map<string, any[]> {
    const byGround = new Map<string, any[]>()
    for (const r of rows) {
      const gid = groundByMatch.get(r.match_id)
      if (!gid) continue
      if (!byGround.has(gid)) byGround.set(gid, [])
      byGround.get(gid)!.push(r)
    }
    return byGround
  }

  const battingByG  = bucketByGround(batting)
  const bowlingByG  = bucketByGround(bowling)
  const fieldingByG = bucketByGround(fielding)
  const teamByG     = bucketByGround(team)

  const allPlayerIds = new Set<string>()
  for (const r of team) if ((r as any).player_id) allPlayerIds.add((r as any).player_id)
  if (allPlayerIds.size === 0) return result

  const { data: players, error: pErr } = await hub.from('players').select('id, name, cricheroes_url, photo_url').in('id', Array.from(allPlayerIds))
  if (pErr) throw new Error(pErr.message)
  const playerById = new Map((players ?? []).map((p: any) => [p.id, p]))

  for (const gid of groundIds) {
    const gBatting  = battingByG.get(gid)  ?? []
    const gBowling  = bowlingByG.get(gid)  ?? []
    const gFielding = fieldingByG.get(gid) ?? []
    const gTeam     = teamByG.get(gid)     ?? []
    if (gBatting.length === 0 && gBowling.length === 0 && gFielding.length === 0 && gTeam.length === 0) continue

    const battingByPlayer  = groupBy(gBatting,  (r: any) => r.player_id)
    const bowlingByPlayer  = groupBy(gBowling,  (r: any) => r.player_id)
    const fieldingByPlayer = groupBy(gFielding, (r: any) => r.player_id)
    const teamByPlayer     = groupBy(gTeam,     (r: any) => r.player_id)

    const playerIds = new Set<string>()
    for (const id of Array.from(battingByPlayer.keys()))  playerIds.add(id)
    for (const id of Array.from(bowlingByPlayer.keys()))  playerIds.add(id)
    for (const id of Array.from(fieldingByPlayer.keys())) playerIds.add(id)
    for (const id of Array.from(teamByPlayer.keys()))     playerIds.add(id)

    const rows: LeaderboardRow[] = []
    for (const playerId of Array.from(playerIds)) {
      const player = playerById.get(playerId)
      if (!player) continue

      const matchIds = new Set<string>((teamByPlayer.get(playerId) ?? []).map((r: any) => r.match_id).filter(Boolean))
      const playerBatting = battingByPlayer.get(playerId) ?? []
      const stats = aggregate(
        matchIds,
        playerBatting,
        bowlingByPlayer.get(playerId)  ?? [],
        fieldingByPlayer.get(playerId) ?? [],
      )
      if (stats.matches === 0) continue

      let centuries = 0
      let halfCenturies = 0
      for (const r of playerBatting) {
        if (!(r as any).batted) continue
        const runs = num((r as any).runs)
        if (runs >= 100) centuries++
        else if (runs >= 50) halfCenturies++
      }

      rows.push({ playerId, playerName: player.name, cricheroesUrl: player.cricheroes_url ?? null, photoUrl: player.photo_url ?? null, stats, centuries, halfCenturies })
    }
    result[gid] = rows
  }

  return result
}

// Ranks a tournament's (or ground's) players by total MVP points,
// descending — feeds Captains' Corner's squad selection aid: a knockout
// game ranks by tournament MVP (see features/squad-selection.md §11) since
// a captain picking a knockout XI can see who has performed well through
// the tournament's league stage so far; a league game ranks by ground MVP
// instead (§11.1), since a league game has no "league stage" of its own to
// rank by. Pure/no DB access — the caller (captains-corner/page.tsx) already
// has the LeaderboardRow[] from getLeaderboard({ tournamentId | groundId }),
// getLeaderboardsByTournament(), or getLeaderboardsByGround(). Rank is a
// plain 1-based sequential position, not a tie-sharing podium rank like
// BattingPositionRankEntry — an exact mvpPoints tie is possible in principle
// but vanishingly rare in practice (mvp_score already blends
// batting/bowling/fielding contributions — see post-match-scorecard.md
// §15's identical observation for the match MVP picker), so ties are broken
// by name for a stable, deterministic order rather than sharing a rank.
export function computeMvpRanks(rows: LeaderboardRow[]): MvpRankEntry[] {
  return [...rows]
    .sort((a, b) => b.stats.mvpPoints - a.stats.mvpPoints || a.playerName.localeCompare(b.playerName))
    .map((r, i) => ({
      playerId:      r.playerId,
      playerName:    r.playerName,
      cricheroesUrl: r.cricheroesUrl,
      rank:          i + 1,
      mvpPoints:     r.stats.mvpPoints,
    }))
}

// Top run-scorer(s) at each batting position, for the bar chart above
// Detailed → Bat on /leaderboard and the "Top 3 at Position N" modal it
// opens on tap. Same match scope as getLeaderboard() — no includePractice
// flag, so practice games are excluded by default, same as every other
// Detailed table/card. Capped to positions 1-12 (a batting order value
// outside that range would be a data anomaly, not a real position).
//
// Ranking at every rank (not just 1st): runs desc, fewest innings as
// tiebreak (the more efficient knock). A rank is a genuine tie — shares one
// podium spot and can list more than one player — only when both runs AND
// innings match exactly; same tie-inclusive fallback bestByAll()
// (leaderboardMilestones.ts) uses when there's nothing left to break a tie
// on. `topThree` normally holds 3 ranks, occasionally more rows within the
// 3rd rank on a genuine tie there — never fewer than 3 ranks are considered
// when picking who's in, but a position with under 3 distinct performances
// just returns however many it has.
async function getTopScorersByBattingPositionUncached(
  filters: { year?: number; tournamentId?: string; groundId?: string; formats?: string[]; stage?: StageFilter; event?: EventFilter } = {}
): Promise<BattingPositionLeader[]> {
  let scoped = await getScopedMatchIds(filters)
  if (scoped && scoped.length === 0) return []

  const analytics = createAnalyticsClient()
  if (!analytics) throw new Error('Analytics database is not configured')
  // Deliberately NOT filtered to `.not('batting_order', 'is', null)` — a row
  // with no recorded position still counts toward a player's total innings
  // (the "/ N" denominator below), even though it can't be bucketed into any
  // position's own numerator. Bucketing itself still requires a valid
  // position, checked per-row just below.
  const battingRows = await fetchAllRows(() => {
    let q = analytics!.from('batting_stats').select('player_id, batting_order, runs, batted')
      .order('match_id').order('player_name')
      .not('player_id', 'is', null)
    return scoped ? q.in('match_id', scoped) : q
  })

  // Sum runs and count innings per (position, player_id) — the numerator.
  const totalsByPosition = new Map<number, Map<string, { runs: number; innings: number }>>()
  // Every batted innings for a player, any position (or none recorded) —
  // the denominator for the "N / M Inn" bar label, same filter scope as
  // everything else here, mirroring aggregate()'s battingInnings count.
  const totalInningsByPlayer = new Map<string, number>()
  for (const r of battingRows as any[]) {
    if (!r.batted) continue
    totalInningsByPlayer.set(r.player_id, (totalInningsByPlayer.get(r.player_id) ?? 0) + 1)
    const position = num(r.batting_order)
    if (!Number.isInteger(position) || position < 1 || position > 12) continue
    if (!totalsByPosition.has(position)) totalsByPosition.set(position, new Map())
    const byPlayer = totalsByPosition.get(position)!
    const prev = byPlayer.get(r.player_id) ?? { runs: 0, innings: 0 }
    byPlayer.set(r.player_id, { runs: prev.runs + num(r.runs), innings: prev.innings + 1 })
  }
  if (totalsByPosition.size === 0) return []

  // Group players by identical (runs, innings) — a genuine tie, sharing one
  // podium rank — then sort those tiers runs desc, innings asc, and keep
  // the top 3.
  const leaders: { position: number; tiers: { runs: number; innings: number; playerIds: string[]; totalInnings: number | null }[] }[] = []
  const allPlayerIds = new Set<string>()
  for (const [position, byPlayer] of Array.from(totalsByPosition)) {
    const byTuple = new Map<string, { runs: number; innings: number; playerIds: string[] }>()
    for (const [playerId, v] of Array.from(byPlayer.entries())) {
      const key = `${v.runs}:${v.innings}`
      if (!byTuple.has(key)) byTuple.set(key, { runs: v.runs, innings: v.innings, playerIds: [] })
      byTuple.get(key)!.playerIds.push(playerId)
    }
    const tiers = Array.from(byTuple.values())
      .sort((a, b) => b.runs - a.runs || a.innings - b.innings)
      .slice(0, 3)
      // A tier's own total-innings figure only means something when every
      // tied player shares it — a genuine (runs, position-innings) tie
      // doesn't guarantee their *overall* innings count also matches, so a
      // mismatch is surfaced as `null` (the bar/modal then omit the "/ N"
      // denominator) rather than picking one player's number and silently
      // mislabelling the others.
      .map(t => {
        const totals = t.playerIds.map(id => totalInningsByPlayer.get(id) ?? t.innings)
        const totalInnings = totals.every(v => v === totals[0]) ? totals[0] : null
        return { ...t, totalInnings }
      })
    tiers.forEach(t => t.playerIds.forEach(id => allPlayerIds.add(id)))
    leaders.push({ position, tiers })
  }

  const hub = createServiceClient()
  const { data: players, error } = await hub.from('players').select('id, name, cricheroes_url').in('id', Array.from(allPlayerIds))
  if (error) throw new Error(error.message)
  const playerById = new Map((players ?? []).map((p: any) => [p.id, p]))

  // Reconciled to a player_id no longer in Hub — same skip as
  // getLeaderboard() rather than attributing runs to an unverifiable name.
  function resolvePlayers(ids: string[]) {
    return ids
      .map(id => playerById.get(id))
      .filter((p): p is { id: string; name: string; cricheroes_url: string | null } => !!p)
      .map(p => ({ playerId: p.id, playerName: p.name, cricheroesUrl: p.cricheroes_url ?? null }))
  }

  return leaders
    .map(l => {
      // Rank is assigned after resolving/filtering, not before — a tier
      // that resolves to zero real players (rare: every one of them was
      // later deleted from Hub) is dropped entirely rather than leaving a
      // gap in the podium numbering (e.g. rank 1 missing, jumping to 2).
      const resolvedTiers = l.tiers
        .map(t => ({ runs: t.runs, innings: t.innings, totalInnings: t.totalInnings, players: resolvePlayers(t.playerIds) }))
        .filter(t => t.players.length > 0)
      if (resolvedTiers.length === 0) return null
      const topThree = resolvedTiers.map((t, i) => ({ rank: i + 1, ...t }))
      return { position: l.position, runs: topThree[0].runs, players: topThree[0].players, topThree }
    })
    .filter((l): l is BattingPositionLeader => l !== null)
    .sort((a, b) => a.position - b.position)
}

// Club-wide partnership leaders for /leaderboard's Detailed → Partnerships
// tab — top partnerships for any wicket, the best stand for each wicket,
// and the highest aggregate by a pair. Same match scope as every other
// Detailed tab (getScopedMatchIds(): year/tournament/ground/format,
// practice excluded), so the Tournament/Ground filters apply unchanged.
//
// Reads batting order, Fall of Wickets and the innings summary straight
// from the analytics DB rather than match_stats_cache: batting_stats.
// player_id there is always the live reconciled identity, whereas a cached
// copy can lag a later reconciliation (see features/post-match-scorecard.md
// §15's stale-cache incidents). Each match is then run through the same
// computePartnerships() the per-match scorecard chart uses — including its
// FOW-completeness guard, so a match with no synced Fall of Wickets
// contributes nothing rather than a fabricated full-innings stand. See
// features/partnerships.md §10.
async function getPartnershipLeadersUncached(
  filters: { year?: number; tournamentId?: string; groundId?: string; formats?: string[]; stage?: StageFilter; event?: EventFilter } = {}
): Promise<PartnershipLeaders> {
  const empty: PartnershipLeaders = { top: [], byWicket: [], pairs: [] }
  const scoped = await getScopedMatchIds(filters)
  if (scoped && scoped.length === 0) return empty

  const analytics = createAnalyticsClient()
  if (!analytics) throw new Error('Analytics database is not configured')

  // Fall of Wickets first — only matches that actually have it can yield
  // any partnership (a zero-wicket innings aside, which also needs
  // match_stats below), so the other two reads can be narrowed to them.
  const [fowRows, summaryRows] = await Promise.all([
    fetchAllRows(() => {
      const q = analytics!.from('fall_of_wickets').select('match_id, wicket_number, team_score, over, player_name, is_retirement, returning_player_name')
        .order('match_id').order('wicket_number')
      return scoped ? q.in('match_id', scoped) : q
    }),
    fetchAllRows(() => {
      const q = analytics!.from('match_stats').select('match_id, team_total, team_overs, team_wickets').order('match_id')
      return scoped ? q.in('match_id', scoped) : q
    }),
  ])

  const fowByMatch = groupBy(fowRows as any[], r => r.match_id)
  // A match qualifies if it has FOW rows, or genuinely lost zero wickets
  // (then computePartnerships() emits one unbroken opening stand).
  const matchIds = Array.from(new Set<string>([
    ...Array.from(fowByMatch.keys()),
    ...(summaryRows as any[]).filter(r => r.team_wickets === 0 || r.team_wickets === '0').map(r => r.match_id as string),
  ]))
  if (matchIds.length === 0) return empty

  const battingRows = await fetchAllRows(() =>
    analytics!.from('batting_stats').select('match_id, player_name, player_id, batting_order, batted, dismissal_method')
      .order('match_id').order('player_name')
      .in('match_id', matchIds)
  )
  const battingByMatch = groupBy(battingRows as any[], r => r.match_id)
  const summaryByMatch = new Map((summaryRows as any[]).map(r => [r.match_id, r]))

  const hub = createServiceClient()
  const { data: bookings, error: bookErr } = await hub.from('bookings')
    .select('id, match_id, game_date, opponent_name').in('match_id', matchIds).eq('status', 'confirmed')
  if (bookErr) throw new Error(bookErr.message)
  const bookingByMatch = new Map((bookings ?? []).map((b: any) => [b.match_id, b]))

  const perMatch: MatchPartnerships[] = []
  const playerIds = new Set<string>()
  for (const matchId of matchIds) {
    const summary = summaryByMatch.get(matchId)
    const finalScore = summary && summary.team_total != null && summary.team_overs != null
      ? { total: num(summary.team_total), overs: num(summary.team_overs), wickets: summary.team_wickets != null ? num(summary.team_wickets) : null }
      : null
    const fow = (fowByMatch.get(matchId) ?? []).map((r: any) => ({
      wicket_number: num(r.wicket_number), team_score: num(r.team_score), over: num(r.over), player_name: r.player_name,
      is_retirement: !!r.is_retirement, returning_player_name: r.returning_player_name ?? null,
    }))
    const batting = (battingByMatch.get(matchId) ?? []).map((r: any) => ({ ...r, batting_order: r.batting_order != null ? num(r.batting_order) : null }))
    const partnerships = computePartnerships(batting, fow, finalScore)
    if (!partnerships || partnerships.length === 0) continue
    partnerships.forEach(p => p.players.forEach(pl => { if (pl.playerId) playerIds.add(pl.playerId) }))
    const booking = bookingByMatch.get(matchId) as any
    perMatch.push({
      matchId,
      bookingId:    booking?.id ?? null,
      gameDate:     booking?.game_date ?? null,
      opponentName: booking?.opponent_name ?? null,
      partnerships,
    })
  }
  if (perMatch.length === 0) return empty

  const { data: players, error: pErr } = playerIds.size
    ? await hub.from('players').select('id, name, cricheroes_url').in('id', Array.from(playerIds))
    : { data: [] as any[], error: null }
  if (pErr) throw new Error(pErr.message)
  const playerById = new Map((players ?? []).map((p: any) => [p.id, p]))

  // Unlike getLeaderboard(), an unreconciled (or no-longer-in-Hub) batter
  // is kept rather than dropped — dropping one would silently erase their
  // partner's stand too. They show under their scorecard name, unlinked.
  return aggregatePartnershipLeaders(perMatch, p => {
    const hubPlayer = p.playerId ? playerById.get(p.playerId) as any : null
    return hubPlayer
      ? { playerId: hubPlayer.id, playerName: hubPlayer.name, cricheroesUrl: hubPlayer.cricheroes_url ?? null }
      : { playerId: null, playerName: p.playerName, cricheroesUrl: null }
  })
}

// Club-wide stand baselines (practice excluded, every synced opponent innings
// with complete FOW) — deliberately NOT narrowed by the page's filters, so
// "big" means the same thing whatever the viewer has selected. Memoised
// briefly: it reads every match's FOW and backs both the leaderboard and the
// player stats tile. See features/partnerships.md §13.
let standBaselineCache: { at: number; value: StandBaselines } | null = null
const STAND_BASELINE_TTL_MS = 10 * 60 * 1000

export async function getStandBaselines(): Promise<StandBaselines> {
  if (standBaselineCache && Date.now() - standBaselineCache.at < STAND_BASELINE_TTL_MS) return standBaselineCache.value
  const scoped = await getScopedMatchIds({})
  const analytics = createAnalyticsClient()
  if (!analytics || (scoped && scoped.length === 0)) return {}
  const [fowRows, summaryRows] = await Promise.all([
    fetchAllRows(() => {
      const q = analytics.from('opponent_fall_of_wickets')
        .select('match_id, wicket_number, team_score, over, player_name, bowler_name, dismissal_type')
        .order('match_id').order('wicket_number')
      return scoped ? q.in('match_id', scoped) : q
    }),
    fetchAllRows(() => {
      const q = analytics.from('match_stats').select('match_id, opponent_total, opponent_overs, opponent_wickets').order('match_id')
      return scoped ? q.in('match_id', scoped) : q
    }),
  ])
  const fowByMatch = groupBy(fowRows as any[], r => r.match_id)
  const matchIds = Array.from(fowByMatch.keys())
  if (matchIds.length === 0) return {}
  const summaryByMatch = new Map((summaryRows as any[]).map(r => [r.match_id, r]))
  const hub = createServiceClient()
  const { data: bookings, error } = await hub.from('bookings')
    .select('match_id, format').in('match_id', matchIds).eq('status', 'confirmed')
  if (error) throw new Error(error.message)
  const formatByMatch = new Map((bookings ?? []).map((b: any) => [b.match_id, b.format]))
  const matches = matchIds.map(matchId => {
    const summary = summaryByMatch.get(matchId) as any
    const finalScore = summary && summary.opponent_total != null && summary.opponent_overs != null
      ? { total: num(summary.opponent_total), overs: num(summary.opponent_overs), wickets: summary.opponent_wickets != null ? num(summary.opponent_wickets) : null }
      : null
    const stands = computeBreakthroughs((fowByMatch.get(matchId) ?? []).map((r: any) => ({
      wicket_number: num(r.wicket_number), team_score: num(r.team_score), over: r.over,
      player_name: r.player_name, bowler_name: r.bowler_name, dismissal_type: r.dismissal_type,
    })), finalScore)
    return { format: (formatByMatch.get(matchId) as string | null) ?? null, stands }
  })
  const value = buildStandBaselines(matches)
  standBaselineCache = { at: Date.now(), value }
  return value
}

// Club-wide "partnerships broken" for /leaderboard's Detailed → Breakthroughs
// tab — the OPPONENT's batting stands and which Spartans bowler ended each
// one. Same match scope as every other Detailed tab (getScopedMatchIds()).
// Reads opponent_fall_of_wickets (bowler_name per wicket), the innings
// summary, and bowling_stats only to resolve a scorecard bowler name to the
// live reconciled Hub player_id (same join-to-stats approach as partnerships;
// a cached copy could lag a reconciliation). A match with no synced opponent
// FOW (or incomplete rows) contributes nothing. See features/partnerships.md §13.
async function getBreakthroughLeadersUncached(
  filters: { year?: number; tournamentId?: string; groundId?: string; formats?: string[]; stage?: StageFilter; event?: EventFilter } = {}
): Promise<BreakthroughLeaders> {
  const scoped = await getScopedMatchIds(filters)
  const emptyWith = (matches: number): BreakthroughLeaders => ({ biggest: [], byWicket: [], coverage: { matches, withData: 0 } })
  if (scoped && scoped.length === 0) return emptyWith(0)

  const analytics = createAnalyticsClient()
  if (!analytics) throw new Error('Analytics database is not configured')

  const [fowRows, summaryRows] = await Promise.all([
    fetchAllRows(() => {
      const q = analytics!.from('opponent_fall_of_wickets')
        .select('match_id, wicket_number, team_score, over, player_name, bowler_name, dismissal_type')
        .order('match_id').order('wicket_number')
      return scoped ? q.in('match_id', scoped) : q
    }),
    fetchAllRows(() => {
      const q = analytics!.from('match_stats').select('match_id, opponent_total, opponent_overs, opponent_wickets').order('match_id')
      return scoped ? q.in('match_id', scoped) : q
    }),
  ])
  const fowByMatch = groupBy(fowRows as any[], r => r.match_id)
  const matchIds = Array.from(fowByMatch.keys())
  const totalMatches = scoped ? scoped.length : (summaryRows as any[]).length
  if (matchIds.length === 0) return emptyWith(totalMatches)
  const summaryByMatch = new Map((summaryRows as any[]).map(r => [r.match_id, r]))

  const bowlingRows = await fetchAllRows(() =>
    analytics!.from('bowling_stats').select('match_id, player_name, player_id')
      .order('match_id').order('player_name').in('match_id', matchIds).not('player_id', 'is', null)
  )
  const norm = (n: string) => n.trim().toLowerCase().replace(/\s+/g, ' ')
  const bowlerIdByKey = new Map<string, string>()
  for (const r of bowlingRows as any[]) bowlerIdByKey.set(`${r.match_id}|${norm(r.player_name)}`, r.player_id)

  const hub = createServiceClient()
  const { data: bookings, error: bookErr } = await hub.from('bookings')
    .select('id, match_id, game_date, opponent_name').in('match_id', matchIds).eq('status', 'confirmed')
  if (bookErr) throw new Error(bookErr.message)
  const bookingByMatch = new Map((bookings ?? []).map((b: any) => [b.match_id, b]))

  const perMatch: MatchBreakthroughs[] = []
  const playerIds = new Set<string>()
  for (const matchId of matchIds) {
    const summary = summaryByMatch.get(matchId) as any
    const finalScore = summary && summary.opponent_total != null && summary.opponent_overs != null
      ? { total: num(summary.opponent_total), overs: num(summary.opponent_overs), wickets: summary.opponent_wickets != null ? num(summary.opponent_wickets) : null }
      : null
    const stands = computeBreakthroughs((fowByMatch.get(matchId) ?? []).map((r: any) => ({
      wicket_number: num(r.wicket_number), team_score: num(r.team_score), over: r.over,
      player_name: r.player_name, bowler_name: r.bowler_name, dismissal_type: r.dismissal_type,
    })), finalScore)
    if (stands.length === 0) continue
    for (const s of stands) {
      const id = s.bowlerName ? bowlerIdByKey.get(`${matchId}|${norm(s.bowlerName)}`) : null
      if (id) playerIds.add(id)
    }
    const booking = bookingByMatch.get(matchId) as any
    perMatch.push({ matchId, bookingId: booking?.id ?? null, gameDate: booking?.game_date ?? null, opponentName: booking?.opponent_name ?? null, stands })
  }
  if (perMatch.length === 0) return emptyWith(totalMatches)

  const { data: players, error: pErr } = playerIds.size
    ? await hub.from('players').select('id, name, cricheroes_url').in('id', Array.from(playerIds))
    : { data: [] as any[], error: null }
  if (pErr) throw new Error(pErr.message)
  const playerById = new Map((players ?? []).map((p: any) => [p.id, p]))

  // An unreconciled bowler is kept under their scorecard name (unlinked),
  // grouped by normalised name — dropping them would hide real breaks.
  const leaders = aggregateBreakthroughLeaders(perMatch, (name, matchId) => {
    const id = bowlerIdByKey.get(`${matchId}|${norm(name)}`)
    const hubPlayer = id ? playerById.get(id) as any : null
    return hubPlayer
      ? { playerId: hubPlayer.id, playerName: hubPlayer.name, cricheroesUrl: hubPlayer.cricheroes_url ?? null }
      : { playerId: null, playerName: name, cricheroesUrl: null }
  })
  return { ...leaders, coverage: { matches: totalMatches, withData: perMatch.length } }
}

// Distinct 'YYYY-MM' months that have at least one confirmed, synced
// booking — feeds the month stepper on /leaderboard's Monthly view, most
// recent first. Mirrors the same distinct-month derivation
// /api/matches/history/filters already does over bookings, scoped here to
// bookings with a match_id (the leaderboard only ever has data for those).
//
// Capped at today — a future booking can already have a match_id set
// (admins sometimes attach the CricHeroes match link ahead of time), which
// would otherwise surface a not-yet-played month in the stepper's picker
// with nothing in it. Also excludes cancelled bookings — see
// getPerformances()'s comment for why a stale, rescheduled-away
// booking can't just be left in.
async function getAvailableMonthsUncached(): Promise<string[]> {
  const today = new Date().toISOString().split('T')[0]
  const hub = createServiceClient()
  const { data, error } = await hub.from('bookings').select('game_date').not('match_id', 'is', null).eq('status', 'confirmed').lte('game_date', today)
  if (error) throw new Error(error.message)
  const months = new Set<string>((data ?? []).map((b: any) => (b.game_date as string).slice(0, 7)))
  return Array.from(months).sort((a, b) => b.localeCompare(a))
}

type Performances = {
  centuries:        MonthlyInnings[]
  halfCenturies:    MonthlyInnings[]
  fiveWicketHauls:  MonthlyBowlingInnings[]
  threeWicketHauls: MonthlyBowlingInnings[]
}
const EMPTY_PERFORMANCES: Performances = { centuries: [], halfCenturies: [], fiveWicketHauls: [], threeWicketHauls: [] }

function resolveTournamentName(booking: any): string | null {
  return Array.isArray(booking?.tournament) ? (booking.tournament[0]?.name ?? null) : (booking?.tournament?.name ?? null)
}

// Every individual 50+ batting innings and 3+ wicket bowling innings within
// the given scope, split into centuries/half-centuries and 5-for/3-for
// bands (each pair mutually exclusive by score) — lists each one rather
// than crowning a single "most" winner. Sorted best performance first,
// most recent date as the tiebreak. Takes the same filter shape as
// getLeaderboard()/getScopedMatchIds() — used both for the Monthly view
// (scoped by `month`) and for the year-scoped Milestones "Centuries" /
// "5-Wicket Hauls" collapsible lists (scoped by `year` + whatever
// tournament/ground/format filter is active), since 100s and 5-fors are
// rare enough that a whole year's worth is still a reasonably short list.
//
// `includePractice` is passed by every caller (see `src/app/leaderboard/page.tsx`)
// — deliberately unlike `getLeaderboard()`, which has no such flag and always
// excludes practice games. A century or 5-wicket haul is still a genuine,
// nameable performance worth recognising even from a practice game; it just
// shouldn't move an aggregate "best" ranking (Leading Run Scorer, MVP, the
// tied Most 100s/50s cards — all sourced from `getLeaderboard()`, untouched
// by this). This function still computes and returns all four bands (it's
// one shared batting/bowling fetch, splitting them out is free) — only
// `centuries`/`fiveWicketHauls` are actually rendered any more (neither
// `LeaderboardMilestones.tsx` nor `LeaderboardMonthly.tsx` shows
// halfCenturies/threeWicketHauls). See `features/leaderboard.md` §5/§5.1/§10.
async function getPerformancesUncached(filters: { year?: number; month?: string; tournamentId?: string; groundId?: string; formats?: string[]; stage?: StageFilter; event?: EventFilter; includePractice?: boolean }): Promise<Performances> {
  const scoped = await getScopedMatchIds(filters)
  if (!scoped || scoped.length === 0) return EMPTY_PERFORMANCES

  const analytics = createAnalyticsClient()
  if (!analytics) throw new Error('Analytics database is not configured')
  const [battingRows, bowlingRows] = await Promise.all([
    fetchAllRows(() => analytics.from('batting_stats').select('*').order('match_id').order('player_name').in('match_id', scoped).not('player_id', 'is', null)),
    fetchAllRows(() => analytics.from('bowling_stats').select('*').order('match_id').order('player_name').in('match_id', scoped).not('player_id', 'is', null)),
  ])

  const qualifyingBatting = battingRows.filter((r: any) => r.batted && num(r.runs) >= 50)
  const qualifyingBowling = bowlingRows.filter((r: any) => r.did_bowl && num(r.wickets) >= 3)
  if (qualifyingBatting.length === 0 && qualifyingBowling.length === 0) return EMPTY_PERFORMANCES

  // One shared bookings + players fetch for both bands — cheaper than
  // fetching separately, and `id` (booking id) rides along for free
  // alongside the fields already needed for date/format/tournament, so
  // the match-page link costs nothing extra on top of this query.
  const matchIds  = Array.from(new Set<string>([...qualifyingBatting, ...qualifyingBowling].map((r: any) => r.match_id)))
  const playerIds = Array.from(new Set<string>([...qualifyingBatting, ...qualifyingBowling].map((r: any) => r.player_id)))

  const hub = createServiceClient()
  // .eq('status', 'confirmed') — real incident: a match rescheduled twice
  // (Apr -> Jun -> Jul) left two cancelled bookings behind, each still
  // carrying the same match_id as the eventual confirmed Jul booking.
  // getScopedMatchIds() already excludes those from a given month's scope
  // (so the match itself no longer wrongly appears under April/June), but
  // this join needs the same filter too — otherwise a cancelled booking
  // sharing the match_id can still win the Map below and show the wrong
  // date/tournament for a performance that *did* correctly qualify.
  const [{ data: bookings, error: bookErr }, { data: players, error: pErr }] = await Promise.all([
    hub.from('bookings').select('id, match_id, game_date, format, tournament:tournaments(name)').in('match_id', matchIds).eq('status', 'confirmed'),
    hub.from('players').select('id, name, cricheroes_url, photo_url').in('id', playerIds),
  ])
  if (bookErr) throw new Error(bookErr.message)
  if (pErr) throw new Error(pErr.message)
  const bookingByMatch = new Map((bookings ?? []).map((b: any) => [b.match_id, b]))
  const playerById     = new Map((players ?? []).map((p: any) => [p.id, p]))

  const battingInnings: MonthlyInnings[] = qualifyingBatting
    .filter((r: any) => playerById.has(r.player_id)) // reconciled to a player_id no longer in Hub — skip, same guard as getLeaderboard
    .map((r: any) => {
      const booking = bookingByMatch.get(r.match_id) as any
      const player  = playerById.get(r.player_id) as any
      return {
        playerId:       r.player_id,
        playerName:     player.name,
        cricheroesUrl:  player.cricheroes_url ?? null,
        photoUrl:       player.photo_url ?? null,
        runs:           num(r.runs),
        balls:          num(r.balls),
        notOut:         r.not_out === 'Y',
        gameDate:       booking?.game_date ?? null,
        format:         booking?.format ?? null,
        tournamentName: resolveTournamentName(booking),
        bookingId:      booking?.id ?? null,
      }
    })
  battingInnings.sort((a, b) => b.runs - a.runs || (b.gameDate ?? '').localeCompare(a.gameDate ?? ''))

  const bowlingInnings: MonthlyBowlingInnings[] = qualifyingBowling
    .filter((r: any) => playerById.has(r.player_id))
    .map((r: any) => {
      const booking = bookingByMatch.get(r.match_id) as any
      const player  = playerById.get(r.player_id) as any
      return {
        playerId:       r.player_id,
        playerName:     player.name,
        cricheroesUrl:  player.cricheroes_url ?? null,
        photoUrl:       player.photo_url ?? null,
        wickets:        num(r.wickets),
        runsConceded:   num(r.runs),
        overs:          r.overs,
        gameDate:       booking?.game_date ?? null,
        format:         booking?.format ?? null,
        tournamentName: resolveTournamentName(booking),
        bookingId:      booking?.id ?? null,
      }
    })
  // Most wickets first; fewer runs conceded (better economy) breaks a tie
  // on wickets, most recent date breaks a tie on both.
  bowlingInnings.sort((a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded || (b.gameDate ?? '').localeCompare(a.gameDate ?? ''))

  return {
    centuries:        battingInnings.filter(i => i.runs >= 100),
    halfCenturies:    battingInnings.filter(i => i.runs >= 50 && i.runs < 100),
    fiveWicketHauls:  bowlingInnings.filter(i => i.wickets >= 5),
    threeWicketHauls: bowlingInnings.filter(i => i.wickets >= 3 && i.wickets < 5),
  }
}

export async function getRecentForm(playerIds: string[], matchCount: number = 5): Promise<Record<string, RecentForm | null>> {
  const result: Record<string, RecentForm | null> = {}
  if (playerIds.length === 0) return result

  const analytics = createAnalyticsClient()
  if (!analytics) throw new Error('Analytics database is not configured')

  const [team, batting, bowling] = await Promise.all([
    fetchAllRows(() => analytics.from('team_list').select('match_id, player_id').order('match_id').order('player_name').in('player_id', playerIds)),
    fetchAllRows(() => analytics.from('batting_stats').select('match_id, player_id, runs, batted').order('match_id').order('player_name').in('player_id', playerIds)),
    fetchAllRows(() => analytics.from('bowling_stats').select('match_id, player_id, wickets, did_bowl').order('match_id').order('player_name').in('player_id', playerIds)),
  ])

  const matchIds = Array.from(new Set<string>(team.map((r: any) => r.match_id).filter(Boolean)))
  let dateByMatch = new Map<string, string>()
  if (matchIds.length > 0) {
    const hub = createServiceClient()
    const { data: bookings, error } = await hub.from('bookings').select('match_id, game_date').in('match_id', matchIds).eq('status', 'confirmed')
    if (error) throw new Error(error.message)
    dateByMatch = new Map((bookings ?? []).map((b: any) => [b.match_id, b.game_date]))
  }

  const matchesByPlayer  = groupBy(team, (r: any) => r.player_id)
  const battingByPlayer  = groupBy(batting, (r: any) => r.player_id)
  const bowlingByPlayer  = groupBy(bowling, (r: any) => r.player_id)

  for (const playerId of playerIds) {
    const played = Array.from(new Set<string>((matchesByPlayer.get(playerId) ?? []).map((r: any) => r.match_id).filter(Boolean)))
    if (played.length === 0) { result[playerId] = null; continue }

    played.sort((a, b) => (dateByMatch.get(b) ?? '').localeCompare(dateByMatch.get(a) ?? ''))
    const recent = new Set<string>(played.slice(0, matchCount))

    let runs = 0
    for (const r of battingByPlayer.get(playerId) ?? []) {
      if (recent.has((r as any).match_id) && (r as any).batted) runs += num((r as any).runs)
    }
    let wickets = 0
    for (const r of bowlingByPlayer.get(playerId) ?? []) {
      if (recent.has((r as any).match_id) && (r as any).did_bowl) wickets += num((r as any).wickets)
    }

    result[playerId] = { matches: recent.size, runs, wickets }
  }

  return result
}

// ── Booking context stats (Captains' Corner "Form" panel) ──────────────────
//
// Three independently-scoped views of one player's record, all resolved
// through the same bookings.match_id <-> analytics-DB match_id bridge used
// everywhere else in this file:
//   tournament — every match in this exact tournament
//   ground     — every match at this booking's own ground_id (migration
//                066 — a direct column on every booking, snapshotted from
//                its tournament at creation time but independently
//                overridable). This is what makes a ground-less umbrella
//                tournament like "Practice games" work correctly: its
//                matches have no single tournament-level ground, but each
//                one still has its own real ground_id set at booking time.
//                No free-text venue fallback — see getScopedMatchIds()'s
//                own comment on why venue is never used as a ground proxy.
//   format     — every match of this booking's format (T20/T30), across
//                every tournament and ground
// A scope with zero qualifying matches (or zero of them featuring this
// player) returns null, not a zero-filled row — the UI shows "No matches
// yet" rather than a misleading 0/0/0 line.

async function matchIdsForFilter(filter: {
  tournamentId?:    string
  tournamentIdIn?:  string[]
  groundId?:        string
  format?:          string
  gameDateFrom?:    string   // inclusive — 'YYYY-MM-DD'
}): Promise<string[]> {
  const hub = createServiceClient()
  let query = hub.from('bookings').select('match_id').not('match_id', 'is', null).eq('status', 'confirmed')
  if (filter.tournamentId)   query = query.eq('tournament_id', filter.tournamentId)
  if (filter.tournamentIdIn) query = query.in('tournament_id', filter.tournamentIdIn)
  if (filter.groundId)       query = query.eq('ground_id', filter.groundId)
  if (filter.format)         query = query.eq('format', filter.format)
  if (filter.gameDateFrom)   query = query.gte('game_date', filter.gameDateFrom)

  const { data, error } = await query
  if (error) throw new Error(error.message)
  return Array.from(new Set<string>((data ?? []).map((b: any) => b.match_id).filter(Boolean)))
}

// Minimum matches required for the Form panel's "Format" row (last 3
// calendar months) to be considered a meaningful sample — below this it
// renders as "Not enough data" rather than a stats line, same spirit as
// the leaderboard's own minimum-sample gates (see features/leaderboard.md
// §4/§6). Tournament/Ground rows are unaffected — still all-time, still
// "No matches yet" when empty.
const MIN_GAMES_FOR_FORMAT_ROW = 6

// match_id values for every confirmed booking where this player was the
// match-specific captain (squad.is_captain — see features/squad-selection.md;
// this is NOT players.is_captain, the permanent club-captain flag). Used by
// the "As Captain" filter on /players/[id]/stats, intersected with whatever
// year/ground/format scope is already active rather than replacing it.
async function getCaptainMatchIds(playerId: string): Promise<string[]> {
  const hub = createServiceClient()
  const { data: squadRows, error: squadErr } = await hub
    .from('squad').select('booking_id').eq('player_id', playerId).eq('is_captain', true)
  if (squadErr) throw new Error(squadErr.message)
  const bookingIds = Array.from(new Set<string>((squadRows ?? []).map((r: any) => r.booking_id).filter(Boolean)))
  if (bookingIds.length === 0) return []

  const { data: bookings, error: bookErr } = await hub
    .from('bookings').select('match_id').in('id', bookingIds).eq('status', 'confirmed').not('match_id', 'is', null)
  if (bookErr) throw new Error(bookErr.message)
  return Array.from(new Set<string>((bookings ?? []).map((b: any) => b.match_id).filter(Boolean)))
}

// Intersects the already-scoped match_id list (or, if unscoped, the full
// captain list) with this player's captain match_ids. Returns null only when
// asCaptain isn't set at all — same "no restriction" contract as
// getScopedMatchIds — otherwise always a concrete (possibly empty) array.
async function applyCaptainFilter(playerId: string, scoped: string[] | null, asCaptain?: boolean): Promise<string[] | null> {
  if (!asCaptain) return scoped
  const captainMatchIds = await getCaptainMatchIds(playerId)
  if (captainMatchIds.length === 0) return []
  if (!scoped) return captainMatchIds
  const captainSet = new Set(captainMatchIds)
  return scoped.filter(id => captainSet.has(id))
}

// match_id values from the analytics DB's match_stats table where our team
// batted first ('defending' — won the toss and chose to bat, or lost the
// toss and the opponent chose to field) or batted second ('chasing' — the
// inverse). Same toss_won/toss_decision combination as deriveBattedFirst()
// above, expressed as a query instead of a per-row boolean so it can be
// intersected with the rest of the match_id scope server-side, the same way
// getCaptainMatchIds()/applyCaptainFilter() work for the "As Captain" filter.
async function getInningsMatchIds(innings: 'defending' | 'chasing'): Promise<string[]> {
  const analytics = createAnalyticsClient()
  if (!analytics) throw new Error('Analytics database is not configured')
  const orExpr = innings === 'defending'
    ? 'and(toss_won.eq.Y,toss_decision.eq.bat),and(toss_won.eq.N,toss_decision.eq.field)'
    : 'and(toss_won.eq.Y,toss_decision.eq.field),and(toss_won.eq.N,toss_decision.eq.bat)'
  const { data, error } = await analytics.from('match_stats').select('match_id').or(orExpr)
  if (error) throw new Error(error.message)
  return Array.from(new Set<string>((data ?? []).map((r: any) => r.match_id).filter(Boolean)))
}

// Intersects the already-scoped match_id list with matches where our team
// was defending (batted first) or chasing (batted second) — same "no
// restriction" contract as applyCaptainFilter: returns `scoped` unchanged
// when `innings` isn't set, otherwise always a concrete (possibly empty)
// array.
async function applyInningsFilter(scoped: string[] | null, innings?: 'defending' | 'chasing'): Promise<string[] | null> {
  if (!innings) return scoped
  const inningsMatchIds = await getInningsMatchIds(innings)
  if (inningsMatchIds.length === 0) return []
  if (!scoped) return inningsMatchIds
  const inningsSet = new Set(inningsMatchIds)
  return scoped.filter(id => inningsSet.has(id))
}

async function scopedPlayerStats(playerId: string, matchIds: string[]): Promise<PlayerStatsTotals | null> {
  if (matchIds.length === 0) return null
  const { batting, bowling, fielding, team } = await fetchAnalyticsRows({ playerId, matchIds })
  const matchIdSet = new Set<string>(team.map((r: any) => r.match_id).filter(Boolean))
  if (matchIdSet.size === 0) return null
  return aggregate(matchIdSet, batting, bowling, fielding)
}

export async function getPlayerBookingContextStats(playerId: string, bookingId: string): Promise<BookingContextStats> {
  const hub = createServiceClient()
  const { data: booking, error } = await hub
    .from('bookings')
    .select('tournament_id, format, ground_id, tournament:tournaments(ground_id)')
    .eq('id', bookingId)
    .single()
  if (error) throw new Error(error.message)
  if (!booking) throw new Error('Booking not found')

  const tournamentId = booking.tournament_id as string | null
  const tournamentRow = (booking as any).tournament
  // This booking's own ground_id first; the tournament's is only a fallback
  // for a booking that was never backfilled one of its own. No free-text
  // venue fallback — see getScopedMatchIds()'s comment on why.
  const groundId      = ((booking as any).ground_id as string | null) ?? (tournamentRow?.ground_id as string | null)
  const format        = booking.format as string | null

  // Format row is windowed to the last 3 calendar months (not all-time,
  // unlike Tournament/Ground) and gated on MIN_GAMES_FOR_FORMAT_ROW below —
  // it's meant to answer "how is this player playing lately", not "what's
  // their career record in this format".
  const threeMonthsAgo = new Date()
  threeMonthsAgo.setMonth(threeMonthsAgo.getMonth() - 3)
  const threeMonthsAgoStr = threeMonthsAgo.toISOString().split('T')[0]

  const [tournamentMatchIds, groundMatchIds, formatMatchIds] = await Promise.all([
    tournamentId ? matchIdsForFilter({ tournamentId }) : Promise.resolve([]),
    groundId ? matchIdsForFilter({ groundId }) : Promise.resolve([]),
    format ? matchIdsForFilter({ format, gameDateFrom: threeMonthsAgoStr }) : Promise.resolve([]),
  ])

  const [tournament, ground, formatStats] = await Promise.all([
    scopedPlayerStats(playerId, tournamentMatchIds),
    scopedPlayerStats(playerId, groundMatchIds),
    scopedPlayerStats(playerId, formatMatchIds),
  ])

  // Below the minimum sample, the Format row renders "Not enough data"
  // rather than either a thin stats line or a bare "No matches yet" — this
  // collapses the zero-games and few-games cases into the same message,
  // since neither is a meaningful "recent form" read.
  const gatedFormatStats = formatStats && formatStats.matches >= MIN_GAMES_FOR_FORMAT_ROW ? formatStats : null

  return { tournament, ground, format: gatedFormatStats }
}


// Phase-of-play bowling control (powerplay / middle / death), for Detailed → Bowl's
// phase tabs. Phase isn't on the scorecard, so this reads the ball-by-ball view for
// the Spartans-bowling innings of matches whose commentary is complete (match_coverage),
// within the same scope as the leaderboard (single format, since phases differ per
// format). `coverage` is complete matches ÷ matches in scope that exist in the analytics
// DB; the page only shows the tabs when it passes the gate in bowlingPhaseLeaders.ts.
// See features/leaderboard.md §6.2.3.
async function getBowlingPhaseLeadersUncached(
  filters: { year?: number; tournamentId?: string; groundId?: string; format?: 'T20' | 'T30'; stage?: StageFilter; event?: EventFilter; pitchType?: PitchType }
): Promise<BowlingPhaseData | null> {
  const { format: requested, ...rest } = filters
  let format = requested
  let scoped: string[] | null
  if (format) {
    scoped = await getScopedMatchIds({ ...rest, formats: [format] })
  } else {
    // No format ticked (tournament/ground view): infer it when every match in scope shares one.
    scoped = await getScopedMatchIds({ ...rest })
    if (!scoped || scoped.length === 0) return null
    const { data: bk, error: bkErr } = await createServiceClient()
      .from('bookings').select('format').in('match_id', scoped).eq('status', 'confirmed')
    if (bkErr) throw new Error(bkErr.message)
    const fmts = Array.from(new Set((bk ?? []).map((b: any) => b.format).filter((f: string) => f === 'T20' || f === 'T30')))
    if (fmts.length !== 1) return null
    format = fmts[0] as 'T20' | 'T30'
  }
  const totalOvers = format === 'T30' ? 30 : 20
  const none: BowlingPhaseData = { format, totalOvers, coverage: { covered: 0, total: 0 }, bowlers: [] }
  if (!scoped || scoped.length === 0) return none

  const analytics = createAnalyticsClient()
  if (!analytics) throw new Error('Analytics database is not configured')

  const coverageRows = await fetchAllRows<{ match_id: string; bbb_status: string }>(() =>
    analytics.from('match_coverage').select('match_id, bbb_status').in('match_id', scoped).order('match_id'))
  const coverage = { covered: 0, total: coverageRows.length, mismatched: coverageRows.filter(r => r.bbb_status === 'mismatch').length }
  const completeIds = coverageRows.filter(r => r.bbb_status === 'complete').map(r => r.match_id)
  coverage.covered = completeIds.length
  if (completeIds.length === 0) return { ...none, coverage }

  const balls = await fetchAllRows<any>(() =>
    analytics.from('ball_by_ball_linked')
      .select('match_id, seq, over_no, is_legal, outcome, runs_bat, extras, extra_type, bowler_player_id')
      .eq('batting_side', 'opponent')
      .in('match_id', completeIds)
      .order('match_id').order('seq'))

  const agg = aggregatePhaseBowlers(balls, totalOvers)
  if (agg.length === 0) return { ...none, coverage }

  const hub = createServiceClient()
  const { data: players, error } = await hub.from('players').select('id, name, cricheroes_url').in('id', agg.map(a => a.playerId))
  if (error) throw new Error(error.message)
  const byId = new Map((players ?? []).map((p: any) => [p.id as string, p]))

  // A player_id no longer in Hub is skipped, same as getLeaderboard().
  const bowlers = agg
    .filter(a => byId.has(a.playerId))
    .map(a => ({ ...a, playerName: byId.get(a.playerId)!.name as string, cricheroesUrl: (byId.get(a.playerId)!.cricheroes_url as string | null) ?? null }))
  return { format, totalOvers, coverage, bowlers }
}

// ── Cached public entry points (see src/lib/statsCache.ts) ─────────────────
export const getBowlingPhaseLeaders = cachedStats(getBowlingPhaseLeadersUncached, 'getBowlingPhaseLeaders')
export const getLeaderboard = cachedStats(getLeaderboardUncached, 'getLeaderboard')
export const getFilterOptions = cachedStats(getFilterOptionsUncached, 'getFilterOptions-v2')
export const getAvailableMonths = cachedStats(getAvailableMonthsUncached, 'getAvailableMonths')
export const getPerformances = cachedStats(getPerformancesUncached, 'getPerformances')
export const getTopScorersByBattingPosition = cachedStats(getTopScorersByBattingPositionUncached, 'getTopScorersByBattingPosition')
export const getPartnershipLeaders = cachedStats(getPartnershipLeadersUncached, 'getPartnershipLeaders')
export const getBreakthroughLeaders = cachedStats(getBreakthroughLeadersUncached, 'getBreakthroughLeaders')
export const getCareerHighlightsByPlayer = cachedStats(getCareerHighlightsByPlayerUncached, 'getCareerHighlightsByPlayer')
export const getSeasonCapHolders = cachedStats(getSeasonCapHoldersUncached, 'getSeasonCapHolders')
