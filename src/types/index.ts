// ── Core domain types ────────────────────────────────────────────

export type BookingStatus = 'confirmed' | 'cancelled' | 'soft_block'
export type GameFormat    = 'T20' | 'T30' | 'T10' | 'T25'
export type SlotTime      = '07:30' | '10:30' | '12:30' | '14:30'
export type SlotStatus = 'open' | 'booked' | 'soft_block' | 'clash' | 't20only' | 'na'

// T10/T25 are rare, informal, admin-only "quick game" formats — they never
// go through the R1-R7 booking rules engine, never appear as a format filter
// anywhere T20/T30 filters are shown, are excluded from the public /schedule
// grid and from /tournament-planner, but do count toward player stats (no
// dedicated bucket — they just fold into the aggregate totals) and render
// normally wherever a match's own format is shown (fixtures, match history,
// admin dashboard). See .claude/rules/architecture.md.
export const INFORMAL_FORMATS: GameFormat[] = ['T10', 'T25']
export function isInformalFormat(format: string | null | undefined): boolean {
  return format === 'T10' || format === 'T25'
}

// A match counts as practice when EITHER its own booking-level flag or its
// tournament's flag is set (migration 078, additive to the existing
// tournaments.is_practice) — a single game under any real tournament can be
// marked practice without needing to route it through the "Practice games"
// umbrella tournament. See features/practice-games.md.
export function isPracticeMatch(
  bookingIsPractice: boolean | null | undefined,
  tournamentIsPractice: boolean | null | undefined
): boolean {
  return !!bookingIsPractice || !!tournamentIsPractice
}

export interface Captain {
  id:         string
  name:       string
  active:     boolean
  player_id:  string | null
  created_at: string
  players:    { cricheroes_url: string | null } | null
}

export interface Tournament {
  id:                          string
  name:                        string
  organiser_name:              string | null
  organiser_contact:           string | null
  active:                      boolean
  created_at:                  string
  captain_id:                  string | null
  total_league_games:          number | null
  cricheroes_points_table_url: string | null
  ground_id:                   string | null
  // Practice games are played at a different ground every time, unlike a
  // normal tournament (one ground for its whole run) — see
  // features/leaderboard.md §10. Drives the per-booking ground picker on
  // /admin/bookings/new and /admin/bookings/[id].
  is_practice:                 boolean
  // Matted / Astro / Turf — NULL means not yet classified. Tournament-level
  // (not ground-level) because a ground's physical surface can change over
  // time, but a tournament runs on one surface for its whole duration — see
  // features/team-stats.md §6. Never meaningful for a practice tournament.
  pitch_type:                  PitchType | null
  // Admin-declared format(s), used only as the slot-distribution/suggestion
  // fallback for a tournament with zero confirmed bookings yet — see
  // resolveActiveFormats() in src/lib/slotTargets.ts. Null means
  // undeclared; a real booking's own format always wins once one exists.
  intended_formats:            GameFormat[] | null
  // Admin-declared expected start date (ISO 'YYYY-MM-DD'), used only to
  // anchor and size the suggestion window — see computeSuggestionWindow()
  // in src/lib/suggestedSlots.ts. Ignored once it's today or in the past.
  tentative_start_date:        string | null
  // Admin-set "finished" marker — never automatic (migration 085).
  completed_at:                string | null
  // Admin answered "still in the running" on this date (migration 086).
  awaiting_next_stage_since:   string | null
  captains: {
    id:      string
    name:    string
    players: { cricheroes_url: string | null } | null
  } | null
}

