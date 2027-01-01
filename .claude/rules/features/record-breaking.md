# Record-Break Alerts — admin-only inbox, share to WhatsApp or ignore

**Spartans Hub · Added: October 2026**

---

## 1. Overview

When a freshly-synced scorecard breaks a club record (e.g. a 3rd-wicket T20 partnership in 2026),
the **admin** is pushed and the break lands in an inbox at `/admin/records`. For each one the admin
chooses **📲 Share on WhatsApp** (opens a pre-filled `wa.me` message to pick the club group; marks it
shared) or **Ignore**. Nothing is shown to players unless the admin shares it. This is deliberately
separate from season milestones / single-match highlights (`milestone-recognition.md`), which are a
club-wide modal.

## 2. What counts as a record (Phase 1)

| Key | Record | "Better" |
|---|---|---|
| `highest_total` | Highest team total | higher |
| `highest_chase` | Highest successful chase (won, batted second) | higher |
| `lowest_defended` | Lowest total defended (won, batted first) | lower |
| `highest_score` | Highest individual score | higher (a tie is not a break) |
| `best_bowling` | Best bowling figures (≥3 wickets; wickets, then fewer runs) | better |
| `most_dismissals` / `most_catches` / `most_stumpings` / `most_run_outs` | Individual fielding in one match (catches include keeper catches; floors: 2 dismissals, 2 catches, 1 stumping, 1 run-out) | higher |
| `partnership_w1`…`w10` | Highest partnership for that wicket (`computePartnerships()`) | higher |
| `breakthrough_w1`…`w10` | **Biggest stand broken in a win** (§3.3): the biggest opposition stand a Spartans bowler ended at that wicket, in a match we won; if they batted first, only when their run rate never rose after that wicket (`standCutTheRate()`). Holder is the bowler. Built from `opponent_fall_of_wickets` (`computeBreakthroughs()`; run-outs and the unbroken final stand excluded), so only matches synced since that existed count; the `/records` disclaimer covers it. Links to Detailed → Breakthroughs | higher |

Scopes: **`<format>` all-time** and **`<format>` in the match's calendar year**, T20 and T30 kept
separate (other formats and practice games are ignored). A record broken at the all-time scope is
announced once, at that scope only — the year version is dropped.

## 3. Rules that keep it from being noisy

- **Strict beat of every other match** in the scope. This also makes it date-safe: a match a later
  match has already overtaken is never announced, and a re-sync of the same match finds the same
  answer.
