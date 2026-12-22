# Leaderboard — "Yours Statistically" Honor Board

**Spartans Hub · `/leaderboard` · Added: ~June–July 2026 · This doc added: August 2026**

---

## 1. Overview

`/leaderboard` (page title "Yours Statistically") is the club's stats hub —
individual milestone cards, a month-by-month view, and sortable detailed
tables, all driven off the separate analytics Supabase project (see
`features/post-match-scorecard.md` and `features/player-identity-resolution.md`
for how scorecard data gets there and gets resolved to a Hub `player_id`).

**Access:** any signed-in, non-expelled member — `getServerSession` required,
redirect to `/login` if absent, redirect to `/` if `playerStatus === 'expelled'`.
No role gate beyond that; nothing on this page is captain/GC/admin-only.
Entirely read-only — no write path exists anywhere in this feature.

This doc was written retroactively (the feature predates it) after a
session that fixed a real production bug and added two new cards — see
§5 for what's new and §8 for the incident. Sections on parts of the page
untouched by that session (Detailed tables, the filter bar's own internals)
are kept deliberately brief.

**Hero — stats switcher (added September 2026).** Under the "Yours
Statistically" `<h1>` the hero now renders `StatsSegmentedTabs`
(`src/components/stats/StatsSegmentedTabs.tsx`), a two-pill
"Yours Statistically | Team Record" control shared with `/team-stats` —
the same shape `MatchesSegmentedTabs` gives Upcoming / Past Matches, so
the player and team stats pages read as one area. The existing "My stats
on Hub →" / CricHeroes links below it are unchanged. See
`features/team-stats.md` §3.

---

## 2. Nav Structure — `LeaderboardFilters.tsx`

Two top-level branches, plus sub-tabs:

```
Honor Board
  ├─ Overall   → LeaderboardMilestones.tsx  (career/year milestone cards)
  └─ Monthly   → LeaderboardMonthly.tsx     (month-scoped cards + innings lists)
Detailed
  ├─ MVP
  ├─ Bat
  ├─ Bowl
  ├─ Field     → LeaderboardTable.tsx (sortable columns, one tab per category)
  └─ Partnerships → PartnershipLeaders.tsx (bar charts — see §6.3)
  └─ Breakthroughs → BreakthroughLeaders.tsx (opponent stands broken by Spartans bowlers — see §6.4)
```

**Year filter** — shown for Detailed and for Honor Board → Overall (both are
genuinely year-scoped). Options: current year, previous two years, or "All
time". Disabled (not hidden) once a Tournament is picked, since narrowing an
already-specific tournament down to one year on top would usually produce
an empty result.

**Tournament / Ground filters** — apply to Detailed and to Honor Board →
Overall. They do **not** apply to Monthly, which is forced back to "all"
tournament/ground the moment it's selected (its own month stepper is the
timeframe control, and combining two scoping axes at once wasn't wanted).

**Format (T20/T30) checkboxes** — apply everywhere. Both checked (or the
URL param absent) means no restriction; unchecking down to zero snaps back
to both checked rather than showing an empty result.

**Month stepper** — Monthly only, mirrors `MatchHistoryClient.tsx`'s month
navigator on `/matches/history`. Clamped so a hand-edited URL can't request
a future month.

### 2.1 Filter bar redesign, League/Knockout and One-Day (December 2026)

> Supersedes the "checkboxes" wording above: Format and Defending/Chasing are
> now All / A / B switches, and the URL values are unchanged.

- **New filters:** Stage (`?stage=league|knockout`, from `bookings.stage_type`,
  NULL counts as league) and Tournament type (`?event=oneday|regular`, from
  `tournaments.is_one_day`). Same names and rules as Team Record
  (`team-stats.md` §4/§4.1). They apply to **every** view, including Monthly and
  the Centuries/5-wicket lists, because they are resolved in
  `getScopedMatchIds()`. Pure rules and tests: `src/lib/leaderboardScope.ts`.
- **Small samples:** Knockout-only or One-Day-only sets `scoped`, so the Honor
  Board uses the same 1-game bar and always-open lists as a tournament/ground
  filter (9 knockout and 14 one-day matches in 2026). The glossary names the scope.
- Picking a tournament type narrows the Tournament list to that type; a selected
  tournament of the other type falls back to All.
- **Layout** (`LeaderboardFilterBar.tsx`): on `md`+ a labelled bar where each
  change applies at once; on phones a "Filters" button, a removable chip per
  active filter, and a bottom sheet that stages changes until "Apply filters".
  Sub-tabs are one scrolling underline row. Touch targets are 40px+ (most 44px+),
  and selects are 16px on phones so iOS doesn't zoom. Innings stays MVP-only.
- Filter changes use `router.replace(..., { scroll: false })` in a transition:
  the bar dims while the server responds and the page doesn't jump to the top.
- **Table** (`LeaderboardTable.tsx`): numbers right-aligned with tabular figures,
  header sort controls are real buttons with `aria-sort`, and phone padding is
  tighter ("Dis" for Dismissals) so every Detailed table fits at
  390px. Bat and Bowl hide the M column below `md` (`wideOnly`); Inn stays.
- Pitch Type and Phase tabs (§6.2, §6.2.3) use the same exported `Toggle` switch,
  replacing the old `pillClass()` pills (removed).

---

## 3. Data Layer — `src/lib/playerStats.ts`

Server-only (reads `ANALYTICS_SUPABASE_KEY` directly — never import into a
`'use client'` file). Two entry points feed `/leaderboard`:

### `getLeaderboard(filters)` → `LeaderboardRow[]`

One row per player who appears in `batting_stats`/`bowling_stats`/
`fielding_stats`/`team_list` within the resolved match scope (via
`getScopedMatchIds()`, shared with `getPlayerStats()`/`getPlayerMatchHistory()`
for the individual player stats page). Aggregates `PlayerStatsTotals`
(runs, wickets, average, strike rate, economy, MVP points, catches/run
outs/stumpings, etc.) plus `centuries`/`halfCenturies` counts. Rows whose
`player_id` never reconciled to a live Hub player are dropped (see
`features/player-identity-resolution.md`), same guard as everywhere else
that reads this analytics data.

### `getPerformances(filters)` → `{ centuries, halfCenturies, fiveWicketHauls, threeWicketHauls }`

Every individual 50+ batting innings and 3+ wicket bowling innings within
scope — single-match lines (`MonthlyInnings`/`MonthlyBowlingInnings`,
`src/types/index.ts`), not aggregated, so a player who hit two centuries
shows up twice. Sorted best-first, most-recent-date tiebreak. Originally
built for the Monthly view only (scoped by `month`) as
`getMonthlyPerformances(month)`; generalized in this session to accept the
same `{ year, month, tournamentId, groundId, formats }` shape
`getLeaderboard()` takes, so Overall's year-scoped Centuries/5-Wicket Hauls
bands (§5) could reuse it without a second parallel implementation.

---

## 4. Milestone Cards — `LeaderboardMilestones.tsx` (Overall) / `LeaderboardMonthly.tsx` (Monthly)

Both render the same dark-gradient, gold-top-bar card treatment (matches
`FixturesCard.tsx`). Each card is "whoever has the best value among
players who qualify":

| Card | Metric | Icon |
|---|---|---|
| Leading MVP | `stats.mvpPoints`, highest | 🏆 |
| Leading Run Scorer | `stats.runs`, highest | 🏏 |
| Leading Wicket Taker | `stats.wickets`, highest | 🎯 |
| Most Dismissals | `catches + runOuts + stumpings`, highest | 🧤 |
| Most 100s | `centuries`, highest (Overall: gated, see §5) | 💯 |
| Most 50s | `halfCenturies`, highest | 5️⃣0️⃣ |
| Best Average | `stats.battingAverage`, highest | 📊 |
| Highest S/R | `stats.strikeRate`, highest | ⚡ |
| Best Economy | `stats.economy`, **lowest**, min `MIN_BALLS_FOR_ECONOMY` (30) balls bowled | 🛡️ |

**Highest S/R minimum-balls gate (added August 2026):**
`LeaderboardMonthly.tsx`'s `bestSR` requires at least
`MIN_BALLS_FOR_STRIKE_RATE` (10) balls faced — same motivation as Best
Economy's `MIN_BALLS_FOR_ECONOMY` gate, a one- or two-ball innings
shouldn't be able to win "highest strike rate" for the month.
`LeaderboardMilestones.tsx`'s `bestSR` (Overall tab) carries its own,
higher floor — `MIN_BALLS_FOR_STRIKE_RATE_OVERALL` (30), matching Best
Economy's own club-wide bar — since even a year-long or all-time sample
can still be dominated by one short, unrepresentative innings without one.

### Qualification — `minGamesThreshold(year, scoped)`

YTD ratchet: 0 games required through March, 3 from April, 6 from July, 9
from October, full-year bar of 12 for a completed past season or "All
Time". A Tournament/Ground filter (`scoped = true`) drops the bar to a flat
1 game — a single tournament is too short a season for the club-wide
ratchet to make sense.

### Tie handling — `bestByAll()` (`src/lib/leaderboardMilestones.ts`)

**One card per player tied for the best value**, not one arbitrary
"winner". A plain single-winner reduce (`v > bestVal`, keep first match)
silently picks whichever tied player happens to come first in the
analytics-DB query's row order — an accident of the query, not a real
ranking. This was a real bug: three players tied at exactly 1 century each
for 2026, and the card showed only one of them ("Gunasagar") as if he had
a clear lead. `bestByAll()` collects every row tied for the max/min value;
`toMilestones()` maps each into its own card. `bestBy()` (single-winner,
first tied row) is kept only for `LeaderboardMonthly.tsx`'s cards — ties
are rarer on a single month and weren't part of this fix.

---

## 5. Year-Scoped Collapsible Bands (Overall tab only) — added August 2026

Centuries and 5-wicket hauls are rare enough club-wide that even the
tie-inclusive card treatment above was still misleading much of the time —
players tied at exactly 1 century each aren't really competing for a
"most" title. For a **specific year** (not "All Time" — no per-year
fallback list exists there, so it keeps the plain tied-cards behaviour),
Overall instead:

- **"Most 100s" card only appears once a player has genuinely scored more
  than one century that year** — `centuryCardRows` in
  `LeaderboardMilestones.tsx` checks `mostCenturies[0].centuries > 1`
  before including it in the cards array at all. Below that bar, the
  Centuries list (next bullet) is the only place centuries show up.
- **New "Centuries" and "5-Wicket Hauls" collapsible bands** render
  underneath the cards — collapsed by default (`CollapsibleInningsPanel`),
  tap to expand, one row per individual century/5-for for that year
  (sourced from `getPerformances()`, §3). Each row is a whole-row click
  target to `/matches/history/[bookingId]` (`ClickableRow` /
  `BattingInningsRow` / `BowlingInningsRow`, extracted into
  `src/components/leaderboard/InningsRow.tsx` so both this and
  `LeaderboardMonthly.tsx`'s always-open equivalent panels share the exact
  same row component instead of two copies).
- **"Most 50s" is unaffected** — half-centuries are common enough that the
  tied-cards treatment from §4 stays as the only treatment; no collapsible
  list, no `>1` gate.

All of the above only applies when **no** Tournament/Ground filter is
active — see §5.1 for what a scoped filter does instead.

`page.tsx` fetches `getPerformances({ ...overallFilters, includePractice: true })`
when `category === 'overall' && (year !== 'all' || scoped)` —
`yearlyPerformances`, passed down as `centuries`/`fiveWicketHauls` props
only (`null` when not applicable, which the component treats as "don't
show any band/list", not "zero this year"). `getPerformances()` still
computes `halfCenturies`/`threeWicketHauls` internally (one shared
batting/bowling fetch, splitting into bands is free) but `page.tsx` no
longer passes them down, and `LeaderboardMilestones.tsx` no longer accepts
those two props at all — trimmed August 2026, see the practice-games
callout below.

---

## 5.1 Tournament/Ground-Scoped Lists (added August 2026)

A Tournament/Ground filter shrinks the sample further than a plain year
filter does — a single tournament might only run a handful of games all
season, so even the year-scoped `>1` gate on "Most 100s" (§5) doesn't
reliably rescue a "most" card from being a tie-break artifact once scoped.
When `scoped` (a Tournament or Ground is selected, independent of which
year is picked — including "All Time"), Overall drops the card/band
treatment for Centuries and 5-Wicket Hauls and instead mirrors the Monthly
tab exactly: always-open lists (`ScopedInningsPanel` in
`LeaderboardMilestones.tsx`, visually identical to `CollapsibleInningsPanel`
minus the toggle — same shell `LeaderboardMonthly.tsx`'s own `InningsPanel`
uses) for **Centuries and 5-Wicket Hauls only**, every qualifying
performance listed with no threshold gate. "Most 100s" doesn't render as a
card at all while scoped — there is no in-between "most, but only if >1"
treatment here, unlike the year-only case. "Most 50s" keeps its normal
tied-cards treatment (§4) even while scoped — half-centuries never got the
list treatment at all (see the trim note below), so there's no scoped
variant of it to drop either.

Scoped always wins over the year-band treatment (§5) — a scoped-and-yeared
selection (e.g. Tournament X + 2025) shows the scoped lists, not the year
bands, and the `>1` gate on Most 100s never applies while scoped.

Every other card (Leading MVP/Runs/Wickets, Most Dismissals, Best
Average/S/R/Economy, Most 50s) is unaffected — `minGamesThreshold()`/
`minDismissalsThreshold()` already had a `scoped` floor of 1 game/dismissal
for exactly this filter, and that's unchanged; only Centuries and 5-Wicket
Hauls change presentation.

**Half-Centuries and 3-Wicket Hauls lists — trimmed August 2026, Monthly's
restored days later.** `LeaderboardMilestones.tsx`'s scoped lists and
`LeaderboardMonthly.tsx`'s always-open panels originally showed all four
rare-performance categories (Centuries, Half-Centuries, 5-Wicket Hauls,
3-Wicket Hauls). Per a product decision, Half-Centuries and 3-Wicket Hauls
were dropped from both — common enough club-wide that an individual list
wasn't adding much (and "Most 50s" already covers half-centuries as a tied
card) — leaving **Centuries and 5-Wicket Hauls only** on each. Days later, a
follow-up request restored Half-Centuries and 3-Wicket Hauls **on Monthly
only** — Overall (both the year-scoped bands and the Tournament/Ground-
scoped lists) stays Centuries + 5-Wicket Hauls only, per that request's
explicit scope. `LeaderboardMonthly.tsx` once again accepts
`halfCenturies`/`threeWicketHauls` props and renders all four panels;
`LeaderboardMilestones.tsx` still only accepts `centuries`/`fiveWicketHauls`.
`WicketIcon.tsx` (the 3-wicket-haul icon) is imported by
`LeaderboardMonthly.tsx` again as a result — `LeaderboardMilestones.tsx`
still doesn't import it, so its only other consumer remains
`MilestoneCelebrationModal.tsx`'s unrelated 3-wicket badge (see
`features/milestone-recognition.md`).

