# Tournament Planner — Captain Bandwidth & Pace Dashboard

**Spartans Hub · `/tournament-planner` · Shipped: ~May 2026 · This doc added: August 2026**

---

## 1. Overview

`/tournament-planner` is the internal (Captain/GC/Admin-only — not public)
dashboard for two related jobs: how much game load each captain is
carrying across their tournaments ("Captain Bandwidth"), and how each
individual tournament is pacing against its own organiser ("By
Tournament"). It exists so captains and coordinators can spot an overdue
tournament, an overloaded captain, or a lopsided slot pattern before it
becomes a scheduling fire drill — everything on this page is read-only
analysis over `bookings`/`tournaments`/`squad`/`captains`, with one
narrow exception (`InlineGameCountEditor`, admin-only inline PATCH of
`tournaments.total_league_games`).

This doc was written retroactively — the feature predates it and had
shipped with no `features/*.md` of its own. See
`.claude/rules/knowledge-base.md` for why that's now a gap this repo's
tooling actively prevents going forward.

**Access:** `getServerSession` required; redirect to `/login` if absent,
redirect to `/fixtures` unless `isCaptain || isGC || isAdmin`. No further
role split on read access — a captain, GC member, and admin all see the
same page, personalised only by whether the viewer resolves to a specific
captain (see §4).

**Public counterpart:** `/tournament-planner/share/[tournamentId]` is a
*different*, unauthenticated page (`TournamentShareCard.tsx`) for sharing
one tournament's status with its external organiser — see
`features/organiser-self-service.md` and `features/knockout-day-protection.md`
§5. This doc covers the internal dashboard only. They share
`src/lib/slotTargets.ts`'s `distributeSlotTargets()`/`ALL_SLOTS` (extracted
specifically so the two pages can't silently disagree on slot targets) —
`TournamentPlannerClient.tsx` itself still keeps its own historical
in-file copy of the identical formula (`distributeSlotTargets` /
`ALL_SLOTS` locally defined at the top of the file), untouched since the
share page's extraction was deliberately scoped to not touch already-shipped
code — see `features/organiser-self-service.md` §7 "Slot balance parity."

---

## 2. Route & Data Loading — `src/app/tournament-planner/page.tsx`

Server component, `revalidate = 0` (always fresh — this is an internal
planning tool, staleness would be actively misleading).

Fetches, in order:

1. **All confirmed bookings with a tournament attached** — `bookings` with
   nested `tournament:tournaments!bookings_tournament_id_fkey(...)` →
   nested `captains!tournaments_captain_id_fkey(id, name, player_id)`.
   Filtered post-fetch to exclude:
   - **Informal formats** (`T10`/`T25`, `isInformalFormat()`) — the
     slot-target/bandwidth model (`ALL_SLOTS`) has no entry for these
     rare admin-only quick-game formats, so including them would either
     skew captain bandwidth counts or silently render an empty
     slot-balance section.
   - **Practice bookings** (`tournament.is_practice`, see
     `features/leaderboard.md` §10, additively OR'd with a booking's own
     `is_practice` override since September 2026 — `features/practice-games.md`)
     — the planner is a real-tournament pace/bandwidth tool; a practice
     game has no league-game count, no captain workload, and no
     slot-target model that makes sense here. Same "real stats only"
     posture as the leaderboard.
2. **Match results** for any booking with a `match_id`, read from
   `match_stats_cache` (the same read-through cache
   `features/post-match-scorecard.md` documents) — best-effort attach,
   not every past game has a synced scorecard yet.
3. **Announced squad rows**, capped at the first 100 booking IDs
   (`bookingIds.slice(0, 100)` — the same uncapped-`.in()` risk class as
   `pending-backlog.md` S-4, mitigated the same way here). Drives two
   derived maps:
   - `tournamentPlayersMap` — players who have actually played
     (`game_date < today` only) for each tournament, deduped and sorted,
     feeding the Player Stats table (§6).
   - `bookingCaptainMap` — the match-specific captain (`squad.is_captain`,
     **not** `players.is_captain` — see the permanent-vs-match-specific
     distinction documented in `features/squad-selection.md` §3) per
     booking, used on both the Upcoming and Past Matches rows.
4. **Per-tournament stats board** — for every tournament with at least one
   player in `tournamentPlayersMap`, calls
   `getLeaderboard({ tournamentId })` (`src/lib/playerStats.ts`, see
   `features/leaderboard.md`) in parallel via `Promise.all`. Keyed by real
   Hub `player_id` (already reconciled — see
   `features/player-identity-resolution.md`), scoped purely to that one
   tournament's own synced matches — **never** career-wide stats. A player
   listed in `tournamentPlayersMap` with no reconciled match yet for this
   tournament simply has no entry in `tournamentStatsMap[tid]`, and the UI
   renders "No stats synced" rather than a misleading zero row.
5. **Admin-only knockout awareness** (`isAdmin` only, since nobody else
   can see or act on it) — existing `bookings` rows carrying
   `block_reason = KNOCKOUT_HOLD_REASON`, keyed by `tournament_id`. Purely
   a read/display lookup; creating a knockout hold happens exclusively on
   `/admin/soft-blocks/new` — see `features/knockout-day-protection.md`.
6. **Active captains** (`captains` where `active = true`).
7. **Viewer's own captain identity**, resolved via `captains.player_id`
   matching `session.user.playerId` — deliberately **not** name matching.
   Even once resolved, the personalised "your bandwidth" view (§4) only
   activates if that captain has at least one *upcoming* booking, via
   either the tournament's own default `captain_id` or a per-booking
   override (`bookings.captain_id`, migration `066_bookings_ground_captain.sql`
   — see §7). A captain with only past/completed tournament involvement
   doesn't get the personalised view.

`announcedBookingIds` is currently always passed down as `[]` — the
`announcedSet` prop threading exists in `TournamentPlannerClient.tsx` but
nothing in the component actually branches on squad-announced status
today; it's unused scaffolding, not a bug.

---

### 2.1 Zero-Booking Tournament Visibility (added August 2026)

Before this, the whole page was **entirely booking-driven** —
`TournamentPlannerClient.tsx`'s `tournamentMap` is built purely by
grouping the `bookings` fetched in §2 step 1, and nothing on this page
ever queried the `tournaments` table directly on its own. A brand-new
tournament with zero confirmed bookings therefore had nothing to group
and never appeared anywhere on the page — not even under "Upcoming" —
which is exactly the moment a coordinator most wants to hand its share
link (`TournamentShareButton`, organiser self-service — see
`features/organiser-self-service.md`) to the organiser.

**Fix:** `page.tsx` additionally fetches every active, non-practice
tournament and computes `emptyTournaments` — tournaments whose id isn't
already present among the confirmed bookings — and passes it down as a
new prop. `TournamentPlannerClient.tsx`'s `tournamentMap` merges these in
as zero-game entries (`{ tournament, games: [] }`) after the
booking-derived pass, only when a tournament isn't already represented.
Every downstream computation (`classifiedTournaments`'s
`isUpcoming`/`isOngoing`/`isCompleted`, `paceSignal()`, `computeGapStats()`,
`MatchTabsSection`, slot targets) already had null/empty-array guards for
a tournament with no games, so no changes were needed there — a
zero-game tournament simply classifies as `isUpcoming` (`completedGames.length
=== 0`) and renders with an `unbooked` count equal to its
`total_league_games`.

**Incident (same month) — the zero-booking check itself used the wrong
booking list, resurrecting already-finished tournaments as "Upcoming".**
The set of "tournaments that already have a confirmed booking" was first
computed from the *informal-format-filtered* `bookings` array from §2
step 1 — the same array that deliberately excludes T10/T25 games. A
tournament whose **only** confirmed bookings are T10/T25 (e.g.
"Independence Day Cup 2026" — two confirmed T10 games, both already
played and finished; "Mario Turner Daybreak 3 - Weekday" — four
confirmed T10/T25 bookings, same issue) therefore had zero entries in
that filtered array, looked indistinguishable from a genuinely
zero-booking tournament, and was wrongly resurrected as a fresh
"Upcoming" entry with a phantom unbooked-games count — even though both
are long finished and, by this page's own long-standing design, T10/T25
tournaments are supposed to be excluded from Tournament Planner
entirely (§2 step 1), not shown as upcoming.

**Fixed** by deriving the "already has a confirmed booking" set from
`rawBookings` (every confirmed booking joined to a tournament, any
format — the pre-filter array from §2 step 1) instead of the
informal-filtered `bookings`. This correctly restores the pre-existing
behaviour: a tournament with real confirmed games of any format —
including T10/T25-only ones — is excluded from `emptyTournaments` and so
never appears on this page at all, exactly as it didn't before §2.1
existed. Only a tournament with *zero* confirmed bookings of *any*
format now gets the zero-game treatment.

---

## 2.2 Per-Tournament Stats Board — Batched, Not N+1 (fixed September 2026)

**The bug:** §2 step 4's per-tournament stats board (§5.7's Player Stats
table's data source) called `getLeaderboard({ tournamentId })`
(`src/lib/playerStats.ts`) once **per tournament** with at least one player
represented — `Promise.all(tournamentIdsWithPlayers.map(tid =>
getLeaderboard({ tournamentId: tid })))`. Each call is a full,
independently-paginated analytics-DB round trip: `getScopedMatchIds()`
(one Hub query) followed by `fetchAnalyticsRows()` (4 parallel,
`.range()`-paginated reads against `batting_stats`/`bowling_stats`/
`fielding_stats`/`team_list`). `Promise.all` parallelized the *tournaments*,
but the total number of analytics-DB round trips still scaled linearly
with how many tournaments the club has ever played — every additional
tournament in the club's history added another full 4-table fetch to this
page's load, with no way for more tournaments to ever make it faster.
This was the dominant cause of `/tournament-planner` being slow to load as
the tournament count grew.

**Fixed** with `getLeaderboardsByTournament(tournamentIds: string[])`
(`src/lib/playerStats.ts`) — computes the identical per-tournament,
per-player aggregates (same `aggregate()`/tie-handling/skip-unresolved-player
logic `getLeaderboard()` already used) but in **one** round trip regardless
of tournament count: a single `bookings` query resolves every relevant
`match_id` → `tournament_id` up front, a single `fetchAnalyticsRows()` call
fetches the union of those match IDs' batting/bowling/fielding/team rows,
and the results are partitioned by tournament in memory before the normal
per-player grouping runs. `page.tsx` now calls this once
(`getLeaderboardsByTournament(tournamentIdsWithPlayers)`) instead of
looping `getLeaderboard()` per tournament.

**The page's other independent Supabase reads were also parallelized** in
the same pass — `rawBookings`/`captains` now fire together at the top of
the function, and the four reads that only depend on `rawBookings`
(`match_stats_cache` lookup, `squad` rows, `tournaments` for
`emptyTournaments`, and the admin-only knockout-holds query) now fire
together via `Promise.all` instead of one after another. None of these
were ever actually dependent on each other's *results* — only on
`rawBookings` having resolved — so sequencing them was pure unnecessary
latency. The final data shape returned to `TournamentPlannerClient` is
byte-for-byte the same as before; only the number and ordering of round
trips changed.

**`getLeaderboard({ tournamentId })` itself is untouched** and still used
as-is by `/leaderboard`'s Detailed → tournament-scoped views and anywhere
else that only ever needs one tournament at a time — the batched sibling
exists specifically for this page's "many tournaments in one request"
shape.

---

## 2.3 "Players Represented" undercounted relative to Leaderboard → Detailed (fixed September 2026)

**Reported symptom:** for "BlendIn Challengers 3.0," this page's Player
Stats board showed 32 players while `/leaderboard` → Detailed, filtered to
the same tournament, showed 39.

**Root cause — the two pages sourced their player list from two genuinely
different places.** This page's `tournamentPlayersMap` (§ above) has
always been built exclusively from **Hub `squad` rows with `status =
'announced'`**, for this tournament's *past* bookings — i.e. "who a
captain officially selected and announced through Captains' Corner."
`/leaderboard` → Detailed (via `getLeaderboard({ tournamentId })`) has no
notion of the Hub's `squad` table at all — it reads whoever's name
resolved to a Hub `player_id` in the analytics DB's `batting_stats`/
`bowling_stats`/`fielding_stats`/`team_list` for this tournament's synced
match_ids (see `features/player-identity-resolution.md`). These two sets
can diverge whenever a real match's scorecard has players the Hub's own
squad table never recorded.

Confirmed live for this exact tournament: one of its six played bookings
(2026-02-08, `match_id 21868467`) had **zero rows in `squad`** at all —
never drafted or announced through Captains' Corner, even though its
scorecard synced cleanly with 12 real players. All four of that match's
players were therefore invisible on this page but correctly counted on
Leaderboard. A fifth player, from a *different* booking that did have an
announced squad, also only ever appeared in that match's scorecard —
i.e. played, but was never one of the 12 names the captain actually
announced (a late substitution the Hub was never told about). Together
these five were exactly the 39 − 32 gap.

**Fixed** by widening what feeds `tournamentPlayersMap`, not by changing
what Leaderboard does (Leaderboard's reasoning — "who genuinely appears on
the synced scorecard" — is the more complete signal, and is also already
being computed on this very page for `tournamentStatsMap`). §2.2's
`getLeaderboardsByTournament()` call is now scoped to **every tournament
with a confirmed booking** (`tournamentIdsWithBookings`, derived from
`bookings` itself) instead of only the tournaments that already had at
least one squad-announced player, and its result is merged into
`tournamentPlayersMap` — any `LeaderboardRow` whose `playerId` isn't
already in the squad-derived list for that tournament is appended (name/
CricHeroes URL taken from the row itself) before the list's existing
alphabetical sort re-runs. `tournamentStatsMap` is built from the same
`leaderboardsByTournament` result, over the same widened tournament-id
set, so a merged-in player's stats line was already available with no
second fetch.

Squad-announced players stay the primary/first-added source (unaffected
players' ordering, and the captain/role designations elsewhere on this
page, are untouched) — this only ever **adds** players a real, synced
scorecard already vouches for; it never removes or second-guesses an
announced squad. A player merged in this way has no "via squad" signal of
any kind on this page (no C/VC/WK badge, since `squad` never had a row for
them here) — same as any other Player Stats row, which was already purely
a stats line, not a squad card.

---

## 2.4 "Player Stats — 0" on a long-finished tournament — PostgREST's
1000-row cap, same bug class as §8.1 in `features/leaderboard.md` (fixed
October 2026)

**Reported symptom:** "Professionals League T30 Red ball III" (3 past,
fully squad-announced bookings — 25 unique players, confirmed directly
against the DB) showed "PLAYER STATS — 0" on this page, surviving a
logout/login — ruling out a stale page/cache, unlike a similar-looking
report on BlendIn Challengers that *was* just a caching issue (see the
conversation this doc pass came from).

**Root cause.** The announced-squad fetch feeding `tournamentPlayersMap`
(§2 step 3) was a single, unpaginated
`.from('squad').select(...).in('booking_id', bookingIds).eq('status',
'announced')` — up to 100 booking IDs (the existing S-4 cap), each with
~12 announced players. PostgREST silently caps an unpaginated response at
1000 rows, with no error surfaced. Confirmed live: a full 100-booking
window for this page already needs **1183** squad rows — past the cap —
so some bookings' squads were being dropped from the result on every page
load, with nothing anywhere signalling it.

**Which bookings got dropped was essentially unpredictable, not oldest-
or newest-first.** `bookingIds` is ordered by `game_date` ascending, but
the squad *query itself* had no `.order()` at all — PostgREST/Postgres
makes no ordering guarantee without one, and `POST /api/squad` deletes and
fully re-inserts a booking's squad rows on every save (see
`squad-selection.md` §3's "key architectural decision"), so a squad's
physical row position tracks *when it was last edited*, not the game's
`game_date`. A long-finished tournament's squads can easily have been
edited (or re-synced/corrected) more recently than a newer tournament's,
pushing them later in an unordered scan and past the cutoff — which is
exactly how one specific old tournament could read "0" while every other
tournament on the same page, built from the identical code path, looked
fine.

**Fixed** the same way `features/leaderboard.md` §8.1 fixed the identical
class of bug on the analytics DB: page through the query with `.range()`
in a loop (`fetchAllSquadRows()`, 1000 rows per page) until a short page
comes back, instead of trusting one request to return everything. Ordered
by `(booking_id, player_id)` — squad's own unique key — since `.range()`
pagination needs a deterministic order to avoid skipping or repeating rows
across pages (the same requirement `fetchAllRows()` in `playerStats.ts`
already documents). Verified directly against the live DB with the new
deterministic order: this tournament's 36 squad rows land at positions
521–924 of 1183 — comfortably inside the first page even without needing
the second — confirming the fix surfaces them; before the fix, with no
`.order()` at all, Postgres's actual (unordered) scan order was evidently
pushing them past the old single-page 1000-row cutoff.

This is a **Hub-DB-side** instance of the same bug `features/leaderboard.md`
§8.1 first found on the analytics DB — worth checking any other
unpaginated `.in()`/`.eq()` Supabase read on this page (or elsewhere) that
can plausibly return more than 1000 rows, the same way that incident's
own "take-away" note already flags for analytics-DB reads.

### File Map addition

| File | Role |
|---|---|
| `src/app/tournament-planner/page.tsx` | `fetchAllSquadRows()` — pages the announced-squad fetch past PostgREST's 1000-row cap, ordered by `(booking_id, player_id)` for safe `.range()` pagination |

---

## 3. Slot Model — `ALL_SLOTS` / `distributeSlotTargets()`

Both the in-file copy (`TournamentPlannerClient.tsx`) and the extracted
shared copy (`src/lib/slotTargets.ts`, used by the public share page and
the organiser self-service suggestion engine) define the same 8 slot
buckets:

| Day | Time | Valid formats |
|---|---|---|
| Sat/Sun | 07:30 | T20 / T30 |
| Sat/Sun | 10:30 | T20 only |
| Sat/Sun | 12:30 | T30 only |
| Sat/Sun | 14:30 | T20 only |

`distributeSlotTargets(validKeys, totalLeague)` splits a tournament's
`total_league_games` evenly across only the slot keys valid for that
tournament's actual format mix (`activeFormats`, derived from the
formats its own booked games actually use — falling back to
`tournaments.intended_formats` if set, else both T20 and T30, if the
tournament has no games booked yet — see §3.1). The remainder from
integer division goes to the earliest slots in display order (Sat 07:30 →
Sun 14:30) — an arbitrary but stable tie-break, not a scheduling
preference. This target feeds the `count/target` display in both
`SlotBalanceByDay` (this page) and the public share card's own slot
balance section.