export interface Booking {
  id:            string
  game_date:     string        // ISO date: 'YYYY-MM-DD'
  slot_time:     SlotTime
  format:        GameFormat | null
  // Deprecated — free-text ground name from before ground_id existed (see
  // migration 066). No longer written to; inert historical data only.
  venue:         string | null
  tournament_id: string | null
  status:        BookingStatus
  block_reason:  string | null
  notes:         string | null
  created_at:    string
  updated_at:    string
  // This game's own ground and captain — default to the tournament's own
  // ground_id/captain_id at booking time, but independently overridable
  // (e.g. practice games, which have no single tournament-level ground).
  // See migration 066.
  ground_id?:    string | null
  captain_id?:   string | null
  // Joined fields (from API responses)
  tournament?:   Tournament & {
    captain_id: string | null
    captains: { id: string; name: string; players: { cricheroes_url: string | null } | null } | null
  }
  ground?: { id: string; name: string; maps_url: string; hospital_url: string } | null
  captain?: { id: string; name: string; players: { cricheroes_url: string | null; whatsapp: string | null } | null } | null
  reserved_until?: string | null
  organiser_name?: string | null
  organiser_phone?: string | null
  match_id?: string | null
  match_stage?: string | null
  // Structured league/knockout flag (migration 076) — the machine-readable
  // counterpart to the free-text match_stage. NULL = unclassified, treated
  // as league by the Team Record page. See features/team-stats.md §4.
  stage_type?: StageType | null
  // Per-booking practice-game override (migration 078), additive to
  // tournaments.is_practice — lets a single game under any real tournament
  // be marked practice without routing it through the "Practice games"
  // umbrella tournament. See isPracticeMatch() below and
  // features/practice-games.md.
  is_practice?: boolean
  match_time?: string | null
  opponent_name?: string | null
  // Canonical opponent (migration 077) — resolved from opponent_name via
  // opponent_aliases, or manually on /opponents. See features/team-stats.md §5.
  opponent_id?: string | null
  cricheroes_url?: string | null
}

// ── Opponent master (migration 077) ──────────────────────────────

export type StageType = 'league' | 'knockout'

// tournaments.pitch_type (migration 079, moved off grounds by that same
// migration) — NULL means not yet classified. See features/team-stats.md
// §6 ("Pitch Type").
export type PitchType = 'Matted' | 'Astro' | 'Turf'

export interface Opponent {
  id:                  string
  name:                string
  is_marquee:          boolean
  cricheroes_team_url: string | null
  notes:               string | null
  created_at:          string
  updated_at:          string
}

// ── Slot model for the availability grid ─────────────────────────

export interface SlotInfo {
  time:             SlotTime
  status:           SlotStatus
  waLink?:          string
  reserved_until?:  string | null
  organiser_name?:  string | null
  opponent_name?:   string | null
  cricheroes_url?:  string | null
  tournament_name?: string | null
  format?: GameFormat | null
  // Admin calendar only (/api/availability?admin=1, session-checked)
  booking_id?:      string
  block_reason?:    string | null
  one_day_cup?:     boolean   // clash slot that can still take a one-day cup's next game
}

export interface DayAvailability {
  date:  string   // ISO: 'YYYY-MM-DD'
  label: string   // e.g. 'Saturday 1 Mar'
  slots: SlotInfo[]
}

export interface WeekAvailability {
  weekStart:   string
  label:       string
  days:        DayAvailability[]
  weekendFull: boolean
  gamesBooked: number
  // Games allowed: 3 on a normal weekend, 2 on a holiday weekend (R9).
  gameCap:     number
  // Admin calendar only: the holiday weekend's label.
  holidayLabel?: string
}

// ── API request/response types ────────────────────────────────────

export interface CreateBookingRequest {
  game_date:      string
  slot_time:      SlotTime
  format:         GameFormat
  tournament_id:  string
  // Both default server-side to the tournament's own ground_id/captain_id
  // when omitted from the request; send explicitly (including null) to
  // override. See migration 066.
  ground_id?:     string | null
  captain_id?:    string | null
  notes?:         string | null
  opponent_name?: string | null
  match_id?:      string | null
  match_stage?:   string | null
  match_time?:    string | null
  cricheroes_url?: string | null
  exclude_id?:    string
  block_reason?:  string | null  // set when this candidate is itself a soft-block hold (e.g. a Knockout hold) — read by R7
}

// Admin-only rule override — one entry per rule the admin is knowingly
// bypassing, each requiring its own reason. See
// features (architecture.md §7 rules engine) and booking_rule_overrides.
export interface RuleOverrideInput {
  rule:   ValidationError['rule']
  reason: string
}

export interface CreateSoftBlockRequest {
  game_date:    string
  slot_time:    SlotTime
  block_reason: string
  notes?:       string
}

export interface ValidationResult {
  valid:      boolean
  errors:     ValidationError[]
  warnings:   ValidationError[]
  overridden?: ValidationError[]   // rules that failed but were admin-overridden — see RuleOverrideInput
}

export interface ValidationError {
  rule:    'R1' | 'R2' | 'R3' | 'R4' | 'R5' | 'R6' | 'R7' | 'R8' | 'R9'
  message: string
}

// ── Rule check context (used in live form validation) ─────────────