**`includePractice: true` stays scoped to Centuries and 5-Wicket Hauls
only — Half-Centuries and 3-Wicket Hauls are practice-excluded even on
Monthly, both before and after the restoration.** Centuries and 5-Wicket
Hauls are the Honour Board's rarest individual-performance recognitions,
so a century or 5-wicket haul scored in a practice game is still worth
surfacing — but Half-Centuries/3-Wicket Hauls are common enough to stay
"real stats only", same posture as every aggregate/ranking metric. Because
`getPerformances()`'s `includePractice` scopes the *entire match set* a
call draws from (not a per-band filter), `page.tsx` makes **two**
`getPerformances({ month })` calls for Monthly — `monthlyPerformances`
(`includePractice: true`, feeds `centuries`/`fiveWicketHauls`) and
`monthlyPerformancesNoPractice` (default, feeds `halfCenturies`/
`threeWicketHauls`) — rather than one call feeding all four props, which
would have leaked practice games into the two bands meant to exclude them.
Overall's single `getPerformances({ ...overallFilters, includePractice: true })`
call didn't need this split since it only ever renders `centuries`/
`fiveWicketHauls` in the first place. **Every aggregate/ranking metric on
Overall, Monthly, and Detailed — Leading MVP/Runs/Wickets, Most Dismissals,
Best Average/S/R/Economy, the tied Most 100s/50s cards, and every Detailed
table — is still sourced from `getLeaderboard()`, which has no
`includePractice` flag and always excludes practice games.** See §10 for
the full practice-games exclusion writeup and the third "way to see through
the exclusion" this added.

---

## 6. "Most Dismissals" Card — added August 2026

Fielding dismissals (`catches + runOuts + stumpings`, already aggregated
into `PlayerStatsTotals` — no new data fetch was needed) get their own
card, gated by a **prorated bar** rather than the flat games-count
threshold alone — `minDismissalsThreshold(year, scoped)`:

| Scope | Bar |
|---|---|
| Tournament/Ground-scoped | 1 dismissal (token floor — same reasoning as `minGamesThreshold`'s scoped case) |
| Current year, in progress | 12 × completed calendar quarters (0 through Mar, 12 from Apr, 24 from Jul, 36 from Oct) |
| Completed past year, or "All Time" | 50 |

50 dismissals across a full season was agreed as "a genuinely good year in
the field"; prorating to ~12/quarter (50 ÷ 4 ≈ 12.5, rounded down to keep
the bar honest rather than generous) avoids crowning whoever has the most
catches a few weeks into a new season off a trivially small sample — same
motivation as the century gate in §5, just applied unconditionally (every
year, including "All Time") since there's no collapsible-list fallback for
dismissals to defer to. `mostDismissals` itself also excludes anyone with
zero dismissals from the tie pool (mirrors `mostCenturies`' `> 0` guard),
so an early-season "everyone's tied at 0" state never produces a card.

---

## 6.1 Runs by Batting Position (Detailed → Bat) — added September 2026

A horizontal bar chart rendered above `LeaderboardTable` on Detailed → Bat
only (`category === 'batting'`) — one bar per batting position (capped
1-12), showing whoever leads runs at that position for the currently
applied Year/Tournament/Ground/Format filters (the exact same
`overallFilters` scope `rows`/the table itself already uses, so the two
never disagree). No click-to-filter of the table below — unlike the
per-player chart on `/players/[id]/stats`
(`features/player-stats-batting-position.md`), `LeaderboardTable` already
shows one row per *player's season aggregate*, not per-innings, so "filter
the table to this position" has no natural target to narrow down to.
Tapping a bar instead opens a **"Top 3 at Position N" modal** (added
September 2026 — see below).

**Data — `getTopScorersByBattingPosition()`** (`src/lib/playerStats.ts`):
sums `batting_stats.runs` **and** counts innings per `(batting_order,
player_id)` across the same match scope `getScopedMatchIds()` gives
`getLeaderboard()` — no `includePractice` flag, so practice games are
excluded by default, same as every other Detailed card/table on this page.
Players at a position are ranked runs desc, **fewest innings as tiebreak**
(the more efficient knock) at every rank, not just 1st. A rank is a
genuine tie — shares one podium spot, can list more than one player — only
when both runs AND innings match exactly; same tie-inclusive fallback
`bestByAll()` (`leaderboardMilestones.ts`, §4) uses when there's nothing
left to break a tie on. The result carries both a flat `runs`/`players`
(the outright leader — what the bar itself renders) and a `topThree` array
(what the modal renders, normally 3 ranks, occasionally more rows within
the 3rd rank on a tie there). A position with no batting_order data on
record at all (see `player-stats-batting-position.md` §2 for why some
analytics rows still lack it) simply has no entry — never a fabricated
zero bar.

**`BattingPositionRankEntry.totalInnings` (added September 2026, third
iteration of this label — see the history below)** — each tier's total
batted-innings count across *every* position (not just this one), same
filter scope as everything else in this function. The underlying query
(`battingRows`) dropped its `.not('batting_order', 'is', null)` clause so
a row with no recorded position still counts toward this total, even
though it still can't be bucketed into any position's own numerator; a
second accumulator, `totalInningsByPlayer`, tallies every `batted` row per
player regardless of position validity, mirroring `aggregate()`'s own
`battingInnings` count (§ "Career Summary" in
`player-stats-batting-position.md`). Only meaningful when every player
tied within a tier shares the same total — a genuine `(runs,
innings-at-position)` tie doesn't guarantee their *overall* innings count
also matches, so a mismatch is surfaced as `totalInnings: null` rather
than silently picking one tied player's number to represent the others;
the bar and the modal both fall back to a bare `{innings} Inn` when this
happens.

**UI — `BattingPositionLeaders.tsx`:** `'use client'` (needed for the modal
open/close state and the bar's `onClick`). Each row is a horizontal
progress-bar shape (track `bg-ink-4`, fill `bg-gold/40` sized to that
position's runs relative to the chart's own max), with the leader's
name(s) — `PlayerNameLink`, comma-joined on a tie — their run total, and
(added September 2026) an "N / M Inn" label all overlaid as text inside
the bar, rather than any of it placed outside — a name can be longer than
a short bar's fill width, and keeping every figure inside the bar keeps
the row a single scannable unit rather than spreading related numbers on
either side of it. Hidden entirely (not shown empty) when the aggregate
comes back with zero positions for the current filter.

**Per-bar innings label — three iterations, all the same month.** Per a
direct request ("show the total Innings as the chart header" + "rotated
text... vertically up... inside each bar"), each bar first gained an "N
Inn" label between the player name(s) and the runs figure, and the card
header gained a right-aligned "N total innings" grand total.

1. **Wrong number, then fixed.** The label first read a `totalInnings`
   field on `BattingPositionLeader` — the *position's* whole-roster
   innings count (e.g. 99, everyone who's ever batted at position 1),
   summed across every player at that position before the top-3 tier
   slice. Reported live: tapping the bar to open the "Top 3" modal showed
   the leader's real figure (Shabarinath Iyer, 657 runs in 24 innings at
   position 1), which didn't match the "99 Inn" the bar itself had just
   shown next to his name — every other figure in that row (the name, the
   runs total) is specifically about the leader, so the label was fixed to
   match: `l.topThree[0].innings`, the leader's own innings count at that
   position, identical to what the modal shows for rank 1. Also de-rotated
   the same day (the label had originally been `-rotate-90`, needing the
   bar's height bumped from `h-7` to `h-9` to fit) — plain horizontal text
   from here on, bar height back to `h-7`.
2. **Header total dropped entirely, per-bar label given a fixed column
   width.** Once the per-bar label read the leader's own position-innings,
   the header's "N total innings" grand total — the sum of *every*
   player's innings at *every* position — stopped having any relationship
   to what the bars showed, and was reported back as not wanted: not
   additive in any way a reader could use. `BattingPositionLeader
   .totalInnings` (the position-level field, distinct from the per-tier
   field this section documents below) was removed end to end — type,
   `getTopScorersByBattingPosition()`'s accumulation, the header markup —
   rather than just hidden. The per-bar label's own span, which had been
   shrink-wrapping to its own content and so landing at a different
   horizontal offset row to row depending on digit count, gained a fixed
   `w-11 text-right` so every row's figure aligned to one column.
3. **The label itself changed shape — "N / M Inn", not just "N Inn"**
   (this pass). What the bar showed — the leader's innings *at this
   position* — was correct but incomplete: the request was for it to also
   show that same player's total innings across *any* position, in the
   same filter scope, e.g. `24 / 45 Inn` for a leader who batted 45 times
   total this season but only 24 of those at position 1. This reintroduces
   a `totalInnings` field, but as a genuinely different figure from the one
   removed in the previous iteration — see the "`BattingPositionRankEntry
   .totalInnings`" note above for the data-layer detail, including the
   tie-ambiguity fallback. The label span widened from `w-11` to `w-20` to
   fit the longer text without wrapping.

The row itself is a clickable `<div role="button">`, not a real
`<button>` — it wraps `PlayerNameLink`, a genuine nested `<a>`, and
interactive elements can't validly nest in HTML. Same convention
`ClickableRow` (`InningsRow.tsx`) already uses for match-page links:
`PlayerNameLink`'s own `onClick` stops propagation, so tapping a name
still navigates to that player's stats page instead of opening the modal.

**The modal** reuses the app's shared `Dialog` (`src/components/ui/Dialog.tsx`
— same component the milestone/birthday broadcast modals use), titled
"Top 3 — Position N", one row per `topThree` entry: rank number, player
name(s) (stacked, one per line, when a rank is a genuine tie), and
`{runs} runs · {innings} inn` right-aligned. No new modal primitive was
needed — this is the only reason the feature stayed small.

---

## 6.2 Pitch Type Tabs (Detailed → Bat / Bowl) — added September 2026

An "All / Matted / Astro / Turf" tab row on Detailed → Bat (below
`BattingPositionLeaders`, §6.1) and Detailed → Bowl (in the equivalent spot,
directly above the table — there's no per-position chart on Bowl to sit
under), narrowing `LeaderboardTable` below it to matches played on one
surface. Reuses `tournaments.pitch_type` (migration 079 — see
`features/team-stats.md` §6), the same tournament-level classification Team
Record's own Pitch Type split/filter already reads, rather than inventing a
second signal.

**Hidden whenever a Tournament or Ground filter is already active.** A
specific tournament already pins one fixed `pitch_type` (or none at all) —
stacking an independent pitch filter on top of an already-single-tournament
view would be redundant at best and misleading at worst (a tournament with
no `pitch_type` set would show an empty table for every tab except "All").
`showPitchTabs` in `page.tsx` gates both the tabs' visibility and whether
the filter is actually applied — `(category === 'batting' || category ===
'bowling') && tournamentId === 'all' && groundId === 'all'` — so a
hand-edited `?pitch=Turf&tournament=<id>` URL is inert, not just
UI-hidden, the same "server re-derives, UI only mirrors" posture this app
applies everywhere else.

**No "Not set" tab** — same convention as Team Record's own Pitch Type
*filter* (as opposed to its *split*, which does show an unclassified
bucket — see `features/team-stats.md` §6): the tabs are All/Matted/Astro/
Turf only. Most tournaments still have no `pitch_type` classified as of
this writing, so picking Matted/Astro/Turf can legitimately show a very
thin table — expected, not a bug, and the same gap Team Record already
documents as a pending manual-classification task.

**Data — `getScopedMatchIds()` (`src/lib/playerStats.ts`)** gained an
optional `pitchType?: PitchType` filter, resolved the same way the
existing `is_practice` exclusion resolves its tournament set:
`getPitchTournamentIds(pitchType)` looks up every `tournaments.id` with
that `pitch_type`, and a new `withPitchType()` step filters the booking
rows already fetched for date/format/tournament/ground scoping down to
just those tournaments' bookings — no new query shape, no join, just
another in-memory filter alongside `withoutPractice()`. `getLeaderboard()`'s
filter type grew the same `pitchType?: PitchType` field, which flows
straight through to `getScopedMatchIds()`.

**Only ever applied to `rows` (the table), never to the chart above it or
to Overall's Centuries/5-Wicket Hauls lists.** `page.tsx` keeps
`overallFilters` (year/tournament/ground/format/innings) exactly as it was
— `battingPositionLeaders` (`getTopScorersByBattingPosition(overallFilters)`)
and `yearlyPerformances` (Overall-only) are both still built from that
unmodified object, so the position chart always shows the club's overall
leaders regardless of which pitch tab is selected below it; only the
`getLeaderboard()` call feeding `rows` gets `{ ...overallFilters, pitchType }`.
This matches the request's own framing — the tabs sit *after* the chart and
filter *the table*, not the chart.

**UI — `PitchTypeTabs.tsx`:** a small `'use client'` component, styled with
the same `pillClass()` treatment `LeaderboardFilters.tsx` uses for its own
Honor Board/Detailed/sub-tab pills (exported from that file for reuse
rather than duplicated). Navigates via a plain `?pitch=` query param,
merged into whatever's already in the URL (`useSearchParams()` +
`router.push()`, same pattern as `CaptainPicker.tsx` on
`/captains-corner/unavailable-dates`) — this is what lets Year/Format/etc.
survive a pitch-tab tap. The reverse isn't true by design:
`LeaderboardFilters.tsx`'s own `navigate()` rebuilds the URL from just its
own props and was left untouched, so it never carries `pitch` forward —
any change made there (year, tournament, format, switching category, the
month stepper, …) naturally drops the pitch tab back to "All". That's the
correct behaviour the moment a Tournament/Ground is picked (the tabs
disappear at the same time), and harmless everywhere else.

**Extended to `/players/[id]/stats` (added September 2026)** — the same
All/Matted/Astro/Turf tabs, hidden whenever a Ground is selected, now sit
above that page's own "Innings History" too. That page holds its match
list in client state rather than re-rendering server-side per filter (see
`features/player-stats-batting-position.md` §9), so its version is a
purely client-side array filter (`selectedPitch`) rather than a `?pitch=`
URL param — same end result, different mechanism because the two pages
already fetch data two different ways.

---

## 6.2.1 Orange & Purple Caps (Detailed → Bat / Bowl) — added October 2026

IPL-style recognition: a small cap icon (`CapIcon.tsx`, inline SVG — drawn in the
same gradient-shaded, dashed-stitch style as the `BallIcon` cricket balls, peak
pointing left) sits right
after the player name in `LeaderboardTable` for whoever leads the table —
**🟠 Orange Cap** on Detailed → Bat (most runs), **🟣 Purple Cap** on Detailed →
Bowl (most wickets). Not shown on the MVP or Field tabs.

- **Follows the filters, not the sort.** The holder is computed by
  `capHolders()` over the rows currently shown (so Year / Tournament / Ground /
  Format / Pitch Type tabs all re-scope it), and doesn't move when the viewer
  re-sorts by another column.
- **IPL tie-breaks.** Runs tied → higher strike rate. Wickets tied → lower
  economy, then lower bowling strike rate. A tie that survives all of that
  shares the cap.
- **No qualification bar** (IPL rule, unlike the Honor Board cards in §4) — but
  nobody holds a cap on 0 runs / 0 wickets. Practice games stay excluded, same
  as the table itself (§10).
- Purely presentational, client-side, derived from the already-fetched rows: no
  new query, route or schema. Orange / purple (`CAP_META` in `CapIcon.tsx`) are literals in
  both themes (small status icon, same call as other status chips).
- **Shared logic.** Tie-breaks live in `src/lib/capHolders.ts`
  (`findCapHolders()`, `capsForPlayer()`, unit-tested in `capHolders.test.ts`),
  which is client-safe so the server pages and `LeaderboardTable` agree.

### Season caps on `/players` and `/profile` (added October 2026)

Outside the leaderboard there are no filters, so a "cap holder" there means
**the current calendar year, all tournaments, practice excluded** — the same
scope as the default `/leaderboard` view. `getSeasonCapHolders(year)`
(`src/lib/playerStats.ts`) runs `getLeaderboard({ year })` and returns the
orange/purple player-id lists.

- **`/players`** (`players/page.tsx` → `PlayerDirectoryGrid`): fetched in the
  existing `Promise.all` (best-effort — on failure the directory just shows no
  caps); each `DirectoryPlayer.caps` renders `CapIcon`s after the name on the
  card. A player can hold both.
- **`/profile`** hero: `GET /api/players/[id]/stats` now also returns
  `caps` (own player only, same IDOR guard as before; a failed cap lookup never
  hides the stats). The hero shows an "Orange Cap 2026" / "Purple Cap 2026"
  `CapBadge` pill beside CAPTAIN/ACTIVE for the holder.
- Because the scope differs from a filtered table, a player can wear a cap on
  `/players` while not leading a differently-filtered Bat/Bowl table, and vice
  versa.
- **`/players/[id]/stats` header** (`PlayerStatsClient`): the same `CapBadge`
  pill sits beside the jersey line for whoever holds a cap, on any player's
  page (not just your own) — it's public leaderboard information. Fetched
  best-effort in the server page's `Promise.all`; `caps`/`capYear` are props.
- **Honor Board cards** (`LeaderboardMilestones` Overall, `LeaderboardMonthly`):
  the "Leading Run Scorer" / "Top Run Scorer" card carries the Orange Cap and the
  "Leading Wicket Taker" / "Top Wicket Taker" card the Purple Cap, after the
  player's name. Scope is whatever the tab's filters are. The cap is decided among
  the players who qualify for the cards (games threshold), with the IPL
  tie-breaks — so when two players tie on runs both cards still show (§4), but
  only the tie-break winner wears the cap. Because the table (§6.2.1 above) has
  no qualification bar, early in a season the table's cap holder can differ from
  the card's if the table leader hasn't met the games threshold.

---

## 6.2.2 Bowling control charts (Detailed → Bowl) — added October 2026

Two top-10 bar charts above the Bowl table (same bar style as §6.1), below the Pitch Type tabs:
**Dot Ball %** (dot balls ÷ balls bowled, highest first) and **Least Boundaries Conceded %**
((fours + sixes conceded) ÷ balls bowled, lowest first). Each bar shows the %, and
`count / balls` beside it. Qualification: a **cohort** of the 15 bowlers with the most balls
bowled (everyone tied on balls at the cut-off stays in), ranked within it, top 10 shown per chart.
A 5-over bowler therefore can't top a season chart, and the bar scales with the filter. The
`MIN_BALLS_FOR_ECONOMY` (30 balls) floor still applies, so a small filter just gives a shorter list.

- Source: `bowling_stats.dots / fours / sixes`, summed in `aggregate()` into the new optional
  `PlayerStatsTotals.bowlDots / bowlFours / bowlSixes`. No new query or route.
- Built from the same `rows` as the table, so unlike the Bat position chart it **does** follow the
  Pitch Type tabs, plus Year/Tournament/Ground/Format. Practice games excluded as everywhere.
- Boundary % counts scorecard 4s/6s only (a ball run for four without being marked a boundary isn't counted).
- Rows synced before `dots` was extracted would read 0 dots; best-effort like other columns.
- File: `src/components/leaderboard/BowlingControlLeaders.tsx` (server component).

## 6.2.3 Phase-of-play tabs on the Bowl control charts — added October 2026

An **All / Powerplay / Middle / Death** tab row (`PhaseTabs.tsx`) above the two control charts (§6.2.2),
below the Pitch Type tabs. It changes the **two charts only**, not the Bowl table. A selected phase shows
that phase's Dot Ball % and Boundary % (title and subtitle name the phase and its overs).

- **Data source differs:** "All" stays on scorecard data (every synced match). A phase view reads
  ball-by-ball commentary (`ball_by_ball_linked`, Spartans-bowling innings), because the scorecard has no
  over-by-over detail. `getBowlingPhaseLeaders()` (`playerStats.ts`, cached via `cachedStats`) counts legal
  balls, dots (`isDotForBowler`) and boundaries (`isBoundary`) per bowler per phase, using the club's phase
  plan (`PHASE_PLANS`: T20 1–6 / 7–15 / 16–20, T30 1–8 / 9–23 / 24–30). Only matches with
  `match_coverage.bbb_status = 'complete'` count; unreconciled bowlers are skipped.
- **Single format only:** phases differ per format, so the tabs (and the query) exist only when exactly one
  of T20/T30 is ticked in the format filter. Both ticked = no phase tabs.
- **The gate** (constants in `src/lib/bowlingPhaseLeaders.ts`): the tabs show only when at least **50%**
  (`PHASE_MIN_COVERAGE`) of the filter's matches (those present in the analytics DB, same scope as the
  leaderboard incl. year/tournament/ground/pitch, practice excluded) have complete commentary, **and** a
  given phase gets a tab only if at least **8** bowlers (`PHASE_MIN_BOWLERS`) bowled **24+** balls
  (`PHASE_MIN_BALLS`) in it. A hand-edited `?phase=` that fails the gate is ignored. With 2026 coverage at
  ~36% per format when this shipped, the tabs stay hidden until more commentary is uploaded.
- **Ranking:** same cohort rule as §6.2.2 (`rankControl()`): the 15 bowlers with the most balls *in that
  phase*, tied-at-cut-off included, top 10 shown. The caption under the tabs states "N of M {format}
  matches in this filter".
- **Cache:** saving a commentary upload (`POST /api/wrangler/commentary`, non-dry-run success) now calls
  `invalidateStatsCache()`, so new coverage shows within seconds instead of the 5-minute TTL.
- Files: `src/lib/bowlingPhaseLeaders.ts` (+ `.test.ts`: aggregation, gate, ranking),
  `src/components/leaderboard/PhaseTabs.tsx`, `BowlingControlLeaders.tsx` (now takes `items`),
  `matchInsights.ts` (`isBoundary` exported).

### Fully covered tournament/ground (October 2026)

With a Tournament or Ground selected and **every** match in scope having complete commentary (`isFullyCovered()`), the phase tabs show even with no format ticked: the format is inferred from the scope's bookings (`getBowlingPhaseLeaders` returns null if T20 and T30 are mixed, so the user must pick a format). Because that dataset is complete, the 50% coverage gate and the 8-bowler/24-ball floors relax to 3 bowlers with 12+ balls in the phase (`PHASE_FULL_MIN_BOWLERS`, `PHASE_FULL_MIN_BALLS`), and the chart floor drops to 12 balls. "Fully covered" counts a match whose commentary is uploaded but flagged `mismatch` against the scorecard as uploaded; its balls are still left out of the numbers and the caption says so. Partial coverage in a tournament/ground still uses the normal gates. The caption reads "all N matches" when fully covered.

### Stacked "All" view (October 2026)

When all three phase tabs pass their gates, "All" is no longer the scorecard view: each bowler's bar is stacked by Powerplay / Middle / Death (soft blue / amber / teal fills from the theme-aware `--phase-*` tokens, legend above, each segment labelled with its additive contribution in percentage points (phase dots ÷ the bowler's total balls) at the segment's right end, so the labels sum to the overall % shown on the right; the phase's own rate and balls are in the tooltip; the name sits left of the bar so nothing overlaps). Bar length is the bowler's overall % across the three phases, segment widths are each phase's share of his dots (or boundaries), and the ranking uses these commentary totals (`itemsFromPhaseTotals()`), so ranking and stack agree. The caption says it is built from commentary (N of M matches). If fewer than three phases pass, "All" stays the scorecard-based view. Floor: 30 balls, or 12 for a fully covered tournament/ground.

**Stacked "All" no longer needs all three phase tabs (October 2026).** It shows whenever the coverage gate passes (or the tournament/ground is fully covered) and at least 6 bowlers (`STACK_MIN_BOWLERS`) have the minimum overall sample (`stackedAllPasses()`). A bowler's phase segment with fewer balls than the phase floor (12 for a fully covered scope, else 24) is drawn tinted (40% opacity, noted in the legend and tooltip) instead of the whole view being withheld. Phase tabs still follow their own gates, so a thin Death phase has no tab but still appears, tinted, in the stack.

## 6.3 Partnerships (Detailed → Partnerships) — added September 2026

A fifth Detailed sub-tab after Field — top 10 partnerships for any wicket,
the highest stand for each wicket, and the top 5 batting pairs by aggregate
runs, as bar charts (names in the bar, runs at the end). Same
Year/Tournament/Ground/Format scope as every other Detailed tab via
`getScopedMatchIds()` — the Tournament/Ground filters needed no changes.
`category=partnerships` is a `DetailedCategory`, not a `TableCategory` (it
renders no `LeaderboardTable`), and skips the `getLeaderboard()` fetch.
Full design: `features/partnerships.md` §10.

## 6.4 Breakthroughs (Detailed → Breakthroughs) — added October 2026

A sixth Detailed sub-tab: the **opponent's** batting stands ended by Spartans bowlers — top 10 partnership breakers (stands broken, big breaks of 30+, average stand) and the 10 biggest stands broken. Same Year/Tournament/Ground/Format scope as the other Detailed tabs; `category=breakthroughs` skips the `getLeaderboard()` fetch. Built from `opponent_fall_of_wickets`, so there are no partner names. Full design: `features/partnerships.md` §13.

## 7. Architecture — `src/lib/leaderboardMilestones.ts`

Plain module, deliberately **not** `'use client'` and **not** importing
React/JSX: `MIN_BALLS_FOR_ECONOMY`, `minGamesThreshold()`,
`minDismissalsThreshold()`, `bestBy()`/`bestByAll()`, `totalDismissals()`.

**Why it's split out of `LeaderboardMilestones.tsx`:** that component needs
`'use client'` for the collapsible bands' `useState` (§5), but
`src/lib/leaderboardGlossary.ts` — which builds the "What do these numbers
mean?" copy at the bottom of the page and runs **server-side** inside
`src/app/leaderboard/page.tsx` (a Server Component) — needs to call
`minGamesThreshold()`/`minDismissalsThreshold()`/`MIN_BALLS_FOR_ECONOMY` to
quote the real thresholds currently in effect. Importing plain utility
functions out of a `'use client'` module into server-only code crosses the
RSC client boundary; see §8 — this is exactly what broke production.

`LeaderboardMonthly.tsx` (itself `'use client'`) also imports `bestBy`/
`MIN_BALLS_FOR_ECONOMY` from here rather than from
`LeaderboardMilestones.tsx` directly, for the same reason in spirit even
though client→client would have technically still worked — one shared
source of truth, no ambiguity about which module is safe to import from
where.

**Rule of thumb for future edits to this feature:** if a function needs to
be called from `src/app/leaderboard/page.tsx` or `src/lib/leaderboardGlossary.ts`
(both server-only), it must live in `src/lib/leaderboardMilestones.ts`, not
inside `LeaderboardMilestones.tsx` itself.

---

## 8. Incident — 1 Aug 2026, production crash on `/leaderboard`

**Symptom:** `/leaderboard` returned Next.js's generic
"Application error: a server-side exception has occurred" for every
visitor, immediately after a same-day push to `main` that added the
collapsible Centuries/5-Wicket Hauls bands (§5).

**Root cause:** `LeaderboardMilestones.tsx` had just gained `'use client'`
(needed for the new collapsible panels' `useState`). At that point,
`src/lib/leaderboardGlossary.ts`'s `import { minGamesThreshold, MIN_BALLS_FOR_ECONOMY }
from '@/components/leaderboard/LeaderboardMilestones'` — pre-existing,
unchanged in that commit — started reaching into a client module from
server-only code. `leaderboardGlossary.ts` is called synchronously inside
`src/app/leaderboard/page.tsx` (a Server Component) to build
`buildOverallGlossary()`'s copy. Calling a plain function pulled in across
the RSC client boundary this way throws at runtime.

**Fix:** extracted every pure, non-JSX export (`MIN_BALLS_FOR_ECONOMY`,
`minGamesThreshold`, `minDismissalsThreshold`, `bestBy`/`bestByAll`,
`totalDismissals`) into the new `src/lib/leaderboardMilestones.ts` (§7) —
no `'use client'`, no React import — and repointed every non-component
consumer at it. `LeaderboardMilestones.tsx` now only exports the actual
React component, which is the correct way for a Server Component
(`page.tsx`) to consume it — rendered as JSX, never called as a function.

**Take-away:** a component file gaining `'use client'` isn't a purely
local change — audit every other module that imports *named function
exports* (not the component itself) from it, especially anything reachable
from a Server Component's render path. This is a narrower version of the
same class of mistake `features/post-match-scorecard.md` and
`features/availability-nudge.md` already document repeatedly for
migrations/crons (code merged ≠ code actually safe to run) — here it was
"file compiles and typechecks" ≠ "file is safe to import from every one of
its existing callers."

---

## 8.1 Incident — 22 Aug 2026, PostgREST's default row cap silently
undercounting the Honor Board

**Symptom:** a player crossed a season dismissals milestone (the
celebration modal correctly announced 50) but `/leaderboard`'s "Most
Dismissals" card kept showing 49 for that same player, even after a full
logout/login. No error anywhere — the page just quietly disagreed with the
milestone log.

**Root cause:** `fetchAnalyticsRows()` and the direct analytics-DB reads in
`getPerformances()`/`getRecentForm()` all issued a plain unpaginated
`.select('*')` (or a narrow column list) against `batting_stats`/
`bowling_stats`/`fielding_stats`/`team_list`. PostgREST silently caps an
unpaginated response at a fixed row limit — 1000 for this project — with no
error surfaced to the caller. `getLeaderboard()`'s season-wide, all-players
fetch is exactly the shape that hits this: confirmed live, the current
2026-season scope alone was **1,045 rows** per table — just over the cap,
so roughly the last 45 rows (in whatever order Postgres happened to return
them) were silently dropped from every player's aggregated totals, not just
the one that happened to surface it.

`detectAndLogMilestones()` (which calls `getPlayerSeasonStats()`,
single-player-scoped via `.eq('player_id', ...)`) never hit the cap — at
most ~150 rows for any one player's whole career — which is why the
milestone modal was correct while the Honor Board, built off the exact same
underlying data, quietly wasn't. Confirmed by reproducing the true total
directly against the analytics DB via raw SQL (which has no PostgREST-layer
cap) and getting 50, matching the milestone exactly.

**Fix:** every multi-row analytics-DB read in `src/lib/playerStats.ts` now
pages through with `fetchAllRows()` — a shared helper that loops
`.range(from, from + 999)` until a page comes back short — instead of
trusting one request to return everything. Applied to `fetchAnalyticsRows()`
(the shared helper behind `getPlayerStats`/`getPlayerMatchHistory`/
`getLeaderboard`/`scopedPlayerStats`), and to the two direct queries each in
`getPerformances()` and `getRecentForm()`. Each paginated query also gained
an explicit `.order('match_id').order('player_name')` — every one of the
four analytics tables has `(match_id, player_name)` as its real composite
primary key, and `.range()` pagination is only guaranteed not to skip or
repeat rows across pages when the underlying order is deterministic.
`getInningsMatchIds()` (one row per *match*, not per player-per-match) was
left unpaginated — the club's full match history is nowhere near 1000 rows
by that count, so it isn't at risk the same way.

No data was wrong or needed fixing — the analytics DB and Hub cache were
already correct after the reconciliation work earlier that same session;
this was purely an application-layer read bug. Once deployed, the next
request recomputes correctly with no backfill needed.

**Take-away:** any Supabase/PostgREST read that scopes to *many* rows
across *many* players (a leaderboard, a squad-wide form panel) — as
opposed to one player's own history — needs to either page explicitly or
have an explicit reason it can't cross the row cap. This bug was invisible
for months because the season's synced-match count only recently grew
large enough to cross it; it will recur in any future unpaginated
multi-player analytics query added to this file without the same
`fetchAllRows()` treatment.

---

> Update (October 2026): the heavy queries behind this page (`getLeaderboard`, `getPerformances`, partnerships, breakthroughs, filter options, months) are wrapped in a tagged 5-minute data cache, dropped on scorecard sync and reconciliation — see `pwa.md` §8.

## 8.2 Performance — sequential analytics-DB round trips parallelized
(fixed September 2026)

**Symptom:** `/leaderboard` was reported slow to load, on top of §8.1's
already-fixed pagination bug.

**Root cause:** `src/app/leaderboard/page.tsx` awaited several independent
analytics-DB reads one after another instead of together, even though none
of them depends on another's result. On the default view alone (Overall,
current year, no Tournament/Ground filter) this meant two full sequential
analytics-DB round trips back to back — `getLeaderboard(overallFilters)`
(4 paginated tables) followed by `getPerformances({ ...overallFilters,
includePractice: true })` (2 more paginated tables), each waiting for the
previous to fully resolve before starting. The Monthly tab was worse: up
to four sequential calls (`getLeaderboard`, two separate `getPerformances`
calls — one practice-inclusive for Centuries/5-Wicket Hauls, one
practice-exclusive for Half-Centuries/3-Wicket Hauls, see §5.1's trim/
restore note — plus `getMonthSyncStatus()`), none of which depend on each
other either.

**Fixed** by collecting all of `rows`/`monthlyPerformances`/
`monthlyPerformancesNoPractice`/`monthSyncStatus`/`yearlyPerformances`/
`battingPositionLeaders` into one `Promise.all()`, each entry still gated
by the same category/year/scope conditions as before (a branch not needed
for the current view resolves to `Promise.resolve(null)` rather than
firing an unnecessary query). This changes nothing about what's fetched or
when it's considered stale — `revalidate = 0` is untouched, and every
branch's condition is byte-for-byte the same as before — only the number
of round trips that block the page's first paint went from up to four
sequential fetches down to one parallel batch.

See `features/tournament-planner.md` §2.2 for the matching fix on
`/tournament-planner`, which had a much larger version of the same class
of problem (an N+1 `getLeaderboard()` call per tournament) plus this same
sequential-await pattern on its own independent Supabase reads.

---

## 8.3 Incident — 24 Sep 2026, Ground filter silently matched nothing for
several tournaments' historical matches

**Symptom:** filtering "Yours Statistically" to **Glanz Cricket Ground - 1**
returned almost no data, even though 15 of the club's synced matches were
genuinely played there.

**Root cause:** `getScopedMatchIds()`'s Ground filter (§3 above) resolves a
booking's ground primarily via its own `bookings.ground_id` column
(migration 066), but — before this fix — fell back for any row with
`ground_id IS NULL` to a **free-text match against `bookings.venue`**:
`.ilike('venue', groundName)`. Supabase/PostgREST's `ilike()` with no `%`
wildcards does an **exact** case-insensitive match, not a "contains" match.
`venue` on these rows held the fuller string CricHeroes writes
(`"Glanz Cricket Ground - 1, Bengaluru (Bangalore)"`), never the bare
`grounds.name` value (`"Glanz Cricket Ground - 1"`) the filter compared it
against — so the fallback never matched anything, and any booking without
a real `ground_id` silently dropped out of every ground-filtered view. A
DB audit found 17 confirmed, synced bookings still carrying `ground_id =
NULL` at the time (10 across the Glanz 7th/19th Editions, plus one each in
BK Stars Cup - XVII, Sara Cup 7, and two in Sara Premier League, plus 3
"Practice games" rows with no single tournament-level ground to fall back
to at all).

**Fixed two ways, together:**
1. **Data** — the 14 tournament-linked rows (everything but the 3 Practice
   games ones, which genuinely have no single ground) were backfilled
   directly: `bookings.ground_id = tournaments.ground_id` for every
   confirmed, synced booking whose own `ground_id` was still null and whose
   tournament had one set. One booking (`match_id 12188961`, a genuine
   exception — see the tournament-table correction this incident followed
   from) was set to Ground - 2 instead, matching where it was actually
   played.
2. **Code** — the free-text venue fallback was removed outright from
   `getScopedMatchIds()`, rather than fixed to use a wildcard match.
   Per product decision, `venue` is never used to resolve ground identity
   anywhere stats are computed: a booking with no real `ground_id` now
   simply doesn't match any ground filter, instead of being guessed at from
   a text field that was never guaranteed to agree with `grounds.name` in
   the first place. The identical pattern in `getPlayerBookingContextStats()`
   (Captains' Corner's "Form" panel — §11's file map) carried the exact same
   bug and was removed the same way, along with `matchIdsForFilter()`'s now-
   unused `venue` filter parameter.

**Left alone, deliberately:** `TeamMatch.groundName` in `src/lib/teamStats.ts`
still falls back to `venue` — but only as a **display label** when no
`grounds` row is linked at all (`ground?.name ?? (b.venue ? … : null)`),
never to decide *which* matches count toward a ground filter. That's a
different, legitimate use of the field and wasn't part of this bug.

**Take-away:** `venue` is free text entered by CricHeroes/admins and was
never guaranteed to equal a ground's canonical name — any future ground
resolution should use `bookings.ground_id` (backfilled from the tournament
at creation time, migration 066) exclusively, never `venue`, for anything
that decides which matches belong to a ground.

---

## 8.4 Incident — 25 Sep 2026, Year dropdown hardcoded to the last 3 years
while Team Record's own Season filter went back to 2019

**Symptom:** the Honor Board's Year `<select>` only ever offered the
current year and the two before it (2026/2025/2024 at the time this was
reported), silently hiding every older season — even though
`/team-stats`'s own Season filter, over the same match history, correctly
listed every year back to 2019.

**Root cause:** `src/app/leaderboard/page.tsx` passed a literal
`years={[currentYear, currentYear - 1, currentYear - 2]}` to
`LeaderboardFilters` — a fixed three-entry list, never derived from any
real data. Team Record's equivalent (`filterOptions()` in
`src/lib/teamStatsCore.ts`) has always derived its `years` list from every
match actually in `getTeamMatches()`'s result
(`Array.from(new Set(matches.map(m => m.gameDate.slice(0, 4))))`), so the
two pages could never agree once the club's real match history grew past
three years.

**Fixed** by deriving the Year dropdown from `availableMonths` — already
fetched on this page via `getAvailableMonths()` for the Monthly tab's month
stepper, itself already a real, data-derived list of every `YYYY-MM` with
a confirmed, synced booking (see that function's own comment). No new
DB query was needed: `availableYears` in `page.tsx` is just
`Array.from(new Set(availableMonths.map(m => Number(m.slice(0, 4)))))`,
with `currentYear` unioned in (so a brand-new season with zero matches yet
still shows up as a selectable, if empty, option — matching the pre-fix
behaviour of always offering the current year) and sorted descending.
`years={[currentYear, currentYear - 1, currentYear - 2]}` was replaced with
`years={availableYears}`.

**Deliberately not touched:** the `year` value itself (`Number(yearParam)
|| currentYear`, from the URL) was never validated against the `years`
list either before or after this fix — a hand-edited `?year=2019` already
worked correctly against `getLeaderboard()`/`getPerformances()`, the gap
was purely in what the dropdown *offered*. This fix only widens the
dropdown to match what already worked underneath it.

---

## 9. File Map

| File | Role |
|---|---|
| `src/app/leaderboard/page.tsx` | Server component — auth guard, filter parsing, all data fetching (`getLeaderboard`, `getPerformances`, `getFilterOptions`, `getAvailableMonths`, `getTopScorersByBattingPosition` for Detailed → Bat only — §6.1), glossary building; computes `showPitchTabs`/`pitchType` for the Pitch Type tabs (§6.2), applied only to the `getLeaderboard()` call that feeds `rows`; the six category-gated analytics reads run as one `Promise.all()` batch rather than sequential awaits (§8.2); Year dropdown (`availableYears`) derived from `availableMonths` instead of a hardcoded 3-year list (§8.4) |
| `src/lib/playerStats.ts` | `getLeaderboard()`, `getPerformances()` (§3), `getTopScorersByBattingPosition()` (§6.1), plus `getPlayerCareerStats()`/`getPlayerSeasonStats()`/`getPlayerMatchHistory()`/`getPlayerBookingContextStats()` for the individual player stats page and Captains' Corner recent-form; `getScopedMatchIds()` excludes `is_practice` tournaments by default (§10) and, as of §6.2, accepts an optional `pitchType` filter resolved via `getPitchTournamentIds()`/`withPitchType()`; `fetchAllRows()` pages every multi-row analytics-DB read past PostgREST's default 1000-row cap (§8.1) |
| `src/components/leaderboard/BattingPositionLeaders.tsx` | Detailed → Bat only — horizontal bar chart of the leading run-scorer(s) per batting position, tap a bar for the "Top 3" modal (§6.1); each bar carries a fixed-width, plain-text "N / M Inn" label for the leader's own innings at that position over their total innings any position (same filter scope), right-aligned to a shared column, falling back to a bare "N Inn" when tied players' totals disagree (§6.1) — no card-header total (removed); unaffected by the Pitch Type tabs rendered below it (§6.2) |
| `src/components/leaderboard/CapIcon.tsx` | Orange/Purple Cap SVG icon shown next to the Bat/Bowl table leader by `LeaderboardTable.tsx` (§6.2.1) |
| `src/components/leaderboard/PitchTypeTabs.tsx` | Detailed → Bat/Bowl — All/Matted/Astro/Turf tab row narrowing `LeaderboardTable`, hidden and inert whenever a Tournament/Ground is selected (§6.2) |
| `src/components/ui/Dialog.tsx` | Shared modal — reused as-is for the "Top 3 at Position N" popup, no new modal primitive needed (§6.1) |
| `src/components/players/PlayerStatsClient.tsx` | `/players/[id]/stats` filter bar — Year/Ground/Format/As Captain/Defending/Chasing, plus the "Include Practice Games" opt-in (§10) |
| `src/app/api/players/[id]/match-history/route.ts` | Feeds `PlayerStatsClient.tsx` — parses `practice=1` into `includePractice` (§10) |
| `supabase/migrations/054_tournament_is_practice.sql` | `tournaments.is_practice` flag (§10) |
| `src/lib/leaderboardMilestones.ts` | Plain thresholds/tie-handling module (§7) — the fix for §8's incident |
| `src/lib/leaderboardGlossary.ts` | `buildOverallGlossary()`/`buildMonthlyGlossary()`/`buildDetailedGlossary()` — server-side, quotes real thresholds |
| `src/components/leaderboard/LeaderboardFilterBar.tsx` | Filter bar / phone bottom sheet (§2.1) |
| `src/lib/leaderboardScope.ts` (+ `.test.ts`) | League/Knockout and One-Day/Regular parsing and matching (§2.1) |
| `src/components/leaderboard/LeaderboardFilters.tsx` | Nav tree + filter bar (§2) — pushes `searchParams`, page re-fetches server-side; exports `pillClass()`, reused by `PitchTypeTabs.tsx` (§6.2) |
| `src/components/leaderboard/LeaderboardMilestones.tsx` | Overall tab — tie-inclusive cards (§4) + year-scoped collapsible bands (§5) + Tournament/Ground-scoped always-open lists (§5.1) + Most Dismissals (§6) |
| `src/components/leaderboard/LeaderboardMonthly.tsx` | Monthly tab — single-winner cards + always-open Centuries/Half-Centuries/5-Wicket/3-Wicket Hauls panels (trimmed to 2, then Half-Centuries/3-Wicket Hauls restored on Monthly only, §5.1) |
| `src/components/leaderboard/InningsRow.tsx` | Shared `ClickableRow`/`BattingInningsRow`/`BowlingInningsRow` — whole-row click to `/matches/history/[bookingId]`, used by both Milestones and Monthly |
| `src/components/leaderboard/LeaderboardTable.tsx` | Detailed branch — sortable MVP/Bat/Bowl/Field tables |
| `src/components/leaderboard/PartnershipLeaders.tsx` | Detailed → Partnerships bar charts (§6.3, `features/partnerships.md` §10) |
| `src/components/leaderboard/LeaderboardGlossary.tsx` | Renders the glossary entries built server-side |
| `src/components/leaderboard/PlayerAvatar.tsx` | Shared avatar (photo or initials) used across every card/row on this page |
| `src/components/leaderboard/WicketIcon.tsx` | 3-wicket-haul icon — used by `LeaderboardMonthly.tsx`'s 3-Wicket Hauls panel (restored, §5.1) and by `MilestoneCelebrationModal.tsx`'s unrelated 3-wicket badge (`features/milestone-recognition.md`); not used by `LeaderboardMilestones.tsx` (Overall stays trimmed) |
| `src/components/matches/BallIcon.tsx` | Gold-ball icon reused here for the 5-Wicket Hauls band header |
| `src/types/index.ts` | `LeaderboardRow`, `MonthlyInnings`, `MonthlyBowlingInnings`, `BattingPositionLeader`, `BattingPositionRankEntry` (§6.1) |

---

## 10. Practice Games Exclusion (added August 2026)

**Only real tournament fixtures count as stats.** The club runs an
umbrella "Practice games" tournament (`tournaments.name = 'Practice
games'`, no `ground_id` of its own — see `getScopedMatchIds()`'s existing
ground-union comment in `src/lib/playerStats.ts`) for informal games that
were never meant to feed the leaderboard or a player's career record.

**Schema:** `tournaments.is_practice boolean not null default false`
(migration `054_tournament_is_practice.sql`), set `true` on that one row.
A flag rather than a hardcoded name match, so a future rename of the
tournament — or a second practice-style umbrella tournament — doesn't
silently break the exclusion.

**Additive per-booking override (added September 2026):**
`bookings.is_practice` (migration `078_bookings_is_practice.sql`) lets a
single game under *any* real tournament be individually marked practice,
without rebooking it under the umbrella tournament above. A match counts
as practice when either flag is true. See `features/practice-games.md` for
the full list of call sites this widened (it's the same `getScopedMatchIds()`
chokepoint described immediately below, plus several sites outside this
page — Team Record, milestone/membership-fee detection, the availability
nudge, Tournament Planner, Captains' Corner).

**Where it's enforced — `getScopedMatchIds()` in `src/lib/playerStats.ts`:**
every caller of this shared resolver excludes bookings under any
`is_practice` tournament by default. Three ways to see through the
exclusion, all already-established patterns in this file rather than new
concepts (the third added when the Centuries/5-Wicket Hauls lists' own
exception, above, shipped):

1. **An explicit `tournamentId` filter always wins.** Scoping to one
   specific tournament (whichever one that is) is a deliberate, narrow
   request, not a default aggregate — so `/admin/stats` and
   `/tournament-planner` can still show a per-tournament breakdown for the
   Practice games tournament itself if someone explicitly picks it there.
2. **`includePractice` — the personal stats page's opt-in.** `/players/[id]/stats`
   (`PlayerStatsClient.tsx`) has an "Include Practice Games" checkbox next
   to Defending/Chasing, **off by default** — same both-checked/one-checked
   convention as every other filter on that page, except this one starts
   unchecked. Threaded through `GET /api/players/[id]/match-history`'s
   `practice=1` query param into `getPlayerStats()`/`getPlayerMatchHistory()`.
   The compact "My Stats" summary on `/profile` (`getPlayerCareerStats()`/
   `getPlayerSeasonStats()`, no filter UI at all) always excludes practice
   games — there's no toggle there, only a link to the Full Stats page.
3. **`includePractice` — unconditionally passed by `getPerformances()`'s one
   caller, `/leaderboard` itself.** Not a user-facing toggle like #2 above —
   `src/app/leaderboard/page.tsx` always passes `includePractice: true` on
   both of its `getPerformances()` calls, so the Centuries and 5-Wicket
   Hauls lists (the only two rare-performance categories still rendered —
   see the "Exception" callout below and §5.1's trim note) always include
   practice-game performances. Deliberately narrower than #2: it only ever
   affects `getPerformances()`, never `getLeaderboard()`.

**Leaderboard itself has no toggle** — `/leaderboard` always excludes
practice games from every ranking/aggregate, and `getFilterOptions()` drops
the Practice games tournament from the Tournament dropdown entirely (both
the unrestricted and format-restricted branches), so it isn't offered as
something to scope to from that page. The footer disclaimer under the
tables/cards (`src/app/leaderboard/page.tsx`, same line as the "stats
synced from CricHeroes on a best-effort basis" note) says so explicitly —
since the exclusion is otherwise silent (there's no filter control whose
absence would hint at it).

**Exception, added August 2026 — the Centuries and 5-Wicket Hauls lists
include practice games.** `getPerformances()` (§3) is the one caller of
`getScopedMatchIds()` that passes `includePractice: true` — every other
caller (`getLeaderboard()` itself, `getPlayerCareerStats()`/
`getPlayerSeasonStats()`, and `getPlayerStats()`/`getPlayerMatchHistory()`
absent the personal stats page's own opt-in) still excludes practice by
default. The reasoning: a century or 5-wicket haul is a genuine, nameable
individual performance worth recognising wherever it happened, but it
shouldn't move an aggregate "best" ranking — so the Centuries and 5-Wicket
Hauls **lists** (§5's year-scoped collapsible bands, §5.1's Tournament/
Ground-scoped always-open lists, and Monthly's own always-open panels) now
surface a practice-game century/5-for alongside the tournament ones, while
the **cards** (Leading Run Scorer, MVP, Best Average, the tied Most
100s/50s cards, and every Detailed table — all sourced from
`getLeaderboard()`'s `rows`, not `getPerformances()`) are completely
unaffected and still practice-excluded. `src/app/leaderboard/page.tsx`
passes `includePractice: true` on both of its `getPerformances()` calls
(`monthlyPerformances` and `yearlyPerformances`); `getPerformances()`
itself has no default of its own — the flag is required from the caller,
same "explicit opt-in only" posture as the personal stats page's own
`includePractice` toggle above. See §5.1's trim note for why
Half-Centuries and 3-Wicket Hauls were dropped from these lists entirely
(rather than also gaining `includePractice`) the same session this
shipped.

**Deliberately unaffected:** `getPlayerBookingContextStats()` (the
Captains' Corner "Form" panel's tournament/ground/format context stats)
does **not** go through `getScopedMatchIds()` — it has its own
`matchIdsForFilter()` — and intentionally still counts practice matches
played at a given ground, per the existing documented ground-union
rationale (a captain checking a player's form at a specific ground cares
about every game played there, practice included). `getRecentForm()`
(Captains' Corner recent-form strip) is also unchanged — "last N matches"
there is about picking a squad from recent activity, not a stats ranking,
and wasn't part of this change.

---

## 10.1 Light/Dark/System (added September 2026)

`/leaderboard` is now fully converted to the app's Light/Dark/System theme
toggle — full mechanism documented in `ui-theme.md`'s "Light/Dark/System
Theme" section. The page's previous, only-ever-dark look is now
specifically the **dark** theme state, unchanged pixel-for-pixel (every
existing colour value described earlier in this doc — `bg-ink-3`,
`text-parchment`, `text-gold`, `border-ink-5`, the `zinc-*` scale, the
milestone card's literal navy gradient — stays correct as the dark
description). A new **light** variant sits alongside it, built from the
shared `--stats-*` CSS variables (`src/app/globals.css`) — the same tokens
`/players/[id]/stats` uses (`player-stats-batting-position.md` §8), so the
two stats surfaces stay visually consistent.

**All nine files are converted:** `src/app/leaderboard/page.tsx`,
`LeaderboardFilters.tsx`, `LeaderboardMilestones.tsx`,
`LeaderboardMonthly.tsx`, `LeaderboardTable.tsx`,
`LeaderboardGlossary.tsx`, `InningsRow.tsx`, `PlayerAvatar.tsx`, and
`BattingPositionLeaders.tsx`.

Two implementation patterns, matching whichever this file already used for
a given element:

- **Plain Tailwind classes** (the large majority of this feature) get a
  `dark:`-prefixed pair — the existing class becomes the `dark:` variant
  verbatim (so dark mode is byte-identical to before), and a new base
  class pulls the light colour from a `--stats-*` var via an arbitrary
  value, e.g. `text-[var(--stats-text)] dark:text-parchment`. Since the
  `dark:` variant's selector is always more specific than the bare
  arbitrary-value class, this is safe even where the base class also
  responds to the CSS variable's own dark value (it does, but is always
  overridden).
- **Inline `style` on the milestone highlight cards** (the same
  dark-gradient "match card" treatment shared by `LeaderboardMilestones.tsx`
  and `LeaderboardMonthly.tsx`, mirroring `FixturesCard.tsx`'s own card
  styling) uses a plain `useTheme()` lookup instead of a CSS var, since
  none of the `--stats-*` tokens carry a matching gradient value — same
  approach `SelectedMatchCard.tsx` already established for an identical
  "re-theme a FixturesCard-style dark gradient card" problem. Light: a
  white/parchment gradient (`#FFFFFF → #F8F4EE`) with a `#D97706`-family
  gold top accent bar; dark: the original literal navy gradient
  (`#1C2333 → #111827`) with the original `#C9A84C`-family gold bar,
  unchanged.

**One deliberate gap — `BattingPositionLeaders.tsx`'s "Top 3" modal.**
The bar chart itself (outside the modal) is fully theme-aware. The content
*inside* the `Dialog` it opens is **not** — `Dialog.tsx`
(`src/components/ui/Dialog.tsx`) is shared across many unrelated features
(the milestone/birthday broadcast modals, etc.) and is not itself
theme-aware yet (hardcoded `bg-ink-2` shell), so it was left out of this
pass's scope. Following `--stats-*` inside the modal's content while its
own shell stays forced-dark would have rendered near-black text on a
near-black background for a Light-theme visitor — so the modal's rank/
name/stat-line text intentionally keeps its original dark-only colours,
matching the shell it's actually rendered inside. Revisit once `Dialog.tsx`
itself gets a light variant.

---

## 11. Explicitly Out of Scope

- No write path anywhere in this feature — pure read/display.
- Monthly tab's cards remain single-winner (`bestBy`) — ties there weren't
  part of the August 2026 fix, on the reasoning that a single month's
  sample makes exact ties much rarer than a full year's.
- "All Time" view with **no** Tournament/Ground filter keeps the
  pre-tie-fix "Most 100s" behaviour for `>1`-gating and has no collapsible
  Centuries/5-Wicket Hauls bands — that combination (`year === 'all'` and
  not scoped) is the one case §5/§5.1 don't cover, since a scoped filter
  (§5.1) or a specific year (§5) each independently supply a list-based
  fallback, but neither is present here.
- No individual-performance list for Half-Centuries or 3-Wicket Hauls on
  **Overall** — year-scoped Overall (§5) never had one; Tournament/Ground-
  scoped Overall (§5.1) used to, and had it trimmed in the same August 2026
  pass that added `includePractice` to Centuries/5-Wicket Hauls (§5.1's trim
  note, §10). Monthly's own Half-Centuries/3-Wicket Hauls lists were trimmed
  the same pass and then restored days later — see §5.1. "Most 50s" (the
  tied card, not a list) is the only half-century surface on Overall, and
  it never included practice games nor was asked to.
- Half-Centuries and 3-Wicket Hauls (wherever they're shown — Monthly, or
  the Detailed tables) never include practice games — only Centuries and
  5-Wicket Hauls carry the `includePractice: true` exception, on both
  Overall and Monthly.

---

*Maintained by: Spartans CC BLR*