---

## 3.1 `tournaments.intended_formats` — declaring a format before the first booking (added September 2026)

**The bug this closes:** `activeFormats` (§3) is derived purely from the
formats a tournament's own confirmed bookings already use. Before this
column existed, a tournament with **zero** bookings had no way to declare
its format at all, so every slot-distribution/suggestion engine fell back
to treating it as valid for **both** T20 and T30 — which silently pulled
the T30-only 12:30 slot into a brand-new T20-only tournament's slot
targets and (for a self-service tournament, see
`features/organiser-self-service.md`) its public reserve suggestions,
before its first game was ever booked. Reported and root-caused live: a
tournament named "Thunder 5" (a T20 tournament by name and intent) with
`total_league_games = 9` and zero confirmed bookings was showing a
12:30 target of 1 game on both Sat and Sun — confirmed by querying the
live DB directly (`select * from bookings where tournament_id = ...`
returned zero rows).

**The fix:** `tournaments.intended_formats text[]` (migration
`069_tournament_intended_formats.sql`, `CHECK (intended_formats IS NULL OR
intended_formats <@ ARRAY['T20','T30'])`) lets an admin declare a
tournament's format(s) up front, from the "Intended Format" T20/T30
toggle buttons on `/admin/tournaments` (both the Add form and the Edit
form). `resolveActiveFormats(bookedFormats, intendedFormats)`
(`src/lib/slotTargets.ts`) is the shared resolution order, used everywhere
`activeFormats` is computed:

