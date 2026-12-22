
CricHeroes scorecard extraction and database strategy
Last message Jun 14
Improving captain selection in tournament pages
Last message Jun 12
Streamlining captain-led squad selection process
Last message Jun 9
Documenting gaps between conversation intent and GitHub implementation
Last message Jun 5
Optimising project memory for Claude
Last message Jun 5
Cricket club weekend scheduling system
Last message Jun 5
API rate limiting implementation with Upstash Redis
Last message Jun 1
Creating a system architecture map from markdown files
Last message Jun 1
Matrix view for organiser schedule
Last message May 31
Updating site color scheme and theme configuration
Last message May 29
Spartans Hub tiered tournament scheduling proposal
Last message May 27
Site navigation revamp for role-based access
Last message May 23
Updating player availability and building captains' corner
Last message May 23
Remote GitHub repository access for context sharing
Last message May 22
Verifying U7, U25, and U26 from pending backlog
Last message May 22
Prioritized to-do list with security and dependencies
Last message May 21
Fixing U2, U5, and U6 from backlog
Last message May 20
Tournament planner view for captains
Last message May 13
Player login redirect to profile dashboard
Last message May 11
Availability update restrictions and overrides
Last message May 7
💬 Will it be possible to have a…
Last message Apr 25
Instructions
when the file changes are minimal, please provide only the changes in the responses along with the full file path. Do not send entire file to be replaced. Always reference the security guidelines in the uploaded SKILL.md file when reviewing or suggesting code. Specifically, audit my Supabase RLS policies and Next.js middleware according to the 'vibe-security' patterns before providing any fixes. Wherever player name is coming into picture provide hyperlink to their respective CricHeroes profile if set in their profile.

Files
18% of project capacity used
Search mode

spartans-cc-blr/spartans-book-a-slot
main

GITHUB



pending_backlog.md
639 lines

md



system_map.md
519 lines

md



push_notifications.md
232 lines

md



player_availability.md
374 lines

md



site_navigation.md
303 lines

md



gc_players.md
388 lines

md



post_match_scorecard_plan.md
849 lines

md



limitations.md
45 lines

md



session_context.md
16 lines

md



security.md
248 lines

md



player_profile.md
223 lines

md



captains_corner.md
224 lines

md



squad_selection_announcement.md
246 lines

md



match_card.md
238 lines

md



ui-theme.md
243 lines

md



Tournament Planner
8 lines

text



family_emergency_access.md
529 lines

md



admin_console.md
309 lines

md



SKILL.md
123 lines

md


squad_selection_announcement.md


# Squad Selection & Announcement — Feature Summary
 
**Spartans Hub · Sprint 2 · Last updated: July 2026**
 
---
 
## 1. Overview
 
The squad selection and announcement feature covers the full lifecycle from a captain building a squad to players seeing it on their fixture card. It is gated behind a GC (Governing Council) approval step before any squad can be publicly announced.
 
The flow is: **Captain selects → submits for GC review → GC approves → Captain announces → Players see squad on fixtures card**.
 
---
 
## 2. Status State Machine
 
Each squad is tied to a `booking_id` and every player row in the `squad` table carries a `status` column.
 
```
draft → pending_approval → approved → announced
                ↓
             draft  (returned by GC)
 
announced → draft  (captain edits post-announcement)
draft     → pending_approval  (resubmit)
approved  → announced  (re-announce)
```
 
The DB column uses `pending_approval`; the UI maps this to `pending` for display. The status badge in `SlotCard` shows: **Draft / Pending GC / GC Approved / Announced**.
 
---
 
## 3. Database Schema
 
### `squad` table (current, post-migrations)
 
| Column | Type | Notes |
|---|---|---|
| `id` | uuid PK | Auto-generated |
| `booking_id` | uuid FK → bookings | Which match |
| `player_id` | uuid FK → players | Selected player |
| `status` | text | `draft | pending_approval | approved | announced` |
| `is_captain` | boolean | Match captain — one per booking |
| `is_vc` | boolean | Vice captain — one per booking |
| `is_wk` | boolean | Wicket keeper — multiple allowed |
| `created_at` | timestamptz | Auto |
 
**Unique constraint:** `UNIQUE(player_id, booking_id)` — one squad row per player per match.
 
**Key architectural decision:** The `POST /api/squad` route deletes **all** existing rows for a `booking_id` (regardless of status) before re-inserting. This sidesteps unique constraint violations when a captain edits a squad that was already announced.
 
### Role columns — important separation
 
- `players.is_captain` = permanent club captain flag (controls Captains' Corner access)
- `squad.is_captain` = match-specific captain designation (goes into the announcement)
These are distinct. A player with `players.is_captain = false` can be designated match captain via `squad.is_captain = true`.
 
---
 
## 4. API Routes
 
### `POST /api/squad` — save draft
 
- Auth: captain or admin
- Body: `{ booking_id, player_ids: string[], roles: { captain, vc, wk: string[] } }`
- Deletes **all** existing rows for the booking regardless of status, then re-inserts with role flags
- Hard cap of 12 enforced server-side
- Validates that captain/vc/wk player IDs are all within `player_ids`
- **Time gate (first draft only, weekend bookings only):** creating a squad where none exists yet,
  for a booking whose `game_date` falls on a Saturday or Sunday (`isWeekend()`, shared from
  `src/lib/validation.ts`), is blocked Mon–Wed and before Thu 8am IST, and — as of 28 Jul 2026 —
  also requires the booking's own `game_date` to be in the weekend the Thu 8am–Sun window is
  currently governing (`getActiveLockWeekend()`). **A weekday (Mon–Fri) booking is never subject to
  this gate at all** (fixed September 2026 — see the incident note below) — a captain can draft its
  squad any day, since the Thursday lock-availability cron and its Sat/Sun-scoped window have
  nothing to do with a weekday fixture (weekday games are already fully isolated from every other
  weekend-scoped constraint in the app — see `features/player-availability.md` §4). Editing an
  already-existing draft is always allowed regardless of window, for any day of week.

  > **Incident (September 2026)** — the time gate checked only the calendar day/time when the
  > request arrived, never the target booking's own `game_date`, until the `isBlockedWindow` check.
  > A captain reported being unable to start a squad for a plain weekday fixture on a Monday, even
  > though the gate's entire purpose (per the comment above it) is to keep a squad from freezing a
  > *weekend* booking's availability more than a week early — a concern that doesn't exist for a
  > weekday game, which was never part of the Thu 8am–Sun lock window to begin with. Fixed by
  > fetching the booking's `game_date` first and skipping the whole gate (`isBlockedWindow` check
  > and `getActiveLockWeekend()` check both) whenever `!isWeekend(game_date)`.
