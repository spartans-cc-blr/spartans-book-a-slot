# Admin Matches — merged List / Calendar view

**Spartans Hub · `/admin` · Added: October 2026**

---

## 1. Overview

The admin "Matches - List View" (`/admin`) and "Fixtures - Calendar View"
(`/admin/schedule`) were two sidebar entries for two views of the same data.
They are now one page, **Matches** (`/admin`), with a **List / Calendar**
toggle (`?view=list|calendar`, default list). `/admin/schedule` just
redirects to `/admin?view=calendar`. The sidebar has a single "Matches" entry.

Weekdays are deliberately **not** shown in the calendar (a product decision):
it stays Sat/Sun only. Weekday games are visible in the List view.

### 1.1 Sidebar sub-menu (October 2026)

The admin sidebar's **Matches** entry is now a dropdown group
(`AdminSidebar.tsx`, hover flyout on desktop, tap-to-expand on mobile) with
four children that deep-link into the same `/admin` page: **Upcoming**
(`/admin?tab=upcoming`), **Needs action** (`?tab=needs`), **Past**
(`?tab=past`) and **Calendar** (`?view=calendar`). The list tabs are now
URL-driven: `DashboardBookingsTabs` reads `?tab=` via `useSearchParams()` and
its tab buttons `router.replace()` to it, so a sidebar link, a tab click and a
reload all agree. Children use a query-aware `isActive` check (`GroupChild.isActive`)
since they share one pathname; the group highlights for any of them. Because
`AdminSidebar` now calls `useSearchParams()`, both its call sites
(`admin/layout.tsx`, `gc-review/page.tsx`) wrap it in `<Suspense>`.

## 2. List view

Tabs: **Upcoming**, **Needs action**, **Past**.

- **Needs action** (`GET /api/admin/bookings/needs-action`, admin-only): past
  confirmed games from the last 14 days (`NEEDS_ACTION_DAYS`) that still have
  a scorecard, sync or fee step. The tab label shows the count. Fees are
  applied within a week, so older items are data problems, not to-dos: use
  Scorecard Backfill or the Past tab search.
- **Past tab search** (`?q=` on `/api/admin/bookings/past`): matches opponent,
  match ID, tournament name or captain across **all months** (the month
  stepper is ignored while searching; PostgREST-significant characters are
  stripped from the term). Rows of confirmed games with no CricHeroes URL show
  a small "no link" marker; fix it via Edit. No opponent column (declined).
- Every row shows a **Next** chip from `computeNextStep()`
  (`src/lib/matchNextStep.ts`), shared by the Past tab and Needs action so
  they cannot disagree: `Flagged` (stats discrepancy) → `Scorecard missing` /
  `Add match ID` → `Sync stats` → `Apply fee`. Practice games and matches with
  `fees_reconciled_externally` never show `Apply fee`. Fees stay a manual
  admin action (`post-match-scorecard.md` §6); the chip only links to the
  existing flow (`/admin/bookings/[id]?action=fees` for fees, the edit page's
  Post-Match panel otherwise).
- **Zero-fee matches (December 2026):** `computeNextStep()` also takes the
  effective fee (`effectiveMatchFee()`: `bookings.match_fee_override ??
  tournaments.match_fee`, the `/api/fees/apply` precedence). A fee of exactly
  0 means there is nothing to apply, so no `Apply fee` step. Keyed off the fee,
  not `stage_type`, because not every knockout is fee-free: set the booking's
  match fee override to 0 for one that is. A fee that isn't set at all (null)
  is still flagged, so a forgotten fee doesn't disappear.
- The separate "Apply Match Fee" button was replaced by the chip; "Edit" stays.

### 2.1 Upcoming vs past — same rule as /fixtures (October 2026)

A match counts as **completed** once its estimated end time has passed
(slot time + format duration, `isPastMatch()`) **or** its scorecard has
synced (`scorecard_uploads.status` `synced`/`fees_applied`), whichever comes
first. One helper, `isCompletedMatch()` in `src/lib/matchCompletion.ts`, is
used by every upcoming/past split: the admin Upcoming tab (`admin/page.tsx`
drops today's completed games), Past (`/api/admin/bookings/past` now
includes them, months and count too), Needs action, `/fixtures`,
`/matches/history` and Captains' Corner match planning. Before this, a game
played today stayed in admin Upcoming for the rest of the day and only
reached Past the next morning. `istToday()` gives the IST date so the admin
routes don't lag a day between 00:00 and 05:30 IST. The calendar view is
unchanged (it shows the slot as booked either way).

### 2.2 Read-only match details (December 2026)

Clicking a row in any of the three tabs (or pressing Enter on its date, which
is a button) opens `MatchDetailsDialog`, a read-only view of the match. Before
this, the only way to see full details was the Edit page. **Edit** and the
**Next** chip are links and keep working as before.

- **Shows:** match facts, CricHeroes link, reservation and organiser details,
  notes, rule overrides, then (confirmed games only) squad, scorecard status
  and result, and fees charged. A confirmed game shows a missing core fact as
  "Not set"; a hold lists only what it has.
- **Read-only:** it only sends GETs, to existing routes
  (`/api/bookings/[id]`, `/api/squad`, `/api/admin/matches/[id]/post-match`),
  on each open. No new route or write path. Its footer has Close and Edit.