export interface RuleCheckItem {
  rule:    string
  label:   string
  status:  'pass' | 'fail' | 'pending' | 'warn' | 'override'
  message: string
}

export const SLOT_TIMES: SlotTime[] = ['07:30', '10:30', '12:30', '14:30']

// T10/T25 aren't rule-checked, so they're valid at every slot bucket — the
// admin just picks whichever of the 4 is closest to when the game is
// actually happening. This is a scheduling label only, not a rule input.
export const SLOT_FORMATS: Record<SlotTime, GameFormat[]> = {
  '07:30': ['T20', 'T30', 'T10', 'T25'],
  '10:30': ['T20', 'T10', 'T25'],
  '12:30': ['T20', 'T30', 'T10', 'T25'],
  '14:30': ['T20', 'T10', 'T25'],
}

export const BLOCK_REASONS = [
  'Club Event',
  'Reserved for Knockout (pending confirmation)',
  'Practice / Internal Game',
  'Reserved via organiser self-service (pending confirmation)',
  'Other',
] as const

// Referenced by validation.ts (R7) and the soft-blocks admin flow — kept as
// one named constant so the two never drift out of sync with each other.
export const KNOCKOUT_HOLD_REASON: string = BLOCK_REASONS[1]

// Written by the public organiser self-service reserve route — never
// user-editable, this is the marker an admin's booking-list view uses to
// spot a hold that came from that flow rather than an internal block.
export const ORGANISER_SELF_SERVICE_REASON: string = BLOCK_REASONS[3]

// ── Player performance stats (analytics DB, see src/lib/playerStats.ts) ───

export interface PlayerStatsTotals {
  matches:        number
  battingInnings: number
  bowlingInnings: number
  runs:           number
  balls:          number
  notOuts:        number
  battingAverage: number | null
  strikeRate:     number | null
  fours:          number
  sixes:          number
  wickets:        number
  ballsBowled:    number
  oversBowled:    string        // display form, e.g. "12.4" (12 overs, 4 balls)
  runsConceded:   number
  economy:        number | null
  bowlingStrikeRate: number | null   // balls per wicket
  catches:        number
  runOuts:        number
  stumpings:      number
  mvpPoints:      number
  battingMvp:     number
  bowlingMvp:     number
  fieldingMvp:    number
  // Best single innings/bowling spell within this stat's own scope (career,
  // a year, a filtered set — whatever produced this PlayerStatsTotals). Not
  // out beats out on equal runs, then fewer balls faced; best bowling is
  // most wickets, then fewest runs conceded. null when no qualifying
  // batting/bowling row exists in scope.
  highestScore:   { runs: number; balls: number; notOut: boolean } | null
  bestBowling:    { wickets: number; runs: number } | null
  // Opponent stands this player's bowling ended; only populated by
  // aggregateMatchHistoryRows() (the player stats page), absent elsewhere.
  standsBroken?:  { broken: number; bigBreaks: number; runs: number }
  // Bowling control totals from bowling_stats.dots / .fours / .sixes (fours and
  // sixes conceded). Feeds Detailed → Bowl's Dot Ball % and Boundary % charts.
  // Only populated by aggregate() (the leaderboard path), absent elsewhere.
  bowlDots?:      number
  bowlFours?:     number
  bowlSixes?:     number
}

export interface LeaderboardRow {
  playerId:      string
  playerName:    string
  cricheroesUrl: string | null
  photoUrl:      string | null
  stats:         PlayerStatsTotals
  centuries:     number
  halfCenturies: number
}

// A tournament's players ranked by total MVP points (descending) — feeds
// Captains' Corner's knockout-game squad selection aid, so a captain can
// see who has performed well through the tournament so far when picking a
// knockout XI. `rank` is a plain 1-based sequential position (ties broken
// by name) — see src/lib/playerStats.ts computeMvpRanks() and
// features/squad-selection.md §11.
export interface MvpRankEntry {
  playerId:      string
  playerName:    string
  cricheroesUrl: string | null
  rank:          number
  mvpPoints:     number
}

