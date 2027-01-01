// The fetch behind /players/[id]/2026. Server-only; the rules live in
// playerYearCore.ts. Scope matches every other stats page: confirmed bookings
// with a scorecard, practice games left out.
// See .claude/rules/features/player-year-in-review.md.

import { createServiceClient } from '@/lib/supabase'
import { createAnalyticsClient } from '@/lib/playerIdentityResolution'
import { fetchAllRows } from '@/lib/playerStats'
import { cachedStats } from '@/lib/statsCache'
import { buildPlayerYear, PLAYER_YEAR, type PlayerYear, type YearMatch } from '@/lib/playerYearCore'

const one = (v: any) => (Array.isArray(v) ? v[0] : v) ?? null

// The same for every player, so it is cached once for the whole club.
const getSeason = cachedStats(async (): Promise<{ matches: YearMatch[]; team: { match_id: string; player_id: string }[]; names: [string, string][] }> => {
  const hub = createServiceClient(), analytics = createAnalyticsClient()
  if (!analytics) throw new Error('Analytics database is not configured')
  const [bookings, players] = await Promise.all([
    hub.from('bookings')
      .select('match_id, game_date, slot_time, opponent_name, tournament_id, is_practice, tournament:tournaments!bookings_tournament_id_fkey(is_practice), ground:grounds(name)')
      .eq('status', 'confirmed').not('match_id', 'is', null)
      .gte('game_date', `${PLAYER_YEAR}-01-01`).lte('game_date', `${PLAYER_YEAR}-12-31`)
      .order('game_date').range(0, 999),
    hub.from('players').select('id, name').range(0, 999),
  ])
  if (bookings.error) throw new Error(bookings.error.message)
  if (players.error) throw new Error(players.error.message)

  const byMatch = new Map<string, any>()
  for (const b of (bookings.data ?? []) as any[]) {
    if (!b.is_practice && !one(b.tournament)?.is_practice && !byMatch.has(b.match_id)) byMatch.set(b.match_id, b)
  }
  const ids = Array.from(byMatch.keys())
  const empty = { matches: [], team: [], names: [] }
  if (ids.length === 0) return empty

  const [results, team] = await Promise.all([
    fetchAllRows(() => analytics.from('match_stats').select('match_id, match_result').in('match_id', ids).order('match_id')),
    fetchAllRows(() => analytics.from('team_list').select('match_id, player_id').in('match_id', ids).not('player_id', 'is', null).order('match_id').order('player_name')),
  ])
  const resultOf = new Map(results.map((r: any) => [r.match_id, r.match_result]))
  return {
    matches: ids.map(id => {
      const b = byMatch.get(id)
      return {
        matchId: id, date: b.game_date, slot: b.slot_time ?? null, opponent: b.opponent_name ?? 'Opponent',
        ground: one(b.ground)?.name ?? null, tournamentId: b.tournament_id ?? null, result: resultOf.get(id) ?? null,
      }
    }),
    team,
    names: (players.data ?? []).map((p: any) => [p.id, p.name]),
  }
}, 'player-year-season-2026')

export async function getPlayerYear(player: { id: string; name: string }): Promise<PlayerYear | null> {
  const analytics = createAnalyticsClient()
  if (!analytics) throw new Error('Analytics database is not configured')
  // One player's rows stay well inside a page; the core keeps only 2026's.
  const rows = (table: string) => fetchAllRows(() => analytics.from(table).select('*').eq('player_id', player.id).order('match_id').order('player_name'))
  const [season, batting, bowling, fielding] = await Promise.all([getSeason(), rows('batting_stats'), rows('bowling_stats'), rows('fielding_stats')])
  return buildPlayerYear(player, season.matches, { team: season.team, batting, bowling, fielding }, new Map(season.names))
}