- **Knockout exception (added September 2026):** a booking with `bookings.stage_type = 'knockout'`
  (`features/team-stats.md` §4) skips the time gate above entirely — both the Mon–Wed/pre-Thu-8am
  block and the `getActiveLockWeekend()` check — once at least **12 players have marked `Y`, `O`
  or `E`** (combined) for that booking (`KNOCKOUT_EARLY_SELECTION_MIN_AVAILABLE` in
  `src/app/api/squad/route.ts`), so captains can
  draft and submit for GC review as soon as enough players have committed, instead of waiting for
  Thursday.

  **Why knockouts get this (product decision):** knockout games are a crucial stage of a
  tournament. Getting the squad selected, GC-approved and announced early gives the selected
  players time to start preparing mentally for that match, rather than finding out only a day or
  two before.

  **Why league (and unclassified) games don't (product decision):** drafting a squad locks that
  booking's player availability (the lock-on-draft-save trigger below). If captains could draft
  league squads early, they could lock players in ahead of the regular Thursday 08:00 IST
  availability lock window, before the rest of the club has had its normal chance to respond. The
  Thursday gate exists to keep everyone on that shared schedule. A knockout is the one deliberate
  exception, and even then only once 12 players have said they're available, so an early lock
  never freezes an underfilled pool.

  `Y`, `O` and `E` all count toward the 12; `L` and blank don't. (Changed September 2026: the
  first cut counted `Y` only, mirroring the Y-only "Slot underfilled" nudge in §5. Product
  decision reversed that for this gate — any player who has said they're available for the
  knockout counts, whatever the O/E cross-slot caveats.) The count is re-derived server-side
  from `availability` on every first-draft save, never taken from the client. Below 12, the
  normal gate still applies, and its 403 message names the knockout path and the current
  Y/O/E count. League/unclassified bookings are unchanged.
  `POST /api/squad/submit` has never had a time gate of its own, so no change was needed there —
  once the draft exists, submission for GC review works immediately. Saving the early draft also
  sets `availability_locked` (the lock-on-draft-save trigger below), same as any other draft.
  Note Captains' Corner only lists the next two rolling weekends (§5), so a knockout further out
  than that isn't visible to draft yet regardless of Y-count. Covered by tests in
  `src/app/api/squad/__tests__/route.test.ts`.
- **Lock on draft save:** sets `bookings.availability_locked = true` the moment a *non-empty*
  draft is saved — this is a third freeze trigger alongside the Thursday cron and GC submission.
  See `features/player-availability.md` §10/§10.1 for the full freeze design and a 28 Jul 2026
  incident write-up (this trigger was previously unscoped and could freeze a future weekend's
  booking over a week early, or freeze one with an empty/never-submitted squad).
### `POST /api/squad/submit` — submit for GC review
 
- Auth: captain or admin
- Body: `{ booking_id }`
- Flips all `draft` rows for the booking to `pending_approval`
### `POST /api/squad/announce` — announce squad
 
- Auth: captain or admin
- Body: `{ booking_id }`
- Guards that at least one row is in `approved` status before flipping to `announced`
- GC approval is always required — even after post-announcement edits
### `GET /api/squad?booking_id=xxx` — fetch squad
 
- Auth: captain or admin sees all statuses; non-captains see only `announced` rows
- Returns: `player_id, status, is_captain, is_vc, is_wk, players(id, name, primary_skill, cricheroes_url)`
### `PATCH /api/gc/weekend-review` — GC decision
 
- Auth: `isGC` or `isAdmin`
- Body: `{ booking_id, decision: 'approved' | 'returned', note }`
- Approved: flips `pending_approval` → `approved`
- Returned: flips `pending_approval` → `draft`

Push notifications on announce:

POST /api/squad/announce fires push notifications after flipping squad status. Two batches:


All players in the squad with status = 'announced' — personalised congratulatory message
All players with is_gc = true — squad summary message


The route allows re-announcing already-announced squads (gate check allows ['approved', 'announced']) so notifications fire on every announce action including re-announcements after squad changes.

Push only reaches players who have subscribed via the bell button on /profile. Players without a push_subscriptions row receive nothing — expected behaviour, opt-in only.
---
 
## 5. Key Components
 
### `src/components/captains/CaptainsCornerGrid.tsx` — v4
 
**`CaptainsCornerGrid`** lifts `allSelected` state up across all `SlotCard` children so every slot has a live, shared view of who is selected where. This powers the taken-elsewhere cross-slot detection.
 
```typescript
const [allSelected, setAllSelected] = useState<Record<string, Set<string>>>(() => {
  const init: Record<string, Set<string>> = {}
  const bookingIdSet = new Set(bookings.map(b => b.id))
  for (const [bId, squad] of Object.entries(initialSquadMap)) {
    if (!bookingIdSet.has(bId)) continue  // skip stale entries from other weeks
    init[bId] = new Set(squad.selected)
  }
  return init
})
```
 
`liveSquadMap` is derived from `allSelected` via `useMemo` and passed to each `SlotCard`. Each card calls `onSelectedChange(bookingId, next)` on every toggle, keeping the shared map current.
 
**`SlotCard`** is the core unit. One per booking slot. Manages:
 
- `selected: Set<string>` — player IDs in the squad
- `roles: MatchRoles` — `{ captain: string|null, vc: string|null, wk: Set<string> }`
- `status` — hydrated from DB on page load via `initialSquad` prop
- `everAnnounced: boolean` — tracks whether squad has ever been announced (drives Edit button visibility)
- `saving`, `saveError` — API call state
**Key functions:**
 
| Function | What it does |
|---|---|
| `toggle(playerId)` | Checks/unchecks a player; calls `saveDraft` and `onSelectedChange` immediately; clears roles if player removed |
| `handleRoleToggle(playerId, role)` | Computes next roles outside `setRoles` to avoid stale closure; calls `saveDraft` |
| `saveDraft(selected, roles)` | `POST /api/squad` — saves current selection + roles as draft |
| `handleSubmit()` | `saveDraft` then `POST /api/squad/submit` — moves to `pending_approval` |
| `handleAnnounce()` | `POST /api/squad/announce` — moves to `announced` |
| `buildAnnouncementText()` | Inline function building full WhatsApp message with date, reporting time, venue, jersey, squad, CricHeroes URL, hospital |
| `takenElsewhere(playerId)` | Returns slot label if player is in another slot's squad **within the same ISO weekend**; Y-response players are never blocked |
 
**`SelectablePlayerRow`:** Each player row in the per-slot view. When a player is selected and status is `draft`, a role toggle sub-row appears beneath the player with C / VC / WK buttons. Roles display as read-only badges in non-draft states. Player names link to CricHeroes profile if `cricheroes_url` is set — `e.stopPropagation()` prevents the link click from toggling the checkbox.
 
**`MatrixView`:** Read-only availability overview (desktop default). Players × slots grid showing Y/O/E responses. Player names link to CricHeroes. No squad selection happens here.

**Weekday games included (December 2026).** The Matrix used to show Sat/Sun games only, so a week whose only games were on a weekday (the one-day tournament on Fri 25 Dec 2026) showed "No weekend games this week." It now shows the same games as Per Slot; the column header names the day, and "# of games" counts every game that week.
 
**Select all button:** Lives in the "Available" section header. Respects the 12-player cap, skips players taken in other slots, only active in `draft` status.
 
### `src/app/captains-corner/page.tsx`
 
Server component. Fetches:
1. Upcoming confirmed bookings (with `match_time`, `cricheroes_url`, ground data)
2. All active players (with `cricheroes_url`)
3. Availability responses
4. **Existing squad rows** — builds `initialSquadMap: Record<bookingId, InitialSquad>`
The `initialSquadMap` is passed to `CaptainsCornerGrid` → `SlotCard`, which hydrates `status`, `selected`, and `roles` from it instead of always starting from scratch. This is what makes the GC Approved badge appear when a captain reopens the page.
 
Status mapping on the server: `pending_approval` → `'pending'`, others pass through as-is.

**Restricted to the next two rolling weekends only (added September 2026).**
The page fetches up to 20 upcoming confirmed bookings, then groups them into
weekend sections via `weekKey()` — an ISO-week bucket that already merges a
midweek game into the same group as the Sat/Sun that follows it (ISO weeks
run Monday–Sunday, so a Tuesday fixture and the Saturday/Sunday five days
later share one `weekKey()`). After grouping, only the **first two distinct
`weekKey()` groups** (in chronological order — the query is already ordered
by `game_date` ascending, so this is just the first two encountered) are
kept; every downstream step — the availability/squad fetch, `bookingIds`,
`initialSquadMap`, and the rendered `weekendMap` — operates on this
restricted `scopedBookings` set, not the full `activeBookings` fetch.