// One ranked tier of the batting-position leaderboard (see
// BattingPositionLeader below) — `rank` is a podium position (1/2/3), not a
// row index, so a genuine tie (same runs AND same innings) shares one rank
// and can carry more than one player rather than being arbitrarily split
// across two ranks. `totalInnings` is this tier's own batted-innings count
// across *every* batting position (not just this one), same filter scope —
// the "/ N" denominator on the bar's "N / M Inn" label. Only meaningful when
// every tied player in the tier shares the same total; `null` when a
// genuine (runs, innings-at-position) tie doesn't also carry a matching
// overall-innings total, since picking one player's number would silently
// mislabel the others.
export interface BattingPositionRankEntry {
  rank:         number
  runs:         number
  innings:      number
  totalInnings: number | null
  players:      { playerId: string; playerName: string; cricheroesUrl: string | null }[]
}

// Top run-scorer(s) at one batting position (1-12), aggregated across the
// currently-filtered match set on /leaderboard's Detailed → Bat tab. `runs`/
// `players` mirror `topThree[0]` — kept flat for the bar chart itself, which
// only ever shows the outright leader. `topThree` is the fuller ranking
// (1-3 tiers, occasionally more rows within a tier on a genuine tie) shown
// in the "Top 3 at Position N" modal when a bar is tapped. A runs tie is
// broken by fewest innings (the more efficient knock) at every rank, same
// rule the modal and the bar chart share; a tier holds more than one player
// only when both runs AND innings are still tied — the tie-inclusive
// fallback bestByAll() in src/lib/leaderboardMilestones.ts uses in the same
// situation. See features/leaderboard.md's "Runs by Batting Position"
// section.
export interface BattingPositionLeader {
  position: number
  runs:     number
  players:  { playerId: string; playerName: string; cricheroesUrl: string | null }[]
  topThree: BattingPositionRankEntry[]
}

// Club-wide partnership leaders for /leaderboard's Detailed → Partnerships
// tab — derived from computePartnerships() over every Hub-linked match in
// the current filter scope. See src/lib/partnershipLeaders.ts and
// features/partnerships.md §10.
export interface PartnershipLeaderPlayer {
  playerId:      string | null   // null = scorecard name not yet reconciled to a Hub player
  playerName:    string
  cricheroesUrl: string | null
}

export interface PartnershipRecord {
  wicketNumber: number
  runs:         number
  balls:        number | null
  unbroken:     boolean
  // The stand ended with one player retiring hurt rather than a genuine
  // dismissal — see src/lib/partnerships.ts's retired-hurt-and-return note
  // and features/partnerships.md §4.4. Mutually exclusive with `unbroken`.
  isRetirement: boolean
  players:      [PartnershipLeaderPlayer, PartnershipLeaderPlayer]
  matchId:      string
  bookingId:    string | null
  gameDate:     string | null
  opponentName: string | null
}

export interface PartnershipPairAggregate {
  players:  [PartnershipLeaderPlayer, PartnershipLeaderPlayer]
  runs:     number
  innings:  number
  best:     number
  bestUnbroken: boolean
}

export interface PartnershipLeaders {
  top:      PartnershipRecord[]          // highest partnerships for any wicket
  byWicket: PartnershipRecord[]          // best partnership for each wicket 1-10, wicket order
  pairs:    PartnershipPairAggregate[]   // highest aggregate runs by a pair
}

// Opponent-batting stands broken by Spartans bowlers — /leaderboard →
// Detailed → Breakthroughs. See src/lib/breakthroughLeaders.ts and
// features/partnerships.md §13.
export interface BreakthroughRecord {
  bowler:        PartnershipLeaderPlayer
  wicketNumber:  number
  runs:          number
  balls:         number | null
  outBatter:     string | null
  dismissalType: string | null
  matchId:       string
  bookingId:     string | null
  gameDate:      string | null
  opponentName:  string | null
}

export interface BreakthroughLeaders {
  biggest:  BreakthroughRecord[]   // biggest stands ended, any wicket
  byWicket: BreakthroughRecord[]   // the biggest stand ended for each wicket (1st–10th), credited to its bowler
  // Matches in the current filter vs those with usable opponent fall of wickets.
  coverage: { matches: number; withData: number }
}

export interface RecentForm {
  matches: number
  runs:    number
  wickets: number
}

