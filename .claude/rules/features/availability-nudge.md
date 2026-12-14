# Availability Nudge Notifications — Feature Summary

**Spartans Hub · Added: July 2026**

---

## 1. Overview

Personalised push reminders sent **Sunday 8:45pm through Wednesday 8:45pm IST**, nudging players to mark availability for `nextLockWeekend` — the Sat/Sun pair the upcoming Thursday 8am lock-availability cron will freeze. Each nudge is derived entirely from the individual player's own historical response pattern, never from how full or empty a slot looks, so it can't bias a player toward or away from any particular slot.

Also functions as a re-engagement channel: submitting any availability response already auto-reactivates an `inactive` player (existing behavior, see `player-availability.md`), so an inactive player receiving a nudge and responding is a genuine second front door back into the club, not just a stats feature.

**Design constraint driving every decision below:** no raw counts, no scarcity language ("filling fast," "only a few spots"), no comparison to other players' responses. Nudges are self-referential — a player's own history vs. their own current-week gap — and the explicit date is always named ("Sun 19 Jul, 7:15 AM") rather than "this weekend," to avoid confusion with a just-concluded match on Sunday evenings.

---

## 2. File Map

| File | Role |
|---|---|
| `src/app/api/cron/availability-nudge/route.ts` | Cron entry point — `CRON_SECRET` bearer auth, orchestrates the daily run, writes to `availability_nudge_log`, sends pushes |
| `src/lib/availabilityNudge.ts` | Core logic — `nextLockWeekend` date calc, historical frequency (`buildPlayerHistories`), priority-list theme selection (`pickNudgeCandidate`), the `rematch_ready` fallback selection (`pickRematchReadyCandidate`, see §3c), copy generation (`buildNudgeCopy`, `buildDeadlineCopy`, `buildLeaderCopy`, `buildRematchCopy`, `buildRematchReadyCopy`), weekly history lookups (`getThemesUsedThisWeek`, `getReferencedBookingIdsThisWeek`, batched as `getWeeklyNudgeHistoryForPlayers`) |
| `src/lib/nudgeLeaderboard.ts` | Ground/tournament leaderboard recognition (see §3a) — `attachGroundTournamentInfo()` resolves each booking's ground/tournament, `getBookingLeaders()` computes MVP/run-scorer/wicket-taker/dismissals leaders per unique ground/tournament this weekend via `getLeaderboard()` (`src/lib/playerStats.ts`) |
| `src/lib/nudgeRematch.ts` | Rematch recall + ready (see §3b/§3c) — `getRematchRecalls()` finds each player's own best past performance against this weekend's opponent(s) by reusing `computeTopPerformers()` (`matchTopPerformers.ts`) per past meeting, read from `match_stats_cache` + `squad` (Hub DB only, no analytics-DB round trip) |
| `src/lib/matchTopPerformers.ts` | `computeTopPerformers()` — the shared tie-inclusive top-scorer/top-wicket-taker logic this feature's rematch themes reuse; also backs the `ScorecardTables.tsx` gold highlight and scorecard verify/flag access (`features/post-match-scorecard.md` §15) |
| `src/app/page.tsx` | Read-only rendering of the same day's nudge as a dashboard card, below the 2×2 stat-tile row (`navigation.md` §3.1) |
| `supabase/migrations/029_availability_nudge_log.sql` | `availability_nudge_log` table — idempotency guard (`UNIQUE(player_id, nudge_date)`) and per-day audit trail |
| `supabase/migrations/030_availability_nudge_log_delivery_status.sql` | Adds `status` (`pending`/`sent`/`failed`) and `error_message` — per-player delivery outcome, not just attempt |
| `vercel.json` | Cron schedule entry: `"15 15 * * 0-3"` (15:15 UTC = 20:45 IST, Sun–Wed) |
| `src/lib/webpush.ts` | Shared push-send utility, reused as-is (no changes for this feature) |
| `src/lib/fetchAllPages.ts` | Pages a Hub-DB read past PostgREST's 1,000-row cap and throws on error — used by every roster-wide read in this feature (see the 14 Dec 2026 incident in §6) |