**Why:** a squad for a given weekend can't even be drafted before that
weekend's own Thu 8am–Sun lock window opens (`getActiveLockWeekend()`, this
section's Time gate note above) — so a captain has nothing actionable to do
on Captains' Corner for any weekend beyond the immediate next one. Showing
a longer rolling list of future weekends was pure clutter with no
corresponding action available on any of them. This only trims what's
*displayed and hydrated* on this one page — it doesn't change the time gate
itself, `getActiveLockWeekend()`, or which bookings are eligible for a
draft; a booking two weekends out is simply not fetched into this page's
view until it becomes one of the "next two."
 
### `src/components/admin/GCReviewClient.tsx`
 
Client component for the GC review page. Manages:
- **Fairness check table:** O/E availability players across the weekend, showing whether each is covered in a squad
- **Per-slot squad approval:** Chips showing the submitted squad with role badges (C/VC/WK). Approve and Return buttons only appear for `pending_approval` squads
- **Post-decision WhatsApp nudge:** After approving or returning a squad, a "Notify captain" WhatsApp pre-fill button appears so the GC can inform the captain of the outcome. This is a convenience nudge — **announcement remains the captain's responsibility exclusively from Captains Corner**
### `src/app/gc-review/page.tsx`
 
Accessible to `isGC` or `isAdmin`. GC members see it via the "GC Review" nav link in `SiteNav`. Admins reach it via the admin sidebar. Squads fetched with status filter `['pending_approval', 'approved', 'announced']` — draft squads are invisible to the GC.

**Restricted to the next two rolling weekends only (changed September
2026), same scoping as `/captains-corner`.** Previously this page fetched
only bookings whose `game_date` fell inside *today's own calendar
Monday–Sunday week* (`startOfISOWeek(today)` through `+7 days`, `.lt()`
exclusive). A booking dated exactly the following Monday — the first day
of the *next* ISO week — was silently excluded by that boundary and had no
way to appear here until the calendar day itself arrived, by which point
it was match day and too late for advance review. Since a captain can
draft and submit a squad for a weekday fixture well ahead of its own
weekend (no time-gate applies to non-weekend bookings — see
`features/player-availability.md` §4), this left GC with genuinely
nothing to review for such a match until it had effectively already
started.

