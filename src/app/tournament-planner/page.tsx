import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { redirect } from 'next/navigation'
import { createServiceClient } from '@/lib/supabase'
import { SiteNav } from '@/components/ui/SiteNav'
import { TournamentPlannerClient } from '@/components/tournament-planner/TournamentPlannerClient'
import { getLeaderboardsByTournament } from '@/lib/playerStats'
import type { Metadata } from 'next'
import type { PlayerStatsTotals } from '@/types'
import { KNOCKOUT_HOLD_REASON, isInformalFormat } from '@/types'
import { istToday, isCompletedMatch, getSyncedBookingIds, oneDayCompletedAt } from '@/lib/matchCompletion'

export const metadata: Metadata = { title: 'Tournament Planner — Spartans CC' }
export const revalidate = 0

export default async function TournamentPlannerPage() {
   const session = await getServerSession(authOptions)
   const user    = session?.user as any

   // vibe-security: role check before any data fetch
   if (!session) redirect('/login')
   if (!user?.isCaptain && !user?.isGC && !user?.isAdmin) redirect('/fixtures')

  const supabase = createServiceClient()

  // 1. All confirmed bookings with tournament + captain joins (via tournament),
  //    and active captains — independent of each other, run in parallel.
  const [{ data: rawBookings }, { data: captains }] = await Promise.all([
    supabase
      .from('bookings')
      .select(`
        id, game_date, slot_time, format, cricheroes_url, match_id, opponent_name,
        captain_id, is_practice, stage_type, match_stage,
        tournament:tournaments!bookings_tournament_id_fkey(
          id, name, organiser_name, organiser_contact,
          total_league_games, cricheroes_points_table_url,
          captain_id, is_practice, is_one_day, intended_formats, completed_at, awaiting_next_stage_since,
          captains!tournaments_captain_id_fkey(id, name, player_id)
        )
      `)
      .eq('status', 'confirmed')
      .not('tournament_id', 'is', null)
      .order('game_date', { ascending: true }),
    supabase
      .from('captains')
      .select('id, name, player_id')
      .eq('active', true)
      .order('name'),
  ])

  // Supabase returns FK joins as arrays — normalize to a single object.
  // T10/T25 are rare, informal, admin-only quick games that don't participate
  // in the slot-target/bandwidth model this page is built around (ALL_SLOTS
  // has no entry for them) — excluded here so they don't skew captain
  // bandwidth counts or silently render an empty slot-balance section.
  // Practice games (tournaments.is_practice, additively OR'd with a
  // booking's own is_practice flag — see features/practice-games.md) are
  // excluded too — the planner is a real-tournament pace/bandwidth tool,
  // and a practice game has no league-game/captain-workload/slot-target
  // model that makes sense here — same "real stats only" posture as the
  // leaderboard (see features/leaderboard.md §10).
  const normalizedBookings = (rawBookings ?? [])
    .map(b => ({
      ...b,
      tournament: Array.isArray(b.tournament) ? b.tournament[0] ?? null : b.tournament,
    }))
    .filter(b => !isInformalFormat(b.format) && !b.tournament?.is_practice && !(b as any).is_practice)

  // match_stats_cache lookup is scoped to every confirmed booking with a
  // tournament (not just the informal/practice-filtered set) — matches the
  // original behaviour exactly; filtered-out bookings simply never look up
  // their entry.
  const matchIds = (rawBookings ?? []).map(b => b.match_id).filter((id): id is string => !!id)

  // Squad status per booking — only need announced rows to determine "completed".
  // Cap at 100 booking IDs (vibe-security: uncapped .in() is S-4 risk).
  const bookingIds = normalizedBookings.map(b => b.id).slice(0, 100)

  // The announced-squad query below used to be a single unpaginated .in()
  // call. PostgREST silently caps an unpaginated response at 1000 rows with
  // no error — and with up to 100 bookings × ~12 announced players each,
  // this routinely needs more than that (confirmed live: 1183 rows for a
  // full 100-booking window). The truncated rows aren't the newest or
  // oldest bookings in any predictable way (squad rows are deleted and
  // re-inserted on every save — see squad-selection.md — so physical row
  // order tracks last-edited time, not game_date), which is how a
  // long-finished tournament's "Players Represented" list could silently
  // read 0 while bookings with the identical shape elsewhere on the page
  // were unaffected. Paged via .range() past the cap, same fix shape as
  // fetchAllRows() in playerStats.ts (built for an identical PostgREST-cap
  // bug on the analytics DB — see features/leaderboard.md §8.1). Ordered by
  // (booking_id, player_id) — squad's own unique key — since .range()
  // pagination needs a deterministic order to avoid skipping or repeating
  // rows across pages.
  const SQUAD_PAGE_SIZE = 1000
  async function fetchAllSquadRows() {
    if (!bookingIds.length) return [] as any[]
    const rows: any[] = []
    let from = 0
    for (;;) {
      const { data, error } = await supabase
        .from('squad')
        .select('booking_id, status, is_captain, players(id, name, cricheroes_url)')
        .in('booking_id', bookingIds)
        .eq('status', 'announced')
        .order('booking_id')
        .order('player_id')
        .range(from, from + SQUAD_PAGE_SIZE - 1)
      if (error) throw new Error(error.message)
      if (!data || data.length === 0) break
      rows.push(...data)
      if (data.length < SQUAD_PAGE_SIZE) break
      from += SQUAD_PAGE_SIZE
    }
    return rows
  }

  // Active, non-practice tournaments with zero confirmed bookings (§2.1) —
  // deliberately derived from `rawBookings` (every confirmed booking joined
  // to a tournament), not the informal-format-filtered set above — otherwise
  // a tournament whose only confirmed games are T10/T25 has zero entries in
  // the filtered list and would wrongly look "unbooked".
  const bookedTournamentIds = new Set(
    (rawBookings ?? [])
      .map(b => (Array.isArray(b.tournament) ? b.tournament[0] : b.tournament)?.id)
      .filter((id): id is string => !!id)
  )

  // 2. Match results, squad rows, all active tournaments, and (admin-only)
  //    knockout holds — none of these depend on each other, so they all run
  //    together instead of one after another.
  const [
    { data: statsRows },
    { data: squads },
    { data: allTournaments },
    { data: knockoutRows },
  ] = await Promise.all([
    matchIds.length
      ? supabase.from('match_stats_cache').select('match_id, match_result').in('match_id', matchIds)
      : Promise.resolve({ data: [] as { match_id: string; match_result: string | null }[] }),
    fetchAllSquadRows().then(data => ({ data })),
    supabase
      .from('tournaments')
      .select(`
        id, name, organiser_name, organiser_contact,
        total_league_games, cricheroes_points_table_url, captain_id, is_practice, is_one_day,
        intended_formats, completed_at, awaiting_next_stage_since,
        captains!tournaments_captain_id_fkey(id, name, player_id)
      `)
      .eq('active', true),
    // Admin-only, read-only knockout awareness — existing Knockout-reason
    // soft-block holds, keyed by tournament. Creation happens on
    // /admin/soft-blocks/new; this is purely a display lookup. Only fetched
    // for admins since nobody else can see or act on this section anyway.
    user?.isAdmin
      ? supabase
          .from('bookings')
          .select('tournament_id, game_date, slot_time')
          .eq('block_reason', KNOCKOUT_HOLD_REASON)
          .neq('status', 'cancelled')
          .not('tournament_id', 'is', null)
          .order('game_date', { ascending: true })
      : Promise.resolve({ data: [] as { tournament_id: string | null; game_date: string; slot_time: string }[] }),
  ])

  const resultByMatchId = new Map((statsRows ?? []).map(r => [r.match_id, r.match_result]))

  // `played` = the game is over: its end time has passed or its scorecard has
  // synced (same rule as /fixtures, see src/lib/matchCompletion.ts). Every
  // completed/scheduled split on this page reads it instead of comparing dates.
  const today = istToday()
  const syncedToday = await getSyncedBookingIds(
    supabase, normalizedBookings.filter(b => b.game_date >= today).map(b => b.id),
  )
  // One-day cups close themselves once their day has passed; every other
  // tournament is only completed by the admin (tournaments.completed_at).
  const gameDatesByTournament = new Map<string, string[]>()
  for (const b of normalizedBookings) {
    if (!b.tournament) continue
    gameDatesByTournament.set(b.tournament.id, [...(gameDatesByTournament.get(b.tournament.id) ?? []), b.game_date])
  }
  const bookings = normalizedBookings.map(b => ({
    ...b,
    tournament: b.tournament?.is_one_day
      ? {
          ...b.tournament,
          completed_at: b.tournament.completed_at
            ?? oneDayCompletedAt(gameDatesByTournament.get(b.tournament.id) ?? [], today),
        }
      : b.tournament,
    match_result: b.match_id ? resultByMatchId.get(b.match_id) ?? null : null,
    played: isCompletedMatch(b, today, syncedToday),
  })) as unknown as Array<{
    id: string
    played: boolean
    game_date: string
    slot_time: string
    format: string | null
    cricheroes_url: string | null
    match_id: string | null
    match_result: string | null
    opponent_name: string | null
    stage_type: string | null
    match_stage: string | null
    tournament: {
      id: string
      name: string
      organiser_name: string | null
      organiser_contact: string | null
      total_league_games: number | null
      cricheroes_points_table_url: string | null
      captain_id: string | null
      is_practice: boolean
      is_one_day: boolean
      intended_formats: string[] | null
      completed_at: string | null
      awaiting_next_stage_since: string | null
      captains: { id: string; name: string; player_id: string | null } | null
    } | null
  }>

  const knockoutHoldsByTournament: Record<string, { game_date: string; slot_time: string }> = {}
  for (const row of knockoutRows ?? []) {
    if (row.tournament_id && !knockoutHoldsByTournament[row.tournament_id]) {
      knockoutHoldsByTournament[row.tournament_id] = { game_date: row.game_date, slot_time: row.slot_time }
    }
  }

  // Players represented per tournament + per-booking squad captain — dedupe + sort,
  // sourced from announced squads only. "Players represented" is specifically a
  // history of who has actually played, so it's restricted to past bookings
  // (`played`: ended or scorecard synced) — bookingCaptainMap stays unrestricted since it also
  // feeds the captain badge on upcoming/today's fixtures, not just past ones.
  const bookingToTournamentId = new Map(bookings.map(b => [b.id, b.tournament?.id ?? null]))
  const pastBookingIds = new Set(bookings.filter(b => b.played).map(b => b.id))

  const tournamentPlayersMap: Record<string, { id: string; name: string; cricheroes_url: string | null }[]> = {}
  const bookingCaptainMap: Record<string, { id: string; name: string; cricheroes_url: string | null }> = {}
  for (const row of (squads ?? []) as any[]) {
    const player = Array.isArray(row.players) ? row.players[0] : row.players
    if (!player) continue
    const tournamentId = bookingToTournamentId.get(row.booking_id)
    if (tournamentId && pastBookingIds.has(row.booking_id)) {
      const list = tournamentPlayersMap[tournamentId] ?? (tournamentPlayersMap[tournamentId] = [])
      if (!list.some(p => p.id === player.id)) list.push(player)
    }
    if (row.is_captain) {
      bookingCaptainMap[row.booking_id] = { id: player.id, name: player.name, cricheroes_url: player.cricheroes_url }
    }
  }
  for (const list of Object.values(tournamentPlayersMap)) {
    list.sort((a, b) => a.name.localeCompare(b.name))
  }

  // Per-tournament player stats board — aggregated purely from each
  // tournament's own synced matches, never career-wide analytics. Keyed by
  // real Hub player_id (reconciled — see src/lib/playerIdentityResolution.ts).
  //
  // Batched into a single analytics-DB round trip via
  // getLeaderboardsByTournament() rather than one getLeaderboard() call per
  // tournament — the previous per-tournament loop was an N+1 pattern that
  // scaled this page's analytics-DB round trips linearly with the number of
  // tournaments ever played, and was the dominant cause of this page being
  // slow to load. See features/tournament-planner.md.
  //
  // Scoped to every tournament with a confirmed booking here — not just the
  // ones that already had a squad-announced player above — so a tournament
  // whose scorecard synced for a booking with no squad ever recorded in the
  // Hub still gets its analytics rows fetched. Without this, such a booking's
  // players were invisible everywhere on this page even though they show up
  // correctly on /leaderboard's Detailed view (which reads the same analytics
  // rows directly, with no dependency on the Hub's own squad table at all).
  const tournamentIdsWithBookings = Array.from(new Set(
    bookings.map(b => b.tournament?.id).filter((id): id is string => !!id)
  ))
  const leaderboardsByTournament = await getLeaderboardsByTournament(tournamentIdsWithBookings)

  // Merge in any player who has synced stats for this tournament but was
  // never part of an announced Hub squad row for it — e.g. a booking whose
  // squad was never entered into Captains' Corner, or a late substitution
  // that only ever showed up on the real CricHeroes scorecard. Without this,
  // "Player Stats — N" here could under-count relative to /leaderboard's
  // Detailed view filtered to the same tournament, which has no notion of
  // squad announcement at all — see features/tournament-planner.md §5.7.
  for (const tid of tournamentIdsWithBookings) {
    const rows = leaderboardsByTournament[tid] ?? []
    if (rows.length === 0) continue
    const list = tournamentPlayersMap[tid] ?? (tournamentPlayersMap[tid] = [])
    for (const row of rows) {
      if (!list.some(p => p.id === row.playerId)) {
        list.push({ id: row.playerId, name: row.playerName, cricheroes_url: row.cricheroesUrl })
      }
    }
    list.sort((a, b) => a.name.localeCompare(b.name))
  }

  const tournamentStatsMap: Record<string, Record<string, PlayerStatsTotals>> = {}
  for (const tid of tournamentIdsWithBookings) {
    tournamentStatsMap[tid] = Object.fromEntries((leaderboardsByTournament[tid] ?? []).map(r => [r.playerId, r.stats]))
  }

  const emptyTournaments = (allTournaments ?? [])
    .filter(t => !t.is_practice && !bookedTournamentIds.has(t.id))
    .map(t => ({
      id: t.id,
      name: t.name,
      organiser_name: t.organiser_name,
      organiser_contact: t.organiser_contact,
      total_league_games: t.total_league_games,
      cricheroes_points_table_url: t.cricheroes_points_table_url,
      captain_id: t.captain_id,
      intended_formats: t.intended_formats,
      is_one_day: t.is_one_day,
      completed_at: t.completed_at,
      awaiting_next_stage_since: t.awaiting_next_stage_since,
      captains: Array.isArray(t.captains) ? t.captains[0] ?? null : t.captains,
    }))

  // Resolve captainId for the current viewer if they are a captain — via
  // the player_id FK, no fragile name matching.
  let viewerCaptainId: string | null = null

  if (user?.isCaptain && user?.playerId) {
    const myRecord = (captains ?? []).find(c => c.player_id === user.playerId)
    if (myRecord) {
      // Only show personal bandwidth view if they have at least one upcoming
      // booking — either as the tournament's own default captain, or as a
      // per-booking override (see migration 066).
      const hasActiveBooking = bookings.some(
        b => (b.tournament?.captain_id === myRecord.id || (b as any).captain_id === myRecord.id) && !b.played
      )
      if (hasActiveBooking) {
        viewerCaptainId = myRecord.id
      }
    }
  }

  const announcedBookingIds: string[] = []

  return (
    <>
      <SiteNav activePage="planner" />
      <main className="min-h-screen bg-parchment dark:bg-ink px-4 md:px-8 py-8 max-w-4xl mx-auto">
        <TournamentPlannerClient
          bookings={bookings}
          announcedBookingIds={announcedBookingIds}
          captains={captains ?? []}
          today={today}
          tournamentPlayersMap={tournamentPlayersMap}
          tournamentStatsMap={tournamentStatsMap}
          bookingCaptainMap={bookingCaptainMap}
          knockoutHoldsByTournament={knockoutHoldsByTournament}
          emptyTournaments={emptyTournaments}
          viewerRole={{
            isCaptain: !!user?.isCaptain,
            isGC:      !!user?.isGC,
            isAdmin:   !!user?.isAdmin,
            captainId: viewerCaptainId,
          }}
        />
      </main>
    </>
  )
}