---

## 3. Theme Selection — Priority List (Fix 7)

> Sun/Mon/Tue no longer use a fixed day→theme mapping. The original design locked Sunday to `habitual`, Monday to `same_format_new_slot`, Tuesday to `tournament_eligibility` — confirmed via manual simulation against real player history, this went silent (no nudge at all) on any day where a player's gap didn't happen to match that specific day's condition. Two of four sample players went silent on 1–2 of the three weekday attempts. Replaced by a priority list tried fresh every day.

**Active players with ≥6 qualifying past responses** — `pickNudgeCandidate()` tries each theme below in order, skipping any theme already used on this player earlier in the current Sun–Wed cycle, and stops at the first one with a matching, unanswered `nextLockWeekend` booking:

| Priority | Theme | Condition |
|---|---|---|
| 1 | `habitual` | Booking matches their most-frequent historical `(day_of_week, slot_time)` pair |
| 2 | `same_format_new_slot` | Booking's format matches their most-frequent format *(see note below on naming)* |
| 3 | `tournament_eligibility` | Zero past responses logged for this booking's tournament |
| 4 | `gap_reminder` | Unconditional — matches any remaining gap booking |

`gap_reminder` is what guarantees a nudge every day an unresolved gap exists: it has no condition beyond "a gap exists," so the loop can only return nothing if every theme *including* `gap_reminder` has already been used on this player this week.

When a theme matches more than one gap booking (e.g. two bookings both satisfy `tournament_eligibility`), the pick prefers one not yet referenced by an earlier nudge this week — this spreads coverage across a player's gaps instead of repeatedly naming the same booking under different themes. It's a soft preference: falls back to a previously-referenced booking once every match has already been mentioned once.

**Inactive, or active with <6 responses** — unaffected by the priority list, on its own simpler track: first nudge of the week → `reactivation_1`; any subsequent day → `reactivation_2`. "First vs. subsequent" is derived from whether any theme has been used on this player this week yet, not from the day of week, so it works no matter which day their first nudge actually lands on.

**Wednesday** — unchanged from the above: `deadline` always overrides everything, unconditionally, and covers *every* remaining gap booking (not just one — see `buildDeadlineCopy()`), naming one date directly, both dates if two, or a deduplicated list if more. Carries forward the same booking referenced earlier in the week where possible, purely for the log row / push deep-link.

**Historical frequency** is derived from `availability` rows where `response IN ('Y', 'O', 'E')` — all three represent genuine willingness to play that specific slot/format/day; the weekend/day scope in O/E's definition constrains *how many* games get played, not whether the marked slot reflects a real preference. `L` (deliberate unavailability) and blank/no-response are excluded. Minimum sample size of 6 qualifying responses before a pattern counts as "their usual" — below that, the player is treated as no-history.

> **Naming note:** `same_format_new_slot` is functionally "same format, unfamiliar slot" — a separate, not-yet-built "discovery" theme (nudging a player to try a genuinely *different* format) is intentionally out of scope for this feature and should not reuse a conflicting theme name if/when it's added later (that theme should use `format_stretch`, which is deliberately left free).

---

## 3a. Ground/Tournament Leaderboard Recognition (`leaderboard_leader`)

For each `nextLockWeekend` booking, if any player is the leading **MVP, run-scorer, wicket-taker, or dismissals** leader at that booking's **ground** and/or **tournament** (all-time), and that player still has a gap on that booking, nudge them by name-dropping the achievement — e.g. *"You're the leading wicket-taker at Mario Turner — Sat 12 Jul, 7:15 AM is coming up. Mark your availability!"* If a player leads at both the ground and the tournament for the same booking, one nudge combines both clauses (*"...wicket-taker at Mario Turner and in the Trumphate League..."*) — leadership at a *different* booking's ground/tournament is never mixed in; the check and the copy are always scoped to one specific match.