Fixed by adopting `/captains-corner`'s exact scoping instead of a
calendar-week window: fetch confirmed, unexpired bookings from yesterday
onward (capped at 20), then restrict to the **first two distinct
`weekKey()` values** encountered — the same ISO-week bucketing helper
(private, duplicated in this file rather than shared, matching
`/captains-corner`'s own private copy) that groups a midweek fixture with
the Sat/Sun weekend that follows it in the same ISO week. The page now
renders one `GCReviewClient` block per weekend group (each with its own
`weekLabel`, and `avail`/`squads`/`draftSquadMap` filtered down to just
that group's booking IDs) instead of a single flat list — so a squad
submitted for a weekday fixture becomes reviewable the moment it exists,
regardless of which day of the week the match itself falls on, and two
weekends' worth of approvals can be visible side by side when both are
within the rolling window. `captainMap` is unaffected — it's a flat
`bookingId → captain` map shared unchanged across every block.
 
### `src/lib/announcement.ts`
 
Standalone announcement builder. **⚠️ Not currently imported or called anywhere in the app** — confirmed by grepping the codebase (July 2026): `GCReviewClient.tsx` does not reference it, and no other component does either. The line below and the table in §6 previously claimed it was "used by `GCReviewClient`" — that was inaccurate and has been corrected. It is effectively dead code today; kept in the repo in case a future GC-side share flow revives it. Produces the full WhatsApp message format:
 
```
📅 Date
Format / Venue / Reporting Time (match_time − 15 min)
Maps URL
Jersey type (Colours for white ball, Whites for red/pink)
Team (numbered list with C/VC/WK suffixes)
Opponents
CricHeroes match URL
Nearest hospital URL
```
 
`buildAnnouncementText` in `CaptainsCornerGrid.tsx` is an inline duplicate used for the captain-side Copy and WhatsApp buttons. Both versions use `match_time ?? slot_time` as the base, subtracting 15 minutes for reporting time.
 
### `src/components/fixtures/FixturesCard.tsx`
 
Announced squad display for all logged-in players. Squad section collapsed by default. Expanded view shows players sorted **alphabetically by full name** with C / VC / WK role badges. Player names link to their CricHeroes profile if `cricheroes_url` is set. Jersey number, jersey name, and primary skill are intentionally excluded on the main fixtures page — the squad fetch selects only `id, name, cricheroes_url` from `players`, plus `is_match_captain, is_vc, is_wk` from the squad row.

**"Slot underfilled" availability nudge (added August 2026):** a small bottom-left
line on the card — `⚠ Slot underfilled` — shown whenever fewer than 12 players
have marked `Y` availability for that specific game. Deliberately **Y-count
only** — O and E responses are real availability signals too, but they're shared
across other slots that weekend/day (a captain can only place a given O/E
responder in one of them), so folding them in would require solving a cross-slot
assignment/matching problem rather than simple per-slot arithmetic. Y-only was
chosen as a cheap, slightly-over-eager heuristic in place of that: it can flag a
slot as underfilled that would in practice fill fine off O/E responses, but
never silently misses a real gap. Scoped server-side in `src/app/fixtures/page.tsx`
to the **nearest upcoming Sat/Sun weekend group only** (`upcomingWeekendKey`, the
first `validationGroupKey()` result prefixed `weekend-` among date-ascending
confirmed bookings) — never shown on a weekday game or a later weekend's cards.
`yCount` is a plain per-booking tally of `availability` rows where
`response = 'Y'`, fetched once for all active booking IDs and passed down via
`cardData`, then kept live client-side in `FixturesWeekendGroup` (nudged up/down
as the signed-in player's own response crosses in/out of `Y`, so a toggle
reflects immediately without a page reload). The flag keeps showing straight
through draft/pending/approved squad states — it does **not** wait for a squad
to be announced — but is suppressed once a squad has actually been
**announced with a full 12 players** (`squadAnnounced && squad.length >= 12`,
`squad` here being the already-announced-only rows from `squadMap`): at that
point the slot is genuinely filled regardless of what the raw Y-count says
(some of those 12 may have been O/E responders), so continuing to flag it as
underfilled would be actively wrong, not just over-eager. Otherwise gated
purely on `matchStatus !== 'in_progress'` (i.e. it disappears once the match
itself starts) and `yCount < 12`. At 12 or more Y responses, nothing is shown
at all. Purely a read of existing `availability` data; no new write path.

Named "underfilled" rather than "open" deliberately: `FixturesAvailability.tsx`
already renders a separate `🔒 Availability locked — Squad selection in
progress` message on the same card once the Thursday cron or a squad
submission locks the slot (see `features/player-availability.md` §10). Since
this nudge can still show while a squad is in draft/pending/approved (i.e.
already locked but not yet announced), it can render on the same card at the
same time as that lock message — "open" would read as directly contradicting
"locked," even though they describe two different things (whether responses
can still be changed vs. whether Y-count has hit 12). "Underfilled" is a
headcount fact, not an invitation to respond, so it can't clash.
 
---
 
## 6. Announcement Text — Who Does What
 
| Location | Function | Used for |
|---|---|---|
| `CaptainsCornerGrid.tsx` | `buildAnnouncementText()` | Captain's Copy + WhatsApp buttons — **official announcement path** |
| `src/lib/announcement.ts` | `buildSquadAnnouncement()` | ⚠️ Unused — not imported anywhere (verified July 2026); see note in §5 |
 
**Important:** Announcement is the captain's responsibility exclusively. The GC's role is approve or return — not distribute. The WhatsApp button in `GCReviewClient` after a decision is a nudge to notify the captain of the outcome, not to share the squad publicly.
 
Both `buildAnnouncementText()` and `buildSquadAnnouncement()` produce the same full WhatsApp format using `match_time ?? slot_time` minus 15 minutes for reporting time, and include ground, maps URL, hospital, jersey type, CricHeroes match URL, and the match card link (`/fixtures/[id]`) — though only `buildAnnouncementText()` is actually reachable from the running app today (see §5).

**Date ordinal fix (October 2026):** both announcement builders computed the day suffix with an expression whose `||`/`?:` precedence was wrong, so every date got "th" (1st Nov went out as "1th November"; 2, 3, 21, 22, 23 and 31 were wrong too). They now share `ordinalSuffix()` (`src/lib/announcement.ts`), which handles the 11th–13th exceptions.

**Where `match_time` comes from:** as of July 2026, `/admin/bookings/new` and `/admin/bookings/[id]` default this field to `slot_time` itself the moment a slot is picked (changed 31 Jul 2026 — was originally `slot_time + 15 min`, found to be the wrong default in practice), unless already set or manually overridden — see `architecture.md` §8.1. So the `match_time ?? slot_time` fallback above now mostly only matters for bookings created before that default shipped, and for those it makes no practical difference either way now that the two defaults agree. The reporting-time subtraction itself (`− 15 min`, in both `formatReportingTime()` implementations) was independently re-verified against the code this same session and is correct as documented — no change was needed there. Net effect of the default change: a freshly-defaulted booking's reporting time is now `slot_time − 15 min` instead of `slot_time` exactly.
 
---
 
## 7. Role Logic
 
| Role | Cardinality | Stored on |
|---|---|---|
| Match Captain (C) | One per booking | `squad.is_captain` |
| Vice Captain (VC) | One per booking | `squad.is_vc` |
| Wicket Keeper (WK) | Multiple per booking (two WKs is valid) | `squad.is_wk` |
 
WK is a `Set<string>` in client state. Captain and VC are `string | null` — selecting a second player for either automatically clears the previous. WK is additive. Roles are cleared automatically when a player is unchecked.
 
---
 
## 8. Cross-slot Taken-elsewhere Logic
 
`takenElsewhere(playerId)` enforces that O/E players can only play one game per weekend. Key rules:
 
1. **Same ISO weekend only** — `isoWeekKey()` maps both Saturday and Sunday to the Saturday date as anchor. A player selected last weekend cannot bleed into the following weekend's view.
2. **Y-response players are never blocked** — only O and E constrain a player to one game. A player who answered Y can appear in multiple slots.
3. **Live via lifted state** — `allSelected` in `CaptainsCornerGrid` updates on every checkbox toggle via `onSelectedChange`, so sibling slots update in real time.
4. **Initialised from DB but scoped** — `allSelected` seeds from `initialSquadMap` on mount, filtered to only booking IDs belonging to the current grid instance. Stale entries from past weeks are excluded via a `bookingIdSet` check.
---
 
## 9. Security (vibe-security pattern)
 
- All API routes re-validate session server-side — no client-trust
- Hard cap of 12 enforced in `POST /api/squad` (never trust client count)
- Role assignments validated server-side: captain/vc/wk IDs must be within `player_ids`
- GC review routes check `isGC || isAdmin` server-side
- `POST /api/squad/announce` verifies `approved` status server-side — GC approval cannot be bypassed from the client
- `/captains-corner` page re-validates `isCaptain || isAdmin` on every load
---
 
## 9.0 Legend de-duplicated (added November 2026)

`/captains-corner` used to show the Y/O/E/₹ legend three times: the hero sentence, a page-level colour bar, and each week's grid legend. The page-level bar was removed; the single legend now lives in `CaptainsCornerGrid` (`Legend()` plus the slot-view swatch row). `Legend()` no longer lists L, since L is hidden on this page, and the Matrix footer gained a "₹ Outstanding dues" entry so dues are still explained there. The hero reads "Showing Y / O / E responses; players on leave (L) are hidden."

---

**Mobile polish (November 2026).** (1) Each week's legend is behind an "ⓘ Key" toggle (`keyOpen` in `CaptainsCornerGrid`), closed by default, so the first game is visible without scrolling. (2) The tournament name in a `SlotCard` header wraps instead of truncating, and the Y/O/E chips and status badge wrap within `max-w-[48%]` rather than squeezing the title. (3) When a MVP rank applies (`mvpRankKind`), a one-line caption above the lists says "Numbers = ground/tournament MVP rank (1 = best); list is sorted by it." (4) `PlayerName` truncates the name (full name in `title`) while the rank, CAP and fee-exempt badges stay on the row, so rows keep one height. (5) The ground is a 📍 pill (still linking to the ground-scoped leaderboard) so it reads differently from the opponent link. Deliberately not added: a "13 available" total, since Y means "confirmed for this game" while O/E can be placed in only one game that weekend, so the counts must not be summed.

---

## 9.1 Light/Dark/System (added September 2026)

`/captains-corner` is being converted to the app's Light/Dark/System theme
toggle — full mechanism in `ui-theme.md`'s "Light/Dark/System Theme"
section. This page's look has always been dark-ink only, with no light
story at all; that existing look is now specifically the **dark** theme
state (unchanged), and a new **light** variant sits alongside it.

**Landing in two passes.** The page shell (`src/app/captains-corner/page.tsx`
— hero band, Y/O/E legend, dues-badge row, footer) is done: every literal
hex/Tailwind dark class there now reads a `--captains-*` CSS variable
(`--captains-shell-bg`/`--captains-hero-bg`/`--captains-border`/
`--captains-text`/`--captains-text-muted`/`--captains-text-faint`/
`--captains-accent`/`--captains-accent-dim`, defined in `globals.css`
under both `[data-theme="light"]` and `[data-theme="dark"]`) instead of a
fixed `bg-ink`/`bg-ink-2`/`text-parchment`/`text-zinc-*` set. The Y/O/E
legend chip colours and the dues `₹` badge are left as literal, unchanged
status colours in both themes — small saturated accent chips, same
"semantic colours stay put" call every other themed page in this app has
made.

`CaptainsCornerGrid.tsx` itself (Per-Slot/Matrix views, `SlotCard`,
`AddPlayerPanel`, role badges, status pills) — the much larger piece — is
now also converted. It reuses the same `--captains-*` token set the page
shell already established, plus one new sub-surface token,
`--captains-surface-2` (light `#F8F4EE`, dark `#242424` — matches `ink-4`'s
literal dark value exactly), for the section header/footer strips and the
"＋ Add player" panel's own background, which have no exact match among the
page-shell's original token set.

**Conversion pattern.** Every structural Tailwind class this component used
(`bg-ink-3`/`bg-ink-4`/`bg-ink-5`/`bg-ink`, `border-ink-4`/`border-ink-5`,
`text-parchment`, `text-zinc-300`–`text-zinc-800`, `border-zinc-500`–
`border-zinc-800`, `bg-zinc-800`, including their `hover:`/`placeholder:`
variants) now carries a `dark:`-prefixed copy of the exact original class
alongside a new light base class reading the matching `--captains-*`
token — e.g. `bg-ink-3` → `bg-[var(--captains-card-bg)] dark:bg-ink-3`,
`text-zinc-500` → `text-[var(--captains-text-muted)] dark:text-zinc-500`.
Dark mode is therefore byte-identical to the component's pre-existing,
always-dark look; light is new. `text-gold`/`border-gold-dim`/`bg-gold/…`
accents were left unconverted throughout, matching the same call
`SiteNav.tsx`'s own Warm Light pass made for these tokens (`ui-theme.md`'s
Tailwind Token Mapping correction) — not the reported symptom, and they
read fine on either background.

**Status/semantic colours were deliberately left untouched, in both
themes** — same "small saturated accent chips don't need theming" call as
the page shell's own Y/O/E legend: the `RESP` (Y/O/E/L) response-code
colours and `Chip`, the `StatusBadge` draft/pending/approved/announced set
(including the grayscale `draft` entry, which stays literal specifically
because it's one state in that same four-state set, not a stray structural
gray), the amber dues `₹` badge and amber wallet-balance text, the "via
CAP"-style CAP/C/VC/WK role badges, the emerald "Announced ✓"/Approve/WA
button family, the red "taken elsewhere" pill and error text, the sky
"selected for this slot" row/checkbox tint, the rose fee-exemption heart
icon, and the `AddPlayerPanel`'s own Y/E/O/L proxy-add button colours
(`PROXY_CODES`) — none of these read from a `--captains-*` token in either
theme.

**Revised the same day, after the first real light render — those "leave
the status chips alone" calls were wrong for this page.** On Home/Fixtures
the status chips are a handful of small badges; here they *are* most of
the row. A screenshot of the light theme showed every one of them
dark-tuned and muddy on a white card: the selected-row `bg-sky-950/30`
rendered as a grey-blue slab, `text-amber-400` dues names washed out to
pale yellow, the `text-gold`/`bg-gold/10` CAP/C/VC/Announced badges read
as faint khaki (`gold` is `#C9A84C` — see `ui-theme.md`'s token
correction), the Y/O/E chips and 14Y/4O count chips sat as filled-dark
blocks, and the navy `Form` pill, `WK` badge, and `-400`-shade
emerald/red/rose/amber text all lost contrast. Dark stays byte-identical
(every change is a light base class paired with the exact original as
its `dark:` copy); light now gets:

- **Y/O/E/L chips (`RESP`, `Chip`, `RespCell`, `Legend`, the Matrix
  footer) read twelve new `--captains-resp-{y,e,o,l}-{bg,text,border}`
  tokens** (`globals.css`) — dark values are the original literals,
  light values a pastel tint with dark text of the same hue (`#DCFCE7`/
  `#15803D`, `#DBEAFE`/`#1D4ED8`, `#FFEDD5`/`#C2410C`, `#F3E8FF`/
  `#7E22CE`). `RESP` itself stays a plain constant — its values are now
  `var(--…)` strings, so every consumer flipped with no per-site change.
  `AddPlayerPanel`'s `PROXY_CODES` keeps its own slightly-different dark
  literals via `useTheme()` and reuses the `RESP` set in light. The
  page-shell legend (`page.tsx`) reads the same tokens now — which also
  fixed a pre-existing inconsistency where that legend drew `E` in yellow
  while every chip in the grid below drew it blue.
- **Gold badges** (CAP, C/VC role pills and toggles, `Announced`, the
  Submit-for-GC button, the Per Slot/Matrix view toggle, the `text-gold`
  time/heading text) use the `--captains-badge-*`/`--captains-accent*`
  tokens in light (`#FEF3C7`/`#B45309`/`#D97706`) — the same amber
  family the rest of the Warm Light app uses for its gold, not the
  muted khaki Tailwind `gold` token.
- **Selected row** `#EAF3FF` (a real sky-50 tint), **WK badge**
  `sky-100/300/700`, **Form pill** `#DBEAFE`/`#1E40AF`, **taken-elsewhere
  pill** `red-50/300/700`, **active match-role button** `emerald-100/400`,
  **StatusBadge** draft/pending/approved on `zinc/amber/emerald-50`
  backgrounds with `-300` borders and `-700` text, the **dues `₹` badges**
  on `amber-50`, the **GC-note box** on `amber-50`, and the three
  **legend dots** re-tinted to match the row treatments they describe.
- **Every `text-{amber,emerald,red,rose}-400` / `text-amber-300`** steps
  down to its `-700` (rose: `-500`) shade in light, `-400` kept for dark.
- **`RespCell`'s in-squad pip** (`✓`/`·`) darkens from `#34d399`/`#38bdf8`
  to `#059669`/`#0284c7` in light via `useTheme()`, since the dark-tuned
  shades vanish on a white cell.

The "small saturated accent chips don't need theming" rule from the
other pages still holds where it was applied — it just doesn't extend to
a page whose rows are almost entirely made of those chips.

**The "Form" panel is its own local theme, not `--captains-*`.** Both the
navy-gradient card `SelectablePlayerRow` opens (tournament/ground/format
record) and `ContextStatsTable` inside it were always a deliberately
separate styling family from the rest of this page — mirroring
`FixturesCard`'s own card look rather than the ink-token surfaces
everywhere else here (see that panel's own header comment). Since
`FixturesCard` itself has since gone theme-aware the same way
(`player-availability.md` §10.3), this panel now follows suit: a local
`FORM_LIGHT`/`FORM_DARK` token object plus a `useTheme()` lookup — the same
pattern `SelectedMatchCard.tsx` established for an identical problem —
rather than the page's CSS-variable route, since the container background
itself (a gradient, not a flat colour) needed to flip along with its text,
and mixing that with a still-hardcoded-dark container would have put light
text on a still-dark card. `FORM_DARK` reproduces the panel's original,
always-dark colours byte-for-byte; `FORM_LIGHT` is new, built from the same
Warm Light "match info" palette `FixturesCard`/`SelectedMatchCard` use.

---

## 10. Pending Tasks
 
| Task | Status | Notes |
|---|---|---|
| GC review announcement text missing ground data | ✅ Closed — won't do | GC role is approve/return only. Announcement is the captain's responsibility from Captains Corner. Ground/hospital/maps data not required on GC review page. |
| WhatsApp nudge to GC on squad submission | ✅ Done | `handleSubmit()` in `CaptainsCornerGrid.tsx` opens a pre-filled `wa.me` link after successful submit — captain picks the GC group as recipient. |
| WhatsApp nudge to captain on GC approve/return | ✅ Done | `GCReviewClient.tsx` shows a "Notify captain" WhatsApp button after both `approved` and `returned` decisions, with a re-notify option for squads approved in a prior session. |
| Automated WhatsApp announcement | Deferred (Sprint 5) | Requires WhatsApp Business API — current flow is manual copy/share from Captains Corner. |
| CricHeroes post-match stats integration using `bookings.match_id` | Deferred (Sprint 5) | Squad rows linked to booking → `match_id` enables per-player stat attribution. |

---

## 11. Knockout Squad Selection — Tournament MVP Rank Aid (added September 2026)

### Why

A knockout game is the one squad-selection decision where "who has actually
performed well this tournament" matters more than the usual availability-led
picking order — the captain isn't just filling 12 slots from whoever
responded, they're trying to field the strongest XI from among the players
who represented the tournament through its league stage (see
`features/knockout-day-protection.md` §6 for the separate, already-enforced
rule that only such players may even mark availability for a knockout
booking). Nothing on the Per Slot squad-selection screen surfaced that
history before this — a captain had to cross-reference `/leaderboard` →
Detailed, filtered to the tournament, in a separate tab.

### What was added

For a booking whose `stage_type = 'knockout'` (migration `076`, see
`features/team-stats.md` §4 — `NULL` is treated as league, same convention
used everywhere else this flag is read), the Per Slot view now:

1. **Precedes every available player's name with their zero-padded rank**
   (`01`, `02`, … `16`, `23`, …) — in both the "Available across all slots"
   and "Available" sections — where the rank is that player's position
   (1 = highest) by total MVP points **for this tournament**, across every
   match synced so far. Plain text in the accent colour, no icon and no
   pill/badge box — deliberately quieter than the CAP/exempt badges next
   to it, since it's shown on every row rather than a rare exception. The
   zero-pad (`padRank()`) is purely cosmetic — it keeps every row's name
   starting at the same left edge regardless of whether the rank is one or
   two digits — and has no effect on the underlying number. No rank is
   shown for a player with no MVP stats in this tournament (never played,
   or their scorecard hasn't synced/reconciled yet — see
   `features/player-identity-resolution.md`), or for a player already
   struck through as taken elsewhere.
2. **Both sections are themselves ordered by that same rank** (ascending —
   rank 1 first), replacing the usual captain-first/response-code/name
   ordering for a knockout booking specifically. A player with no rank yet
   sorts after every ranked player, alphabetically among themselves. Every
   other booking (league, or unclassified) keeps the original ordering
   unchanged.
3. **Lists the top 16 players by tournament MVP who have *not* marked Y/O/E
   for this specific booking**, as a small "🏆 Top 16 MVP — not yet
   responded" panel above the squad lists — split into two lines, "Active:"
   and "Inactive:" (from `players.status`), each a comma-separated run of
   `rank name` pairs (the name a `PlayerNameLink` to the player's Hub stats
   page, or their CricHeroes profile for the rare unreconciled case). No
   per-name status badge — the grouping itself is the signal, active names
   on their own line ahead of inactive ones, since an inactive player is
   less reachable even if their tournament form still makes them worth
   chasing down. Either line is omitted entirely when its group is empty.
   This is deliberately the complement of (1)/(2): the same MVP rank list,
   just the slice a captain would otherwise have no way to see, since a
   player who hasn't responded at all never appears in either "Available"
   section.

Neither of these change what a captain can *do* — no new selection, filter,
or squad-cap logic. This is read-only context layered onto the existing
Per Slot screen, exactly like the pre-existing "Form" panel (§5).

**Revised twice the same week.** First cut: a `🏆#N` pill badge (icon +
background/border box, matching the CAP/exempt badge treatment) *after*
the player's name, both "Available" sections left in their normal
captain-first/response-code order, and a per-name ACTIVE/INACTIVE badge in
the Top 16 panel with active-first ordering. First revision, per direct
feedback: dropped the trophy icon and flattened the badge to plain
coloured text; sorted both "Available" sections by rank instead of just
displaying it inline. Second revision, per further feedback: moved the
rank to *precede* the name and zero-padded it for alignment (item 1
above); replaced the Top 16 panel's per-name ACTIVE/INACTIVE badge with
two separate lines — one for active players, one for inactive (item 3
above) — rather than a badge on every entry. The underlying rank
computation (`computeMvpRanks()`) and data-fetching path are unchanged by
either revision — only presentation and ordering.

### Where the rank comes from

`computeMvpRanks(rows: LeaderboardRow[])` (`src/lib/playerStats.ts`) — a
pure, no-DB-access function — sorts a tournament's `getLeaderboard({
tournamentId })`/`getLeaderboardsByTournament()` rows by
`stats.mvpPoints` descending (ties broken by name) and returns a plain
1-based sequential rank per player, alongside their name/CricHeroes URL for
display. This is the exact same MVP total (`battingMvp + bowlingMvp +
fieldingMvp`, `mvp_score` summed from the analytics DB — see `aggregate()`
in the same file) that already powers `/leaderboard` → Detailed → MVP and
Tournament Planner's Player Stats table, so a captain never sees a number
here that disagrees with the club's own Honour Board for the same
tournament. Practice-tournament matches are excluded from this total by
the same default `getScopedMatchIds()` already applies everywhere else
(moot for a knockout tournament, which is never the practice-games
umbrella).

Unlike `BattingPositionRankEntry`'s tie-sharing podium rank, an exact
`mvpPoints` tie here is treated as a plain ordering tie-break (alphabetical
by name), not a shared rank — the MVP score already blends several stat
categories per player, so an exact float match across two players is
vanishingly rare in practice (same observation
`features/post-match-scorecard.md` §15 makes for the single-match MVP
picker), and a simple sequential rank is both simpler to compute and
matches what "rank 1 through 16" intuitively means for a squad-selection
aid.

### Where it's fetched — `src/app/captains-corner/page.tsx`

`knockoutTournamentIds` is derived from the same `scopedBookings` array
already used for the rest of the page (the next two rolling weekends, §5's
own file map) — only tournaments with an actual knockout booking in that
window are looked up, so a page with no knockout games in view costs
nothing extra. `getLeaderboardsByTournament(knockoutTournamentIds)` (the
batched, one-round-trip sibling of `getLeaderboard({ tournamentId })` —
see `features/tournament-planner.md` §2.2 for why the batched form exists)
is fetched inside the page's existing `Promise.all` alongside
availability/squad/recent-form, so this doesn't add a sequential round
trip. `computeMvpRanks()` then turns each tournament's `LeaderboardRow[]`
into a `MvpRankEntry[]`, passed down to `CaptainsCornerGrid` as
`mvpRanksByTournament: Record<tournamentId, MvpRankEntry[]>`.

### UI — `CaptainsCornerGrid.tsx`

`SlotCard` reads `booking.tournament_id`/`booking.stage_type` (both newly
selected on the bookings query, alongside the existing `tournament:
tournaments(...)` join) to decide `isKnockout` and look up this booking's
own `mvpRanks` from the prop, computed before `eligible` since a knockout
booking needs it to re-sort. `mvpRankByPlayerId`/`playersById` (plain
`Map`s, rebuilt each render — the lists here are at most a few dozen
entries, no memoization needed) back both pieces:

- `eligible` (the shared array `priorityPlayers`/`normalPlayers` are
  filtered from) is re-sorted by `mvpRankByPlayerId` when `isKnockout`,
  ascending, unranked players last — see item 2 above. Every other booking
  keeps `getSlotPlayers()`'s original captain-first/response-code/name
  sort untouched.
- The plain-text, zero-padded rank (`padRank()`, a small module-level
  helper) feeds through `SelectablePlayerRow` → `PlayerName`, rendered
  *before* `player.name` in both the CricHeroes-link and plain-text
  branches.
- `top16Base` (`mvpRanks.slice(0, 16)` filtered against the same
  `eligible` array — Y/O/E responses only — that already drives the
  "Available" sections) is split via `playersById` into `top16Active`/
  `top16Inactive` — two plain filters, not a re-sort, so each keeps
  `mvpRanks`'s original rank-ascending order. The panel renders one `<p>`
  line per non-empty group.

All of the above are computed per-booking, not per-page, so a weekend
mixing a knockout game with ordinary league games only shows the aid on
the knockout card.

### Explicitly out of scope

- **No intersection with knockout eligibility.** The rank list is every
  player with MVP stats in the tournament, whether or not they're eligible
  to mark availability for *this* knockout booking under
  `features/knockout-day-protection.md` §6's league-representation rule.
  The two are separate concerns — eligibility gates who *can* respond at
  all (enforced server-side, independent of this feature); the rank aid is
  purely informational display for whoever the captain is already looking
  at.
- **No squad-selection change** — the rank badge and the not-responded
  list don't affect the hard cap of 12, the taken-elsewhere cross-slot
  block, or role assignment in any way.
- **No admin/GC surface** — this is Captains' Corner (Per Slot) only, same
  audience as the rest of squad selection. Matrix view is unaffected.

### File Map additions

| File | Role |
|---|---|
| `src/lib/playerStats.ts` | `computeMvpRanks()` — pure MVP-rank sort, no DB access |
| `src/types/index.ts` | `MvpRankEntry` type |
| `src/app/captains-corner/page.tsx` | Selects `tournament_id, stage_type`; computes `knockoutTournamentIds`, fetches `getLeaderboardsByTournament()` in the existing `Promise.all`, builds `mvpRanksByTournament` |
| `src/components/captains/CaptainsCornerGrid.tsx` | `Booking.tournament_id`/`stage_type`; `mvpRanksByTournament` prop threaded through `CaptainsCornerGrid` → `SlotCard`; `padRank()` helper; `isKnockout`/`mvpRankByPlayerId`/`playersById`/`top16Active`/`top16Inactive` in `SlotCard`; rank-sorted `eligible` for a knockout booking; plain-text, zero-padded rank preceding the name in `PlayerName` (no icon/pill); "Top 16 MVP — not yet responded" panel with separate Active/Inactive lines, no per-name badge |

---

## 11.1 League Games — Ground MVP Rank Aid (added September 2026)

### Why

§11's rank aid only ever applied to a knockout booking, ranked by
tournament MVP — a league game's "Available"/"Available across all slots"
lists stayed in their usual captain-first/response-code order with no
performance signal at all. A league game has no "league stage" of its own
to rank players against the way a knockout does (a knockout's whole rank
list *is* that tournament's league stage, see §11), so tournament MVP isn't
the right yardstick here. Per a direct request, league games instead rank
eligible players by their **ground MVP** — how they've performed at the
specific ground this match is being played at — since a captain picking a
league XI cares more about "who does well at this ground" than an
unrelated tournament-wide total.

### What changed

For a booking whose `stage_type !== 'knockout'` (NULL/unclassified is
treated as league, same convention as everywhere else — see
`features/team-stats.md` §4) and that isn't a practice game
(`isPracticeMatch()` — practice selection is "whoever's available", so a
performance ranking is noise there, same carve-out §11's own comment
already made for the Form panel), the Per Slot view now:

1. **Precedes the player's name with their zero-padded ground MVP rank**
   (`01`, `02`, …) in both "Available across all slots" and "Available" —
   identical plain-text treatment to §11's tournament rank badge, just
   scoped to this booking's ground instead of its tournament. The tooltip
   reads "Ground MVP rank #N" instead of "Tournament MVP rank #N" so the
   two are never confused for one another on a page that can show either.
2. **Both sections are ordered by that same rank** (ascending), the same
   re-sort §11 already does for a knockout booking — a player with no rank
   yet (no reconciled/synced stats at this ground) sorts after every ranked
   player, alphabetically among themselves.

The ground resolved is the exact same one already shown in the card
header's "@ ground" link (§12.1) — `booking.ground` (this booking's own
override, migration 066) falling back to `booking.tournament.ground` — so
the rank a captain sees always matches the ground the card says the match
is at.

**Deliberately not extended:** the "🏆 Top 16 MVP — not yet responded"
panel (§11) stays knockout-only. It exists specifically to help a captain
chase down a strong performer who's eligible for a knockout but hasn't
responded — a rule (`features/knockout-day-protection.md` §6, "must have
represented the tournament through its league stage") that has no league
equivalent. A "top ground performers who haven't responded" list would
have nothing comparable to chase anyone down for.

### Data — `getLeaderboardsByGround()` (`src/lib/playerStats.ts`)

Batched sibling of §11's `getLeaderboardsByTournament()` — the identical
one-round-trip-per-request shape (never one `getLeaderboard({ groundId })`
call per ground), just grouping analytics rows by `bookings.ground_id`
instead of `tournament_id`. One difference from its tournament sibling:
`getLeaderboardsByTournament()` is only ever called with real, non-practice
tournament ids to begin with, so it never needed a practice exclusion — a
*ground*, unlike a tournament, can host both real fixtures and practice
games, so `getLeaderboardsByGround()` excludes a practice booking itself
(the same additive `bookings.is_practice` OR `tournaments.is_practice`
check `getScopedMatchIds()`'s `withoutPractice()` applies everywhere else —
see `features/practice-games.md`) before bucketing rows by ground.

**A ground's MVP total includes knockout matches played there, not just
league ones — the split is which *rank list* a booking uses (§11.1's own
opening line: knockout → tournament, league → ground), never which matches
count toward either list's totals.** Neither `getLeaderboardsByGround()`
nor `getLeaderboardsByTournament()` filters on `bookings.stage_type` at
all — both simply aggregate every confirmed, non-practice booking in their
respective scope (this ground, or this tournament), knockout and league
alike. So a league game at, say, Blendin Cricket Ground ranks players by
their full record at that ground — including the two knockout matches
already played there — not just the eight league ones; symmetrically, a
knockout game's tournament MVP rank (§11) already included that
tournament's own knockout-stage form even before this section shipped,
since `getLeaderboardsByTournament()` was never stage-scoped either. Do not
add a `stage_type != 'knockout'` filter to either function — see the
comment directly above `getLeaderboardsByGround()`'s definition, which
flags this explicitly since it's an easy thing for a future edit to
"correct" by mistake.

`computeMvpRanks()` itself needed no changes — it was already generic over
any `LeaderboardRow[]`, whether sourced from a tournament or a ground.

### Where it's fetched — `src/app/captains-corner/page.tsx`

`leagueGroundIds` mirrors `knockoutTournamentIds`'s own derivation: from
the same `scopedBookings` array (the next two rolling weekends), collecting
the resolved ground id (`booking.ground.id ?? booking.tournament.ground.id`)
of every non-knockout, non-practice booking in view. `getLeaderboardsByGround(leagueGroundIds)`
is fetched inside the page's existing `Promise.all` alongside
`getLeaderboardsByTournament()`, so this adds no extra sequential round
trip. `mvpRanksByGround: Record<groundId, MvpRankEntry[]>` is built from it
via `computeMvpRanks()`, the same way `mvpRanksByTournament` already is,
and passed down to `CaptainsCornerGrid` alongside it.

### UI — `CaptainsCornerGrid.tsx`

`SlotCard` now derives a single `mvpRankKind: 'tournament' | 'ground' |
null` — `'tournament'` for a knockout booking, `'ground'` for a non-
practice league booking with a resolved ground id, `null` otherwise (a
practice game, or a league booking with no ground on record) — and reads
`mvpRanks` from whichever of `mvpRanksByTournament`/`mvpRanksByGround` that
resolves to. The `eligible` re-sort that used to check `isKnockout` now
checks `mvpRankKind` instead, so the identical sort logic applies to both
cases without duplicating it. `mvpRankKind` is threaded down through
`SelectablePlayerRow` to `PlayerName`, which uses it only to pick the
tooltip wording ("Ground" vs "Tournament" MVP rank) — the badge's own
appearance (plain zero-padded text, no icon/pill) is identical either way.

### Explicitly out of scope

- **No intersection with any eligibility rule** — unlike knockout
  eligibility (`features/knockout-day-protection.md` §6), there's no
  "must have played at this ground before" gate on league availability.
  The rank aid is purely informational display, same as §11's.
- **No squad-selection change** — same as §11: the rank badge and re-sort
  don't affect the hard cap of 12, the taken-elsewhere cross-slot block, or
  role assignment.
- **No "Top N not yet responded" panel for league games** — see above.
- **No admin/GC surface** — Captains' Corner (Per Slot) only, same as §11.
  Matrix view is unaffected.

### File Map additions

| File | Role |
|---|---|
| `src/lib/playerStats.ts` | `getLeaderboardsByGround()` — batched ground counterpart of `getLeaderboardsByTournament()`, with practice-booking exclusion |
| `src/app/captains-corner/page.tsx` | `groundIdOf()`, `leagueGroundIds`, fetches `getLeaderboardsByGround()` in the existing `Promise.all`, builds `mvpRanksByGround` |
| `src/components/captains/CaptainsCornerGrid.tsx` | `mvpRanksByGround` prop threaded through `CaptainsCornerGrid` → `SlotCard`; `mvpRankKind`/`groundId` in `SlotCard`; `eligible` re-sort keyed on `mvpRankKind` instead of `isKnockout` alone; `mvpRankKind` threaded to `PlayerName` for the tooltip wording |

---

## 12. Game Name Hyperlink to "Yours Statistically" (added September 2026)

Every `SlotCard` in the Per Slot view names its game by tournament name in
the header (`booking.tournament?.name ?? 'Match'`). This is now a hyperlink
into `/leaderboard` ("Yours Statistically"), pre-filtered to that
tournament — `?tournament=<id>&category=mvp&year=all`, the exact same URL
shape `MatchHistoryCard`'s own tournament-name link already uses (see
`features/post-match-scorecard.md` §9) — `category=mvp` because the Honor
Board's Overall/Monthly sub-tabs ignore/reset tournament scoping
(`LeaderboardFilters.tsx`), `year=all` so a tournament spanning outside the
current calendar year isn't hidden by the page's own current-year default.

**Applies to every game regardless of `stage_type`** — league, knockout, or
unclassified all get the link, since the whole point is "let a captain see
this tournament's stats," which is just as useful picking a league XI as a
knockout one. **Practice games are excluded** (`isPractice`, already
computed per-`SlotCard` — see §11's `isPracticeMatch()` usage) — a practice
game has no real tournament to show stats for, so it falls back to plain
text, same as a booking with no `tournament_id` at all.

### Header had to stop being a `<button>`

The whole header (date block, tournament name, opponent, status chips) was
one giant `<button onClick={() => setOpen(...)}>` toggling the card
open/closed — nesting a real `<a>`/`<Link>` inside a `<button>` is invalid
HTML. Converted to a `<div role="button" tabIndex={0} onClick={...}
onKeyDown={...}>` (Enter/Space also toggle) — the exact same substitution
already used for this exact problem in `/admin/wallet`'s club-wide feed row
(see `features/wallet-ledger.md` §7.1). The tournament-name `<Link>` calls
`e.stopPropagation()` on click, the same pattern already used throughout
this file for player-name links inside a clickable row, so tapping the link
navigates instead of also toggling the card.

### Back button — `/leaderboard` gains one, despite being a "root" page

`/leaderboard` is one of the two pages the mobile bottom tab bar's "More"
sheet treats as roots (`navigation.md` §4.1), and `features/back-navigation.md`
§4 explicitly lists it as a page that deliberately shows **no** back
affordance — "they are where back lands, not somewhere to go back *from*."
That call predates this feature: `/leaderboard` had no drill-down entry
point from a page a captain would actually want to return to. It's now
reachable as a genuine tournament-filtered drill-down from Captains'
Corner (and already was, less prominently, from `MatchHistoryCard` — see
above), which — same reasoning as every other page in the back-navigation
audit — needs a way back on an installed PWA with no browser chrome.

`src/app/leaderboard/page.tsx` now passes `back={{ fallbackHref: '/', label:
'Home' }}` to `<SiteNav>`. No new wiring was needed beyond that one prop —
`NavHistoryProvider` (mounted globally in `providers.tsx`) already tracks
every client-side navigation app-wide, so `router.back()` (via
`BackButton`, rendered by `SiteNav`'s `back` prop) correctly returns to
Captains' Corner for a visitor who tapped through from there. `Home` is the
fallback for a cold open (a shared link, a bookmark) — Leaderboard has no
single natural parent the way most other pages do, so the generic
site-wide default was used rather than picking one entry point over
another. `/team-stats` (the doc's other "root") is unaffected — this change
is scoped to `/leaderboard` only.

### File Map additions

| File | Role |
|---|---|
| `src/components/captains/CaptainsCornerGrid.tsx` | `SlotCard`'s header converted from `<button>` to `<div role="button">`; tournament name hyperlinked to `/leaderboard?tournament=<id>&category=mvp&year=all` when `!isPractice` |
| `src/app/leaderboard/page.tsx` | `<SiteNav back={{ fallbackHref: '/', label: 'Home' }} />` — this page's first back affordance |

### 12.1 Ground line + opponent link (added September 2026)

Two more header links on the same `SlotCard`, same `<Link>` +
`e.stopPropagation()` pattern as the tournament name above:

- **`@ <ground>` line under "vs opponent"** — the booking's own ground
  (`bookings.ground_id`, migration 066) falling back to the tournament's.
  Links to `/leaderboard?ground=<groundId>&category=mvp&year=all` — the
  ground-level counterpart of the tournament MVP link. Unlike the
  tournament link it is shown for practice games too, since a ground's
  record is real regardless of this booking being practice (the leaderboard
  itself still excludes practice matches from its totals). A ground the
  leaderboard has no matches for falls back to its unfiltered view (its
  own `ground` param validation) — accepted, not special-cased.
- **Opponent name** links to `/team-stats?year=all&opponent=<keys>` — Team
  Record pre-filtered to this opponent, all time.

  **Fixed the same week — the first cut linked every opponent, and most
  landed on the unfiltered record.** It built one key client-side with
  `opponentKey()` from the upcoming booking alone. Team Record only knows
  opponents it has a *synced past match* against, and drops an unknown key
  silently — so a first-time opponent (most of the upcoming list: Stoik
  Alpha, Infernos, Eagles, …) or an opponent linked to the master only on
  the upcoming booking (`id:` key) while its history was still unlinked
  (`name:` key) opened Team Record showing every match, which read as "the
  link doesn't work". Now `captains-corner/page.tsx` computes
  `opponent_record_keys` per booking server-side, from the same universe
  `getTeamMatches()` uses (confirmed bookings with a `match_id` and a
  `match_stats_cache` row): every past key whose `opponent_id` equals the
  booking's, or whose normalised spelling equals it — all of them, comma-
  joined, since Team Record's opponent filter is multi-select. **No history
  → plain text, no link** (tooltip "No past matches against this opponent
  yet"). If every past meeting was a practice game the link adds
  `practice=1`, since Team Record hides practice by default.
- All three header links (tournament, opponent, ground) now carry a dotted
  underline so they read as tappable — previously they looked identical to
  plain text until hovered, which a phone never does.

**Back navigation.** Both destinations return to Captains' Corner via
"‹ Back": `/leaderboard` already had `back` (§12); `/team-stats` now gets
the same `back={{ fallbackHref: '/', label: 'Home' }}`, and so does
`/captains-corner` itself (it's reached from a nav dropdown, not a bottom
tab). The `SiteNav` back is now shown at **every** width, not just
mobile — see `features/back-navigation.md` §2. Filter taps on
both pages now use `router.replace()`, so Back skips straight past any
filters the captain changed there — see `features/back-navigation.md` §2.

`src/app/captains-corner/page.tsx` now also selects `opponent_id` and the
`id` of both ground embeds (`ground:grounds(id, …)` and the tournament's).

| File | Role |
|---|---|
| `src/app/captains-corner/page.tsx` | Selects `opponent_id`, `grounds.id` on both ground embeds |
| `src/components/captains/CaptainsCornerGrid.tsx` | `Booking.opponent_id`, ground `id`; `slotGround`; `@ ground` line → ground-scoped MVP; opponent → Team Record |