1. The formats this tournament's own confirmed bookings actually use —
   ground truth once games exist, exactly as before this change.
2. `tournaments.intended_formats`, when set and no bookings exist yet.
3. Both T20 and T30 — the last-resort fallback for a genuinely
   undeclared, bookingless tournament (unchanged prior behaviour).

**Once a real booking exists, `intended_formats` is ignored** — step 1
always wins, so a stale or wrong declaration can never override what the
tournament is actually playing.

**Where it's wired in** (every site that used to compute the
both-formats-fallback locally): `src/lib/suggestedSlots.ts`'s
`getSuggestedOpenDates()` and `getSuggestedSlotDates()` (both now select
`intended_formats` on their `tournaments` fetch and call
`resolveActiveFormats()`), `TournamentPlannerClient.tsx`'s per-tournament
`activeFormats` calc (fed via `page.tsx`'s `rawBookings` tournament join
and the `emptyTournaments` fetch — the exact path a zero-booking
tournament like Thunder 5 renders through, see §2.1), and
`TournamentShareCard.tsx`'s own `activeFormats` calc (fed via the share
page's `tournaments` select). `TournamentPlannerClient.tsx` and
`TournamentShareCard.tsx` keep their historical independent inline
fallback expressions (consistent with §1's note on their standalone
`ALL_SLOTS`/`distributeSlotTargets` copies) rather than importing
`resolveActiveFormats` — only `suggestedSlots.ts`, which already imports
from `slotTargets.ts`, uses the shared helper directly.