**Checked before the reactivation/priority-list split**, not folded into `ACTIVE_THEME_PRIORITY` — it applies to active and inactive players alike (an inactive player can easily still be the club's all-time leading wicket-taker at a ground; this has nothing to do with recent response volume). Still respects the once-per-week cap and the soft unreferenced-booking preference like every other theme — see `pickNudgeCandidate()` in `src/lib/availabilityNudge.ts`. Wednesday's `deadline` override still wins unconditionally (checked first; this branch never runs on `dow === 3`).

**No minimum-sample threshold** — unlike every qualification bar elsewhere on the leaderboard (`minGamesThreshold`, `minDismissalsThreshold`), a player who's played just one game at a ground but leads it is still nudged. The only floor is "> 0" (excludes crowning a leader who's contributed nothing at that scope), a correctness guard rather than a sample-size bar. Ties are fully inclusive — `bestByAll()` — so three players tied for most wickets at a ground all get nudged, with no cap.

**Deliberate exception to the no-comparison rule:** every other theme in this feature is self-referential (a player's own history vs. their own gap), explicitly avoiding any comparison to other players. This theme is the one intentional departure — an achievement callout, same spirit as the separate Milestone Recognition feature, not the others'-response-count scarcity pattern the no-comparison rule was written to prevent.

**Practice-tournament exclusion:** the *tournament* scope skips a booking whose tournament is the practice-games umbrella (`tournaments.is_practice`), additively OR'd with the booking's own `is_practice` override since September 2026 (`features/practice-games.md`) — same "real stats only" posture every other ranking surface in this app applies. The *ground* scope is unaffected (grounds aren't practice-specific).

**Data flow:** `attachGroundTournamentInfo()` resolves each booking's `ground_id` (`booking.ground_id ?? tournament.ground_id` — the same pattern `getPlayerBookingContextStats()` in `playerStats.ts` uses, no legacy venue-text fallback) and `ground_name`/`tournament_is_practice`. `getBookingLeaders()` then computes leaders once per *unique* ground/tournament across the weekend's bookings (not once per player, not once per booking) via `getLeaderboard({ groundId })` / `getLeaderboard({ tournamentId })`, and maps the result back onto each booking. Cost scales with distinct grounds/tournaments in play that weekend (typically 1–3, given the R1 weekend cap), never with roster size.

---

## 3b. Rematch Recall (`rematch_recall`)

For each `nextLockWeekend` booking with a resolved opponent (`bookings.opponent_id`, the opponent master — see `features/team-stats.md` §5), finds every player's own best past performance against that same opponent, from any prior confirmed, synced meeting — e.g. *"Royal Connect Logistics are back on the calendar — and you've got history with them! You scored 51 off 42 balls last time we met at Macushala, 6 Jun! Sat 7 Nov, 7:15 AM is coming up. Mark your availability!"* If a player has both a qualifying batting and bowling highlight against the same opponent (possibly from two different past meetings), both are named in one sentence; the where/when shown is the batting meeting's (named first). The push body carries no URL (see §4a).

**Checked at the same tier as `leaderboard_leader`** (§3a) — immediately after it, before the reactivation/priority-list split — for the identical reason: this is an achievement callout independent of recent response volume, not a habit-based hook. Respects the same once-per-week cap and soft unreferenced-booking preference. A player who qualifies for both `leaderboard_leader` and `rematch_recall` on the same day gets whichever check runs first (`leaderboard_leader`); they can still get the other theme on a later day this week, since each theme's own `usedThemesThisWeek` entry is independent.

**Qualification — reuses the app's own "top performer of this match" logic, not a flat runs/wickets threshold (changed September 2026).** This originally reused the club's "worth bragging about" bands (a half-century or a three-wicket haul — the same bar `features/milestone-recognition.md`'s `match_performance_achievements` uses for a single-match highlight). It now instead calls `computeTopPerformers()` (`src/lib/matchTopPerformers.ts`) — the exact same tie-inclusive top-scorer/top-wicket-taker logic already used for the gold highlight on `ScorecardTables.tsx` and for granting scorecard verify/flag access (`features/post-match-scorecard.md` §15) — against each past meeting's own batting/bowling rows and squad. A rematch-recall nudge therefore only ever names a performance that genuinely stood out *in that match* (a low-scoring game can credit a "top scorer" well under 50 runs; a high-scoring one won't credit a good-but-not-best innings). A player's *best* such performance against this opponent — batting and bowling tracked independently (ties on wickets broken by fewer runs conceded) — is kept across every past meeting where they were that match's own top performer, not just the most recent one.

**Known trade-off inherited from `computeTopPerformers()`:** it only resolves a performer to a Hub `player_id` by cross-checking that match's own `squad` rows (see `matchTopPerformers.ts`'s "Known gap" note) — a past meeting with no squad rows at all (never staffed through Captains' Corner, or never backfilled) produces no rematch-recall candidates for that match, even if the scorecard name is already reconciled. Accepted here for the same reason it's accepted everywhere else this logic is used — consistency, not a new gap.

**Deliberate exception to the no-comparison rule**, same posture as `leaderboard_leader` — this names a specific past achievement against a specific opponent, not an others'-response-count comparison.

**Practice-tournament exclusion:** a booking whose `tournament_is_practice` is set (booking-or-tournament combined signal, same as §3a) is excluded from both sides — it's never used to source a qualifying past performance, and it's never offered as an upcoming booking this theme can fire on.

**Data flow — Hub DB only, no analytics-DB round trip.** Unlike `leaderboard_leader` (which reads the leaderboard aggregation, backed by the analytics DB), `getRematchRecalls()` reads `match_stats_cache` directly — already synced into the Hub DB by `syncMatchStatsForBooking()`, and already mirroring the exact `batting`/`bowling` column shapes (`runs`, `balls`, `not_out`, `batted`, `wickets`, `did_bowl`, `player_id`) this needs — plus a batched `squad` fetch per past meeting, needed by `computeTopPerformers()`'s own resolution. One opponent is resolved once per cron run (via `bookings.opponent_id`, scanning every past confirmed/synced meeting against it), not once per player or per booking — cost scales with distinct opponents this weekend, never with roster size.

**No fuzzy opponent matching.** A past meeting only counts if its own booking already carries the same `opponents.id` the upcoming booking resolved to — no normalised-spelling fallback the way Team Record's `opponentKey()` has for a still-unlinked raw spelling (`features/team-stats.md` §5). In practice this is a non-issue going forward: every new/edited booking now auto-creates and links an opponent (`features/opponent-identity.md`), so a genuinely unlinked historical meeting is the only case this could miss, and it only means a slightly thinner highlight pool, never a wrong one.

---

## 3c. Rematch Ready (`rematch_ready`) — the counterpart for a player who already answered

`rematch_recall` (§3b) only ever fires on a *gap* booking — a player who hasn't yet marked availability. A rematch-recall performer who has **already** marked themselves `Y`/`O`/`E` for that same booking gets a different, standalone theme instead: a hype "get ready to repeat it" ping, with no "mark your availability" ask at all (they already have one) — e.g. *"You're already in for Sat 7 Nov, 7:15 AM against Royal Connect Logistics — last time we met at Macushala, 6 Jun you scored 51 off 42 balls. Get out there and do it again!"*

**Never fires for the same booking as `rematch_recall`** — the two read from disjoint sets (unanswered vs. answered `Y`/`O`/`E`; a `L` response is neither and gets nothing from this feature). A booking is always exactly one of: still a gap (candidate for `rematch_recall` or any other gap theme), or already answered positively (candidate for `rematch_ready` only), or answered `L` (candidate for nothing).

**Checked only after every gap-driven theme has come up empty for the day** — `pickRematchReadyCandidate()` is a separate function from `pickNudgeCandidate()`, called by both the cron route and `getNudgeForPlayer()` only once the gap-based pick returns `null` (no gap bookings left, or every applicable gap theme this week is already used). This preserves the one-notification-per-day rule: a player with an unanswered booking elsewhere this weekend gets reminded about that first, never both pushes the same day. Respects the same once-per-week-per-theme cap and soft unreferenced-booking preference as every other theme, via the identical `availability_nudge_log`-backed `usedThemesThisWeek`/`referencedBookingIds` lookups.

**Shares `rematch_recall`'s selection data wholesale** — `getRematchRecalls()` is called once over the *whole* `nextLockWeekend` booking list (not just the gaps), so the same lookup map answers both "who should be asked to mark availability" and "who should be hyped up for a match they're already in."

---

## 4. Scope Guards

- Only `bookings.status = 'confirmed'` and `availability_locked = false` are considered
- Only `players.status IN ('active', 'inactive')` — `expelled` players are excluded
- A player is skipped entirely for every *availability-asking* theme (`habitual`, `same_format_new_slot`, `tournament_eligibility`, `gap_reminder`, `leaderboard_leader`, `reactivation_1`/`2`, `deadline`, and `rematch_recall`) once they already have **any** response (`Y`/`O`/`E`/`L`) against that booking — `L` counts as a complete answer, not a gap. The one deliberate exception is `rematch_ready` (§3c), which exists specifically *because* the player already answered `Y`/`O`/`E` — a `L` response still gets nothing from either rematch theme
- Max one notification per player per day, enforced by `UNIQUE(player_id, nudge_date)` on `availability_nudge_log` — the log row is inserted *before* the push is sent (status `'pending'`, claiming the daily slot), so a retried cron invocation skips re-attempting rather than double-notifying. The row is then updated to `status = 'sent'` or `'failed'` (with `error_message`) once the push actually resolves — a `'failed'` row still counts against the daily cap (no same-day retry), but is now visible in the table instead of masquerading as a success.
- The route distinguishes *why* a log insert failed: a `23505` (unique-violation) error is the expected, benign idempotency hit — that player was already nudged today — and is counted as `already_nudged` in the response. Anything else is counted as `skipped` and triggers a GC push alert (`⚠️ Availability Nudge — Skipped`), since a genuine log-write failure (e.g. a schema drift between the code and the live DB — see the July 2026 incident in Section 6) otherwise leaves `sent`/`failed` both at 0, which reads identically to "nobody needed nudging today."
- Outside the Sun–Wed window (i.e. `getDay() > 3`), the route is a no-op, not an error

---

## 4a. Spam-signal reductions (added November 2026)

Chrome on Android flagged a Wednesday `deadline` push as "Possible spam" (4 Nov 2026, 168 players sent at 20:56 IST, after four consecutive nights of ~170 pushes, ~136 of them reactivation reminders to inactive players). Chrome's on-device filter weighs message wording and how often a site's notifications are dismissed unopened. Two changes:

- **No URLs in push bodies.** `buildRematchCopy()` / `buildRematchReadyCopy()` no longer append the old scorecard link; the copy still names the opponent, performance, ground and date. Tapping the push already opens the Hub.
- **Players marked away are skipped.** The cron reads each player's newest `player_absences` reason (`getLatestAbsenceReasons()`, `src/lib/leftClub.ts`, one batched query, fails open) and drops anyone marked **Left the club** (any status) and any **inactive** player with a reason set (injured, family/personal, work/abroad, unknown/no reply). An active player with a stale reason is still nudged. Clearing the reason on `/players` (or the player becoming active by marking availability) brings them back. At the time of the change this excluded 72 players. The Home dashboard banner (`getNudgeForPlayer()`) is unchanged.

## 5. Security

- Cron auth via `CRON_SECRET` bearer token, identical pattern to `/api/cron/lock-availability`
- `createServiceClient()` (service-role key) only — no client-callable variant of this logic exists
- `nextLockWeekend`, player list, and booking list are derived entirely server-side; no client-supplied date range, player ID, or booking ID is ever accepted
- RLS enabled on `availability_nudge_log` with no anon/authenticated policies — service-role only, consistent with the rest of the platform
- Push payloads never include another player's name, response, or count

---

## 6. Known Limitations / Verified Behavior

> ⏳ **Pending confirmation** — this section will be filled in after observing a full live Sun–Wed cycle. Update once confirmed:
> - [ ] Dates render correctly across the cycle (no off-by-one on `nextLockWeekend` calc)
> - [ ] Wednesday deadline nudge correctly carries forward the earlier-week booking reference, and correctly lists every remaining gap when there's more than one
> - [ ] `availability_nudge_log` dedupe holds under a manual re-trigger
> - [ ] Failure-alerting fix has actually fired a test alert successfully, not just been merged
> - [x] `030_availability_nudge_log_delivery_status.sql` migration is applied and rows correctly show `status = 'sent'` vs `'failed'` — see the July 2026 incident below; confirmed applied 8 Jul 2026
> - [ ] Priority-list selection (Fix 7) actually closes the silent-day gap observed in manual simulation — confirm via a live cycle that active players with a real gap get nudged every day, not just on days matching their "expected" theme
> - [ ] `leaderboard_leader` (§3a) fires correctly on a live weekend with a real ground/tournament leader who has a gap, and the combined ground+tournament copy reads naturally rather than run-on
> - [ ] `rematch_recall` (§3b) fires correctly on a live weekend against a real rematch opponent, and the combined batting+bowling copy reads naturally rather than run-on
> - [ ] The performer-logic switch in `getRematchRecalls()` (September 2026 — now calls `computeTopPerformers()` per past meeting instead of a flat 50-run/3-wicket threshold) still produces sensible candidates against real historical squad-staffed matches, and correctly produces none for a past meeting with no `squad` rows
> - [ ] `rematch_ready` (§3c) fires correctly for a player who's already marked `Y`/`O`/`E` on a rematch-recall booking, never fires alongside `rematch_recall` for the same player/booking, and the copy reads as encouragement rather than another availability ask

**Product decision recorded:** an `inactive` player always gets generic reactivation copy regardless of history depth (Fix 3, Option A) — see the comment above `noHistory` in `pickNudgeCandidate()`. Deliberate, not an oversight.

**Incident — 8 Jul 2026, migration 030 not applied to production:** the Sun 8pm cron ran successfully (HTTP 200, no thrown error, ~6s) but sent zero nudges. Root cause: migration `029_availability_nudge_log.sql` had been applied to the live Supabase project but `030_availability_nudge_log_delivery_status.sql` had not, so the live table was still missing `status`/`error_message`. Every candidate's `.insert({ ..., status: 'pending' })` failed with an unrecognized-column error, which the route (pre-fix) treated identically to "already nudged today" — no push was attempted, no row was written, and the response body (`sent: 0, failed: 0`) was indistinguishable from a legitimately quiet day. Caught only by manually inspecting the Vercel function trace and cross-checking `availability_nudge_log` row counts against `list_migrations`.
Fixed by: (1) applying migration 030 to the live project, and (2) the route now separates `already_nudged` (benign `23505` unique-violation — the real idempotency case) from `skipped` (any other insert failure), and fires a GC push alert whenever `skipped > 0`, since nobody actively reads a cron's JSON response body. Take-away: **a merged migration file is not the same as an applied migration** — this project's Supabase migrations are applied manually (see `list_migrations` vs. the files in `supabase/migrations/`), so a merged PR touching schema needs a manual apply step confirmed separately, not assumed from the merge itself.

**Incident — confirmed 2026-07-16, Vercel cron intermittently not firing:**
while investigating the same-day `lock-availability` and
`backfill-scorecards` failures (see `pending-backlog.md` S-8), the same
class of problem was found here too, just partial rather than total —
`availability_nudge_log` shows real `sent` activity on 8, 12, 13, and 15
Jul (149–160 players nudged each of those days), but **14 Jul (a Tuesday,
inside the Sun–Wed window) has zero log rows at all** — not a single
`sent`, `failed`, or `already_nudged` entry, meaning Vercel simply never
invoked the route that day. This is a distinct failure from the
already-tracked "silent day" gap above (Fix 7, still pending live
confirmation) — that one is about the *theme-selection logic* skipping a
specific player on a specific day; this one is the *entire cron*
skipping every player on a specific day. Fixed the same way as the other
crons: a GitHub Actions workflow
(`.github/workflows/cron-availability-nudge.yml`) now calls this route on
the same `15 15 * * 0-3` schedule as a reliable second trigger, safe to run
alongside the existing `vercel.json` entry since the route's own
`UNIQUE(player_id, nudge_date)` guard on `availability_nudge_log` means a
same-day double-fire just lands as `already_nudged` on the second pass.

**Incident — 14 Dec 2026, player histories silently truncated at 1,000 rows:** `buildPlayerHistories()` read every roster player's Y/O/E responses (joined to confirmed bookings) in one unpaginated, unordered request. PostgREST caps a response at 1,000 rows and prod had 1,526, so about a third of every history was dropped at random. Visible symptom: Dharmarajan Sundaram, who marked Y for and played the 25 Oct MSG 4.0 game, got a `tournament_eligibility` push on 14 Dec ("You haven't featured in MSG 4.0 yet"). It also pushes real regulars below `MIN_HISTORY_SAMPLE` into `reactivation_1/2` copy. The query also ignored `error`, so a failure read as "no history".
Fixed with `fetchAllPages()` (`src/lib/fetchAllPages.ts`): pages with `.range()` and a deterministic `.order('id')` until a short page, and throws on error (the cron route already catches throws and alerts GC). Applied to `buildPlayerHistories()`, `getPriorNudgesThisWeek()` and `getWeeklyNudgeHistoryForPlayers()` (a week's log is ~540 rows by Wednesday and grows with the roster), the cron's `existingResponses` read (a failed read there would otherwise look like "nobody answered" and nudge everyone), and the squad read in `getRematchRecalls()` (200 bookings × 12 rows can exceed the cap). Unit tests in `src/lib/fetchAllPages.test.ts`. No data was changed and no backfill is needed; the next cron run reads full histories. A Supabase project-wide `max-rows` cap affects every roster-wide Hub read, so any new one should use `fetchAllPages()`.

**Resolved as of this writing** (formerly listed here as pending):
- Failure alerting on cron error via the shared `notifyGCs()` helper (now in `src/lib/webpush.ts`, used by both this cron and `lock-availability`)
- Theme rename `format_stretch` → `same_format_new_slot`, freeing `format_stretch` for the future discovery theme
- Batched prior-nudge and weekly-history lookups — one round-trip per roster-wide query instead of one per player
- Per-player delivery outcome tracked via `status`/`error_message` on `availability_nudge_log`, updated after the push actually resolves
- Wednesday's deadline nudge covers every remaining gap booking, not just one (Fix 6)
- Fixed day→theme mapping replaced with the priority list described in Section 3 (Fix 7) — closes the "silent day" gap where a player's real gap didn't match that day's single expected condition
- `skipped` vs `already_nudged` distinction in the log-insert failure path, with a GC alert on genuine skips — see incident above

---

## 7. Explicitly Out of Scope

- The Thursday lock cron itself, the `Y/O/E/L` response model, and the captain-proxy flow are unchanged
- No public/captain-facing display of nudge open/click-through rates
- No captain-affinity-aware nudging (accounting for a player's loyalty to a specific match captain when suggesting an unfamiliar slot) — discussed as a future direction, not implemented
- The "discovery" themes (try a different format / try a genuinely novel slot) are not implemented — only the gap-closing Sun–Wed cadence above exists today