// One qualifying 50+/100+ innings, or one qualifying 3+/5+ wicket bowling
// innings, for the /leaderboard "Monthly" view and the "Overall" view's
// year-scoped Centuries/5-Wicket Hauls bands — see
// src/lib/playerStats.ts getPerformances(). Unlike LeaderboardRow
// (aggregated across every match in scope), these are single-match lines,
// since both views list every century/half-century/5-for/3-for rather than
// crowning one "most" winner. `bookingId` links the row to its match page
// (/matches/history/[bookingId]) — null only if the booking behind an
// already-synced match_id was later deleted.
export interface MonthlyInnings {
  playerId:       string
  playerName:     string
  cricheroesUrl:  string | null
  photoUrl:       string | null
  runs:           number
  balls:          number
  notOut:         boolean
  gameDate:       string | null
  format:         string | null
  tournamentName: string | null
  bookingId:      string | null
}

export interface MonthlyBowlingInnings {
  playerId:       string
  playerName:     string
  cricheroesUrl:  string | null
  photoUrl:       string | null
  wickets:        number
  runsConceded:   number
  overs:          string | number
  gameDate:       string | null
  format:         string | null
  tournamentName: string | null
  bookingId:      string | null
}

// Per-booking context stats for Captains' Corner's tap-to-expand "Form"
// panel — see src/lib/playerStats.ts getPlayerBookingContextStats() and
// src/app/api/captains-corner/context-stats/route.ts. Each field is null
// when the player has no reconciled matches in that scope (never a
// zero-filled row) so the UI can render "No matches yet" instead of a
// misleading all-zero line.
export interface BookingContextStats {
  tournament: PlayerStatsTotals | null
  ground:     PlayerStatsTotals | null
  format:     PlayerStatsTotals | null
}

// One row per match played, for the full player stats page
// (/players/[id]/stats). Each of batting/bowling/fielding is null when the
// player didn't bat/bowl/field a dismissal in that specific match — never a
// zero-filled placeholder.
export interface PlayerMatchHistoryRow {
  matchId:        string
  bookingId:      string | null
  gameDate:       string | null
  format:         string | null
  tournamentName: string | null
  opponentName:   string | null
  matchResult:    string | null
  // Derived from the analytics DB's match_stats.toss_won/toss_decision —
  // true if this player's own team batted first, false if they chased,
  // null when toss data wasn't captured for this match (older parses, or
  // a scorecard the "Toss" line couldn't be extracted from). See
  // src/lib/playerStats.ts's getPlayerMatchHistory() for the derivation.
  battedFirst:    boolean | null
  // tournaments.pitch_type (migration 079) — null when the match's booking
  // couldn't be resolved, or the tournament has no surface classified yet.
  // Feeds the Pitch Type tabs above Innings History on /players/[id]/stats
  // — see .claude/rules/features/player-stats-batting-position.md.
  pitchType:      PitchType | null
  batting: {
    runs: number; balls: number; fours: number; sixes: number
    notOut: boolean; strikeRate: number | null; howOut: string | null
    // batting_stats.batting_order from the analytics DB — the real
    // scorecard "No." position. Null for rows synced before that column
    // was captured, or a match never re-synced since. See
    // .claude/rules/features/player-stats-batting-position.md.
    battingOrder: number | null
    // batting_stats.mvp_score for this one innings — lets the client
    // recompute a filtered Batting MVP total (e.g. scoped to one batting
    // position) without a round trip. See §12 of
    // .claude/rules/features/player-stats-batting-position.md.
    mvpScore: number
  } | null
  bowling: {
    overs: string | number; dots: number; wickets: number; runsConceded: number; economy: number | null
    // bowling_stats' per-dismissal-type wicket breakdown, credited to this
    // bowler — bowled/caught/lbw/stumped are self-explanatory; caughtBehind
    // is a keeper catch (kept separate from caught here, unlike the
    // fielding side's combined "catches" figure — see §12); other covers
    // anything else (e.g. a run-out effected while bowling). Always
    // populated going forward (spartans-python writes these at parse time);
    // 0 rather than missing for a row with no wickets.
    bowled: number; caught: number; caughtBehind: number; lbw: number; stumping: number; other: number
    // bowling_stats.mvp_score for this one innings — same rationale as
    // batting.mvpScore, feeds a filtered Bowling MVP total.
    mvpScore: number
    // Opponent partnerships this bowler ended in this match (from
    // opponent_fall_of_wickets, FOW-only — see features/partnerships.md §13):
    // stands broken, how many were 30+ runs, and the total runs in them.
    standsBroken: number; bigBreaks: number; standRuns: number
  } | null
  fielding: {
    catches: number; runOuts: number; stumpings: number
    // fielding_stats.mvp_score for this one innings.
    mvpScore: number
  } | null
}