**Data fix applied the same session:** `Mario Sixers Thunder 5`
(`dd318e2b-b144-4859-b767-b1f27b8fcda1`) had `intended_formats` set to
`['T20']` directly via Supabase MCP, closing the 12:30 slot-target leak
for that tournament immediately (no code deploy needed for an
already-applied migration + a plain data update).

---

## 3.2 `tournaments.tentative_start_date` — anchoring and sizing the suggestion window (added September 2026)

**The gap this closes:** every suggestion engine in `src/lib/suggestedSlots.ts`
(`getSuggestedOpenDates()`, `getSuggestedSlotDates()`, `findNextSlotDate()`)
always anchored its search to "the next Saturday strictly after today" and
scanned a flat `HORIZON_WEEKS` (16 weeks, ~3.7 months) window regardless of
when a tournament was actually expected to start or how many games it had
left to place. A tournament known to start well in the future (an
off-season sign-up, or one the coordinator is negotiating ahead of time)
had no way to say so — suggestions would start immediately and could run
out of horizon before reaching a realistic finish date for a
longer-running tournament.

**The fix:** `tournaments.tentative_start_date date` (migration
`070_tournament_tentative_start_date.sql`), set from the "Tentative Start
Date" field on `/admin/tournaments` (both Add and Edit forms). Consumed
entirely inside `computeSuggestionWindow(tentativeStartDate,
totalLeagueGames)` (`src/lib/suggestedSlots.ts`), the single shared helper
now used by all three suggestion functions above:

- **Anchor.** When `tentative_start_date` is set and still in the future,
  the search starts from the first Sat/Sun **on or after** that date
  instead of the default "next Saturday after today" — and unlike the
  today-anchored default, a start date that itself falls on a Saturday is
  offered as-is, never pushed a week later (the "never suggest a same-day
  slot" skip only applies when the anchor is literally today). A start
  date that is today or already in the past is treated exactly like "not
  set" — suggestions still need to look forward from today regardless of
  what was originally planned.
- **Horizon.** When the anchor is a future `tentative_start_date` **and**
  `total_league_games` is also set, the horizon extends past the flat
  16-week default to roughly `(total_league_games / 2)` months out — the
  club's own "2 league games a month" pace (e.g. a 9-game tournament
  starting mid-October gets suggestions out to roughly 4.5 months later,
  early March). Converted to a week count via `WEEKS_PER_MONTH` (52/12)
  and floored at `MIN_HORIZON_WEEKS` (4) so a very short tournament (1-2
  games) still gets a workable window to search rather than collapsing to
  almost no lookahead. Without a future start date, or without
  `total_league_games`, the horizon stays the flat 16-week default exactly
  as before this change.

**Once a real booking exists, this field stops mattering in practice** —
not because it's explicitly ignored (unlike `intended_formats`, nothing
here checks whether bookings exist), but because a start date that's
already passed is already treated as "not set" by the anchor rule above,
and any tournament with a real booking has necessarily already reached its
declared start.

**Where it's wired in:** all three tournament `.select()` calls in
`suggestedSlots.ts` now also fetch `tentative_start_date` (and, for
`findNextSlotDate()`, `total_league_games` too — it previously fetched
neither, since its flat-horizon decline lookup didn't need them before
this change). `TournamentPlannerClient.tsx` and `TournamentShareCard.tsx`
are unaffected — this field only feeds the suggestion engines, not the
slot-target `count/target` display §3/§3.1 already covers.