- **`MIN_PRIOR_ENTRIES = 5`** earlier entries in the scope, otherwise silent (best of two earlier
  3rd-wicket stands isn't news).
- **`MAX_BREAKS_PER_MATCH = 6`**, all-time first.
- **Idempotent:** `UNIQUE(booking_id, record_key, scope_key)` with `ON CONFLICT DO NOTHING`; only newly
  inserted rows trigger the push, so a re-sync never duplicates or re-notifies.
- **Alerts start 24 Oct 2026:** a match with `game_date` before that never produces an alert, even on a re-sync (`isBeforeRecordAlertStart()` / `RECORD_BREAK_ALERTS_START` in `src/lib/repullCutoff.ts`). Earlier matches still count as *history* that a new match must beat. (The sync-level 1 Oct re-pull cutoff, `post-match-scorecard.md` §18, also applies.)
- No stored "holder" table: history is recomputed from `match_stats_cache` at sync time, so there is
  nothing to seed or drift, and the numbers always agree with the Team Record / Partnerships pages.

## 3.1 The baseline is the "Current records" tab

Each card shows how long the record has stood (`age()` from its match date), and the "set in {year}, beat X" marker links to the beaten record's scorecard (`beat.bookingId`).

T20 and T30 are shown side by side in two columns from `lg` (iPad landscape / desktop, page scrolls); on mobile each is a collapsible section (T20 open, T30 closed). The season pills (All-time / each year) are single-select and apply to both columns; cards don't repeat the format or season, since the column heading and selected pill already say it.

`/admin/records` opens on the **Current records** tab by default. It lists every standing record (format T20/T30 × all-time or a
year × each record key) with value, holder, opponent/date, scorecard link and how many entries it was
picked from; scopes with fewer than `MIN_PRIOR_ENTRIES` show **not armed yet** (a new match can't
alert there until it has enough history). `computeRecordBook()` and `detectRecordBreaks()` both call
the same internal `buildBaseline()` (`src/lib/recordBreaks.ts`), so what the admin sees is exactly
what each new scorecard is validated against. Nothing is stored: the book is recomputed from
`match_stats_cache` on request (`GET /api/admin/record-book`, admin only). Practice games are excluded;
matches before 24 Oct 2026 are part of the baseline even though they never alert.

Any standing record set in the latest year (2026) also has a plain green WhatsApp glyph (no circle, same look as the `/schedule` page's WhatsApp links) beside its value on the Current records card, so records broken before the 24 Oct alert start can still be shared. It only opens a pre-filled `wa.me` message (`RecordBookEntry.message`); nothing is logged and no alert is created.

On the **All-time** scope each row also carries `setInYear` and `beat` (the best from matches played
*before* that year). The tab marks rows set in the latest year with "set in 2026, beat 71 (A & B,
2025)" (or "first entry"), and an **Only all-time records set in 2026** checkbox filters to them — the
answer to "what did we newly achieve this year that beats the previous all-time".

The WhatsApp message (alerts and the Current records share button) ends with links: the match that set the record, the match that held the previous one (when there is one), and the player-facing page for that kind of record filtered to the format and season (`recordPageUrl()`: partnerships / batting / bowling / fielding tabs of `/leaderboard`, or `/team-stats` for team totals).

**Ageing in the headline.** `reignHeadline()` (`recordBreaks.ts`) changes the first line to `🏆 New Spartans record — ends a 1 year 6 months reign!` when the beaten record stood 12+ months, or `— beats a record set in Dec 2025!` when it was set in an earlier calendar year but under 12 months. Otherwise (and for a first entry) the line is unchanged. The `Previous best:` line always appends when it was set, e.g. `(Mar 2025)`.

## 3.3 Stands broken in a win (changed November 2026)

First shipped as "Biggest stand broken — Nth wicket" with no conditions, which rewarded conceding: a bigger opposition stand made a bigger "record" even in a heavy loss (6 Nov 2026: The Real OG s added 213 for the 2nd wicket, broken by Anuj Jha at 249/2 in the 24th over, and we lost). Briefly reworded as neutral "Against us" records, then redefined as an achievement:

- **Only matches we won** (`result === 'won'`) with toss data (`battedFirst` known).
- **Opponent chasing** (we batted first): every stand a bowler broke counts.
- **Opponent batting first** (they set our target): the stand counts only if their cumulative run rate (runs per ball) never rose above its value at that wicket, checked at every later wicket and at the end of their innings (`standCutTheRate()` in `recordBreaks.ts`, unit-tested). The idea is that the wicket helped cut down the target we then chased. Ball-by-ball isn't available for most matches, so a rise and fall between two wickets isn't seen.
- Title "Biggest stand broken in a win — Nth wicket", holder is the bowler, normal 🏆 alert and message; listed with the other records.
- The six old-rule alerts (30 Oct–6 Nov 2026) all came from losses; they were set to **Ignored** by SQL.

## 3.2 Player-facing Record Book — `/records`

The page header carries a disclaimer: records reflect only the scorecards synced from CricHeroes so far, so they may change as older matches are caught up.

The same record book is open to every signed-in, non-expelled member at `/records` ("📖 Record Book" in the **Stats ▾** menu and the mobile More sheet). It renders the shared `RecordBookView` (`src/components/records/RecordBookView.tsx`, also used by the admin tab) with `admin={false}`: no WhatsApp share icon and none of the alert details (entry counts, "not armed yet"). It still shows pre-24 Oct records, age, and the "set in {year}, beat X" marker with its old-scorecard link; the 24 Oct date only controls alerts. Data comes from `getRecordBookCached()` (`cachedStats`, 5-minute TTL, dropped on every scorecard sync like the other stats pages). Every figure is already public in the leaderboard and Team Record, so no new data is exposed.

A banner above the book links to `/records/2026`, the 2026 year in review: a fixed snapshot, not read from this book. See `year-in-review.md`.

## 4. Flow

`syncMatchStatsForBooking()` → `detectAndLogRecordBreaks(bookingId)` (`src/lib/recordBreakDetect.ts`,
best-effort, never throws) → `getTeamMatchesUncached()` (uncached on purpose: the cached list may
pre-date the sync) + batting/bowling/FOW from `match_stats_cache` → pure `detectRecordBreaks()`
(`src/lib/recordBreaks.ts`) → insert into `record_breaks` → `notifyAdmins()` push to `/admin/records`.

## 5. Admin UI and API

`/admin/records` (sidebar: 📖 Records, under Master Data): tabs To review / Shared / Ignored, each card
shows record, scope, value, holder, what it beat, opponent/date, scorecard link, a message preview,
Share / Copy text / Ignore, and "Move back to review". Sharing opens `https://wa.me/?text=…`
(destination-free: the admin picks the group) and records the decision.

| Route | Method | Auth |
|---|---|---|
| `/api/admin/record-breaks` | GET | `isAdmin` |
| `/api/admin/record-book` | GET | `isAdmin` — full current-records baseline (§3.1) |
| `/api/admin/record-breaks/[id]` | PATCH `{status: pending\|shared\|ignored}` | `isAdmin`, `adminWrite` rate limit, Zod `recordBreakDecisionSchema` (`.strict()`) |

## 6. Database — `supabase/migrations/088_record_breaks.sql`

`record_breaks(id, booking_id FK, record_key, scope_key, title, scope_label, holder, display,
prev_holder, prev_display, game_date, opponent_name, message, status, decided_by, decided_at,
created_at)`. RLS enabled, no anon/authenticated policies (service role only). **Must be applied to
the live Hub project** — until it is, detection logs an error and does nothing, and the page shows
an error.

## 7. Security

Admin-only end to end (push via `notifyAdmins()`, routes re-check `isAdmin`); no player-facing
surface; no new client-reachable input beyond the three-value status enum; detection failure never
fails the scorecard sync.

## 8. File map

| File | Role |
|---|---|
| `src/lib/recordBreaks.ts` (+ `.test.ts`) | Pure candidates, scopes, detection, WhatsApp message text |
| `src/lib/recordBreakDetect.ts` | Server fetch (`loadRecordMatches`, shared), insert, admin push, `getRecordBook()` |
| `src/lib/matchStatsSync.ts` | Calls the detector after the fee reminder (skipped for pre-cutoff games) |
| `src/lib/teamStats.ts` | `getTeamMatchesUncached` now exported |
| `src/app/api/admin/record-breaks/**` | List + decision routes |
| `src/app/admin/records/page.tsx` | Review inbox (admin) |
| `src/app/records/page.tsx` (+ `loading.tsx`) | Player-facing Record Book (§3.2) |
| `src/components/records/RecordBookView.tsx` | Shared record-book UI (admin and player) |
| `src/components/admin/AdminSidebar.tsx` | 📖 Records entry (book of records) |

## 9. Not built (ideas)

Lead-change records (Orange/Purple Cap changing hands, season MVP lead), tournament/ground scopes,
"equalled" records, a public Record Book page, and a push to the previous holder.

---

*Maintained by: Spartans CC BLR*
