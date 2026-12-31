# Team Record — Team-Level Stats, Knockout Flag & Opponent Master

**Spartans Hub · `/team-stats` · `/opponents` · Added: September 2026**

---

## 1. Overview

Every stats surface before this was per-player (`/players/[id]/stats`,
`/leaderboard`). **Team Record** (`/team-stats`) is the club's own
win/loss record, sliced every way the data allows:

| Ask | Where it shows |
|---|---|
| Win/loss % by tournament, ground, pitch type, format, year, month, slot time, captain | "Split by" table, one dimension at a time |
| Marquee opponents + head-to-head vs any opponent | Pinned "Marquee opponents" section + the Opponent split; backed by the new opponent master (§5) |
| Highest team total, lowest score/total conceded in a losing cause, best chase, lowest defended, biggest/narrowest wins | Records cards |
| Chasing vs defending | Innings split + Defending/Chasing filter |
| League vs knockout | Stage split + filter, backed by the new `bookings.stage_type` flag (§4) |
| Toss | Toss split — four mutually-exclusive buckets: won/lost the toss × batted/fielded first |
| Current form | Last-5 pills + current streak in the headline strip |

Reached from the desktop **Stats ▾** dropdown (Yours Statistically · Team
Record) and the mobile More sheet's "Team Record" row. Same access gate as
`/leaderboard`: any signed-in, non-expelled member. Read-only.

**Three product decisions recorded up front (September 2026):**

1. **Separate page, not a fourth tab on `/leaderboard`.** That page is
   player-shaped (qualification thresholds, milestone cards, glossary) and
   its filter bar has no opponent/stage/toss axis. Team Record reuses its
   `--stats-*` theme tokens and hero layout so the two read as one stats
   area, but is its own route.
2. **Hub-linked matches only.** A match counts if it has a confirmed
   booking with a `match_id` whose scorecard has synced into
   `match_stats_cache` (109 at the time of writing). The ~170 older
   analytics-DB matches that predate the Hub have no booking, and so no
   format/ground/stage/opponent identity — including them would need
   bookings backfilled first. This is the same `bookings.match_id ↔`
   analytics `match_id` bridge every player-stats surface uses, so Team
   Record and the leaderboard can never disagree on which matches count.
3. **Opponent management is a shared responsibility** — captains, GC and
   wranglers all manage `/opponents`, reachable from all three of their
   nav dropdowns (§5).

---

## 2. Data layer — `src/lib/teamStats.ts` + `src/lib/teamStatsCore.ts`

Split in two on purpose, after a `next build` failure:

| File | Contents | Importable from |
|---|---|---|
| `teamStatsCore.ts` | `TeamMatch` type, `normaliseResult()`, `applyFilters()`, `summarize()`, `recentForm()`, `currentStreak()`, `splitBy()`, `computeRecords()`, `winMargin()`, `filterOptions()`, `opponentKey()`, `SPLIT_LABEL` — **pure functions, no server imports** | Anywhere, including `'use client'` components |
| `teamStats.ts` | `getTeamMatches()` — the one fetch; `export *` of the core | Server Components / routes only |

The first cut had everything in one file. `TeamFilterBar.tsx` (since
replaced by `TeamFilterPanel.tsx`, §3.1) and
`TeamSplitTable.tsx` (both `'use client'`) imported a constant and two
formatters from it, which pulled `createAnalyticsClient` →
`playerIdentityResolution.ts` → `matchStatsSync.ts` → `webpush.ts` into the
browser bundle and failed the build with `Can't resolve 'net'`. Same class
of mistake as `features/leaderboard.md` §8's RSC-boundary incident, in the
other direction (server code reached from a client file, rather than a
client file reached from server code). Rule of thumb: anything a client
component needs goes in `teamStatsCore.ts`.

> `getTeamMatches()` is wrapped in a tagged 5-minute data cache invalidated on scorecard sync, opponent and booking edits — see `pwa.md` §8.

### `getTeamMatches()` — one fetch, then slice in memory