---

## 4. Captain Bandwidth — `BandwidthSection`

Renders one card per active captain (or, for a resolved captain viewer,
their own card first under "Your bandwidth," then every other captain
under "Other captains" — visually de-emphasised via `opacity-60`).

**Scoped to *ongoing* tournaments only** — a tournament is included in a
captain's card only if it still has something outstanding (`outstanding >
0`, an upcoming booking) or unbooked (`unbooked > 0`, fewer bookings than
`total_league_games`). A captain's fully-wrapped-up tournaments don't
inflate today's workload picture; this scoping is called out explicitly
in the card's own UI caption ("Ongoing tournaments only") so it isn't a
silent filter.

**Per-card contents:**
- **Bandwidth-available badge** — shown when `total <= 4 && unbooked <=
  1`, a green pill flagging the captain as able to take on a new
  tournament.
- **Upcoming / Unbooked stat tiles** — replaced an earlier 3-segment
  stacked bar (see §8). Past matches is relegated to the count line above
  since it's read-only history, not forward planning.
- **Schedule timeline** — today through the captain's furthest-out already
  booked game, across all their ongoing tournaments, so gaps between
  games read as "free" at a glance. `staggerRows()` alternates a 0/1 row
  for date labels whose anchor points land within 10% of each other
  horizontally, so close dates (e.g. two games a day apart) don't
  visually collide. Additive to — not a replacement for — the per-slot
  bar further down; the timeline answers "when are they free," the bar
  answers "how much load, by slot."
- **By-tournament breakdown** — one row per ongoing tournament this
  captain leads, each clickable (`onViewTournament`) to scroll to and
  force-expand the matching `TournamentBlock` further down the page (see
  §5's `forceOpenToken`).
- *(Per-captain "Overall slot balance" removed October 2026 — see §12.)*

---

## 5. Per-Tournament Block — `TournamentBlock`

One collapsible card per tournament (`sortedTournaments`, see §6 for
sort/classification), each independently expandable. Collapsed state
shows a compact one-row bar (emerald = past, amber = upcoming, faded grey
= unbooked) as a glance-only summary.

**Header** — tournament name (hyperlinked to
`cricheroes_points_table_url` when set, same pattern as
`FixturesCard.tsx` — see `architecture.md` §8.5), a format-mix pill, the
pace-signal pill (§5.2), and — admin/GC only — a
`TournamentShareButton` (native share sheet or clipboard-copy of the
public share-page URL; `e.stopPropagation()` keeps it from also toggling
the header's own expand/collapse).

**`forceOpenToken`** — bumped by a Bandwidth-card "view" click (§4) even
on a repeat click of the same tournament, so a block the viewer had
manually re-collapsed still reopens; `handleViewTournament()` in the root
client component also force-enables whichever Show-filter bucket (§6)
that tournament belongs to, so "view" never dead-ends on a hidden block.

### 5.1 Admin-only knockout panels

Two independent, read-only, `isAdmin`-gated panels inside an expanded
block (never inside the collapsed summary):
- **Existing hold** — if `knockoutHoldsByTournament[tournament.id]` is
  set, an amber banner naming the date/slot already reserved.
- **Qualification nudge** — shown only when no hold exists yet, there are
  still unbooked league games, and this tournament has won at least half
  its completed league games so far (`wins >= Math.ceil(totalLeague /
  2)`, matched the same `.toLowerCase().includes('won')` way
  `ResultBadge` does). Purely informational — never gates or creates
  anything; the actual knockout-day hold is still created exclusively on
  `/admin/soft-blocks/new`. See `features/knockout-day-protection.md` §5
  for the full picture (this nudge, plus the note that this page's
  Suggested-Slots panel documented there as a historical comparison point
  was later removed entirely — see §8 below).

### 5.2 Pace signal — `paceSignal()`

A pill computed from the tournament's own average gap between games
(`avgGapWeeks()`) and its unbooked count:

| Condition | Label |
|---|---|
| No gap data (< 2 games played) | "Not enough data" |
| `unbooked <= 1` | "Good pace" (regardless of gap — nearly done) |
| `avgGap <= 1` week | "Ask to slow down" |
| Last game > 21 days ago and `unbooked >= 2` | "Nudge to schedule" |
| Otherwise | "Good pace" |

Feeds both the block header's pill and `classifiedTournaments`' sort
priority (§6) — "Nudge to schedule" tournaments surface first, then "Ask
to slow down," then everything else.

### 5.3 Matches — `MatchTabsSection`

Three tabs — Upcoming / Past Matches / Unbooked — mirroring the naming
already used on `/fixtures`. Defaults to whichever of Upcoming/Unbooked is
actionable (Upcoming first, else Unbooked, else Past) rather than always
opening on Past, which is read-only and the least useful default view.

- **Past Matches rows** link into the Hub's own `/matches/history/[id]`
  (not out to CricHeroes) — keeps captains self-reliant on the Hub rather
  than round-tripping through an external site.
- **Upcoming rows** link out to `cricheroes_url` when set, else render
  non-interactive.
- Both show a per-game **gap pill** (weeks since the previous game in this
  tournament, colour-coded — red ≤1 week, amber ≥3 weeks, green
  otherwise) and the match-specific captain from `bookingCaptainMap`.
- **Unbooked tab** is a static count, no per-game detail — it explicitly
  points the viewer at the tournament's own public share page for
  suggested open dates/slots, rather than duplicating the suggestion
  engine inline (see §8 — an earlier admin-facing Suggested-Slots panel
  that *did* duplicate this was removed).

### 5.4 Pace insight card

Below the tabs: avg/fastest/slowest gap figures (only rendered once ≥2
games have been played), the organiser's name if set, and a one-line
verdict — "evenly paced" if `slowestGap - fastestGap <= 2` weeks, else a
prompt to ask the organiser to smooth scheduling. The old inline WhatsApp
"ping about pace" nudge that used to live here was dropped in favour of
the more actionable suggested-slots nudge that now lives on the public
share page — see `features/organiser-self-service.md`.

### 5.5 Game timeline — `GameTimelineCard`

A second, denser visual timeline (distinct from §4's captain-level one) —
every played/scheduled game in this one tournament plotted along a single
axis, dot-coloured per gap-to-previous-game (red ≤1 week, amber >
average+2 weeks, green otherwise), with a collapsible legend. Only renders
once the tournament has ≥2 games.

### 5.6 Slot balance — `SlotBalanceByDay`

Grouped by Sat/Sun, one row per valid slot for this tournament's format
mix, showing `count/target` (from `distributeSlotTargets()`, §3) with a
progress bar (emerald once `count >= target`, amber otherwise) and an
imbalance nudge when one slot holds more than half the tournament's total
booked games across 3+ games.

### 5.7 Player Stats — collapsible table

Sourced from `tournamentPlayersMap`/`tournamentStatsMap` (§2, step 4) —
players who actually appeared in an *announced* squad for a *past*
booking in this tournament, **plus** (fixed September 2026, see §2.3) any
player with synced stats for this tournament who was never part of an
announced squad row at all — a real match's scorecard is the more
complete signal, and this merge is what keeps this table's player count
from silently trailing `/leaderboard` → Detailed for the same tournament.
Joined to their **this-tournament-only** aggregated stats. Trimmed to five
headline columns (Matches / Runs /
Wickets / Dismissals / MVP — `STAT_COLUMNS`) rather than Captains'
Corner's fuller `ContextStatsTable` (Avg/SR/Econ included) — this board is
meant to stay glanceable, not replace the per-player Form panel captains
already have in Captains' Corner. Sortable by any column
(`handleStatsSort`), defaulting to MVP descending since that's the one
figure meant to rank players against each other; a player with no
reconciled stats yet for this tournament always sorts to the bottom
regardless of direction ("No stats synced" isn't a value on any column's
scale, so it must never jump to the top under a descending sort).

**Serial number column (added September 2026).** A leading `#` column
shows each row's 1-based position in the table (`sortedPlayers.map((p,
idx) => ...)`, rendered as `idx + 1`). It's a plain display index, not a
sortable column of its own — it isn't part of `STAT_COLUMNS`/`StatsSortKey`
and carries no `onClick` — so it simply re-numbers 1..N in whatever order
the table is currently sorted into, rather than tracking a fixed per-player
value.

---

## 6. Classification & Sorting — `classifiedTournaments`

> **Superseded October 2026 — see §12.** Completion is now an explicit admin flag (`tournaments.completed_at`), Show toggles are segmented tabs, and the table below describes the old, derived behaviour kept for history.

Every tournament in `tournamentMap` is classified, independent of the
Show-filter toggles below (so filter cards can display a true count per
bucket regardless of which buckets are currently visible):

| Bucket | Condition |
|---|---|
| `isUpcoming` | Zero games played yet (`completedGames.length === 0`) |
| `isCompleted` | `completedGames.length >= totalLeague` **and** nothing scheduled |
| `isOngoing` | Neither of the above |

Sorted by `priorityRank` (0 = "Nudge to schedule," 1 = "Ask to slow
down," 2 = everything else — see §5.2), then by game count descending as
a tiebreak. The **Show: Upcoming / Ongoing / Completed** filter row
(stat-card-styled toggle buttons, not plain checkboxes) defaults to
Upcoming and Ongoing visible, Completed hidden — a club running many
tournaments doesn't want its already-finished ones cluttering the default
view.

**Captain-view split** — when the viewer resolves to an active captain
(§2, step 7), `sortedTournaments` is further split into "Your
tournaments" (rendered first, un-collapsed section header) and "Other
tournaments" — both still governed by the same Show-filter state.

---

## 7. Ground/Captain Per-Booking Override — migration 066

`bookings` gained nullable `ground_id`/`captain_id` FKs (migration
`066_bookings_ground_captain.sql`), each independently overridable per
game rather than always live-joining through `tournaments.ground_id`/
`tournaments.captain_id`. This exists primarily for the "Practice games"
umbrella tournament (`is_practice`, `features/leaderboard.md` §10), which
plays a different ground with different captains every time and has no
single sensible tournament-level default — but it applies to any booking.
Each booking snapshots its own ground/captain at creation time rather than
always reflecting the tournament's *current* values, so a tournament's
default changing later never silently rewrites history for games already
booked or played.

**Where this page reads it:** step 7 in §2 checks *both*
`tournament.captain_id` and the per-booking `bookings.captain_id`
override when deciding whether the viewer has an active upcoming booking
(`hasActiveBooking`) — a captain assigned only via a per-booking override,
never as the tournament's own default captain, still gets the
personalised bandwidth view. `bookingCaptainMap` (§2 step 3) is unrelated
to this column — it comes from `squad.is_captain` (the match-specific
designation), not `bookings.captain_id` (the booking-level default/override
of *who leads this tournament*, independent of whether that person is
even in the squad).

### 7.1 Captain for a past match — inactive captains and any player (added October 2026)

Booking a past game, or editing one, used to be limited to currently-active
captains (`POST /api/bookings` and a changed `captain_id` on `PATCH
/api/bookings/[id]` both 400'd with "Captain is not active"). The person who
actually led an already-played match may since have gone inactive, or may
have stood in without ever being in the captains list.

For a `game_date` before today (IST) the admin booking forms
(`BookingCaptainSelect`, used by `/admin/bookings/new` and
`/admin/bookings/[id]`) now offer every captain, inactive ones marked, plus an
"Other players" group of every non-expelled player who has no captains row. A
player pick is sent as `captain_player_id`; `resolveBookingCaptain()`
(`src/lib/bookingCaptain.ts`) reuses that player's existing captains row, or
creates one with `active = false` (`bookings.captain_id` is an FK to
`captains`, so a captains row is still required). Upcoming games are unchanged:
active captains only, and `captain_player_id` is rejected for them server-side.
Re-saving a booking's already-stored inactive captain stays allowed as before.
The inactive captains row doesn't appear in bandwidth cards (those use active
captains) and doesn't grant the player captain access.

---

## 8. Removed — Internal "Suggested Slots" Panel

An earlier version of this page had its own GC/Admin-only
`SuggestedSlotsPanel`, backed by
`GET /api/tournaments/[id]/suggested-slots` and calling the same
`getSuggestedOpenDates()` the public share page's suggestions use. Since
both surfaces called the identical underlying function, they could never
actually disagree — having suggested dates duplicated in two places was
judged unnecessary. Removed August 2026 alongside the
`features/player-future-availability.md` work; the Unbooked tab (§5.3)
now just points admins at the tournament's own public share page instead.
See `features/player-future-availability.md` §7 for the removal detail
and `features/knockout-day-protection.md` §5, which references this
panel's `isAdmin || isGC` gate as a historical comparison point for its
own (stricter, `isAdmin`-only) knockout-awareness gating.

---

## 9. Security (vibe-security)

| Check | Status |
|---|---|
| Page requires `isCaptain \|\| isGC \|\| isAdmin`, server-side, before any data fetch | ✅ |
| Viewer's captain identity resolved via `captains.player_id` FK, never by name matching | ✅ |
| `InlineGameCountEditor`'s PATCH is admin-gated client-side only for *visibility* — the underlying `PATCH /api/tournaments` route itself re-checks `isAdmin` server-side (see `architecture.md` §5's Admin APIs table) | ✅ |
| Admin-only knockout panels — data fetched server-side only when `user?.isAdmin`, never sent to a non-admin viewer at all | ✅ |
| Squad/booking IDs capped at 100 for the `.in()` query (§2 step 3) — same S-4-class uncapped-query risk mitigated | ✅ |
| Per-tournament stats scoped by `tournamentId` server-side in `getLeaderboard()` — never career-wide data leaking into a tournament-scoped view | ✅ |
| No write path exists on this page beyond the single admin-only inline game-count edit | ✅ |
| `emptyTournaments` (§2.1) only ever adds zero-game display entries, never a write path or a widened data grant — same `active`/`is_practice` scoping as everything else on this page | ✅ |
| `tournaments.intended_formats` (§3.1) is admin-only write (`/admin/tournaments`, `isAdmin`-gated same as every other tournament field); `POST`/`PATCH /api/tournaments` accept it exactly like every other admin-only tournament field, no new access surface | ✅ |
| `intended_formats` never widens a booking's own validation — R1–R8 (`validateBooking()`) still validate every real slot/format independently; this column only ever feeds the *display/suggestion* fallback (§3.1), never the booking-rules engine itself | ✅ |
| `tournaments.tentative_start_date` (§3.2) is admin-only write, same as `intended_formats` — no new access surface | ✅ |
| `tentative_start_date` never widens or bypasses R1–R8 — every candidate the suggestion engines produce, at whatever anchor/horizon `computeSuggestionWindow()` picks, still passes the full `validateBooking()` check before being offered | ✅ |

---

## 10. File Map

| File | Role |
|---|---|
| `src/app/tournament-planner/page.tsx` | Server component — role guard, all data fetching described in §2, `emptyTournaments` computation (§2.1); fires its independent Supabase reads via `Promise.all` and its per-tournament stats board via one batched `getLeaderboardsByTournament()` call instead of one `getLeaderboard()` call per tournament (§2.2), scoped to every tournament with a confirmed booking and merged into `tournamentPlayersMap` so a scorecard-only player is never dropped (§2.3); `fetchAllSquadRows()` pages the announced-squad fetch past PostgREST's 1000-row cap so a tournament never silently reads "Player Stats — 0" (§2.4) |
| `src/components/tournament-planner/TournamentPlannerClient.tsx` | Root client component — `BandwidthSection`, `TournamentBlock`, `MatchTabsSection`, `SlotBalanceByDay`, `GameTimelineCard`, `InlineGameCountEditor`; owns `classifiedTournaments`/Show-filter state and `expandRequest` (view-to-scroll-and-expand); `tournamentMap` merges `emptyTournaments` in as zero-game entries (§2.1) |
| `src/components/tournament-planner/TournamentShareButton.tsx` | Native-share-or-clipboard-copy button for the public share page's URL — used both here (admin/GC only) and on `TournamentShareCard.tsx` |
| `src/lib/slotTargets.ts` | Shared `distributeSlotTargets()` / `ALL_SLOTS` / `SlotKey` / `resolveActiveFormats()` (§3.1) — the extracted copy used by the public share page and the organiser self-service suggestion engine; this page keeps its own historical in-file duplicate of `ALL_SLOTS`/`distributeSlotTargets` (§1) but not of `resolveActiveFormats`, which it inlines instead |
| `src/lib/playerStats.ts` | `getLeaderboard({ tournamentId })` — single-tournament lookup, used by `/leaderboard`; `getLeaderboardsByTournament(tournamentIds)` — batched multi-tournament sibling (§2.2), this page's source for §5.7's per-tournament Player Stats table |
| `supabase/migrations/066_bookings_ground_captain.sql` | Per-booking `ground_id`/`captain_id` override columns (§7) |
| `supabase/migrations/069_tournament_intended_formats.sql` | `tournaments.intended_formats text[]` — admin-declared format(s) for a tournament with zero bookings yet (§3.1) |
| `supabase/migrations/070_tournament_tentative_start_date.sql` | `tournaments.tentative_start_date date` — admin-declared expected start date, feeds `computeSuggestionWindow()` (§3.2) |
| `src/app/admin/tournaments/page.tsx` | Admin CRUD for tournaments, including the "Intended Format" T20/T30 toggle (§3.1) and "Tentative Start Date" field (§3.2) |
| `src/types/index.ts` | `isInformalFormat()`, `INFORMAL_FORMATS`, `KNOCKOUT_HOLD_REASON` |
| `src/app/tournament-planner/share/[tournamentId]/page.tsx` + `src/components/tournament-planner/TournamentShareCard.tsx` | The separate public/unauthenticated counterpart — see `features/organiser-self-service.md` |

---

## 11. Explicitly Out of Scope

- No write path beyond `total_league_games` inline admin edit — everything
  else on this page (pace signals, slot balance, bandwidth) is derived,
  read-only analysis.
- No notion of "assign a captain to an unbooked game" here — that's a
  booking-creation-time decision (`/admin/bookings/new`), not something
  this dashboard mutates.
- No historical trend (e.g. "this captain's load over the last 3 months")
  — bandwidth and pace are always computed against *today*, not a time
  series.
- `announcedBookingIds`/`announcedSet` — threaded through as props but not
  currently used to branch any rendering; not a bug, just unused
  scaffolding from an earlier iteration.

---

*Maintained by: Spartans CC BLR*

## 12. Admin-feedback rework (October 2026)

Captains rarely use this page; it is mainly the admin/organiser's view of which captain leads which tournament and how many games remain to book.

**Layout**
- **Per-captain "Overall slot balance" removed.** Per-tournament slot balance (§5.6) stays.
- **Show toggles replaced by segmented pill tabs** (Ongoing / Upcoming / Completed, same look as Upcoming / Past Matches), one at a time, default Ongoing (first non-empty if empty), with counts and a red dot when a tab holds a flagged tournament. "View" from a captain card or the attention panel switches to the right tab.
- **Sort within a tab:** a "Sort by" dropdown (Oct 2026): Name A–Z (default for Ongoing/Upcoming), Longest without a game, Fewest league games left, Most games still to book, Captain A–Z, Most recently played (default for Completed). Ties go A–Z; tournaments missing the sorted value (no games, no league target, no captain) go last. The choice is per-visit client state; attention is surfaced by the Needs Attention panel and pills, not by order.

**Completion is an explicit admin decision — never automatic** (except one-day cups, §14)
- `tournaments.completed_at date` (migration `085_tournament_completed_at.sql`). Set → Completed tab, no attention flags, excluded from captain bandwidth cards. Set from the planner ("Mark completed" / "Reopen", admin only); the stored date is the tournament's last game date, not the day it was closed. Written via `PATCH /api/tournaments` (admin-only route; value validated as `YYYY-MM-DD` or null). The control is only rendered for admins.
- Knockout shapes differ (qualifiers, quarters/semis/final, direct final), so we do not model the bracket. Knockout bookings (`bookings.stage_type = 'knockout'`) are excluded from the league-game count (`total_league_games`), so they can no longer make a tournament look finished or over-booked.
- **One-off backfill (applied with the migration):** every non-practice tournament whose last confirmed game is before 2026 was closed as of that last game, even where league games are missing from bookings — Champions League 5.0, Mario Sixers Thunder, Blendin League 1.0, Glanz T20 Premier League 7th Ed, Stellar Championship League 8.0, CCPL Edition 3, Titans Tournament 4, BK Stars Cup XVII, Super Smash T30 Championship 1.0, Big Bouncers Cup.

**Needs Attention panel (top of page), `assessPace()`** — one assessment shared by the panel, captain-card pills, block header pill and sorting. A tournament that is not completed is flagged as, most urgent first. The first five are admin only (they offer the Mark completed control):
1. **Won a knockout** — the tournament's latest game is a knockout (`bookings.stage_type = 'knockout'`) we won (result read from the synced scorecard, `match_stats_cache.match_result`) and nothing is scheduled. "Congratulations — we won the {match_stage} against {opponent}! When is the next stage?" with a **Reserve next stage** link (to `/admin/soft-blocks/new`) and "Run is over — mark completed". If `match_stage` reads as a final (not semi/quarter), it congratulates on the title and only offers **Mark completed**.
2. **Lost a knockout** — same, but lost. Compassionate prompt: "Tough luck — we lost the {stage}… Is there still a chance to progress (a second qualifier, eliminator or similar)? If so, leave it open and book the next stage; if the run is over, mark it completed." A lost final just offers Mark completed.
   Both knockout prompts clear themselves as soon as a next game is booked (no dismiss state is stored). If the knockout's result isn't synced yet, it falls back to "League done" with a "result isn't in the Hub yet" note.
3. **Awaiting next stage** — the admin answered "Yes, qualified — waiting for knockouts" (on a League done card) or "Still a chance — keep open" (on a lost-knockout card). Stored as `tournaments.awaiting_next_stage_since` (migration `086`, admin-only PATCH). Card: "Still in the running — waiting on the next stage" with **Reserve next stage** and "Run is over — mark completed". It only holds while no game newer than that date has been played, so it resets itself; it disappears once a next game is booked.
4. **Dormant** — nothing scheduled and no game for > 8 weeks (`DORMANT_DAYS = 56`). "No game for N weeks — is this tournament over?" Stays until closed or games are booked. Dormant tournaments are never given "Nudge to schedule".
5. **League done** — all `total_league_games` league games played, nothing scheduled, and no knockout played yet. "League stage finished — did we qualify for knockouts?" with **Yes, qualified — waiting for knockouts** / **No — run is over, mark completed**. Never shown when `total_league_games` is unset.
6. **Nudge to schedule** (everyone) — organiser quiet for 3–8 weeks with 2+ games unbooked.
7. **Ask to slow down** (everyone) — playing roughly weekly.

These prompts depend on knockout bookings being flagged `stage_type = 'knockout'` (the Game Type toggle on the booking form); an unflagged knockout is counted as a league game.

## 13. Played vs scheduled follows /fixtures (October 2026)

Every completed/scheduled split on `/tournament-planner` and its public share card used `game_date < today`, so a game played today (e.g. Mario Turner Flash 5) stayed "scheduled" — in the Upcoming tab, captain bandwidth "outstanding", the collapsed bar and the timeline — until the next day, even after it vanished from Upcoming Fixtures. Each booking now carries a server-computed `played` flag from `isCompletedMatch()` (`src/lib/matchCompletion.ts`): the game's estimated end time has passed **or** its scorecard has synced. `page.tsx` and `share/[tournamentId]/page.tsx` set it (one `scorecard_uploads` lookup for today's bookings), and `TournamentPlannerClient.tsx` / `TournamentShareCard.tsx` read `g.played` instead of comparing dates (Upcoming/Past Matches tabs, bandwidth counts, `assessPace()` incl. league-done and knockout prompts, "Players represented"). A played game whose scorecard hasn't synced yet shows under Past Matches without a result badge until it syncs. Same rule as the admin Matches tab (`admin-matches-view.md` §2.1).

## 14. One-day tournaments close themselves (December 2026)

A tournament flagged `tournaments.is_one_day` (`team-stats.md` §4.1) has no wait between league and knockouts, so asking "League stage finished — did we qualify for knockouts?" a week later made no sense (reported for Christmas Cup 2026). This is the one exception to §12's "completion is never automatic":

- `page.tsx` fills `completed_at` with the last game's date once that date is before today (`oneDayCompletedAt()`, `src/lib/matchCompletion.ts`, tested). Display only, nothing is written to the DB. The cup then sits in the Completed tab and leaves captain bandwidth, even if fewer games were played than `total_league_games`.
- `assessPace()` never flags a one-day cup (no knockout, league-done, dormant, nudge or slow-down prompts); before and on the day its pill reads "One-day cup". On the day itself it stays open, since a final may still be added.
- Reopen is hidden on a finished one-day cup. To treat one as a normal tournament, untick One Day on `/admin/tournaments`.