- If the squad or post-match call fails, only that section says so.
- Links are rendered only for `http(s)` URLs (`safeHttpUrl()`), since an
  organiser can supply the CricHeroes link.
- Uses the shared `Dialog` with two opt-in props added for this: `size="lg"`
  and `manageFocus` (focus moves in, Tab stays inside, focus returns to the
  row). `manageFocus` is off by default because other dialogs open by
  themselves and must not take focus.
- The calendar view is unchanged: a booked slot still links to Edit.

## 3. Calendar view (admin mode)

`ScheduleGrid` takes `adminMode`. `/api/availability?admin=1` adds
`booking_id`, `block_reason` and full tournament/opponent/format details to
booked and reserved slots, **only when the session is admin** (the flag alone
grants nothing; the public `/schedule` payload is unchanged).

- **Open / T20-only slot** → small menu: Book game, Reserve slot (48h), Soft
  block. Each opens the existing form with `?date=&slot=&from=calendar`
  (reserve adds `&mode=reserved`). R1–R8 validation runs as usual; a full
  weekend shows a note that booking needs an R1 override.
- **Full weekend (December 2026):** with 3 confirmed games, an open slot shows
  grey "🔒 Weekend full · Override" instead of green "Open"; tapping it opens the
  same menu. Slot status itself is per day, which is why the slot used to look
  free. `/api/bookings/reserve` and plain soft blocks don't check R1, so both
  forms show an advisory `WeekendFullWarning`
  (`src/components/admin/WeekendFullWarning.tsx`, reads
  `/api/availability?from=<Saturday>&weeks=1`). It never blocks saving; a
  knockout hold is refused by the server under R1, and the warning says so.
- **Fixed December 2026:** the new-booking form's reset-on-mode-change effect
  also ran on first render and wiped the calendar's `?date=&slot=` prefill; it
  now runs only when the mode changes. The slot menu was also clipped by the
  grid's (and, on mobile, the day card's) overflow container.
- **"＋ One-day cup" (December 2026):** shown on a "Play in progress" slot only
  when `one_day_cup` is set (admin payload only), i.e. a one-day tournament
  already plays that day and `canTakeOneDayCupGame()` (`src/lib/validation.ts`)
  finds no R4–R7 error for its next game. Otherwise plain "Play in progress".
- Since this calendar menu already reaches both `/admin/bookings/new` and
  `/admin/soft-blocks/new`, the standalone "New Booking"/"Soft Blocks"
  shortcut rows were removed from `AdminSidebar.tsx`'s `NAV` array
  (October 2026) — a redundant second path to the same two forms. Both
  routes are unchanged and still reachable from the calendar; only the
  sidebar shortcut is gone.
- **Booked / reserved / soft-block slot** → links to
  `/admin/bookings/[id]?from=calendar` (Edit).
- `from=calendar` makes save / cancel / Back on those forms return to
  `/admin?view=calendar`. Prefill values are validated (date format, slot in
  `SLOT_TIMES`), never trusted.
- The public WhatsApp "book" CTA is hidden in admin mode.

## 4. Security

| Check | Status |
|---|---|
| `needs-action` route and `?admin=1` booking details re-check `isAdmin` server-side | ✅ |
| Prefill query params validated before use; no new write path | ✅ |
| Read-only: nothing here applies a fee or changes scorecard status | ✅ |

## 5. File map

| File | Role |
|---|---|
| `src/app/admin/page.tsx` | Merged page, toggle |
| `src/components/admin/DashboardBookingsTabs.tsx` | Tabs, Next chip, Needs action panel |
| `src/components/admin/MatchDetailsDialog.tsx` | Read-only match details (§2.2) |
| `src/lib/matchDetails.ts` (+ `.test.ts`) | What the details view lists, and its formatting |
| `src/lib/matchNextStep.ts` (+ `.test.ts`) | Next-step rule |
| `src/app/api/admin/bookings/needs-action/route.ts`, `.../past/route.ts` | Row data |
| `src/components/schedule/ScheduleGrid.tsx` | `adminMode`, `AdminSlot` |
| `src/app/api/availability/route.ts` | `?admin=1` details |
| `src/app/admin/bookings/new/page.tsx`, `soft-blocks/new/page.tsx`, `bookings/[id]/page.tsx` | Prefill and `from=calendar` return |
| `src/components/admin/AdminSidebar.tsx`, `src/app/admin/schedule/page.tsx` | Single entry, redirect |

## 5.1 NLP quick-command bar removed (October 2026)

The ⌘K "Quick command" bar on `/admin` (`NLPBookingBar.tsx`) and its route
`POST /api/admin/nlp-parse` were deleted. They called the Anthropic API,
so a drained credit balance made the bar fail outright, and they were a poor
fit anyway: one slot per command, `reserve` dropped the tournament and sent
no `reserved_until` (so NLP-made holds never expired). Booking, reserving and
soft-blocking go through the calendar menu and the existing forms. The
`ANTHROPIC_API_KEY` and `NLP_PARSE_MODEL` env vars are no longer used by the app and can be removed
from Vercel. A deterministic multi-slot "hold for tournament" flow is the
planned replacement.

## 6. Not built yet

State-based primary action in the match details view; tabbed split of the 1,500-line
booking edit page; weekdays in the calendar (declined).

---

*Maintained by: Spartans CC BLR*