1. `bookings` — `status = 'confirmed'`, `match_id IS NOT NULL`, with embeds
   `tournaments!bookings_tournament_id_fkey(id, name, is_practice)`,
   `grounds!bookings_ground_id_fkey(id, name)`,
   `opponents!bookings_opponent_id_fkey(id, name, is_marquee)` (explicit
   FK hints, per `security.md`'s PostgREST-ambiguity note).
2. `match_stats_cache` for those booking IDs (result, both totals/wickets/
   overs, the scorecard's own `opponent_name` as a fallback spelling) — a
   booking with no cache row is dropped, which is what "synced" means.
3. `squad` rows with `is_captain = true` → match captain per booking (the
   match-specific designation, not `players.is_captain`, see
   `features/squad-selection.md` §3).
4. Analytics DB `match_stats.toss_won / toss_decision` for those
   `match_id`s — 100% coverage on every synced match at the time of
   writing. `battedFirst` is derived the same way `deriveBattedFirst()`
   in `playerStats.ts` does it. **Not copied into `match_stats_cache`** —
   the existing Defending/Chasing filters on `/leaderboard` and
   `/players/[id]/stats` already read toss from the analytics DB at
   request time (`getInningsMatchIds()`), so this follows that precedent
   rather than adding two cache columns plus a sync change and backfill.
   Worth revisiting only if this one extra query ever shows up in latency.

All four reads are chunked `.in()` calls (200 IDs each) fired in
parallel. At the club's scale (low hundreds of matches, ever) one fetch +
in-memory `applyFilters()`/`splitBy()` is both simpler and faster than a
query per split, and means every number on the page is one tap from the
matches that produced it (§3).

### Conventions baked into the aggregators

- **Win %** = won ÷ (won + lost + tied) — no-results excluded, the usual
  cricket convention. `null` (rendered "–") when nothing is decided.
- **Form / streak** read newest-first regardless of input order; a
  no-result neither extends nor breaks a streak.
- **Practice games** (`tournaments.is_practice`, additively OR'd with a
  booking's own `bookings.is_practice` override — see
  `features/practice-games.md`) excluded by default, "Include practice"
  checkbox opts in — same posture as `/leaderboard` §10.
- **Unclassified `stage_type` counts as league** (§4). A new booking now
  defaults its `stage_type` toggle to League rather than "Not set" — see §4.
- **Toss split** is four mutually-exclusive buckets — Won the toss &
  batted first / Won the toss & fielded first / Lost the toss & batted
  first / Lost the toss & fielded first — derived from `tossWon` crossed
  with `battedFirst` (**standardised September 2026**, see the incident
  note right below this list). The toss *filter* stays won/lost only
  (§3.2) — "batted/fielded first" is already the Defending/Chasing filter,
  and offering both would be two controls for one question.
- **Every dimension is both filterable and splittable** (§3.2), and
  `splitByNested()` composes two of them; a match that a dimension can't
  group (no toss data) drops out of both its filter and its split.
- **Margin of victory**: runs when we batted first, wickets (10 −
  `team_wickets`) when we chased; `null` without toss data.
- **Opponent grouping key** is `opponents.id` once reconciled, else the
  normalised raw spelling — so two bookings typed identically still group
  together before anyone links them (`opponentKey()`).
- **Split rows default to Win % descending** (changed September 2026, was
  Played descending) — a group with nothing decided yet (`winPct === null`)
  sorts last, never first, since `null` has no rank to offer. This is the
  default *comparator* inside `splitBy()`, so it applies to every
  categorical dimension (tournament, ground, pitch, format,
  captain, innings, stage) uniformly — four dimensions keep their own fixed order
  regardless: `year`/`month` (newest first, still a timeline) and `slot`
  (chronological by time-of-day), plus `toss`, which follows a fixed
  logical sequence — won-bat, won-field, lost-bat, lost-field
  (`TOSS_ORDER`) — rather than a ranking — and `opponent`, which is
  **alphabetical by team name** (case-insensitive, changed September 2026)
  with no marquee pin any more: marquee rivals now get their own table
  instead (`splitOpponentRowsByMarquee()`, §3.3).

Unit tests: `src/lib/teamStats.test.ts` (vitest) cover every aggregator
above against a hand-built fixture, including the toss split's four
mutually-exclusive buckets, practice exclusion, the alphabetical marquee/others
opponent partition and the
records/margin derivations.

> **Fixed (September 2026) — the toss split used to put one match in two
> rows at once, with nothing on screen showing they were the same match.**
> The original design (`groupsFor()`'s `'toss'` case) put every
> toss-winning match into *both* a "Won the toss" row and a separate "Won
> toss & chose to bat/field" row — deliberately, per the original design
> note that used to sit here: "since those are two different questions."
> In practice this read as a real bug, not a feature: a toss-winning
> match's "Won the toss" row and its "Won toss & chose to field" row had
> byte-identical P/W/Win%/Last-played values (same match, shown twice),
> and reported live as exactly that — a 2-match opponent record (P=2)
> whose expanded toss breakdown showed 3 rows, with nothing distinguishing
> the duplicate from a genuinely third match. Fixed by replacing the two
> overlapping questions with the four real, mutually-exclusive outcomes a
> toss can produce: `groupsFor()`'s `'toss'` case now derives a single key
> per match from `tossWon` crossed with `battedFirst` (`toss-won-bat` /
> `toss-won-field` / `toss-lost-bat` / `toss-lost-field`), so a sub-split's
> rows always sum back to exactly their parent's P — no double-counting,
> no duplicate-looking rows. `TOSS_ORDER` was updated to the new four keys
> in the same order. The toss *filter* (won/lost only) is unaffected — see
> the bullet above.

> **Incident (13 Sep 2026) — one match's `toss_decision` was extracted
> backwards, silently corrupting a Records card.** `match_stats.toss_decision`
> for match `23042256` (19 Mar 2026, Spartans vs The Battalion, MSB Turf
> Ground, MSB Ugadi Cup) was stored as `'bat'` with `toss_won: 'N'` —
> read by `battedFirst`'s derivation as "the opponent won the toss and
> elected to bat," i.e. Spartans batted second. The real scorecard PDF
> says the opposite: The Battalion won the toss and **elected to field**,
> putting Spartans in to bat first. Spartans batted first, made 74 all
> out, then bowled The Battalion out for 66 — a genuine defended total,
> not the chase the wrong toss data implied. This silently pushed
> Records' "Lowest Total Defended" up to 142 (the next-lowest genuine
> defend that season) instead of the true 74, with nothing on the page
> hinting the number was wrong — reported after a club member recalled a
> lower defended score at MSB than the card showed.
>
> **Root cause is upstream, in `spartans-python`'s scorecard extraction**
> (a separate repo, out of scope here) — the parser read the toss line
> correctly enough to get `toss_won` right but flipped the decision word.
> A spot-check of every other 2026 sub-142 win (`87, 114, 115, 127, 128,
> 138, 139, 141`) found each one internally consistent with its stored
> toss data (none implied an impossible chase-past-target scenario the
> way this one did), so this looks like an isolated bad extraction rather
> than a systemic bug — but it's a reminder that a wrong `toss_won`/
> `toss_decision` pair has no error signal anywhere in this pipeline; it
> just quietly changes which Records card wins.
>
> **Fixed** with a direct one-row `UPDATE` on the analytics DB's
> `match_stats.toss_decision` (`'bat'` → `'field'`), applied via Supabase
> MCP — a one-off data correction, not a code change, following this
> app's usual "documented here, not committed as a script" convention for
> this class of fix. No Hub-side re-sync or cache-bust was needed: Team
> Record reads toss live from the analytics DB on every request (this
> section's own note above — toss is deliberately never copied into
> `match_stats_cache`), so the fix took effect on the very next page load.
> `/leaderboard`'s and `/players/[id]/stats`' own Defending/Chasing
> filters read the same live source and were corrected by the same write.

---

## 3. Page — `src/app/team-stats/page.tsx`

Server Component, `revalidate = 0`, `--stats-*` tokens throughout (so it
follows Light/Dark/System like `/leaderboard`, `ui-theme.md`).

**Every filter is a `searchParams` key**, same URL-driven convention as
`LeaderboardFilters.tsx`, so any view is a shareable link:
`year`, `month` (`YYYY-MM`), `format` (`T20`/`T30`/`other`), `tournament`,
`ground`, `opponent` (an `opponentKey()`), `captain` (a `captainKey()`),
`slot` (`HH:MM`), `innings` (`defending`/`chasing`), `toss` (`won`/`lost`),
`stage` (`league`/`knockout`), `practice=1`, `by` (the split dimension) and
`then` (the second-level split, §3.2). **Every one of those (`by`/`then`
excepted) is multi-select as of September 2026 (§3.8)** — the query value
is a comma-separated list (`?tournament=t1,t2`), and a bare/single value
still works unchanged (`?tournament=t1`). Invalid/unknown entries in a
list are dropped individually rather than invalidating the whole param;
an empty or fully-invalid list falls back to "no restriction" (year
excepted — see §3.8/§3.5). The URL shape lives in one pure module,
`src/lib/teamStatsFilters.ts` (`TeamFilterState`, `parseTeamFilterState()`,
`buildTeamStatsHref()`, `toTeamFilters()`, `clearFilter()`, …), imported by
both the Server Component and the client panel below so the two can never
disagree on what a link means. Unit-tested in `teamStatsFilters.test.ts`.

### 3.1 Filter panel — `TeamFilterPanel.tsx` (reworked September 2026)

The first cut rendered every filter inline above the numbers: seven
`<select>`s, a checkbox and eleven "Split by" pills, stacked. On a phone
that was the entire first screen — the record itself (Played 103 · Won 55)
only appeared below the fold, and every select change was its own server
round-trip. Reported with a screenshot the same day it shipped; replaced by
`TeamFilterShell`, which wraps the whole results column:

- **Summary row** (all widths) — a "Filters · N" button plus one removable
  chip per active filter ("2026 ✕", "Thunder 5 ✕", "Practice included ✕")
  and a "Clear all". Removing a chip clears every value checked for that
  *dimension* (not just one) and navigates immediately — a dimension is
  either filtered or it isn't, there's no per-value removal from the chip
  row. With nothing applied it reads "All matches — no filters applied",
  so the current view is always legible without opening anything. A
  dimension with more than one value checked shows one chip whose label is
  the first value's name plus a "+N more" count (§3.8), not one chip per
  value.
- **Desktop (`md+`)** — the panel is a persistent left aside (`sticky`,
  272px) beside the results; "‹ Hide" collapses it and the summary row's
  Filters button brings it back.
- **Mobile** — the same panel as a bottom sheet (scrim, drag handle,
  Escape/scrim-tap to close, body scroll locked while open — the idiom
  `MobileTabBar`'s "More" sheet already established, and within thumb
  reach). It was deliberately *not* a left-edge drawer: that competes with
  the iOS edge-swipe gesture and with the app's own "‹ Back" affordance in
  the top-left (`features/back-navigation.md`).
- **Progressive "+ Add filter"** inside the panel — the panel only shows
  the filters that are set; "+ Add filter" lists the rest (Season,
  Tournament, Ground, Opponent, Format, Defending / Chasing, League /
  Knockout, Practice games), and picking one adds its row with a checkbox
  list (§3.8) — every dimension is multi-select, so a freshly-added row
  starts with nothing checked rather than an "All …" option selected.
  Adding "Practice games" just means *include them* (there's no value to
  pick), so it toggles straight on.
- **Filter changes replace, never push (September 2026).** Apply, chip
  removal, Clear all and the Split by / Then by pills all use
  `router.replace()` / `<Link replace>`, and the page's `SiteNav` now has
  `back={{ fallbackHref: '/', label: 'Home' }}` — "‹ Back" returns to
  wherever the player came from (e.g. an opponent link in Captains' Corner),
  not the previous filter set. See `features/back-navigation.md` §2.
- **Staged, applied once.** Edits go into a local draft; the footer button
  reads **"Show N matches"** and pushes one URL (`buildTeamStatsHref`) when
  tapped, so a five-filter change is one navigation instead of five. The
  live N is `applyFilters()` over the unfiltered match list the page hands
  down — cheap, because that function lives in the client-safe
  `teamStatsCore.ts` (§2). When the draft equals the URL the button is
  inert and reads "Showing N matches"; a "Reset" link discards a dirty
  draft, and closing the sheet discards it too. The draft resyncs whenever
  the applied href changes (apply, chip removal, browser back).
- **Split by** stays *outside* the panel — it's the primary interaction on
  this page — as `SplitByRow`: one horizontally scrolling row of link pills
  directly above the split table, with the active pill scrolled into view
  on mount. Plain `<Link>`s (`scroll={false}`), since switching dimension
  is a cheap re-render of already-fetched data.

Net effect: the first screen is hero → segmented tabs → one chip row →
Played/Won/Lost/Win % → form, and the panel is one tap away.

### 3.2 Two dimensions at once (added September 2026)

The first cut split the dimensions across two controls: eight were
filters, eleven were splits, and only some were both. That made a
genuinely common question unanswerable — "which captain performs how,
based on the toss" needs captain *and* toss together, and toss existed
only as a split. Closed two ways, deliberately both, since they suit
different shapes of question:

**Every dimension is now filterable.** Toss (won / lost), Captain, Month
and Slot time joined the filter set, so the filter and split lists are
finally symmetric — narrow on one dimension, split by the other, and flip
the chip to see the other side. Notes on the four:

- **Toss** offers only won/lost, not the decision. "Chose to bat" is
  already the Defending/Chasing filter, and offering both would be two
  controls for one question. The *split* still shows all four buckets.
- A match with **no toss data** satisfies neither side of a toss filter
  and drops out entirely — the same treatment the toss and innings
  *splits* already give it (`groupsFor()` returns no group for it).
- **Captain** keys on the squad row's player id via `captainKey()`, with a
  single `unknown` bucket for a booking whose captain was never recorded.
  That's surfaced rather than hidden: it's a real data gap a wrangler can
  fix, and it sorts last in the option list rather than alphabetically
  among real names.
- **Month** values are `YYYY-MM` and labelled "Sep 2026", so a month and a
  season filter set together read consistently. They AND like every other
  pair, so an inconsistent pair gives zero matches and the chips show why.

**And a second-level split, "then by"** (`?then=`) — a second pill row
under Split by, offering every dimension except the primary one plus
"None". `splitByNested()` (`teamStatsCore.ts`) runs `splitBy()` again over
each row's own matches; a `then` that is absent or equal to `by` returns a
plain single-level split, so a caller can pass whatever the URL says
without checking first. Expanding a primary row then shows one sub-row per
second-dimension group, each with its own P/W/L/T-NR/Win %/form/last, and
each expanding again to the matches behind it — so no summary is ever more
than two taps from its matches, the same rule the top level follows.

Sub-rows render as real `<tr>`s in the same table rather than a nested
table, so every column stays aligned with the parent. Two behaviours worth
knowing:

- **A "Not recorded" sub-row appears when the second dimension leaves
  matches ungrouped** (`withUncovered()` in `TeamSplitTable.tsx`). Toss and
  Defending/Chasing give a match with no toss data no group at all, and
  once a "then by" is chosen the parent row no longer lists its matches
  directly — without this they would be unreachable.
- **Every dimension's sub-rows sum back to exactly their parent's P** — no
  dimension double-buckets a match (see the September 2026 toss fix, §2).
  A match with no data for the second dimension (no toss/innings data)
  simply isn't in any sub-row and surfaces via the "Not recorded" row
  above instead.

**Capped at two levels on purpose.** Three-deep nesting stops being
readable in one table, and the filters cover any further narrowing.

**A pivot matrix was considered and not built** — captains as rows, toss
outcomes as columns. It only reads well when the second dimension has a
handful of values (toss does; opponent or tournament does not, giving a
wide, mostly-empty grid needing horizontal scroll on a phone), and the
nested split answers the same question in the table shape that already
works at every width. Worth revisiting for the low-cardinality pairs if
the nested split proves awkward in use.

### 3.3 Section order (reordered September 2026)

Sections, top to bottom — reordered on request so the most-often-checked
numbers (form, recent results, records) come before the slice-and-dice
controls, and the marquee highlight moved to where it's actually relevant:

1. **Headline strip** — Played / Won / Lost / Win % tiles, then last-5
   form pills and the current streak.
2. **Recent matches** — last five, linking to Match History. Moved up
   (was last) to sit directly under Current form, since both answer the
   same "what's happened lately" question.
3. **Records** — up to nine cards (`computeRecords()`, `teamStatsCore.ts`),
   each linking to its match: Highest team total · Lowest team total
   (losing cause) · Highest successful chase · Lowest total defended ·
   Biggest/Narrowest win by runs · Biggest/Narrowest win by wickets ·
   Highest total conceded (losing cause). Moved up from below the split
   table.

   **"Lowest team total" and "Highest total conceded" are scoped to a
   losing cause, not the raw min/max (fixed September 2026).** Both used
   to consider every match regardless of result — a real report was that
   "Lowest team total" could point at a match Spartans actually *won* (a
   tiny target successfully defended, already its own record — "Lowest
   total defended") and "Highest total conceded" could point at a match
   Spartans won too (a huge total chased down, already "Highest successful
   chase"). Both cards are meant to flag a defensive low point, and a win
   isn't one — showing one there read backwards. `pick()`'s predicate on
   each now requires `m.result === 'lost'`, and both titles gained a
   "(losing cause)" suffix so the scoping is visible on the card itself,
   not just implied.

   **"Narrowest win by runs"/"Narrowest win by wickets" added the same
   pass** — the mirror of the existing "Biggest win by …" pair, same
   `winMargin()` pool, `pick(..., 'min')` instead of `'max'`.

   **"Lowest total conceded" was dropped outright, not rescoped.**
   Restricted to wins (the only sensible scope for "total conceded" once
   "Highest total conceded" moved to losses) it never carried information
   "Biggest win by runs" didn't already cover — bowling a side out cheaply
   and winning big is, in practice, the same match either card would point
   at, so keeping both was redundant rather than complementary.
4. **Split by / Then by, then the table** — `SplitByRow` (§3.1/§3.2), the
   Marquee highlight when applicable (below), then `TeamSplitTable` for
   the chosen dimension. One table shape for every dimension: label · P ·
   W · L · T/NR · Win % · form · last played. **Every row expands** (`▸`)
   to the matches behind it, or to the second-dimension sub-rows when a
   "then by" is chosen (§3.2) — date, opponent (or tournament, on the
   Opponent split), both scores, format, bat-1st/chased, result + margin —
   each linking to `/matches/history/[bookingId]`. An opponent row grouped
   only by raw spelling carries an "unlinked" hint; on the Opponent split a
   one-line note under the table gives the unlinked count and, for a
   manager, the "⚔️ Manage opponents →" link (see the hero note below for
   why it lives here now).
   **A "Total" footer row** (added the same day, on request) closes every
   split with the aggregate P/W/L/T-NR/Win %/form/last-played across the
   rows above it — computed from the *distinct* matches behind those rows
   (`summarize()` over a `bookingId`-deduped set), not by summing the rows.
   No dimension double-buckets a match today (see the September 2026 toss
   fix, §2), so summing the rows would in practice give the same number —
   the dedup is kept as the safer, more robust implementation regardless
   (correct automatically if a future dimension ever did multi-bucket, and
   free of the toss split's old inflated-P bug while that still existed).
   Hidden when the split has a single row (it would just repeat it). This
   total can differ from the headline strip on purpose: the Innings and
   Toss splits drop matches with no toss data, so their total is "of the
   matches we have toss data for", while the headline counts every
   filtered match.

**Marquee opponents — now Opponent-split-only, not pinned everywhere
(changed September 2026).** The original design pinned a marquee
head-to-head preview above *whichever* split was currently selected,
hiding only when the Opponent split itself was already showing (to avoid
listing the same rivals twice). Per a direct request, this inverted: the
marquee table now renders **only when Opponent is the chosen split**, and
sits directly above the full opponent table rather than above an unrelated
split like Captain or Format — a marquee preview above a Captain table
answered a question the viewer wasn't asking.

- **Two non-overlapping tables, both alphabetical (changed September
  2026).** The Opponent split now renders a "Marquee opponents" table and,
  below it, an "Other opponents" table containing everyone *else* — a
  marquee rival no longer appears in both. Both are sorted alphabetically
  by team name (case-insensitive `localeCompare`), not by Win %. The page
  partitions the already-computed `rows` (so a "then by" breakdown applies
  to both tables) via `splitOpponentRowsByMarquee()` (`teamStatsCore.ts`,
  unit-tested), and `splitBy()`'s own opponent comparator is alphabetical
  too — so an Opponent "then by" sub-split reads the same way.
  This replaces the earlier design, where the highlight table deliberately
  duplicated marquee rows that `splitBy()` also pinned to the top of the
  full opponent table.
- The "Other opponents" heading only shows when a marquee table sits above
  it; with no marquee rivals starred, the page renders one plain opponent
  table (plus the "mark your rivals" nudge for a manager). If every
  opponent in the filter is marquee, the empty "Other opponents" table is
  skipped.
- **Each table keeps its own "Total" footer** — now that the rows don't
  overlap, the marquee total (H2H record vs rivals) and the others' total
  are each meaningful, so the old `showTotal={false}` on the highlight
  table was dropped.
- **The "Marquee" badge is suppressed inside the marquee table**
  (`hideMarqueeBadge`) — every row there is definitionally marquee. The
  other table never has a marquee row, so the badge doesn't appear there
  either.
- The old `/team-stats?by=opponent` deep link in the section heading was
  dropped along with the "All opponents →" label — redundant now that the
  section only ever renders while already on the Opponent split.

**Hero (changed September 2026).** The first cut's hero carried two text
links — "Player stats — Yours Statistically →" and, for a manager,
"⚔️ Manage opponents (N unlinked)". Both were flagged as not belonging
there: the hero is the page's identity, not a link bin. Now:

- The cross-link to player stats is `StatsSegmentedTabs`
  (`src/components/stats/StatsSegmentedTabs.tsx`) — a two-pill
  "Yours Statistically | Team Record" control rendered under the `<h1>` on
  **both** stats pages, the same shape `MatchesSegmentedTabs` gives
  Upcoming / Past Matches. Two real routes, `active` passed in by each
  page; reads the `--stats-*` tokens (active pill white-on-accent in light,
  ink-on-gold in dark). The Stats ▾ dropdown and the More sheet still cover
  navigation, so nothing was lost by dropping the sentence.
- "Manage opponents" moved to where the data it fixes is visible: the note
  under the Opponent split's table (above), and the marquee section's
  empty-state nudge. It's also in the Captains' Corner / Council /
  Wrangler menus (§7) for direct access.

Components: `src/components/team/TeamFilterPanel.tsx` (client —
`TeamFilterShell` + `SplitByRow`, §3.1), `src/components/team/TeamSplitTable.tsx`
(client — the expandable table, plus the shared `FormPills` and `MatchList`
used by the headline strip and Recent matches),
`src/components/stats/StatsSegmentedTabs.tsx` (server — the two-pill stats
switcher, shared with `/leaderboard`).

**Ghost frame of the previous page after tapping between the two stats
pages (fixed September 2026).** Reported live on iPadOS: switching from
`/leaderboard` to `/team-stats` via the Stats ▾ dropdown left a visible
remnant of `/leaderboard`'s own segmented-tabs pill ("…Statistically" —
the tail of "Yours Statistically") painted over the top of the new page,
overlapping the OS status bar above `SiteNav` — the new page's real
content (the correctly-positioned `SiteNav`, "Team Record" hero, Honor
Board/Detailed tabs) rendered normally underneath it. Same WebKit
rendering-layer bug class documented in `navigation.md` §4.1 (a stale
painted frame surviving where it shouldn't), but triggered by a
client-side route transition rather than a scroll gesture, and landing on
an ordinary in-flow element (`StatsSegmentedTabs` has no `fixed`/`sticky`
positioning of its own) rather than a positioned one.

Fixed the same way — `StatsSegmentedTabs.tsx`'s own wrapping `<div>`
gained Tailwind's `transform-gpu` + `will-change-transform`, promoting it
onto its own GPU compositor layer so WebKit repaints it fresh on
navigation instead of occasionally reusing a stale composited tile from
the previous route. Safe to apply directly here because this component
(and the hero `<div>` wrapping it) is a **sibling** of `<SiteNav />` on
both pages, never an ancestor — see `navigation.md` §4.1's note on why
the identical hint can *not* be applied to any shared ancestor of
`SiteNav`/`MobileTabBar` (e.g. the root layout's `<body>`) without
breaking `MobileTabBar`'s `position: fixed` bottom tab bar.

### 3.4 Multiple rows stay expanded at once (changed September 2026)

`TeamSplitTable`'s top-level rows were a single-row accordion — tapping a
new row silently collapsed whichever one was already open, so comparing
two rows (say, two tournaments' form) meant tapping back and forth and
holding one row's numbers in your head. Per a direct request ("helps to
compare one row with other"), row expansion is now fully independent: each
row toggles open/closed on its own tap and stays open until tapped again,
with no cap on how many can be open simultaneously — the "cap at the last
two" fallback floated alongside the request wasn't needed, since a club's
own split (never more than a few dozen rows) has no real rendering cost to
letting all of them stay open at once, and an unbounded `Set<string>` of
open keys is simpler to get right than tracking an eviction order.

`open` (the top-level expand state in `TeamSplitTable`) changed from
`useState<string | null>` to `useState<Set<string>>`, with a small
`toggleOpen(key)` helper that adds/removes a key from the set. `isOpen` for
a row is now `open.has(r.key)` instead of `open === r.key`. The same
treatment was applied to `openSub` inside `RowGroup` — the second-level
"then by" sub-rows (§3.2) — for consistency, since the same "compare one
against another" rationale applies there too (e.g. comparing two toss
outcomes within one captain's row); it was already scoped per parent-row
instance (so sibling top-level rows never shared sub-row state), only the
single-open-within-one-row-group behaviour changed.

Purely a client-side state change — no new prop, no data-layer change, no
effect on `applyFilters()`/`splitBy()`/`splitByNested()` or what's rendered
inside an open row.

### 3.5 Pre-filtered to the current season by default (changed September 2026)

A bare `/team-stats` used to mean "all time" — the record and every split
covered the club's full synced history. Per a direct request, the page now
opens scoped to the **current calendar year** instead, matching what a
viewer most often wants ("how are we doing this season"), with "All time"
one tap away rather than the other way round.

**Year is now the one filter whose default isn't the fixed `'all'`
sentinel every other dimension uses** — it's "whichever year it is today",
a moving target rather than a constant. `currentTeamStatsYear()`
(`teamStatsFilters.ts`, `String(new Date().getFullYear())`) is the single
place that's resolved, called from both ends of the URL⇄state round trip
so they can never disagree on what "the default" currently means:

- **`page.tsx`** resolves `state.year` from `searchParams.year` exactly as
  before for a valid, in-range year or an explicit `year=all` — the only
  change is the *fallback* for an absent or invalid/out-of-range value,
  which used to be `'all'` and is now `currentTeamStatsYear()`.
- **`buildTeamStatsHref()`** used to omit `year` from the URL whenever it
  equalled the `'all'` sentinel (the old default). It now omits `year`
  whenever it equals `currentTeamStatsYear()` instead — and, symmetrically,
  **spells `all` out explicitly** (`?year=all`) rather than omitting it.
  Omitting it would have made "All time" indistinguishable from "no year
  specified" the moment someone reloaded or shared that link — a bare
  `/team-stats` would just resolve back to the current year again,
  silently discarding the "All time" choice. Every other filter's `'all'`
  is still a genuine no-restriction sentinel that's always safe to omit;
  year is the one exception, because its *unspecified* state now means
  something other than "no restriction."

**`isFilterSet()`/`activeFilterKeys()` are unchanged** — they still just
check `state.year !== 'all'`, so the resolved current-year default reads
as a genuinely active filter: a "2026 ✕" chip shows in the summary row
from the moment the page loads, same as any other applied filter. This is
deliberate, not a gap — a silent default would leave a viewer wondering
why last year's biggest win doesn't show up in Records; the chip makes the
scoping visible, and removing it (or picking "All time" from the Season
select) is how you get back to the full history. `'all'` itself still
means "no restriction" for chip/count purposes, exactly as before — it's
only the URL encoding of the *unspecified* case that changed meaning.

**"Clear all" still goes to true all-time, not back to the current-year
default** — `clearAllFilters()` resets to `DEFAULT_TEAM_FILTER_STATE`
(`year: 'all'`) untouched, so clearing every filter at once is a genuine
"show me everything" action, distinct from just removing the Season chip
by itself (which does the same thing for that one filter). Both land on
the same place here since year is the only filter that starts non-default,
but the distinction matters if a future filter is ever given a non-`'all'`
default too.

No change to the year `<select>` itself (`TeamFilterPanel.tsx`) — its "All
time" option already existed and already set `state.year = 'all'`; only
what a *bare* URL/absent value resolves to changed.

> **Superseded by §3.8's multi-select rework.** Every `'all'` referenced
> above as `state.year`'s internal value is now the empty array `[]` —
> `year` became `string[]` along with every other filter field, and
> `isFilterSet()` now checks `state.year.length > 0` rather than
> `state.year !== 'all'`. Nothing about the *behaviour* described in this
> section changed: `[]` still means "no restriction" internally, the URL
> still spells an explicit all-time choice out as `?year=all` rather than
> omitting it (for the identical round-tripping reason above), and the
> default still resolves to `[currentTeamStatsYear()]` when the URL carries
> no `year` param at all. Only the literal representation moved from a
> sentinel string to a one-element (or empty) array; see §3.8.

### 3.6 Captain dimension restricted to captains, GC and admin (added September 2026)

The Captain filter, split, and "then by" option let anyone compare
captains' win rates against each other head-to-head — exactly the kind of
comparison that can stir up drama in the player community if it's open to
every plain player. Per a direct request, it's now hidden from and
rejected for anyone who isn't a captain, GC member, or admin. Nothing else
about the page changed — every other dimension (tournament, ground,
opponent, format, stage, innings, toss, year, month, slot) is unaffected
and still open to any signed-in, non-expelled member.

**`canUseCaptainDimension`** (`src/app/team-stats/page.tsx`) —
`!!user?.isCaptain || !!user?.isGC || !!user?.isAdmin`, computed from the
server session the same way `canManageOpponents` already is on this page
(that one also includes `isWrangler`; this one deliberately doesn't — a
wrangler backfills squads and grounds, not team leadership, so there's no
reason to widen this gate to match). This is the **one** place that
decides the gate; everything downstream — the client filter panel, the
split-by pills — only ever mirrors what it resolves to, never decides
independently.

**Two pure helpers in `teamStatsFilters.ts`** replace the raw `FILTER_KEYS`/
`SPLIT_DIMENSIONS` constants everywhere a viewer-facing list of dimensions
is built:

```ts
export function visibleFilterKeys(canUseCaptainDimension: boolean): FilterKey[] {
  return canUseCaptainDimension ? FILTER_KEYS : FILTER_KEYS.filter(k => k !== 'captain')
}
export function visibleSplitDimensions(canUseCaptainDimension: boolean): SplitDimension[] {
  return canUseCaptainDimension ? SPLIT_DIMENSIONS : SPLIT_DIMENSIONS.filter(d => d !== 'captain')
}
```

**Server-side re-validation, not just a hidden UI control** — the same
"UI mirrors the API, never replaces it" posture this app applies
everywhere else (`wrangler-grounds-menu.md` §4, `fee-reminders.md` §6).
`parseTeamFilterState()` (`teamStatsFilters.ts`, called from `page.tsx` —
see §3.8) runs `by`/`then` against `visibleSplitDimensions(canUseCaptainDimension)`
instead of the raw `SPLIT_DIMENSIONS` list, so a non-privileged viewer
hand-typing `?by=captain` or `?then=captain` falls back to the ordinary
invalid-value behaviour (silently ignored, same as any other unrecognised
value) rather than actually switching the split. The `captain` filter
itself is resolved to `[]` outright when `!canUseCaptainDimension`, before
its own "does this id exist in `options.captains`" check ever runs, so
`?captain=<id>,<id2>` is ignored the same way for a non-privileged viewer
regardless of how many ids are listed. There is no API route to bypass
this through — `/team-stats` has no separate data endpoint, so
`parseTeamFilterState()`'s handling of `page.tsx`'s `searchParams` is the
entire surface.

**Threaded down as a plain boolean prop, not re-derived client-side** —
`TeamFilterShell`/`FilterPanelBody` and `SplitByRow` (`TeamFilterPanel.tsx`)
all take a new `canUseCaptainDimension: boolean` prop from `page.tsx` and
call the two helpers above instead of importing the raw constants. A
non-privileged viewer therefore never sees "Captain" in the "+ Add filter"
list, the Season/Tournament/etc.-style filter panel, or either "Split by"/
"Then by" pill row — the option simply isn't in the array the UI iterates
over, not styled-disabled or hidden-but-present in the DOM.

**Not treated as a data-sensitivity concern** — a match's captain is
already visible to any signed-in player elsewhere in the app (the C badge
on an announced squad, `FixturesCard`'s squad panel, Captains' Corner), so
`filterOptions()`'s `captains` list is still computed and returned to
every viewer regardless of role; only the *comparison feature* built on
top of it is gated. This is a product/governance decision about which
aggregate views to expose, not a fix for a data leak.

### 3.7 Tournament split — separate Ongoing / Completed tables (added September 2026)

The Tournament split used to be one flat, Win%-sorted table mixing
tournaments still being played with ones long finished — a club running
several tournaments at once had to scan the whole list to tell which rows
were even still relevant. Per a direct request, choosing "Tournament" as
the split dimension now renders **two** separate tables instead of one:
**Ongoing** first, then **Completed** below it. Every other split
dimension (ground, opponent, format, stage, innings, toss, captain, year,
month, slot) is unaffected — this only changes how the Tournament split's
own rows are laid out.

**Every match behind a Team Record row has already been played** —
`getTeamMatches()` only ever includes a booking whose scorecard has
synced (§2) — so "Completed" here can't mean "this match is over" the way
it might read at first; it means the *tournament itself* has nothing left
to play. `total_league_games` (already on `tournaments`, admin-set from
`/admin/tournaments`, and the same field Tournament Planner's own
Ongoing/Completed classification is built around — `features/tournament-planner.md`
§6) is the signal: a tournament's row counts as **Completed** once its
`played` count (every synced match for that tournament, league or
knockout) has reached that target, else it's **Ongoing**. A tournament
with no `total_league_games` set at all can never be proven complete this
way, so it's always **Ongoing** — "can't confirm it's done, so don't claim
it is," the same posture Tournament Planner's own `isCompleted` check
takes for a tournament with nothing scheduled left.

**Known imprecision, accepted rather than solved here:** `played` for a
tournament row counts *every* synced match in that tournament regardless
of `stage_type`, while `total_league_games` is a league-only target. A
tournament whose knockout games get counted toward that total could in
theory show as Completed a match or two before its actual league fixtures
are all done. Team Record has no equivalent of Tournament Planner's own
"nothing scheduled" signal to disambiguate this (it never fetches
unplayed/future bookings at all — §2's scope decision), so this is a
simple proxy, not an exact replica of Tournament Planner's classification;
good enough for "which tournaments are still live" at a glance, not a
source of truth for whether a specific tournament has literally finished.

**Implementation — `splitTournamentRowsByStatus()`** (`teamStatsCore.ts`,
pure, unit-tested in `teamStats.test.ts`) — partitions an already-computed
`SplitRow[]` (whatever `splitByNested()` produced, `sub` breakdowns and
all) into `{ ongoing, completed }`, reading `tournamentTotalLeagueGames`
off any match in the group (every match in a Tournament-split row shares
one `tournamentId`, so the first is enough). `page.tsx` calls this only
when `state.by === 'tournament'`; every other split dimension renders the
single `TeamSplitTable` exactly as before. A table with zero rows in a
category is skipped entirely (no empty "Completed" section with nothing
in it) rather than shown with the standard "No matches for this filter"
text — that text is reserved for the genuinely-nothing-matches-at-all case
(zero tournament rows overall), which still renders as one plain table so
the message isn't lost. Each of the two tables keeps its own "Total"
footer (`TeamSplitTable`'s existing behaviour, unchanged) — an ongoing-only
aggregate and a completed-only aggregate, not one combined total split
across two tables.

**`tournamentTotalLeagueGames: number | null`** was added to `TeamMatch`
— `getTeamMatches()`'s existing `tournaments!bookings_tournament_id_fkey(...)`
embed widened to also select `total_league_games`, no new query. Every
other caller of `TeamMatch` is unaffected; the field is simply carried
along on each match like `isPractice`/`stageType` already are.

### 3.8 Every filter is multi-select (added September 2026)

Each of the panel's twelve filterable dimensions (§3) originally let a
viewer pick exactly one value per dimension — a `<select>` per row, and a
URL value that was a single id/enum string (or the `all` sentinel).
Per a direct request, every dimension except `by`/`then` (the split
pickers, which are inherently "choose one dimension to split by") is now
multi-select: check any number of tournaments, opponents, captains,
formats, etc., and a match counts if it matches *any* of the checked
values on that dimension — an OR within a dimension, still ANDed across
dimensions exactly as before.

**Representation flip: "no restriction" is an empty array, not a string
sentinel.** `TeamFilterState`'s twelve filter fields (`year`, `month`,
`tournament`, `ground`, `pitch`, `opponent`, `captain`, `format`, `slot`,
`innings`, `toss`, `stage`) all changed from a single string value
(`'all' | <id>`) to `string[]` (each field's own array-element type, e.g.
`PitchFilter[]`) — an unchecked checkbox list is `[]`, which means exactly
what `'all'` used to mean. `isFilterSet()` correspondingly changed from
`state[key] !== 'all'` to `state[key].length > 0`, and every other helper
in `teamStatsFilters.ts` (`clearFilter`, `activeFilterKeys`,
`filterValueLabel`, `buildTeamStatsHref`, `toTeamFilters`) was updated to
match — see that file's own header comment. `TeamFilters` (the shape
`applyFilters()` in `teamStatsCore.ts` consumes) changed the same way, one
array per dimension; `applyFilters()`'s per-dimension checks became "is
this match's value included in the filter's array" (`.includes()`/`.some()`)
instead of strict equality, with an empty/absent array short-circuiting to
"don't restrict" exactly as `'all'`/absent did before.

**`year` keeps its special default, now as an array of one.** Team Record
still pre-filters to the current season by default (§3.5) — the one filter
whose "unset" state isn't "no restriction" but "this year specifically".
`state.year` defaults to `[currentTeamStatsYear()]` when the URL carries no
`year` param at all; an explicit "All time" (every checkbox in the Season
list unchecked) is `[]`, still spelled out in the URL as `year=all` rather
than omitted, for the same round-tripping reason §3.5 already documents.
Selecting more than one year, or a single year other than the current one,
comma-joins as usual.

**URL encoding — comma-separated, one param per dimension.** A dimension
with values checked encodes as `?tournament=t1,t2`; a single checked value
still reads as a bare `?tournament=t1` (comma-joining one element is a
no-op). `parseCsvParam()` (`teamStatsFilters.ts`) splits, trims, and dedupes
on read. Unknown/invalid entries within a list are dropped individually —
`?tournament=t1,bogus` keeps `t1` and silently drops `bogus` — rather than
invalidating the whole param the way a single-select's fallback-to-`'all'`
used to. `parseTeamFilterState()` is the one function that turns a raw
`searchParams` object into a validated `TeamFilterState`; it was extracted
out of `page.tsx` (where the equivalent logic used to be inline) into
`teamStatsFilters.ts` specifically so it's unit-testable without Next's
request machinery, and so the Captain-dimension gate (§3.6) has exactly one
implementation regardless of how many query params reference it.

**UI — `CheckboxList`, replacing every `<select>` in the panel**
(`TeamFilterPanel.tsx`). A small generic component (`options`, `selected`,
`onChange`) rendering one checkbox per option inside a scrollable,
bordered box (`max-h-48 overflow-y-auto`) — used for both the option-list
dimensions (Season, Tournament, Ground, Opponent, Captain, Month, Slot
time, all sourced from `TeamFilterOptions`) and the fixed-enum dimensions
(Pitch Type, Toss, Format, Defending/Chasing, League/Knockout, each backed
by a small local constant array — `PITCH_OPTIONS`, `TOSS_OPTIONS`, etc.).
Generic over the option id's literal type (`CheckboxList<T extends
string>`) so an enum dimension's `onChange` is correctly typed without a
cast, the same way a plain string-id dimension's is. Practice games stays
its own single boolean checkbox, unaffected — it was never a "pick one of
several values" dimension to begin with.

**The summary row's chip label** for a multi-valued dimension is the first
selected value's name plus a count — `"Thunder 5 +1 more"` for two
tournaments checked — rather than a chip per value or a bare count, so the
row stays a fixed, glanceable width regardless of how many boxes are
checked (`filterValueLabel()`). Removing that chip clears the whole
dimension, same as before.

**Split by / Then by (§3.2) are unaffected** — those remain single-choice
pill rows, since "which dimension to split the table by" is a genuinely
different kind of question than "which values of a dimension to keep":
splitting by two tournaments *at once* wouldn't mean anything, whereas
filtering to two tournaments at once (their combined head-to-head record)
does.

---

## 4. Knockout flag — `bookings.stage_type` (migration 076)

`text CHECK IN ('league','knockout')`, nullable. **A new column, not a
parse of `match_stage`** — `match_stage` is the free-text, player-facing
narrative hint ("Tournament Opener", "Cash Prize", "Game of
Opportunities", "Semi Final") that `features/knockout-day-protection.md`
§4 already says must never be overloaded as a machine-readable signal.
`stage_type` is the machine-readable one; `match_stage` is untouched.

- **Admin form** — a "Game Type" toggle (Not set / 🎖️ League / 🏆
  Knockout, `src/components/admin/StageTypeToggle.tsx`) directly under
  Match Stage on both `/admin/bookings/new` and `/admin/bookings/[id]`.
  **A new booking's toggle now defaults to League (added September
  2026)**, instead of "Not set" — the vast majority of games are league
  fixtures, so a new booking no longer needs an explicit choice to get the
  common case right. "Not set" is still selectable (e.g. an admin
  genuinely undecided at creation time) and behaves exactly as before once
  saved. Only the *new-booking form's* initial state changed — editing an
  existing booking still hydrates from whatever `stage_type` it actually
  has, including a genuine `NULL`.
- **API** — `POST /api/bookings` and `PATCH /api/bookings/[id]` accept
  `stage_type` and 400 on any value other than `league`/`knockout`/null.
- **NULL means unclassified and is treated as league** by Team Record —
  the club's default game is a league game; a knockout has to be
  declared, never inferred.
- **One-off backfill** (in the migration itself, reviewed by hand before
  applying): existing bookings whose `match_stage` unambiguously names a
  knockout round (`%final%`, `%qualifier%`, `%eliminator%`, `%knockout%`,
  `%play-off%`) were set to `knockout` — 8 rows on 11 Sep 2026 (Quarter
  Final, Qualifier, Final, Semi Final ×3, Qualifier 2 ×2). "Cash Prize" /
  "Last League" / "Tournament Opener" deliberately not matched.
- Never read by the R1–R8 booking rules engine. R7 still keys off
  `block_reason` for knockout *holds* (a different concept — a slot held
  for a not-yet-scheduled knockout), unchanged.

---

## 4.1 One Day tournaments — `tournaments.is_one_day` (migrations 092 → 093, added December 2026)

A flag for festival/holiday cups played start to finish on one day. It sits
alongside League/Knockout (`bookings.stage_type`) and Practice
(`is_practice`), but at the **tournament** level.

**Why tournament level, not per match (moved the same day).** It first shipped
as `bookings.is_one_day` (migration 092) to match the other per-match flags.
That was the wrong anchor. League/Knockout really varies from game to game,
and Practice needs a per-match override for one-off scrimmages. One Day
describes the whole tournament, though: every game in it is one-day. A
per-match flag had to be ticked on every game, and missing one would split a
tournament across both groups. Migration 093 adds `tournaments.is_one_day`,
copies the flag across, and drops `bookings.is_one_day`. Pitch Type was moved
to tournaments for the same reason (§6). If a per-match override is ever
needed, add one later the way Practice has one.

- **Column:** `tournaments.is_one_day boolean NOT NULL DEFAULT false`
  (applied live 21 Dec 2026). Independent of `stage_type`: a one-day event can
  have league and knockout games.
- **Admin form:** a "☀️ One Day Tournament" checkbox on the Add and Edit forms
  of `/admin/tournaments` (admin-only). Flagged tournaments show a "1-day" tag
  in the list. `POST`/`PATCH /api/tournaments` accept `is_one_day` and return
  400 for a non-boolean.
- **Backfill (092, carried into 093):** a tournament whose confirmed bookings
  total exactly 2, both on the same date. Matched 6 tournaments (12 games):
  the Sankranti, Republic Day, MSB Ugadi, MSB Bakrid, Independence Day and
  PSG Ganesh Chathurthi cups, all 2026. Tournaments with 2 games on different
  dates, or only one game, were left unflagged.
- **Team Record:** `getTeamMatches()` reads `tournaments.is_one_day` through
  the existing tournament embed into `TeamMatch.isOneDay`. The `event`
  dimension ("One Day / Regular") works as a filter (`?event=oneday|regular`,
  multi-select) and as a Split by / Then by option, open to every viewer.
  Matches in a split row carry a "1-day" tag. Practice games stay excluded
  unless the Practice filter is added.
- **Booking rules — R5 skipped within a one-day tournament (added December
  2026).** A one-day cup plays its games back to back on one date (e.g. 07:30
  and 10:30 T20), which R5 (same-day time-overlap / no back-to-back) would
  block. `validateBooking()` takes an 8th argument, `thisTournamentIsOneDay`;
  when true, R5 ignores same-day bookings of that *same* tournament. Games of
  any other tournament on that day still trigger R5, and R1, R3, R4, R6, R7
  and R8 are unchanged. Passed from `/api/validate`, `POST /api/bookings` and
  `/api/soft-blocks` (each reads `tournaments.is_one_day`); the organiser
  self-service suggestion engine doesn't pass it (one-day cups aren't booked
  that way). In the admin calendar a clash slot ("Play in progress") now
  links to the booking form ("＋ One-day cup"), only when a one-day tournament
  already plays that day and its next game would fit (`admin-matches-view.md` §3); the server still rejects it
  unless the chosen tournament is one-day and the clash is with its own game.
  Tests: `src/lib/validation.test.ts`.
- Not used anywhere else yet. Availability Patterns' Holiday day type
  (`holidays.ts`) still uses its own date-based rule.

## 5. Opponent master — `opponents`, `opponent_aliases`, `bookings.opponent_id` (migration 077)

**Why:** `opponent_name` is free text on both `bookings` and
`match_stats_cache` — 109 synced matches carried 93 distinct spellings, so
"how do we do against X" was unanswerable. Same problem
`features/player-identity-resolution.md` solved for player names, same
shape of solution: a canonical table plus an alias table.

### Schema

- `opponents` — `id, name, is_marquee, cricheroes_team_url, notes,
  created_by, created_at, updated_at`; unique on `lower(btrim(name))`.
- `opponent_aliases` — `opponent_id, alias, created_by`; unique on
  `lower(btrim(alias))` — a raw spelling can only ever point at one
  opponent. The canonical name itself is always written as an alias too.
- `bookings.opponent_id` — nullable FK, `ON DELETE SET NULL`.
- RLS: `opponents` has a public SELECT policy (same as `grounds` —
  opponent names already show on public fixture cards, nothing new to
  protect on read); `opponent_aliases` has no policies (service role
  only). All writes go through the API.

### Resolution — `src/lib/opponents.ts`

- `normaliseOpponentName()` — lower/trim/collapse-whitespace, matching
  the DB indexes exactly so JS and DB can never disagree on "the same
  spelling".
- `resolveOpponentIdByName()` — alias match, then canonical-name match,
  **exact (normalised) only, never fuzzy**. Called from `POST /api/bookings`
  and `PATCH /api/bookings/[id]` (whenever `opponent_name` is part of the
  save), so a booking typed with an already-known spelling links itself.
  A client-supplied `opponent_id` is stripped in PATCH — it is always
  server-derived.
- `linkSpellingToOpponent()` — writes the alias (idempotent) and
  back-fills `bookings.opponent_id` on every confirmed booking currently
  carrying that spelling with no opponent yet. A spelling already aliased
  to a *different* opponent throws `AliasConflictError` → 409 (fix the
  master list first, never silently re-point history). Bookings are
  filtered in JS on the normalised spelling — PostgREST can't express
  `lower(btrim())`, and the table is small.

### API — `/api/opponents`, `/api/opponents/link`

| Route | Method | Auth | Purpose |
|---|---|---|---|
| `/api/opponents` | GET | Any signed-in, non-expelled member | Master list with aliases + match counts, plus the **unlinked queue**: every distinct normalised `opponent_name` on a confirmed booking with no `opponent_id`, A–Z by default (`OpponentsClient.tsx` re-sorts client-side, §5.1), each with up to 3 fuzzy suggestions (`suggestPlayers()` from `src/lib/nameMatch.ts`, reused as-is — same Levenshtein threshold) and the distinct tournaments/grounds it was booked under, plus `unlinked_filters` (every tournament/ground referenced by any queue row, sorted A–Z) — feeds the queue's filter dropdowns |
| `/api/opponents` | POST | Captain / GC / wrangler / admin | Create (`opponentCreateSchema`); optional `link_name` links a raw spelling in the same call |
| `/api/opponents` | PATCH | Same | Edit name / marquee / CricHeroes team URL / notes (`opponentUpdateSchema`); a rename also aliases the new name |
| `/api/opponents/link` | POST | Same | `{ opponent_id, name }` → `linkSpellingToOpponent()` (`opponentLinkSchema`) |

Writes are rate-limited with `RATE_LIMITS.captainWrite`; the GET with
`publicRead`. Zod-validated, `.strict()` objects. No DELETE — an opponent
created by mistake is renamed/relinked rather than removed, since
`bookings.opponent_id` history hangs off it.

### Page — `/opponents` (`src/components/opponents/OpponentsClient.tsx`)

Reachable from **Captains' Corner ▾**, **Council ⚖** and **Wrangler ⚒**
(desktop) and the matching three mobile More-sheet sections. Page gate
`isCaptain || isGC || isWrangler || isAdmin` (redirects to `/team-stats`
otherwise) — visibility only; the routes above are the real gate.

1. **Unlinked spellings (N)** — the reconciliation queue (§5.1 for the
   search/sort/filter bar above it). Per row: the spelling, match count,
   last played, and the tournament(s)/ground(s) it was booked under as
   small chips; then suggestion buttons (one tap links), a "Link to…"
   picker over the whole master list, and "＋ New opponent" (creates it
   and links this spelling at once).
2. **Master list (N)** — ★/☆ marquee toggle, name (links to Team Record
   filtered to that opponent), match count, CricHeroes link, known
   spellings, notes; inline edit; search; "＋ Add opponent" form.

### 5.1 Unlinked-queue search, sort & filters (added September 2026)

**The gap:** the queue's only shipped control was the outer page's own
"Master list" search box — the unlinked list itself had no search, no
sort (it was fixed most-played-first), and no way to narrow by tournament
or ground. At real scale (116 unlinked spellings when this was reported)
that's an unworkable wall of stacked cards to scroll through by hand —
reported directly, with a screenshot, as "ugly and unusable."

**Fix — a filter bar above the queue**
(`OpponentsClient.tsx`), four controls in one row (2-up on mobile, 4-up
from `md`):

- **Search** — plain substring match on the spelling, case-insensitive.
- **Sort** — `A–Z` (new default — the queue reads as a list to work
  through, not a leaderboard), `Most played`, `Most recent`. The API
  itself now also returns the queue pre-sorted A–Z rather than by count,
  so anyone hitting `GET /api/opponents` directly gets the same default;
  the client re-sorts on top so switching sort needs no round trip.
- **Tournament** / **Ground** — each a plain `<select>` populated from
  `unlinked_filters` (§ above), filtering to rows where at least one of
  that spelling's bookings was under the chosen tournament/ground.

A "Showing N of M" count and a "Clear filters" action (shown only once
something differs from the defaults) sit directly under the bar. All
filtering/sorting is client-side over the already-fetched queue — no new
round trip per keystroke or selection.

**Where the tournament/ground data comes from:** `GET /api/opponents`'s
existing bookings query (already fetched to build the queue) was widened
to also join `tournament:tournaments!bookings_tournament_id_fkey(id,
name, ground:grounds(id, name))` and `ground:grounds!bookings_ground_id_fkey(id,
name)`. Each queue row accumulates the *distinct* tournaments/grounds
across every booking carrying that spelling (a spelling can span more
than one tournament). A booking's ground resolves the same way
`captains-corner/page.tsx`'s `groundIdOf()` already does — the booking's
own `ground_id` (already backfilled from the tournament's at creation
time for any booking made after migration 066), falling back to the
tournament's own ground for an older row that predates that backfill.

**Row layout redesigned alongside the filter bar** — the pre-existing
row (name/count on one line, then a wall of full-width suggestion
buttons, a full-width "Link to…" select, and a full-width "＋ New
opponent" button, each stacked) is now: name + count/last-played on one
line, a chip row for tournament(s)/ground(s) when known, a compact
suggestion-button row (smaller, non-wrapping pills), then one shared
action row (select + button side by side). Smaller, denser controls
throughout — this was the other half of the "unusable" report, not just
the missing filters.

**Explicitly out of scope:** no server-side pagination (the queue is
still fetched in full on page load, same as before — filtering narrows
what's *shown*, not what's *fetched*) and no equivalent
search/sort/filter bar on the Master list, which already had its own
search box and is typically far smaller than the unlinked queue.

### Data state at launch

Applied 11 Sep 2026: `opponents` and `opponent_aliases` start **empty**,
`bookings.opponent_id` all NULL — nothing was auto-seeded. Deliberately:
seeding 93 distinct spellings as 93 opponents would just move the
duplicates into the master list. The queue on `/opponents` is the intended
path — most rows link in one tap via the suggestions, and Team Record is
fully usable meanwhile (unlinked opponents group by exact spelling and
show an "unlinked" hint).

---

## 6. Pitch Type — `tournaments.pitch_type` (migration 079, added September 2026; moved off `grounds` the same day)

A **Matted** / **Astro** / **Turf** attribute — `text CHECK (pitch_type IN
('Matted', 'Astro', 'Turf'))`, nullable — filterable, splittable, and
usable as a "then by" second-level breakdown, the same as every other
dimension on this page (§3.2).

### Corrected the same day — tournament-level, not ground-level

**Originally shipped as `grounds.pitch_type`** (migration
`078_grounds_pitch_type.sql`, same day) — the reasoning at the time was
that pitch type reads like a property of the physical ground. On second
thought that was the wrong anchor: **a ground's actual surface can change
over time** (resurfacing), so a static ground-level field would eventually
go stale, and correcting it later would silently repaint *every*
historical match ever played there, including ones played on the old
surface before the resurfacing — nothing in this schema would ever notice
or flag that. **A tournament, by contrast, runs on one surface for its
entire duration**, so it's the right place to snapshot "what pitch type
these matches were actually played on" — immune to whatever happens to the
ground afterward. Migration `079_move_pitch_type_to_tournaments.sql`
reverses the column onto `tournaments` and drops it from `grounds`
entirely, same day, before the ground-level version had seen any real use
beyond its own backfill.

The one case this doesn't fit — the "Practice games" umbrella tournament,
which deliberately rotates across many different grounds/surfaces (see
`features/tournament-planner.md` §7) — doesn't matter: practice matches
are excluded from Team Record by default anyway (§2), and pitch type isn't
meaningful for a tournament with no single surface regardless of which
table it lived on.

### Backfill — carried forward from the ground-level migration, not re-derived from scratch

- **Turf**: same name-based rule as before ("a tournament whose *name*
  contains 'Turf'"), just applied directly to the tournament instead of
  via ground indirection — "MSB Turf T30 Champions Trophy Season-6" and
  "Sara Inaugural Turf".
- **Matted**: the ground-level migration's own backfill only covered Turf
  by design (§6 originally said Matted/Astro "needs real-world knowledge
  ... that nothing in this schema can derive"), but in the short window
  the ground-level column existed, a wrangler had already manually
  classified **"Macushala Cricket Ground"** as `Matted` via
  `/wrangler/grounds` — real, human-entered data, not a guess. Rather than
  lose it in the move, migration 079 checked which tournaments actually
  played there (`Champions Trophy Ed-3 (T30 - White Ball)`, `Extreme
  Cricket Champions Tourney Ed-6 (White Ball - T30)`, `Extreme Cricket
  Summer Cup Season 1`) — confirmed via direct query that all three used
  that one ground exclusively, so there's no ambiguity moving the
  classification up a level — and set `Matted` on those three tournaments
  by id.
- **Every other tournament was left `NULL`** ("not set") — same "don't
  guess" posture the original migration took.

### Where it's set — `/admin/tournaments`

The Pitch Type select moved from `GroundsClient.tsx` (`/wrangler/grounds`)
to the tournament Add/Edit forms on `/admin/tournaments`
(`src/app/admin/tournaments/page.tsx`) — admin-only, matching who can
already write every other tournament master-data field (`architecture.md`
§3's role table; unlike grounds, there's no wrangler-level write access to
tournaments). Optional on create, independently editable at any time.
`POST`/`PATCH /api/tournaments` validate `pitch_type` server-side against
the three allowed values (or `null`/`''` to clear it back to "not set")
before it ever reaches the DB's own `CHECK` constraint — an invalid value
400s with a clear message rather than a raw 500, same guard shape the
grounds route used to carry. `/wrangler/grounds` no longer has any pitch
type UI at all — `GroundsClient.tsx` is back to just Maps/Hospital links.

### Where it's used — Team Record

`tournaments!bookings_tournament_id_fkey(id, name, is_practice,
total_league_games, pitch_type)` is now part of `getTeamMatches()`'s
single booking fetch (`src/lib/teamStats.ts`) — no new query; the `grounds`
join lost its `pitch_type` column but is otherwise unchanged.
`TeamMatch.pitchType: PitchType | null` carries it through unchanged —
`'pitch'` is still a full `SplitDimension` (`src/lib/teamStatsCore.ts`) and
a `TeamFilters.pitch` filter, wired into `applyFilters()`/`groupsFor()`
exactly like every other dimension; only where the value is *sourced* from
changed. **Unlike toss/innings, an unset pitch type is its own visible
group — `{ key: 'unset', label: 'Not set' }` — rather than being dropped.**
Most tournaments have no pitch type yet at the time this shipped, so
silently excluding them from the split would hide most of the data;
showing "Not set" as a real row is what makes the gap visible and
actionable (the same way an unresolved opponent spelling shows as
"unlinked" rather than disappearing, §5). The *filter*, by contrast, only
offers the three real values plus "All pitch types" — there's no "filter
to just the unclassified ones" option, matching how every other
fixed-enum filter (stage, toss, innings) is scoped.

Open to every viewer, same as every dimension except Captain (§3.6) — a
tournament's pitch surface isn't sensitive, so `visibleFilterKeys()`/
`visibleSplitDimensions()` don't gate it.

### More consumers — `/leaderboard` and `/players/[id]/stats` Pitch Type tabs (added September 2026)

`tournaments.pitch_type` also backs an All/Matted/Astro/Turf tab row on
`/leaderboard`'s Detailed → Bat and Bowl tabs, narrowing that page's own
`LeaderboardTable` — see `features/leaderboard.md` §6.2 for the full
design. Same "no 'Not set' option on the filter side" convention as this
section's own Pitch Type *filter* (as opposed to the *split*, which does
show an unclassified bucket) — the leaderboard's tabs are All/Matted/
Astro/Turf only, with no fourth "unclassified" tab. `src/lib/playerStats.ts`'s
`getScopedMatchIds()` resolves the filter independently of
`src/lib/teamStats.ts`'s own resolution (a separate `getPitchTournamentIds()`
helper, since Team Record and the leaderboard already read `tournaments`
through two unrelated query paths) — both ultimately read the same
`tournaments.pitch_type` column, so the two pages can never disagree on
which tournaments count as Matted/Astro/Turf, even though nothing is
shared beyond the column itself.

The same tabs were extended to `/players/[id]/stats`'s Innings History the
same month — see `features/player-stats-batting-position.md` §9. That
page already holds its match list in client state rather than re-fetching
server-side per filter, so it resolves `pitchType` once per match (via
`getPlayerMatchHistory()`'s own widened `tournaments` select) and filters
client-side, rather than calling `getPitchTournamentIds()` again — a
third, narrower way of reading the same column, not a third
implementation of the filter logic itself.

---

## 7. Navigation changes

- **Desktop `SiteNav`** — the flat "Stats" link became a **Stats ▾**
  dropdown (📊 Yours Statistically → `/leaderboard`, 🛡️ Team Record →
  `/team-stats`), rendered with the other dropdowns (after Captains'
  Corner ▾); highlighted for `activePage === 'leaderboard' || 'team-stats'`.
  "⚔️ Opponents" added as the last row of Captains' Corner ▾, Council ⚖
  and Wrangler ⚒ (`activePage === 'opponents'`).
- **Mobile `MobileTabBar`** — "Team Record" row after Leaderboard in the
  More sheet; "Opponents" row in each of the Captains' Corner / Council /
  Wrangler sections (new `SwordsIcon`); `team-stats` and `opponents`
  added to `isAdminOrGcHighlighted()` so the More tab lights up on both.

---

## 8. Security (vibe-security)

| Check | Status |
|---|---|
| `/team-stats` requires a signed-in, non-expelled session; read-only, no write path | ✅ |
| Every filter is multi-select; each value is validated server-side against the actual option list / enum before use — an unknown id or value is dropped from its list individually, an empty/fully-invalid list falls back to "no restriction" (§3.8) | ✅ |
| `/opponents` page gate is visibility only; `/api/opponents*` re-check captain/GC/wrangler/admin on every write | ✅ |
| All opponent writes Zod-validated (`.strict()`), rate-limited (`captainWrite`) | ✅ |
| `bookings.opponent_id` never client-supplied — stripped in PATCH, derived server-side from `opponent_name` in both booking routes | ✅ |
| `stage_type` validated to the enum in both booking routes (admin-only routes regardless) | ✅ |
| `opponents` public SELECT exposes only names/marquee/URL — already-public data; `opponent_aliases` service-role only | ✅ |
| Alias conflicts refuse (409) rather than silently re-pointing existing bookings | ✅ |
| Toss read from the analytics DB server-side only (`ANALYTICS_SUPABASE_KEY`), never from the client | ✅ |
| Client-safe module split (`teamStatsCore.ts`) — no server-only import reachable from a `'use client'` file; verified by `next build` | ✅ |
| Captain filter/split/then-by gated to captain/GC/admin server-side (`canUseCaptainDimension` in `page.tsx`) — a non-privileged `?by=captain`/`?then=captain`/`?captain=<id>` is ignored, not just hidden from the UI (§3.6) | ✅ |
| `tournaments.pitch_type` writes (`POST`/`PATCH /api/tournaments`, admin-only) validated server-side against the three allowed values (or cleared to `null`) before reaching the DB — an invalid value 400s rather than hitting the CHECK constraint (§6) | ✅ |

---

## 9. File Map

| File | Role |
|---|---|
| `supabase/migrations/076_bookings_stage_type.sql` | `bookings.stage_type` + one-off knockout backfill (§4) |
| `supabase/migrations/077_opponents_master.sql` | `opponents`, `opponent_aliases`, `bookings.opponent_id`, RLS (§5) |
| `supabase/migrations/078_grounds_pitch_type.sql` | Superseded the same day by migration 079 — added `grounds.pitch_type` + the Turf-only backfill; see §6's "Corrected the same day" note |
| `supabase/migrations/079_move_pitch_type_to_tournaments.sql` | Drops `grounds.pitch_type`, adds `tournaments.pitch_type`, re-derives the Turf backfill and carries forward the one real Matted classification (§6) |
| `src/lib/teamStatsCore.ts` | Pure types/filters/aggregators — client-safe (§2); `TeamFilters`' twelve fields are all arrays and `applyFilters()` ORs within a dimension (§3.8); `splitByNested()` composes two split dimensions (§3.2); `splitTournamentRowsByStatus()` partitions the Tournament split into Ongoing/Completed (§3.7); `splitOpponentRowsByMarquee()` partitions the Opponent split into alphabetical Marquee/Other tables (§3.3); `PitchFilter`/the `'pitch'` `SplitDimension` (§6) |
| `src/lib/teamStats.ts` | `getTeamMatches()` fetch (now also selects `tournaments.total_league_games` → `TeamMatch.tournamentTotalLeagueGames`, §3.7, and `tournaments.pitch_type` → `TeamMatch.pitchType`, §6; `TeamMatch.isPractice` also ORs in the booking's own `is_practice` — `features/practice-games.md`); re-exports the core (§2) |
| `src/lib/teamStats.test.ts` | Vitest coverage of the aggregators, including multi-select OR-within-a-dimension cases (§3.8) |
| `src/lib/teamStatsFilters.ts` + `.test.ts` | Pure URL ⇄ filter-state helpers — `TeamFilterState` (array-valued per dimension), `parseTeamFilterState()` (the one URL→state parser, replacing inline logic that used to live in `page.tsx`), `parseCsvParam()`, `buildTeamStatsHref`, `toTeamFilters`, chip labels (§3.8) — shared by the page and the panel (§3); `visibleFilterKeys()`/`visibleSplitDimensions()` gate the Captain dimension (§3.6); `pitch` filter key (§6) |
| `src/lib/opponents.ts` | `normaliseOpponentName()`, `resolveOpponentIdByName()`, `linkSpellingToOpponent()`, `AliasConflictError` (§5) |
| `src/lib/schemas.ts` | `opponentCreateSchema`, `opponentUpdateSchema`, `opponentLinkSchema` |
| `src/app/team-stats/page.tsx` | The Team Record page (§3); calls `parseTeamFilterState()` for all URL parsing (§3.8), computes `canUseCaptainDimension` which that parser re-validates `by`/`then`/`captain` against server-side (§3.6); renders two tables (Ongoing/Completed) instead of one when `state.by === 'tournament'` (§3.7) |
| `src/components/team/TeamFilterPanel.tsx` | `TeamFilterShell` — chip summary row, desktop aside / mobile bottom sheet, progressive "+ Add filter", staged "Show N matches" apply; `CheckboxList` — the generic multi-select control every filter dimension renders (§3.8); `SplitByRow` — the (still single-choice) Split by / Then by scrolling pill rows (§3.1, §3.2); both take a `canUseCaptainDimension` prop that decides whether Captain is offered at all (§3.6) |
| `src/components/stats/StatsSegmentedTabs.tsx` | "Yours Statistically \| Team Record" two-pill switcher under both stats heroes (§3) |
| `src/components/team/TeamSplitTable.tsx` | Expandable split table — every row independently toggleable and stays open until tapped closed again (§3.4); includes the second-level sub-rows and their "Not recorded" fallback (§3.2), and `hideMarqueeBadge`/`showTotal` for the Marquee highlight table (§3.3); `FormPills`, `MatchList` |
| `src/app/opponents/page.tsx` + `src/components/opponents/OpponentsClient.tsx` | Opponent master + reconciliation queue (§5); the unlinked queue's search/sort/tournament/ground filter bar and redesigned row layout (§5.1) |
| `src/app/api/opponents/route.ts` | GET (now also returns each queue row's tournaments/grounds + `unlinked_filters`, §5.1) / POST / PATCH |
| `src/app/api/opponents/link/route.ts` | POST — link a spelling |
| `src/app/api/grounds/route.ts` | No longer touches `pitch_type` — reverted to Maps/Hospital only once the field moved to tournaments (§6) |
| `src/components/wrangler/GroundsClient.tsx` | No longer has a Pitch Type select or column — reverted once the field moved to `/admin/tournaments` (§6) |
| `src/app/api/tournaments/route.ts` | GET returns `pitch_type` via `select('*')`; POST/PATCH validate it server-side, admin-only (§6) |
| `src/app/admin/tournaments/page.tsx` | Pitch Type select on the tournament Add/Edit forms (§6) |
| `src/app/api/bookings/route.ts`, `src/app/api/bookings/[id]/route.ts` | Accept `stage_type`; derive `opponent_id` server-side |
| `src/components/admin/StageTypeToggle.tsx` | League/Knockout toggle on both admin booking forms |
| `supabase/migrations/092_bookings_is_one_day.sql` → `093_move_one_day_to_tournaments.sql` | `tournaments.is_one_day` (first shipped on bookings, moved the same day) + backfill; checkbox on `/admin/tournaments`; Team Record `event` dimension (§4.1) |
| `src/app/admin/bookings/new/page.tsx`, `src/app/admin/bookings/[id]/page.tsx` | Render the toggle, send `stage_type` |
| `src/components/ui/SiteNav.tsx`, `src/components/ui/MobileTabBar.tsx` | Stats ▾ dropdown, Team Record + Opponents entries (§7) |
| `src/types/index.ts` | `StageType`, `Opponent`, `Booking.stage_type` / `opponent_id`, `Tournament.pitch_type`, `PitchType` (§6) |

---

## 10. Pending / ideas

| Item | Notes |
|---|---|
| Reconcile the 93 existing spellings | Manual, via the `/opponents` queue — nothing auto-seeded (§5). Once done, the "unlinked" hints on Team Record disappear. |
| Classify the remaining tournaments as Matted or Astro | Manual, via `/admin/tournaments` — only Turf was auto-derivable from tournament names, and Matted only for the one tournament trio that inherited a real wrangler-entered classification during the brief ground-level window (§6); everything else needs an admin who knows the physical surface each tournament actually played on. Until then those tournaments' matches show under Team Record's Pitch Type "Not set" bucket. |
| Pre-Hub matches (~170 in the analytics DB) | Out of scope by decision (§1). Including them needs bookings backfilled with format/ground/opponent first — `/admin/booking-backfill` is the existing tool for that. |
| Unlink / delete an alias | Not built — a mis-link is fixed by renaming/relinking. Add a DELETE on `/api/opponents/link` if it comes up. |
| Toss columns on `match_stats_cache` | Not needed today (§2); revisit only if the extra analytics-DB read shows up in latency. |
| Pivot matrix for low-cardinality pairs | Considered and not built (§3.2) — the nested "then by" split covers the same two-dimension questions in a table shape that already works at phone width. Revisit for pairs like captain × toss if the nested split proves awkward in real use. |
| Per-opponent detail page | The Opponent split + `?opponent=` filter cover H2H today; a dedicated `/opponents/[id]` page with the full match list, records vs them and top performers vs them would be the natural next step. |
| No way back from a tapped match (installed PWA) | ✅ Fixed 11 Sep 2026 — reported here first, fixed Hub-wide: `/matches/history/[bookingId]` (and every other drill-down) now renders the shared `BackButton`, which `router.back()`s to wherever the player came from — Team Record with the exact split and filters, since this page is URL-driven — and falls back to "‹ Past Matches" for a cold open. See `features/back-navigation.md` (backlog U-31). |

---

*Maintained by: Spartans CC BLR*

> **Update (October 2026):** the "start empty, reconcile via the queue" approach in §5's data-state note
> was superseded: every spelling is now an auto-created opponent (merge on `/opponents`). See
> `opponent-identity.md`.
