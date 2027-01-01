# Spartans Hub — System Map
 
**Spartans CC BLR · hub.spartanscricketclub.in**
**Last updated: July 2026 · Synced from project knowledge base**
 
---
 
## 1. Platform Overview
 
Spartans Hub is a unified Club Operations Platform replacing three disconnected tools (WhatsApp, Google Sheets "Spartans Hub", CricHeroes) with a single web application. It is the single source of truth for fixture scheduling, player availability, squad management, and (future) club finances.
 
**Live URLs**
- Hub: `hub.spartanscricketclub.in`
- Legacy stats: `spartanscricketclub.vercel.app` *(to be merged in Sprint 5)*
- Repository: `github.com/spartans-cc-blr/spartans-book-a-slot`
---
 
## 2. Technology Stack
 
| Layer | Technology | Notes |
|---|---|---|
| Frontend & API | Next.js 14 (App Router, TypeScript) | SSR + client components; deployed on Vercel Hobby |
| Database | Supabase (PostgreSQL) | RLS enabled on all tables post-Sprint 2 |
| Auth | NextAuth.js + Google OAuth | JWT-based; player matching via `gmail_id` → `players` table |
| Hosting | Vercel Edge Network | Auto-scaling; Vercel Cron for reservation expiry |
| Notifications | WhatsApp (wa.me links) + Web Push | WhatsApp: manual tap by coordinator; Web Push: implemented June 2026 via web-push + VAPID; Business API deferred to Sprint 5 || External Integration | CricHeroes | Match URLs stored; stats sync planned Sprint 5 |
| Domain | Wix DNS → CNAME → Vercel | `hub.spartanscricketclub.in` |
 
---
 
## 3. User Roles & Access Map
 
| Role | Auth required | Routes accessible | Key capabilities |
|---|---|---|---|
| **Public / Organiser** | None | `/schedule`, `/fixtures/[id]` | View slot grid, view match cards, WhatsApp enquiry link |
| **Player** | Google OAuth | `/fixtures`, `/profile` | Mark Y/O/E/L availability (**N removed** — blank = not available), view announced squad, edit own profile |
| **Captain** | Google OAuth + `is_captain` | `/fixtures`, `/captains-corner`, `/tournament-planner`, `/profile` | All player actions + full availability breakdown, squad selection & announcement, captain bandwidth view |
| **GC (Governing Council)** | Google OAuth + `is_gc` | `/gc-review`, `/tournament-planner` | Approve or return submitted squads; tournament pace overview |
| **Data Wrangler** | Google OAuth + `is_wrangler` | `/wrangler/backfill-squad`, `/wrangler/grounds`, `/matches/history` | Upload/sync scorecards for any match (not just own), backfill squad rows from WhatsApp announcements, edit existing grounds (not create — see `features/wrangler-grounds-menu.md`). Admin-writable flag only — see `features/post-match-scorecard.md` |
| **Admin (Coordinator)** | Google OAuth + `ADMIN_EMAILS` env var | `/admin/**`, `/tournament-planner`, all above | Full booking CRUD, player management, override all workflows |
 
> **Security note (vibe-security audit):** `isAdmin` is derived from an environment variable — not the database — making it tamper-proof. `isCaptain` and `isGC` are DB-sourced flags written into the JWT at sign-in. Middleware enforces role checks on every protected route server-side.
 
---
 
## 4. Route Architecture
 
### Public Routes
 
| Route | Component | Data source |
|---|---|---|
| `/` | Server component (`page.tsx`) — role-aware split audience landing | `bookings` (counts), `players` (own row), session |
| `/schedule` | Server component | `bookings` (confirmed + soft_block, non-cancelled) |
| `/fixtures` | Server component + `FixturesWeekendGroup` (client) | `bookings`, `availability`, `squad` (announced only) |
| `/fixtures/[id]` | Server component | Single booking + squad; auth-gated share URL |
| `/tournament-planner/share/[tournamentId]` | Public server component (`dynamic='force-dynamic'`, no ISR cache — see `features/organiser-self-service.md` §10) | Single tournament slot-balance card for WhatsApp sharing with organisers; no auth |
| `/login` | NextAuth sign-in page | Google OAuth |
 
### Player Routes (auth required)
 
| Route | Component | Data source |
|---|---|---|
| `/profile` | Server + client form | `players` (own row only — IDOR protected) |
| `/wallet` | Server → `WalletStatementClient` (client) | `wallet_transactions` (own rows; All/Credits/Debits tabs), `players.wallet_balance`/`wallet_opening_balance*`; see `features/wallet-ledger.md` |
| `/matches/history` | Server → `MatchHistoryClient` (client) | `bookings` (past confirmed), `scorecard_uploads`, `match_stats_cache`, `squad`; upload/sync/verify/flag actions gated per-booking to captain/VC/wrangler/admin, but the verified status itself is visible to every viewer — see `features/post-match-scorecard.md` §14 |
| `/leaderboard` | Server → `LeaderboardMilestones`/`LeaderboardMonthly`/`LeaderboardTable` (client) | Analytics DB (`batting_stats`/`bowling_stats`/`fielding_stats`/`team_list`) via `src/lib/playerStats.ts`, joined to Hub `players`; year/month/tournament/ground/format filters — see `features/leaderboard.md` |
| `/players` | Server → `PlayerDirectoryGrid` (client) | Club-wide player directory (replaced the GC-only `/gc-players`, which now redirects) — public-profile `players` fields only (no wallet; an Active/Inactive/All filter, default Active, from a server-derived `is_active` boolean), last played from `squad`⋈`bookings`, career highlights from the analytics DB via `getCareerHighlightsByPlayer()`; every card links to `/players/[id]/stats` — see `features/player-directory.md` |
| `/team-stats` | Server → `TeamFilterShell`/`TeamSplitTable` (client) | Team Record — `match_stats_cache` ⋈ `bookings` (⋈ `tournaments`/`grounds`/`opponents`), match captain from `squad`, toss from the analytics DB's `match_stats`; W/L split by tournament/ground/opponent/format/league-knockout/innings/toss/captain/year/month/slot, records, form. Every dimension is both filterable and splittable, and `?then=` nests a second split inside each row, so two-dimension questions (a captain's record after winning the toss) are answerable either way — see `features/team-stats.md` §3.2 |
| `/records` | Server → `RecordBookView` (client) | Record Book — every standing club record (T20/T30, all-time or by season) from `getRecordBookCached()` (5-minute stats cache); any signed-in, non-expelled member; admin twin is the Current records tab of `/admin/records` — see `features/record-breaking.md` §3.2 |
| `/records/2026` | Server → `YearReviewDeck` (client) | 2026 year in review: full-screen flash cards for the records set in 2026, knockouts and trophies. Fixed snapshot, no queries; any signed-in, non-expelled member — see `features/year-in-review.md` |
 
### Captain Routes (`isCaptain` or `isAdmin`)
 
| Route | Component | Data source |
|---|---|---|
| `/captains-corner` | Server → `CaptainsCornerGrid` (client) | `bookings`, `players`, `availability`, `squad` |
| `/captains-corner/unavailable-dates` | Server → `UnavailableDatesPanel` (client) | `bookings` (16-week horizon, any non-`cancelled` status), run through `computeSlotStatus()` (`src/lib/validation.ts`) to compute genuinely open dates/slots — same engine `/api/availability` uses, so slot-overlap rules (a T20 at 10:30 blocking the whole day, etc.) are honoured; `player_future_availability` (own rows, `L` only) via `/api/player/future-availability`; reachable from the "Captains' Corner ▾" nav dropdown — see `features/player-future-availability.md` §6 |
| `/captains-corner/match-planning` | Server component | Match planning: past matches against the opponent / at the ground / in the tournament of an upcoming booking (three lenses, `getTeamMatches()` filtered), ball-by-ball rows from the analytics view `ball_by_ball_linked`, and Y/O/E `availability` for the booking; gate `isCaptain \|\| isGC \|\| isAdmin` — see `features/match-planning.md` |
| `/tournament-planner` | Server → `TournamentPlannerClient` (client) | `bookings`, `captains`, `tournaments` (with `total_league_games`, `cricheroes_points_table_url`) |
| `/captains-corner/my-players` | Server → `CaptainRecordView` | A captain's own matches (match captain via `squad.is_captain`): top 3 batters per batting position and bowlers used most, from the analytics DB. Gate `isCaptain \|\| isGC \|\| isAdmin`; GC/admin get a `?captainId=` picker, captains only ever see themselves. See `features/captaincy-stats.md` |
 
### Captain / GC / Wrangler shared routes

| Route | Component | Data source |
|---|---|---|
| `/opponents` | Server → `OpponentsClient` (client) | Opponent master list (`opponents`, `opponent_aliases`) + reconciliation queue of unlinked `bookings.opponent_name` spellings; gate `isCaptain \|\| isGC \|\| isWrangler \|\| isAdmin`, reachable from all three dropdowns — see `features/team-stats.md` §5 |

### GC Routes (`isGC` or `isAdmin`)
 
| Route | Component | Data source |
|---|---|---|
| `/gc-review` | Server → one `GCReviewClient` (client) per rolling weekend | `bookings` (next two rolling weekends, same scoping as `/captains-corner`), `availability`, `squad` (pending/approved/announced) |
| `/gc/finance` | Server → `BalanceSheetView` (client) | Club balance sheet, summary only (no player balances or individual entries) — see `features/finance-balance-sheet.md` |
| `/gc/availability-patterns` | Server → `AvailabilityPatternsClient` (client) | Each player's availability habits (slot/day/format/captain/ground) vs games offered, plus reliability flags; GC/admin only — see `features/availability-patterns.md` |
| `/gc/feedback` | Server → `GCFeedbackClient` (client) | GC-collected player feedback campaigns — `feedback_campaigns`/`feedback_responses`/`feedback_claims`, active roster; see `features/gc-feedback.md` |
 
### Wrangler Routes (`isWrangler` or `isAdmin`; `/wrangler/grounds` also allows `isGC`)
 
| Route | Component | Data source |
|---|---|---|
| `/wrangler/backfill-squad` | Server → client form | Parses WhatsApp squad announcement text, backfills `squad` rows for a booking; unmatched names can be quick-added as a minimal `inactive` player inline — see `features/squad-backfill.md` |
| `/wrangler/grounds` | Server → `GroundsClient` (client) | `grounds` table — wrangler/admin can edit existing rows, GC/admin can also create new ones; see `features/wrangler-grounds-menu.md` |
 
### Admin Routes (`isAdmin`)
 
| Route | Purpose |
|---|---|
| `/admin` | Matches — merged List / Calendar view (`?view=calendar`), Upcoming / Needs action / Past tabs, click-to-book calendar; `/admin/schedule` redirects here — see `features/admin-matches-view.md` |
| `/admin/bookings/new` | Create confirmed booking or reservation |
| `/admin/bookings/[id]` | Edit, confirm, cancel + WhatsApp notify; Post-Match panel (scorecard upload status, Sync Stats, Apply Fees) |
| `/admin/players` | Full player directory management |
| `/admin/captains` | Captain master data |
| `/admin/tournaments` | Tournament master data (includes `total_league_games` and `cricheroes_points_table_url` inputs) |
| `/admin/soft-blocks/new` | Create reservation (soft block) |
| `/admin/scorecard-backfill` | One-time catch-up UI — fetches scorecards directly from CricHeroes for past matches never uploaded; see `features/post-match-scorecard.md` |
| `/admin/player-reconciliation` | Resolves analytics-DB scorecard `player_name` strings to Hub `players.id` — suggestions, confirm/ignore, "Run Reconciliation Pass"; see `features/player-identity-resolution.md` |
| `/admin/records` | Admin-only inbox of club records broken by a newly synced scorecard — share to the club WhatsApp group or ignore; see `features/record-breaking.md` |
| `/admin/holidays` | Holiday calendar: club wishes (push, pop-up) and holiday weekends for R9; see `features/holidays.md` |
| `/admin/finance` | Club balance sheet (opening figures from the legacy sheet up to 2026, Hub data from 1 Jan 2027), bank balance, manual expense entries; see `features/finance-balance-sheet.md` |
| `/admin/wallet` | Hub for pending fee applications (links to `/admin/bookings/[id]`), player search + full statement/quick top-up/correction, club-wide Credit/Debit transactions table (filter by type, month, kind, player); see `features/wallet-ledger.md` |
 
### `AdminSidebar` — "Hub Views" (added October 2026, rebuilt as real dropdowns later the same month)

`src/components/admin/AdminSidebar.tsx`'s `NAV` array (desktop sidebar +
mobile drawer, shared) is a discriminated union of two entry kinds:
`{ kind: 'link', href, label, icon, exact?, section? }` for a plain
top-level row, and `{ kind: 'group', key, label, icon, section?, children,
invite? }` for a dropdown whose button never itself navigates — only its
`children` (plain `{ href, label, icon, exact? }` rows) do. The admin-only
CRUD/tooling items at the top of the list (Matches, New Booking, Master
Data, Utilities) are all `kind: 'link'`, unchanged from before this
feature.

**First shipped as a flat, always-expanded labeled-section list** (every
Hub Views destination as its own row, grouped only by a `'Hub Views ·
X'` label with no actual collapse/expand behaviour) — corrected the same
month once the rendered sidebar was screenshotted: the ask was for the
admin sidebar to genuinely reproduce `SiteNav`'s own desktop dropdowns
(Matches ▾/Captains' Corner ▾/Stats ▾/Council ⚖/Wrangler ⚒), including
their hover-to-expand interaction, not a flat list standing in for them.

**Desktop — real hover flyouts.** A `kind: 'group'` entry renders as a
`<button>` (not a `<Link>`) inside a `relative` wrapper with
`onMouseEnter`/`onMouseLeave` toggling one shared `hoverGroup: string |
null` state (keyed by the group's own `key`, so only one flyout is ever
open at a time — simpler than `SiteNav`'s five independent booleans since
a sidebar never needs two flyouts open side by side). The flyout panel
itself is `absolute left-full top-0` — it opens to the *right* of the
sidebar column into the main content area, rather than below the trigger
the way `SiteNav`'s top-bar dropdowns do, since a vertical sidebar has no
room to expand downward without shoving every row below it down the page.
Same `bg-white dark:bg-ink-2 border border-[#D4C9B0] dark:border-ink-5
rounded shadow-xl z-50` treatment as `SiteNav`'s own panels.

**Mobile — click-to-expand accordion, not hover.** Touch has no hover
state, so the mobile drawer's `kind: 'group'` entries instead toggle a
`mobileGroup: Record<string, boolean>` map on tap (`▸` rotates to `▾`
when expanded), with children indented under a left border — the
touch-native equivalent of the desktop flyout, not a separate design.

**Council ⚖'s `invite` flag** renders the shared `GenerateInviteItem`
component (imported directly, not reimplemented) at the bottom of its
flyout/accordion, exactly where `SiteNav`'s own Council ⚖ dropdown
renders it — same component, same `mobile` prop switching between its two
render branches.

**Deduped, not reproducing every role-gated repeat.** `SiteNav` repeats
`/opponents` and `/wrangler/grounds` across more than one of its dropdowns
because different viewers (captain vs GC vs wrangler) reach the same
destination from different menus; `AdminSidebar`'s groups keep that same
repetition verbatim (so the admin sees the identical menu shape a
captain/GC/wrangler would) rather than deduping it away — the earlier flat
version deliberately deduped to one row per route, but the corrected,
true-dropdown version restores the duplication since it's now mirroring
real menu *structure*, not just a destination list.

**Replaced, not kept alongside, the old standalone "The Dugout" section**
(`/admin/dugout/kit-room`, labeled "Store Orders") — that page and
`/dugout/store-orders` turned out to be the exact same feature
(`AdminKitRoomClient`, same `isAdmin || isGC` gate, same `jersey_orders`
query) shipped twice under two different page shells, one under
`AdminLayout` and one under `SiteNav`. Council ⚖'s own "Store Orders"
child now points at `/dugout/store-orders` instead, so nothing was lost by
dropping the duplicate link. `/admin/dugout/kit-room/page.tsx` itself was
left in place (not deleted) — it's simply unreachable from any nav now,
a known, harmless orphan rather than a route someone might still have
bookmarked being pulled out from under them.

**Active-state / mobile-bottom-bar-label matching** no longer walks `NAV`
directly — a flattened `ALL_LEAVES` array (every `kind: 'link'` entry plus
every group's `children`, group buttons themselves excluded since they
never navigate) is what `path.startsWith()`/`===` checks run against.
Items needing care against this prefix-match check (`exact: true` for
anything that's a real path-prefix of another entry in the list, so the
broader entry's `startsWith` doesn't mask the more specific one first):
`'/'`, `'/dugout'`, and `'/captains-corner'` (Squad Selection, inside the
Captains' Corner group) — every other path in the app technically "starts
with" `/`, and `/dugout/store-orders`/`/captains-corner/unavailable-dates`
etc. would otherwise be shadowed by their parent's bare prefix check. Any
future addition to this list that's itself a path-prefix of another entry
needs the same treatment.

---
 
## 5. API Routes
 
### Public APIs
 
| Endpoint | Method | Auth | Purpose |
|---|---|---|---|
| `/api/availability` | GET | None | Slot availability grid with booking rules applied |
| `/api/grounds` | GET | None | Grounds list (`id, name, maps_url, hospital_url`) — displayed on public fixture cards. Writes are not public: POST is `isGC \|\| isAdmin` (create), PATCH is `isWrangler \|\| isAdmin` (edit) — see `features/wrangler-grounds-menu.md` |
| `/api/tournaments/[id]/organiser-reserve` | POST | None — the app's first unauthenticated write route | Organiser self-service: reserves one exact `{game_date, slot_time, format}` slot-bucket suggestion as a 48h `soft_block`; only when `tournaments.organiser_self_service` is true; rate-limited (`organiserWrite`); re-validates R1–R7 live — see `features/organiser-self-service.md` |
| `/api/tournaments/[id]/organiser-next-slot` | POST | None | Read-only lookup for the "Not available" step on one slot bucket — `publicRead` rate limit, nothing written |
| `/api/tournaments/[id]/organiser-attach-url` | POST | None | Attaches a CricHeroes URL to a hold this same flow created; never flips status to `confirmed` — notifies GC for a manual one-click admin confirm |
 
### Player APIs
 
| Endpoint | Method | Auth | Purpose |
|---|---|---|---|
| `/api/player-availability` | GET, POST, DELETE | Player session | Upsert own Y/O/E/L availability (**N removed** — blank = not available); guards: wallet dues block, `checkFreeze()` (blanket Thu lock + squad `pending_approval`/`approved`/`announced`); captains/GC/admin bypass freeze; DELETE also bypasses freeze for a player clearing their own existing `L` specifically (self-withdrawal exception, POST stays fully blocked regardless of response — see `features/player-availability.md` §10); auto-reactivation; audit log |
| `/api/players/[id]` | PATCH | Own session (allowlisted fields) | Self-edit profile fields; `wallet_balance`, `is_captain`, `status` silently dropped |
| `/api/milestones/unseen` | GET | Any signed-in, non-expelled member | Broadcast feed for the milestone recognition modal — every `milestone_achievements` row since this player's own `milestones_seen_at` cursor; see `features/milestone-recognition.md` |
| `/api/milestones/mark-seen` | POST | Own session | Advances the signed-in player's own `milestones_seen_at` cursor to now; player_id and timestamp always server-derived |
| `/api/birthdays/today` | GET | Any signed-in, non-expelled member | Broadcast feed for the birthday wishes modal — players whose `dob` falls on today's IST date, gated on the viewer's own `birthday_wishes_seen_date` cursor; see `features/birthday-wishes.md` |
| `/api/birthdays/mark-seen` | POST | Own session | Advances the signed-in player's own `birthday_wishes_seen_date` cursor to today; player_id and date always server-derived |
| `/api/wallet/transactions` | GET | Own (any signed-in player with a `playerId`), or admin via `?player_id=`/`?scope=all` | Whole bank statement, own by default; `scope=all` is the filtered club-wide ledger (`offset`-paged, with totals); feeds `/wallet` and, in admin mode, `/admin/wallet`; see `features/wallet-ledger.md` |
 
### Notification preferences API

| Endpoint | Method | Auth | Purpose |
|---|---|---|---|
| `/api/notification-preferences` | GET, PUT | Own session | Read/save the player's "My Notifications" choices (muted keys + followable tournaments); locked groups not storable — see `features/notification-preferences.md` |

### Captain APIs
 
| Endpoint | Method | Auth | Purpose |
|---|---|---|---|
| `/api/squad` | GET, POST | Captain or Admin | Fetch squad; save draft (delete-and-reinsert pattern) |
| `/api/squad/submit` | POST | Captain or Admin | Flip draft → `pending_approval` |
| `/api/squad/announce` | POST | Captain or Admin | Flip approved → `announced` (requires prior GC approval) |
| `/api/captain-availability` | GET, POST | Captain or Admin | Override player availability — flat route, **not** nested under `/api/captain/`; `AddPlayerPanel` proxy flow; audit log |
| `/api/player/future-availability` | GET, POST, DELETE | Captain or Admin, non-expelled | Mark/clear `'L'` (only) on a date/slot without a real booking yet — no wallet-dues/freeze guards (neither applies before a booking exists); POST accepts a single slot or `whole_day: true` (fans out to all 4 slot_times); feeds the tournament share page's suggestion engines only; GET also takes an admin-only `?player_id=` to look up another captain's rows (writes always stay under the caller's own session `playerId`, regardless); see `features/player-future-availability.md` §6.1 |
| `/api/availability/weekend` | GET | Captain or Admin | Powers Captains Corner grid |
| `/api/squad/[booking_id]` | GET | Captain / GC / Admin / Family session | Returns squad with `phone` field conditionally included server-side by tier |
 
### Opponent master APIs (captain / GC / wrangler / admin writes)

| Endpoint | Method | Auth | Purpose |
|---|---|---|---|
| `/api/opponents` | GET | Any signed-in, non-expelled member | Master list with aliases + match counts, plus the unlinked-spellings queue with fuzzy suggestions |
| `/api/opponents` | POST, PATCH | Captain / GC / wrangler / admin | Create / edit an opponent (name, marquee, CricHeroes team URL, notes); Zod-validated, `captainWrite` rate limit — see `features/team-stats.md` §5 |
| `/api/opponents/link` | POST | Captain / GC / wrangler / admin | Link a raw `opponent_name` spelling to an opponent — writes `opponent_aliases`, back-fills `bookings.opponent_id` |

### Player absence API

| Endpoint | Method | Auth | Purpose |
|---|---|---|---|
| `/api/players/[id]/absence` | PUT | Captain / GC / admin | Record or clear why a player is inactive (injured, family/personal, work/abroad, left the club, unknown) — appends a `player_absences` row; see `features/player-directory.md` §8 |

### GC APIs
 
| Endpoint | Method | Auth | Purpose |
|---|---|---|---|
| `/api/gc/weekend-review` | PATCH | GC or Admin | `approved` → `pending_approval` → `approved`; `returned` → `draft` |
 
### Match History & Scorecard APIs
 
Access here is genuinely mixed per-route rather than one role — see
`features/post-match-scorecard.md` for the full picture.
 
| Endpoint | Method | Auth | Purpose |
|---|---|---|---|
| `/api/matches/history` | GET | Any signed-in, non-expelled member | Paginated past-match list; computes `can_upload`, `can_verify`, `top_performers`, `roles_complete`, `scorecard_status`, `ground` join server-side |
| `/api/matches/history/[bookingId]` | GET | Any signed-in member | Squad detail for one booking |
| `/api/matches/history/[bookingId]/scorecard` | GET | Any signed-in member | Full batting/bowling/fielding/team_list/fall_of_wickets/opponent_fall_of_wickets — stats aren't sensitive |
| `/api/matches/history/[bookingId]/roles` | PATCH | GC/admin/wrangler | Correct C/VC/WK post-hoc |
| `/api/matches/history/[bookingId]/tournament` | PATCH | Admin | Reassign tournament post-hoc |
| `/api/matches/[id]/scorecard` | POST | Captain/VC (own booking) or wrangler/admin | Manual PDF upload — streamed progress, `%PDF` magic-byte + 10MB validation |
| `/api/admin/sync-match-stats` | POST | Captain/VC (own booking) or wrangler/admin | Manual "Sync Stats" trigger — despite the `/admin/` path, **not** admin-only; re-derives the per-booking squad check server-side |
| `/api/matches/[id]/verify-scorecard` | POST | Captain/VC (own booking), wrangler/admin, or this match's own resolved top performer (own booking only) | Marks a synced scorecard as manually checked against CricHeroes; requires `status IN ('synced','fees_applied')`, blocked while flagged — see `features/post-match-scorecard.md` §14/§15 |
| `/api/matches/[id]/flag-reconciliation` | POST, DELETE | POST: captain/VC (own booking), wrangler/admin, or this match's own resolved top performer (own booking only). DELETE: admin only | POST reports a stats discrepancy with a required note, re-queuing the booking into the backfill pipeline; DELETE clears the flag without reprocessing (false-alarm override) |
| `/api/admin/matches/[id]/post-match` | GET, DELETE | Admin | Admin Post-Match panel feed; DELETE resets a stuck/wrong upload |
| `/api/admin/scorecard-backfill` | GET, POST | Admin | One-time catch-up: list eligible bookings, process one per POST |
| `/api/admin/player-reconciliation` | GET, POST | Admin | Resolves analytics-DB `player_name` strings to Hub `players.id` — GET buckets pending names, POST confirms/ignores/reconciles; see `features/player-identity-resolution.md` |
| `/api/fees/apply` | POST | Admin | Pre-existing — applies match fees, sets `scorecard_uploads.status = 'fees_applied'`. Always manual, never triggered by the scorecard automation |
| `/api/fees/apply` | PATCH | Admin | Corrects an already-`fees_applied` booking's fee split at the match level — recomputes per-player shares and posts one adjusting ledger entry per affected squad member; never mutates original debit rows, never reverts `scorecard_uploads.status`. See `features/post-match-scorecard.md` §6.1 |
 
### Admin APIs
 
| Endpoint | Method | Auth | Purpose |
|---|---|---|---|
| `/api/bookings` | GET, POST, PATCH, DELETE | Admin | Booking CRUD | PATCH clears availability rows when game_date or slot_time changes; POST/PATCH both accept an optional `overrides: {rule, reason}[]` for admin-only R1-R6 bypass — see §7.1
| `/api/bookings/reserve` | POST | Admin | Create soft_block reservation |
| `/api/soft-blocks` | GET, POST | Admin | Internal-reason holds (Club Event / Knockout / etc.); accepts optional `tournament_id`/`format` — when present, runs the full `validateBooking()` engine (R1–R7) instead of the bare slot-taken check, and returns an R7 `conflict` payload if placing a Knockout hold finds an earlier slot already taken that day — see `features/knockout-day-protection.md` |
| `/api/validate` | POST | Admin | Live rule validation during booking form entry; accepts optional exclude_id to exclude current booking from R4 self-conflict on edit
| `/api/captains` | GET, POST, PATCH | Admin | Captain master data |
| `/api/tournaments` | GET, POST, PATCH | Admin | Tournament master data; PATCH also used by `InlineGameCountEditor` in Tournament Planner to update `total_league_games`; POST/PATCH both handle `cricheroes_points_table_url`, `intended_formats` (`features/tournament-planner.md` §3.1), `tentative_start_date` (§3.2), and `pitch_type` (server-validated against the enum, `features/team-stats.md` §6); PATCH also toggles `organiser_self_service` (opt-in for `features/organiser-self-service.md`) |
| `/api/players` | GET, POST, PATCH | Admin | Full player directory management |
| `/api/wallet/transactions` | POST | Admin | Wallet top-up/debit — writes an immutable `wallet_transactions` row, then updates `players.wallet_balance`; optional `created_at` for backdating; see `features/wallet-ledger.md` |
| `/api/wallet/transactions` | PATCH | Admin | Corrects an existing transaction (amount/type/reason/notes/date), logging the pre-edit values to `wallet_transaction_edits` and adjusting `players.wallet_balance` by the delta the correction introduces. Refuses a genuine amount/type change on any row carrying `booking_id` (a match-fee split share) — see `features/wallet-ledger.md` §3 and `features/post-match-scorecard.md` §6.1 |
| `/api/wallet/opening-balance` | PATCH | Admin | Sets or clears (`amount: null`) a player's "Brought Forward" statement override |
| `/api/wallet/transfers` | POST | Admin | Player-to-player sponsorship — debits `sponsor_player_id`, credits `beneficiary_player_id` by the same amount, linked via `wallet_transfers`; see `features/wallet-ledger.md` §14 |
| `/api/admin/finance/entries`, `/bank-balance`, `/opening` | POST/DELETE, POST, PUT | Admin | Manual balance-sheet entries, bank balance, opening figures; see `features/finance-balance-sheet.md` |
| `/api/admin/record-breaks` (+ `/[id]` PATCH) | GET, PATCH | Admin | Record-break inbox: list, and mark a break shared / ignored / pending; see `features/record-breaking.md` |
| `/api/admin/record-book` | GET | Admin | Every current club record — the baseline new scorecards are checked against ("Current records" tab of `/admin/records`); see `features/record-breaking.md` §3.1 |
| `/api/admin/dues` | GET, POST | Admin | Players with a negative wallet balance; POST records a WhatsApp reminder; see `features/dues-reminders.md` |
| `/api/admin/holidays`, `/api/admin/holidays/[id]` | GET, POST; PATCH, DELETE | Admin | Holiday calendar; see `features/holidays.md` |
| `/api/holidays/mark-seen` | POST | Own session | Dismisses today's holiday wishes pop-up |
| `/api/admin/fee-reminders` | GET | Admin | Every currently fee-pending booking (scorecard synced, fee configured, squad announced, not yet applied/externally-reconciled) — feeds the admin-only fee reminder modal, and `/admin/wallet`'s pending-fees section; see `features/fee-reminders.md` |
| `/api/admin/wallet/export` | GET | Admin | Downloadable wallet report (`.xls`, no new npm dependency) for `/admin/wallet`'s top-right "⬇ Export" menu — a Summary sheet (player + balance) and a Detailed sheet (player, transaction, running total); see `features/wallet-ledger.md` §16 |
 
### Family Auth APIs *(Planned — U-24)*
 
| Endpoint | Method | Auth | Purpose |
|---|---|---|---|
| `/api/family-auth/login` | POST | None (rate-limited by IP) | Phone number matched against `emergency_contact_phone` for squad players on a booking; issues booking-scoped session cookie |
 
### Cron / System APIs
 
| Endpoint | Method | Auth | Purpose |
|---|---|---|---|
| `/api/cron/expire-reservations` | GET | `CRON_SECRET` bearer | Daily at 18:30 UTC — delete expired `soft_block` rows |
| `/api/cron/lock-availability` | GET | `CRON_SECRET` bearer | Fires daily (Vercel Hobby can't restrict cron by day-of-week — see `limitations.md`); route itself gates to Thursday IST via an in-code check before blanket-locking all confirmed Sat/Sun bookings for the upcoming weekend |
| `/api/cron/backfill-scorecards` | GET | `CRON_SECRET` bearer | Twice daily, 13:00 & 19:00 IST, GitHub Actions only — no `vercel.json` entry as of 2026-09-28, see below (moved off 07:00 on 2026-08-01 — no games are played 19:00–07:00 IST, so that slot was dead time; the morning slot itself moved 12:00→13:00 IST on 2026-08-08) — fetches scorecards directly from CricHeroes for past unsynced bookings, self-healing (queries *all* backlog, not just yesterday), capped at 3/run; see `features/post-match-scorecard.md` |
| `/api/cron/sync-player-status` | GET | `CRON_SECRET` bearer | Daily at 02:00 IST — recomputes every non-expelled player's `active`/`inactive` status from 42-day availability signal; see `features/gc-players.md` |
| `/api/cron/availability-nudge` | GET | `CRON_SECRET` bearer | Sun–Wed at 20:45 IST — personalised push reminders for `nextLockWeekend` gaps; see `features/availability-nudge.md` |
| `/api/cron/dues-reminder` | GET | `CRON_SECRET` bearer | Saturdays ~10:53 IST, GitHub Actions only: one push a week to players owing ₹100+; see `features/dues-reminders.md` |
| `/api/cron/holiday-wishes` | GET | `CRON_SECRET` bearer | Hourly 02:07–12:07 IST, GitHub Actions only; sends nothing before 8 AM IST, then once: today's holiday wishes push; see `features/holidays.md` |
| `/api/cron/reservation-expiry-reminders` | GET | `CRON_SECRET` bearer | Hourly, GitHub Actions only — no `vercel.json` entry, since Vercel Hobby rejects the whole deploy for any sub-daily cron — alerts every admin 24h/12h/1h before a `soft_block` reservation's `reserved_until` deadline, so they can nudge the organiser before the slot auto-expires; see `features/reservation-expiry-reminders.md` |

> **GitHub Actions backstop (added 2026-07-16):** Vercel Hobby's own cron
> scheduler was confirmed unreliable in production — `lock-availability` and
> `backfill-scorecards` both had zero evidence of ever firing on schedule
> (see `limitations.md` and `pending-backlog.md` S-8). All five crons above
> now have a matching workflow in `.github/workflows/cron-*.yml` that calls
> the same endpoint with the same `CRON_SECRET` on the same intended
> schedule, using GitHub Actions' own scheduler instead of Vercel's. Every
> route is idempotent, so it's safe for both schedulers to fire — a
> same-day double-invocation is a no-op. Requires `CRON_SECRET` to also be
> set as a GitHub repo secret (Settings → Secrets and variables → Actions).
> `reservation-expiry-reminders` (added September 2026) was the first
> exception — it runs from its GitHub Actions workflow **only**, with no
> `vercel.json` entry: Hobby rejects the entire deployment if any cron is
> scheduled more often than daily (this blocked every deploy from #318 to
> #322); see `features/reservation-expiry-reminders.md` §5.
> `backfill-scorecards`'s own `vercel.json` entry was removed the same way
> on 2026-09-28, after Render's edge (Cloudflare) started rate-limiting
> this route's outbound calls to the analytics microservice — with GitHub
> Actions already reliably covering both daily slots, the Vercel-side entry
> was redundant request volume against a route that was actively being
> throttled; see `features/post-match-scorecard.md`'s Cloudflare-429
> incident write-up and `limitations.md`.
 
---
 
## 6. Database Schema
 
### Core Tables (Live)
 
#### `bookings`
Primary scheduling record.
 
| Column | Type | Notes |
|---|---|---|
| `id` | uuid PK | Auto-generated |
| `game_date` | date | Saturday or Sunday only |
| `slot_time` | text | `07:30` · `10:30` · `12:30` · `14:30` |
| `format` | text | `T20` · `T30` · null for soft_block |
| `status` | text | `confirmed` · `soft_block` · `cancelled` |
| `tournament_id` | uuid FK | → `tournaments.id` |
| `venue` | text | Match ground name |
| `opponent_name` | text | Opposing team |
| `match_id` | text | CricHeroes match reference |
| `cricheroes_url` | text | Direct CricHeroes match link |
| `match_time` | text | Actual start time (may differ from slot). Admin booking form defaults this to the chosen `slot_time` once a slot is picked, unless already saved or manually overridden — see §8.1 |
| `match_stage` | text | Free-text narrative stage ("Tournament Opener", "Semi Final") — never parsed as a signal |
| `stage_type` | text | `league` · `knockout` · NULL (unclassified, treated as league) — structured flag for Team Record's League/Knockout split, set from the admin form (defaults to `league` on a new booking as of September 2026); migration 076 — see `features/team-stats.md` §4 |
| `opponent_id` | uuid FK | → `opponents.id`, nullable; derived server-side from `opponent_name` via `opponent_aliases` on create/edit, or linked on `/opponents`; migration 077 |
| `is_practice` | boolean | `NOT NULL DEFAULT false` — per-booking practice-game override, additive to `tournaments.is_practice` (a match counts as practice when either is true); set from the admin form's "🎯 Practice Game" checkbox; migration 078 — see `features/practice-games.md` |
| `reserved_until` | timestamptz | 48 hr expiry for `soft_block` |
| `organiser_name` | text | External organiser (reservations) |
| `organiser_phone` | text | WhatsApp for expiry warnings |
| `notes` | text | Internal admin notes — never shown publicly |
| `availability_locked` | boolean | Freeze flag; blocks all player writes (POST + DELETE); captains/GC/admin bypass. Set by three triggers (additive): Thursday cron at 08:00 IST for all confirmed Sat/Sun slots; GC submission (squad reaches `pending_approval`+); or `POST /api/squad` saving a non-empty draft for a booking in the weekend currently open for selection. See `features/player-availability.md` §10 |
| `created_at` / `updated_at` | timestamptz | Auto-managed |
 
**Unique constraint:** `UNIQUE(game_date, slot_time) WHERE status != 'cancelled'`
 
#### `captains`
`id, name, active, player_id (FK → players.id), captain_since (date), inactive_since (date), created_at`

- `player_id` — links SCD captain record to players table. Enables CricHeroes URL, photo, and identity joins. Nullable for legacy rows.
- `captain_since` — date the player was promoted as captain (backfilled from created_at for legacy rows)
- `inactive_since` — date the captain was marked inactive. NULL while active.
 
#### `tournaments`
`id, name, organiser_name, organiser_contact, active, total_league_games, vc_captain_id, cricheroes_points_table_url, organiser_self_service, is_practice, intended_formats, tentative_start_date, pitch_type, is_one_day, created_at`
> `total_league_games` — used by Tournament Planner for bandwidth and pace signals. `vc_captain_id` — links the vice-captain for this tournament (FK → `captains.id`); used in share card and bandwidth view. `cricheroes_points_table_url` — optional URL to the CricHeroes points table for this tournament; when set, the tournament name renders as a hyperlink on fixture cards (`FixturesCard.tsx`) and the Tournament Planner page (`TournamentPlannerClient.tsx`), helping captains and players track standings. `organiser_self_service` — boolean, default `false` (migration `053_tournament_organiser_self_service.sql`); per-tournament opt-in for the public organiser reserve/decline flow on the share page — see `features/organiser-self-service.md`. `is_practice` — boolean, default `false` (migration `054_tournament_is_practice.sql`); set `true` only on the "Practice games" umbrella tournament so its matches are excluded from leaderboard/player-stats aggregates by default — see `features/leaderboard.md` §10. `intended_formats` — nullable `text[]` (migration `069_tournament_intended_formats.sql`, `CHECK (intended_formats IS NULL OR intended_formats <@ ARRAY['T20','T30'])`); admin-declared format(s) for a tournament with zero confirmed bookings yet, set from `/admin/tournaments`. Used only as the slot-distribution/suggestion fallback (`resolveActiveFormats()`, `src/lib/slotTargets.ts`) in place of the previous unconditional "assume both T20 and T30" — see `features/tournament-planner.md` §3.1. Ignored the moment a real booking exists; never affects R1–R8 booking validation itself. `tentative_start_date` — nullable `date` (migration `070_tournament_tentative_start_date.sql`); admin-declared expected start date, set from `/admin/tournaments`. Feeds only `computeSuggestionWindow()` (`src/lib/suggestedSlots.ts`) — anchors and sizes the suggestion horizon (`total_league_games / 2` months, at "2 games a month") for a tournament with zero bookings yet — see `features/tournament-planner.md` §3.2. A past-or-today value is treated as unset; never affects R1–R8 validation itself. `pitch_type` — `'Matted' | 'Astro' | 'Turf'`, nullable (migration `079_move_pitch_type_to_tournaments.sql`; briefly lived on `grounds` via migration `078` first, moved the same day); admin-set from `/admin/tournaments`, feeds the Team Record page's Pitch Type filter/split/then-by dimension — tournament-level rather than ground-level because a ground's surface can change over time but a tournament runs on one surface for its whole duration; see `features/team-stats.md` §6. `is_one_day` — boolean, default `false` (migration `093_move_one_day_to_tournaments.sql`); every game is played on one day (festival/holiday cups); admin-set on `/admin/tournaments`, feeds Team Record's One Day / Regular filter and split — see `features/team-stats.md` §4.1.
 
#### `opponents` / `opponent_aliases`
`opponents`: `id, name (unique on lower(btrim)), is_marquee, cricheroes_team_url, notes, created_by, created_at, updated_at`.
`opponent_aliases`: `id, opponent_id FK, alias (unique on lower(btrim)), created_by, created_at`.
Canonical opponent identity behind Team Record's head-to-head and marquee list; every raw `bookings.opponent_name` spelling maps to one opponent via an alias. Managed on `/opponents` by captains/GC/wranglers. RLS: `opponents` public SELECT (names already public on fixture cards), `opponent_aliases` service role only. Migration `077_opponents_master.sql` — see `features/team-stats.md` §5.

#### `grounds`
`id, name, maps_url, hospital_url` — joined into fixture cards and squad announcement text. Managed at `/wrangler/grounds` (not `/admin/*`) — create is `isGC || isAdmin`, edit is `isWrangler || isAdmin`; see `features/wrangler-grounds-menu.md`.
 
### Sprint 2 Tables (Live)
 
#### `players`
Full member directory.
 
| Column | Notes |
|---|---|
| `id` | uuid PK |
| `name` | Admin-managed |
| `gmail_id` | OAuth matching key |
| `whatsapp` | Player-editable (with country code) |
| `dob`, `jersey_name`, `jersey_number`, `blood_group` | Player-editable |
| `primary_skill`, `secondary_skill` | Player-editable (17 options) |
| `cricheroes_url` | Player-editable — **drives CricHeroes hyperlinks throughout the app** |
| `cricheroes_player_id` | Server-derived only, never client-writable — numeric CricHeroes profile ID auto-extracted from `cricheroes_url` on save; see `features/player-identity-resolution.md` §3.1 |
| `photo_url` | Set from Google OAuth on first sign-in |
| `wallet_balance` | Admin-managed only via `POST`/`PATCH /api/wallet/transactions` — excluded from `/api/players`' PATCH allowlist; shown amber if negative |
| `wallet_opening_balance` / `wallet_opening_balance_note` / `wallet_opening_balance_set_by` / `wallet_opening_balance_set_at` | Nullable; admin override for the wallet statement's "Brought Forward" line (`NULL` = auto-computed) — see `features/wallet-ledger.md` §5 |
| `dues_override` / `dues_override_at` | Admin-managed; lets a player with a negative balance still mark availability until the end of the IST month it was switched on in. Read via `src/lib/duesOverride.ts`, never directly; see `features/dues-override.md` |
| `inducted_on`, `referred_by` | Admin-managed |
| `is_captain`, `is_gc` | Admin-managed; surface as JWT token flags |
| `is_wrangler` | Admin-managed; surfaces as `token.isWrangler`. Grants scorecard upload/sync for any match plus `/wrangler/backfill-squad` — see `features/post-match-scorecard.md` |
| `is_vc` | *(Planned U-23)* Vice-captain flag — grants access to emergency contacts |
| `status` | `active` / `inactive` / `expelled` |
| `active` | boolean |
| `emergency_contact_name` | *(Planned U-22)* Player-editable; visible to Captain/VC/GC/Admin only — excluded from general API response |
| `emergency_contact_phone` | *(Planned U-22)* Used by family auth phone matching; never returned to client |
| `emergency_contact_relation` | *(Planned U-22)* |
| `home_location_url` | *(Planned U-16)* Google Maps share link; shown only if `home_location_consent = true` |
| `home_location_consent` | *(Planned U-16)* Default false; controls carpool visibility to squad members |
| `matchcard_call_consent` | *(Planned U-25)* Controls whether fellow players (not family/captain) see call button |
 
**RLS:** Full lockdown — no anon or authenticated SELECT policy. All access via service role through API routes only.
 
#### `availability`
`id, player_id FK, booking_id FK, response (Y/O/E/L), created_at, updated_at`
> N removed — blank row = no response (player is not available or hasn't responded).
**RLS:** Full lockdown — same pattern as `players`.
 
#### `squad`
`id, booking_id FK, player_id FK, status, is_captain, is_vc, is_wk, created_at`
**Unique constraint:** `UNIQUE(player_id, booking_id)`
 
**Status machine:** `draft → pending_approval → approved → announced` (with GC return path back to `draft`)
 
#### `scorecard_uploads`
`id, booking_id FK (unique), match_id, status, uploaded_by FK, uploaded_at, fees_applied_at, fees_applied_by FK, error_message, verified, verified_by FK, verified_at, needs_reconciliation, reconciliation_note, reconciliation_flagged_by FK, reconciliation_flagged_at`
`status` enum: `pending_parse → parsed → synced → fees_applied`, forward-only. One row per booking. **RLS enabled, no anon/authenticated policies** — service role only (fixed 2026-07-15, was previously disabled — see `features/post-match-scorecard.md` §5). See that doc for the full lifecycle and why `fees_applied` is always a separate manual step. `verified`/`needs_reconciliation` are two independent, mutually-exclusive flags added by migration `051_scorecard_verification_reconciliation.sql` — layered on top of `status`, never rewinding it and never touching `fees_applied` — see `features/post-match-scorecard.md` §14.
 
#### `scorecard_reconciliation_log`
`id, booking_id FK, action ('flagged'|'resolved'), note, actor_id FK (nullable — null = system, e.g. an auto-resolve on re-sync), created_at`
Immutable audit trail for the verify/reconciliation flow above, same insert-only pattern as `availability_audit`. **RLS enabled, no anon/authenticated policies.** Migration `051_scorecard_verification_reconciliation.sql`.
 
#### `booking_rule_overrides`
`id, booking_id FK, rule ('R1'..'R6'), rule_message, reason, overridden_by FK (nullable), overridden_by_email, created_at`
Immutable audit trail for admin-only R1–R6 overrides — see §7.1. One row per overridden rule per booking. **RLS enabled, no anon/authenticated policies.** Migration `052_booking_rule_overrides.sql`.
 
#### `match_stats_cache`
`match_id PK, booking_id FK, match_result, team_total/wickets/overs, opponent_total/wickets/overs, opponent_name, ground, tournament_name, match_date, batting/bowling/fielding/team_list/fall_of_wickets (jsonb arrays), synced_at, synced_by FK`
Read-through cache of the separate analytics Supabase project — source of truth stays there. **RLS enabled, no anon/authenticated policies** (same fix as above). See `features/post-match-scorecard.md`. `fall_of_wickets` — migration `071_match_stats_cache_fall_of_wickets.sql` — mirrors the analytics DB's own `fall_of_wickets` table (§ below), raw facts only; see `features/partnerships.md` for the derivation this feeds.
 
#### `fee_exemptions`
Full lockdown RLS. Joined to `players` in admin view.

#### `wallet_transactions`
`id, player_id FK, booking_id FK (nullable), type ('debit'|'credit'), amount, reason, notes, created_by, created_at, edited_at, edited_by`
Immutable ledger — one row per `players.wallet_balance` change, written by
`POST /api/wallet/transactions` (admin adjustments) and `/api/fees/apply`
(match fee debits). `edited_at`/`edited_by` (migration
`072_wallet_statement_corrections.sql`) flag a row corrected via
`PATCH /api/wallet/transactions` — the row is still never blindly
overwritten; see `features/wallet-ledger.md` §3 and `wallet_transaction_edits`
below. **RLS enabled, no anon/authenticated policies** — service role only.

#### `wallet_transaction_edits`
`id, transaction_id FK, edited_by, edit_reason, old_type, old_amount, old_reason, old_notes, old_created_at, created_at`
Immutable audit trail, one row per admin correction to a `wallet_transactions`
row — captures every pre-edit value. Migration `072_wallet_statement_corrections.sql`.
**RLS enabled, no anon/authenticated policies.**

#### `match_fee_corrections`
`id, booking_id FK, base_fee, total_before, total_after, changes (jsonb — per-player
before/after/action), corrected_by FK (nullable), corrected_by_email, correction_reason,
created_at`
Immutable audit log — one row per `PATCH /api/fees/apply` correction *event*
(recomputing an already-`fees_applied` booking's per-player split and
adjusting every affected squad member's wallet). Distinct from the
per-player adjusting entries themselves, which live in `wallet_transactions`
as ordinary, append-only ledger rows. Migration `075_match_fee_corrections.sql`.
See `features/post-match-scorecard.md` §6.1. **RLS enabled, no
anon/authenticated policies** — service role only.

#### `membership_fee_charges`
`id, player_id FK, booking_id FK (nullable, ON DELETE SET NULL), wallet_transaction_id FK (nullable, ON DELETE SET NULL), year, quarter, amount, created_at`
One row per player per calendar quarter charged the ₹250 quarterly
membership fee — `UNIQUE(player_id, year, quarter)` is the idempotency
guard, checked by a plain `INSERT` (never upsert) before any wallet debit
happens; see `features/wallet-ledger.md` §12. Detected and charged
automatically inside `syncMatchStatsForBooking()` the moment a player's
first role-fulfilling (batted/bowled/fielding dismissal) match of the
quarter syncs — no admin review step, unlike match fees. The resulting
`wallet_transactions` debit row deliberately omits `booking_id` (kept only
here) to avoid colliding with `/api/fees/apply`'s "already applied" guard.
Migration `073_membership_fee_charges.sql`. **RLS enabled, no
anon/authenticated policies** — service role only.

#### `record_breaks`
`id, booking_id FK, record_key, scope_key, title, scope_label, holder, display, prev_holder, prev_display, game_date, opponent_name, message, status ('pending'|'shared'|'ignored'), decided_by, decided_at, created_at`
`UNIQUE(booking_id, record_key, scope_key)`. Club records broken by a synced scorecard, detected in `syncMatchStatsForBooking()`; admin-only inbox, shared to WhatsApp or ignored by the admin. Migration `088_record_breaks.sql`. **RLS enabled, no anon/authenticated policies.** See `features/record-breaking.md`.

#### `dues_reminders`
`id, player_id FK, channel ('push'|'whatsapp'), week_start, balance, status, error_message, sent_by, created_at`
Log of dues reminders; a partial unique index on `(player_id, week_start)` for pushes is the once-a-week guard. RLS on, service role only. Migration `094_dues_reminders.sql`; see `features/dues-reminders.md`.

#### `holidays`
Holiday calendar behind club wishes and rule R9. RLS on, service role only. Migration `095_holidays.sql`, which also adds `players.holiday_wishes_seen_date`; see `features/holidays.md`.

#### `wallet_transfers`
`id, sponsor_player_id FK, beneficiary_player_id FK, amount, reason, sponsor_transaction_id FK (nullable), beneficiary_transaction_id FK (nullable), created_by, created_at`
Admin-recorded player-to-player wallet sponsorship — links the debit
(sponsor) and credit (beneficiary) `wallet_transactions` rows a transfer
produces, purely for display/reporting; never itself read to derive a
balance. `CHECK (sponsor_player_id != beneficiary_player_id)`. Admin-only,
same trust model as every other wallet-balance-changing action — see
`features/wallet-ledger.md` §14. Migration `074_wallet_transfers.sql`.
**RLS enabled, no anon/authenticated policies** — service role only.

#### `finance_opening_figures` / `finance_entries` / `organiser_payments` / `finance_bank_balances`
Club balance sheet (migration `091_finance_balance_sheet.sql`): opening figures per period and line, manual entries (soft delete), the amount paid to the organiser per booking (written by `/api/fees/apply`), and bank balance history. RLS on, service role only. See `features/finance-balance-sheet.md`.

#### `notification_preferences`
`player_id FK, key, enabled, updated_at` — PK `(player_id, key)`; a missing row means opted in. Per-player alert choices (reminder days/kinds, new-match tournament follows, club-news items). RLS on, service role only. Migration `089_notification_preferences.sql`; see `features/notification-preferences.md`.

#### `player_absences`
`id, player_id FK, reason ('injured'|'family_personal'|'work_abroad'|'left_club'|'unknown', NULL = cleared), expected_return, note, recorded_by FK, recorded_by_email, created_at`
Append-only; newest row per player is the current reason they're inactive (`players.status` is cron-managed and records no reason). Written by captain/GC/admin from the Inactive filter on `/players`. **RLS enabled, no anon/authenticated policies** — service role only. Migration `087_player_absences.sql`; see `features/player-directory.md` §8.

#### `player_future_availability`
`id, player_id FK, game_date, slot_time, response ('Y'|'O'|'E'|'L'), updated_at`
`UNIQUE(player_id, game_date, slot_time)`. Slot-level "I already know I
can't lead a game" marker for dates without a real booking yet — captain-
only, `L` only at the application layer (the CHECK constraint itself still
allows the wider set; only the API route and Zod schema enforce `L`-only —
see `features/player-future-availability.md` §2). **RLS enabled, no
anon/authenticated policies** — same blanket-deny pattern as
`availability`/`fee_exemptions`. Migration `067_player_future_availability.sql`.
Feeds the suggestion engines' captain-availability exclusion and R8's
exact-slot warning (§7). No carryover into `availability` — removed when
the feature narrowed to captains-only (see the feature doc §5).

#### `milestone_achievements`
`id, player_id FK, booking_id FK (nullable, ON DELETE SET NULL), milestone_type ('runs'|'wickets'|'dismissals'), milestone_value, year, achieved_at`
Idempotent log of club-wide milestone recognitions (500/750/1000 runs,
50/75/100 wickets, 50/75/100 dismissals per calendar year), detected inside
`syncMatchStatsForBooking()` on every scorecard sync (manual or the
automated cron). **`UNIQUE(player_id, milestone_type, milestone_value,
year)`** guarantees a re-sync never double-logs. RLS enabled, no
anon/authenticated policies — service role only. Migration
`059_milestone_achievements.sql`. Also adds `players.milestones_seen_at`
(the per-player "seen" cursor for the broadcast modal). See
`features/milestone-recognition.md`.

#### `match_performance_achievements`
`id, player_id FK, booking_id FK (nullable, ON DELETE SET NULL), performance_type ('century'|'half_century'|'five_wicket_haul'|'three_wicket_haul'|'five_dismissals'), value, achieved_at`
Single-match performance highlights, alongside the season milestones above
— a century/half-century in one innings, a five- or three-wicket haul, five-
plus fielding dismissals in one match. Detected inside
`syncMatchStatsForBooking()` from the same match's own batting/bowling/
fielding rows already fetched for the sync — no extra round trip. **`UNIQUE
(player_id, booking_id, performance_type)`** — deduped per match, not per
year, since a player can repeat the same performance_type across different
matches in a season. RLS enabled, no anon/authenticated policies — service
role only. Migration `060_match_performance_achievements.sql`. Shares the
same broadcast modal and `players.milestones_seen_at` cursor as
`milestone_achievements`. See `features/milestone-recognition.md`.

#### `players.birthday_wishes_seen_date`
`date`, nullable — added by migration `065_birthday_wishes_seen_date.sql`.
Per-player "seen today" cursor for the birthday wishes broadcast modal.
Unlike `milestones_seen_at` this is a plain date, not a timestamp, and has
no companion achievement table — "today's birthdays" is re-derived fresh
from `players.dob` on every request rather than detected-and-logged once.
See `features/birthday-wishes.md`.

### Planned Tables (Future Sprints)
 
| Table | Sprint | Purpose |
|---|---|---|
| `family_sessions` | U-24 | Booking-scoped phone-verified sessions for family emergency access; expires at match end |
| `match_participation` | Sprint 4 | Who played in each match |
| `match_fees` | Sprint 4 | Fee totals and organiser payment status |
| `player_dues` | Sprint 4 | Individual dues and payment history |
 
---
 
## 7. Booking Rules Engine
 
All rules live in `src/lib/validation.ts`. Called from both the API (on save) and the client (live feedback during form entry).
 
| Rule | Label | Type | Description |
|---|---|---|---|
| R1 | Weekend Capacity | Error | Max 3 confirmed games per Sat–Sun weekend |
| R2 | Captain Conflict | Warning (overridable) | Captain leading another tournament is already booked this weekend |
| R3 | Tournament Monthly Limit | Error | Max 2 confirmed games per tournament per calendar month |
| R4 | No Duplicate Slot | Error | Same `game_date` + `slot_time` cannot be double-booked |
| R5 | T30 Format Clash | Error | T30 at 07:30 blocks 10:30; T20 at 10:30 blocks 12:30. Not checked between two games of the same one-day tournament (`tournaments.is_one_day`) — see `features/team-stats.md` §4.1 |
| R6 | 12:30 Overlap | Error | Any game at 12:30 blocks 10:30 and 14:30; T20 at 14:30 blocks 12:30 |
| R7 | Knockout Day Priority | Warning when placing the knockout hold itself; Error otherwise (overridable) | Once a booking on a date carries the Knockout `block_reason`, no other booking may take a slot at or before it that day — see `features/knockout-day-protection.md` |
| R8 | Captain Unavailable For This Slot | Warning (never blocking) | Tournament's leading captain has marked `player_future_availability` response `L` for this exact `game_date`+`slot_time` — see `features/player-future-availability.md` |
| R9 | Holiday Weekend | Warning at 1 confirmed game; Error at 2 (overridable) | A weekend stretched by a holiday takes at most 2 confirmed games, holiday included — see `features/holidays.md` |
 
**Valid slot/format combinations:**
 
| Format | Valid Slots |
|---|---|
| T30 | 07:30, 12:30 |
| T20 | 07:30, 10:30, 14:30 |

### 7.1 Admin-only rule overrides (added July 2026)

Since admin is the only role that ever books a game, any of R1/R3/R4/R5/R6
(the hard-error rules — R2 was already a non-blocking warning) can be
overridden on a per-rule basis from `/admin/bookings/new` and
`/admin/bookings/[id]`, each override requiring its own reason that's
logged permanently. This exists for cases like a certain-to-happen
knockout/semifinal needing to go live on the Hub (so players can mark
availability) while a clashing game is still pending cancellation with its
organiser — not a general-purpose bypass.

- **UI** — `src/components/admin/RuleCheckStrip.tsx`, a shared horizontal
  R1-R6 chip row placed directly above the Confirm/Save button on both
  pages (moved off the old vertical sidebar/mid-form panel so pass/fail is
  visible right where the admin commits). A failing rule's chip gets an
  "Override" toggle; toggling it opens a required reason textarea (min 3
  characters). `ruleChecksAllPassed()` in the same file is the shared gate
  used for the Confirm/Save button's `disabled` state — a rule counts as
  clear once it's `pass`/`warn`, or `fail` with a reason typed.
- **`POST /api/bookings`** (create) — accepts `overrides: {rule, reason}[]`
  (Zod-validated, `bookingRuleOverridesSchema` in `src/lib/schemas.ts`).
  `validateBooking()` takes a 6th `overriddenRules: Set<string>` param and
  splits its raw error list into still-`blocking` errors (only these fail
  `result.valid`) vs `overridden` ones — only rules that *actually* fired
  get logged, regardless of what the client sent. On successful insert, one
  `booking_rule_overrides` row is written per overridden rule; if that
  insert fails, the just-created booking is deleted and the request 500s —
  a booking created by bypassing a rule must never exist without its
  reason logged.
- **`PATCH /api/bookings/[id]`** (edit) — this route has never re-run
  `validateBooking()` server-side (edits aren't rule-checked the way
  creates are — a pre-existing gap, not changed here). Its `overrides`
  field is therefore a best-effort *acknowledgement* log only: the client
  freezes the rule message it displayed (since the server doesn't
  recompute one here) and a log-write failure doesn't block the save,
  since nothing was actually blocked to begin with. The Confirm button
  (reservation → confirmed) was also changed to gate on `!allPassed`,
  which it didn't before — previously it ignored rule state entirely.
- **Reopening an already-overridden booking** — `GET /api/bookings/[id]`
  also returns `overrides: Record<rule, reason>`, the latest logged reason
  per rule from `booking_rule_overrides`. The edit page seeds both its live
  `overrides` state and a `loggedOverrides` snapshot from this, so the
  reason box is pre-filled instead of the admin having to retype it every
  time they reopen the booking; the existing rule-check effect still prunes
  any rule that isn't genuinely failing anymore. `handleSave` diffs
  `overrides` against `loggedOverrides` and only sends rules that are new or
  whose reason text actually changed — otherwise every unrelated field edit
  would re-log an identical override row on each save.
- **`booking_rule_overrides`** — `supabase/migrations/052_booking_rule_overrides.sql`.
  One row per overridden rule per booking: `rule`, `rule_message` (frozen
  at override time), `reason`, `overridden_by` (nullable FK to `players`,
  since `isAdmin` doesn't require a `players` row — see §9), and
  `overridden_by_email` (always present, durable identity either way).
  RLS enabled, no anon/authenticated policies — service role only, same
  blanket-deny pattern as every other table in this app.
 
---
 
## 8. Key Feature Flows
 
### 8.1 Booking & Reservation Flow
```
Admin → /admin/bookings/new
  → Validate rules (R1–R9) via /api/validate (live)
  → Match Start Time auto-fills to the chosen slot_time once a slot is picked
  → POST /api/bookings → DB write (service role)
  → [soft_block] reserved_until = now() + 48hr
  → [confirmed] WhatsApp notify buttons (organiser + captain) — on /admin/bookings/[id]
  → Cron at 18:30 UTC deletes expired soft_blocks
```

> **WhatsApp notify buttons (added August 2026) — live on the edit/confirm
> page, not the create page.** `/admin/bookings/[id]`'s "📲 Notify via
> WhatsApp" panel is where these actually are — `/admin/bookings/new`
> itself has no notify UI at all, and a booking created there as
> `confirmed` directly (never having been a reservation) never captures an
> `organiser_phone`, so the organiser button only ever lights up for the
> reservation → confirm path. Message wording is built by
> `src/lib/bookingNotify.ts` (`buildOrganiserWhatsAppUrl()` /
> `buildCaptainWhatsAppUrl()`), shared so the two messages can't drift:
> - **Organiser** message now includes a link to this tournament's public
>   share page (`/tournament-planner/share/[tournamentId]`) — "track your
>   tournament's schedule and next open slots anytime on the Hub" — built
>   client-side via `window.location.origin`, so an organiser gets a
>   standing link to check status themselves instead of only a one-off
>   confirmation text.
> - **Captain** message already included the CricHeroes URL when set
>   (`\nCricHeroes: ${url}`) — unchanged, just moved into the shared
>   module; falls back to a destination-free `wa.me` link when the captain
>   has no WhatsApp number on file.
> - **`handleConfirm()` no longer auto-redirects.** Every other save on
>   this page still does the original "✓ Saved successfully" +
>   1.5s-then-`router.push('/admin?saved=1')` — but confirming a
>   reservation used to do the exact same thing, giving the admin barely
>   enough time to notice the Notify buttons exist before being sent back
>   to the dashboard. A `justConfirmed` flag now keeps the admin on the
>   page instead, with a "🎉 Game booked!" banner on the Notify panel and a
>   manual "Done — Back to Dashboard" button — `booking.status` itself
>   isn't refetched after the PATCH, so the header/badge/message wording
>   all read `isConfirmed || justConfirmed` rather than the (locally
>   stale) `booking.status` alone.

> **Match Start Time default (added July 2026, changed 31 Jul 2026):** both
> `/admin/bookings/new` and `/admin/bookings/[id]` auto-fill the Match Start
> Time field to the chosen `slot_time` itself (a local `defaultMatchTime()`
> helper in each page — originally `slot_time + 15 min`, changed to return
> `slot` unmodified after the +15 default was found to be the wrong default
> in practice) the moment a slot is picked — on the edit page this also
> applies on load, for any existing booking whose `match_time` is still
> null. A `matchTimeTouched` flag stops the default from ever overwriting a
> value the admin typed themselves, or one already saved in the DB. This is
> a client-side UX default only — nothing server-side changed, and
> `POST /api/bookings` / `PATCH /api/bookings/[id]` still happily accept
> `match_time: null`. The value feeds straight into the announcement
> reporting-time calc (`match_time − 15 min`) — see
> `features/squad-selection.md` §6, so reporting time is now 15 minutes
> earlier relative to `match_time` than it was under the old +15 default.
> Existing bookings created before this shipped are unaffected until their
> edit page is opened and saved — no DB backfill was run.

> **Opponent name auto-fill from a pasted CricHeroes match URL (fixed
> September 2026, refined same month):** both `/admin/bookings/new` and
> `/admin/bookings/[id]` read the last path segment of a pasted CricHeroes
> match URL (e.g.
> `.../scorecard/26452955/championship-league-edition-iii/spartans-cc-bengaluru-vs-whackers-cricket-club`)
> and split it on `-vs-` to prefill the Opponent field. This used to be two
> separately-inlined copies of the same check, and only the edit page's
> copy lowercased the slug before matching (`teamA.toLowerCase().includes('spartan')`);
> the new-booking page's copy was case-sensitive (`teamA.includes('spartans')`).
> Whenever a CricHeroes slug segment wasn't all-lowercase, the new-booking
> page's check silently failed and fell through to `opponent = teamA` —
> i.e. Spartans' own name landed in the Opponent field, the "Spartans as
> opponent" bug reported live (confirmed against a real booking,
> `match_id 26452955`'s 27 Sep 2026 14:30 game, which had
> `opponent_name = 'Spartans CC Bengaluru'` — corrected directly in the DB
> to `'Whackers Cricket Club'` as a one-off data fix; that same `match_id`
> also has a second confirmed booking on 24 Oct 2026 07:30 for what looks
> like the identical Qualifier 2 fixture — a likely duplicate booking,
> flagged here but not merged/cancelled as part of this fix since only the
> opponent-name bug was in scope). Fixed by extracting one shared,
> case-insensitive `opponentFromMatchSlug()` helper
> (`src/lib/cricheroesMatchUrl.ts`) and using it from both pages.
>
> **Refined the same month** to match against a small known-squad roster
> (`KNOWN_SPARTANS_SLUGS` — "Spartans CC Bengaluru" for real fixtures,
> "Spartans United" for practice/scrimmage games) instead of a bare
> `includes('spartan')` substring, for two reasons: (1) a real opposing
> club whose own name happens to contain "spartan" (e.g. a hypothetical
> "Bangalore Spartans CC") would otherwise be misidentified as us and have
> our own name land in the Opponent field instead of theirs — the original
> fix's residual failure mode, now closed by checking the known roster
> first and falling back to the loose substring check only when *neither*
> side matches it; (2) an intra-club practice match between the club's own
> two squads ("Spartans CC Bengaluru" vs "Spartans United") now correctly
> resolves to the *other* squad's real name as the Opponent field, rather
> than depending on whichever side the old loose check happened to treat
> as "us". `titleCaseWord()` in the same helper also special-cases "CC" so
> it renders as "CC" (not "Cc") in both our own name and any opponent
> club's — a plain per-word `charAt(0).toUpperCase()` pass got this wrong
> for every club with "CC" in its name, ours included.

### 8.2 Player Availability Flow
```
Player → /fixtures → Google sign-in
  → JWT enriched with playerId, isCaptain, playerStatus
  → Y/O/E/L button tap → POST /api/player-availability
  → Guards checked: wallet dues, squad announced, availability_locked
  → Upsert in availability table (service role)
  → If player was inactive → auto-reactivated
  → Button highlights instantly (optimistic UI)
```
 
### 8.3 Squad Selection & Announcement Flow
```
Captain → /captains-corner → SlotCard
  → Selects up to 12 players (hard cap enforced server-side)
  → Assigns C / VC / WK roles
  → POST /api/squad (draft saved — delete-and-reinsert)
  → POST /api/squad/submit → pending_approval
 
GC → /gc-review
  → Sees fairness check (O/E players across slots)
  → PATCH /api/gc/weekend-review → approved or returned
 
Captain → /captains-corner
  → POST /api/squad/announce (requires approved status)
  → Squad visible to all logged-in players on /fixtures cards
  → buildAnnouncementText() → WhatsApp link for Muthu
```
 
### 8.4 CricHeroes Player Hyperlink Pattern
```
players.cricheroes_url (set by player on /profile)
  → Rendered as <a href={cricheroes_url}> wherever player name appears:
      - SelectablePlayerRow in CaptainsCornerGrid (per-slot view)
      - MatrixView column headers (Captains Corner)
      - FixturesCard announced squad panel
      - TournamentPlannerClient — captain name, squad player names (via PlayerNameLink, internal/authenticated)
      - TournamentShareCard — captain name only (public/unauthenticated — plain <a> to the external URL, never PlayerNameLink's playerId branch; see features/organiser-self-service.md)
      - (pending) availability grids, squad announcements
  → e.stopPropagation() prevents link click from triggering checkbox
```
 
### 8.5 CricHeroes Points Table Hyperlink Pattern
```
tournaments.cricheroes_points_table_url (set by admin on /admin/tournaments)
  → Rendered as <a href={cricheroes_points_table_url}> on tournament name wherever it appears:
      - FixturesCard.tsx — tournament name in match card header
      - TournamentPlannerClient.tsx — tournament name in planner section headers
      - TournamentShareCard.tsx — tournament name in the public organiser share page header
  → Falls back to plain <span> if URL is null/empty
  → Helps captains and players track standings directly from the fixture card
  → Migration: 021_tournament_cricheroes_points_url.sql
```
 
### 8.6 Tournament Planner Flow
```
Captain / GC / Admin → /tournament-planner
  → TournamentPlannerClient loads bookings + tournaments (with total_league_games, cricheroes_points_table_url)
  → Captain Bandwidth section:
      - Horizontal bar per captain: completed / scheduled / unbooked games
      - Split by Sat/Sun slots for fairness balancing
      - "Balance remaining" suggestion across under-used slots
  → Per Tournament section (collapsible):
      - Tournament name links to CricHeroes points table if URL is set
      - League games: completed (collapsible) + scheduled
      - Average gap in weeks between consecutive games displayed per game + overall
      - Pace signal: Good / Nudge to schedule / Ask to slow down
      - Pre-filled WhatsApp link to organiser when pace action needed
  → Qualifier / Knockout tracking once league completes
```
 
### 8.7 Family Emergency Access Flow *(Planned — U-22 to U-26)*
```
Player → /profile
  → Saves emergency_contact_name / phone / relation
  → Toggles matchcard_call_consent (controls peer call visibility)
 
Family member → /fixtures/[id] (URL shared via club WhatsApp)
  → No Google session → sees "Family Access" panel
  → Enters mobile number → POST /api/family-auth/login
      → Rate-limited by IP (5 attempts / 15 min)
      → Phone matched against emergency_contact_phone for squad players on that booking
      → On match: booking-scoped session cookie issued (expires at match end)
  → Squad panel re-fetched with family tier → full call buttons visible
 
Server-side tier resolution in /api/squad/[booking_id]:
  Public       → no phone field
  Fellow player (no consent) → no phone field
  Fellow player (consented)  → own phone only
  Family session / Captain / VC / GC / Admin → full squad phone fields
```
 
---
 
## 9. Authentication & Security Architecture
 
```
Browser (client components)
    │
    │  fetch('/api/...')   ← only channel to the database
    ▼
Next.js API Routes (server-side)
    │
    ├── createServiceClient()  ← SUPABASE_SERVICE_ROLE_KEY (bypasses RLS)
    │       Used by: auth.ts, all /api/* routes
    │
    └── createClient()         ← NEXT_PUBLIC_SUPABASE_ANON_KEY
            Used by: browser client (no direct DB queries)
```
 
### JWT Token Fields
 
| Field | Source | Purpose |
|---|---|---|
| `playerId` | `players.id` matched by `gmail_id` | Player identity |
| `playerName` | `players.name` | Display name |
| `isCaptain` | `players.is_captain` | Captain-gated routes |
| `isGC` | `players.is_gc` | GC-gated routes |
| `isVC` | `players.is_vc` *(planned)* | VC access to emergency contacts |
| `playerStatus` | `players.status` | Expulsion check |
| `isAdmin` | `ADMIN_EMAILS` env var | Admin — **not from DB** |
| `photoUrl` | `players.photo_url` | Avatar |
 
### RLS Policy Summary
 
| Table | Public SELECT | Authenticated SELECT | Writes |
|---|---|---|---|
| `bookings` | ✅ (non-cancelled only) | ✅ (non-cancelled only) | Service role only |
| `captains` | ✅ | ✅ | Service role only |
| `tournaments` | ✅ | ✅ | Service role only |
| `grounds` | ✅ | ✅ | Service role only |
| `opponents` | ✅ | ✅ | Service role only — see `features/team-stats.md` §5 |
| `opponent_aliases` | ❌ Locked | ❌ Locked | Service role only |
| `players` | ❌ Locked | ❌ Locked | Service role only |
| `availability` | ❌ Locked | ❌ Locked | Service role only |
| `fee_exemptions` | ❌ Locked | ❌ Locked | Service role only |
| `squad` | ❌ *(RLS must be enabled before public exposure)* | ❌ | Service role only |
| `scorecard_uploads` | ❌ Locked | ❌ Locked | Service role only *(RLS enabled 2026-07-15 — was previously disabled, see `features/post-match-scorecard.md` §5)* |
| `scorecard_reconciliation_log` | ❌ Locked | ❌ Locked | Service role only |
| `match_stats_cache` | ❌ Locked | ❌ Locked | Service role only *(same fix, same date)* |
| `booking_rule_overrides` | ❌ Locked | ❌ Locked | Service role only — see §7.1 |
| `wallet_transactions` | ❌ Locked | ❌ Locked | Service role only — see `features/wallet-ledger.md` |
| `wallet_transaction_edits` | ❌ Locked | ❌ Locked | Service role only — see `features/wallet-ledger.md` §3 |
| `membership_fee_charges` | ❌ Locked | ❌ Locked | Service role only — see `features/wallet-ledger.md` §12 |
| `wallet_transfers` | ❌ Locked | ❌ Locked | Service role only — see `features/wallet-ledger.md` §14 |
| `family_sessions` *(planned)* | ❌ Locked | ❌ Locked | Service role only |
 
### Security Checklist Status (vibe-security audit)
 
| Check | Status |
|---|---|
| No secrets with `NEXT_PUBLIC_` prefix | ✅ |
| Auth on all admin write routes (`requireAdmin()`) | ✅ |
| IDOR protection on player self-PATCH | ✅ Field allowlist; wallet/is_captain/status silently dropped |
| Cron job protected by bearer token | ✅ `CRON_SECRET` |
| Security headers on all `/api/*` | ✅ `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY` |
| `cricheroes_points_table_url` — read-only URL, no user input trusted client-side | ✅ Admin-only write; rendered as plain `<a href>` |
| Organiser self-service — first unauthenticated write path in the app | ✅ Per-tournament opt-in (`organiser_self_service`, default `false`), rate-limited (`organiserWrite`), every candidate re-validated server-side (R1–R7) at submit time, admin still does the final confirm — see `features/organiser-self-service.md` |
 
---
 
## 10. Environment Variables
 
| Variable | Prefix | Secret? | Purpose |
|---|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Public | No | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Public | No | Supabase anon key (safe — RLS enforced) |
| `SUPABASE_SERVICE_ROLE_KEY` | None | ✅ Yes | Bypasses RLS — server-side only |
| `GOOGLE_CLIENT_ID` | None | No | OAuth client ID |
| `GOOGLE_CLIENT_SECRET` | None | ✅ Yes | OAuth client secret |
| `NEXTAUTH_SECRET` | None | ✅ Yes | JWT signing secret |
| `NEXTAUTH_URL` | None | No | Full deployment URL (required for OAuth callbacks) |
| `ADMIN_EMAILS` | None | No | Comma-separated admin Gmail list |
| `NEXT_PUBLIC_WA_NUMBER` | Public | No | WhatsApp number for organiser links |
| `CRON_SECRET` | None | ✅ Yes | Bearer token for cron job authentication |
| NEXT_PUBLIC_VAPID_PUBLIC_KEY | Public | No | VAPID public key for web push subscriptions |
| VAPID_PRIVATE_KEY | None | ✅ Yes | VAPID private key — server-only, never NEXT_PUBLIC_ |
| VAPID_EMAIL | None | ✅ Yes | Must include mailto: prefix e.g. mailto:foo@gmail.com |
| `ANALYTICS_SUPABASE_URL` | None | No | Separate analytics Supabase project URL — source of truth for match stats |
| `ANALYTICS_SUPABASE_KEY` | None | ✅ Yes | Analytics project's service role key — never anon (caused RLS violations once, see `features/post-match-scorecard.md`) |
| `MICROSERVICE_URL` | None | No | Render URL for the `spartans-python` analytics microservice |
| `MICROSERVICE_SECRET` | None | ✅ Yes | Shared secret for Hub ↔ microservice requests; same value set on Render |
| `NEXT_PUBLIC_PAGE_TRANSITIONS` | Public | No | `on` enables page transitions for everyone (motion Phase 3, `ui-theme.md` "Motion"); unset = off. Per-device override with `?vt=1` / `?vt=0` |
| `CLUB_UPI_ID` | None | ⚠️ Not a secret, but contains a phone number and the repo is public: never commit it or make it `NEXT_PUBLIC_` | Club UPI ID in dues WhatsApp messages and on `/wallet` for every signed-in player — see `features/dues-reminders.md` |
| `WHATSAPP_GROUP_INVITE_URL` | None | ⚠️ Not a secret in the credential sense, but sensitive — never `NEXT_PUBLIC_` | WhatsApp group invite link (`chat.whatsapp.com/...`); returned only in the `POST /api/players/register` response to a just-completed self-registration, never rendered on an unauthenticated page or included in the broadcast welcome push — see `features/push-notifications.md` |
 
### Rules enforced
- No secret is prefixed with `NEXT_PUBLIC_` — secrets never enter the client bundle
- `SUPABASE_SERVICE_ROLE_KEY` is marked as Secret in Vercel
- `.env.local` is in `.gitignore` and never committed
---
 
## 11. File Map — Key Source Files
 
| File | Role |
|---|---|
| `src/lib/auth.ts` | NextAuth config; JWT callback enriches token with player context; email lowercased; Google photo seeded on first sign-in; `session.maxAge` + `jwt.maxAge` aligned to 30 days |
| `src/lib/rateLimit.ts` | Upstash Redis sliding-window rate limiter; `RATE_LIMITS` presets: `playerWrite` (20/min), `captainWrite` (30/min), `adminWrite` (60/min), `publicRead` (100/min) |
| `src/lib/supabase.ts` | Three client factories: browser (anon), server (anon), service (bypasses RLS) |
| `src/lib/validation.ts` | Booking rules engine R1–R9; used by both API and client; `validateBooking()`'s optional `overriddenRules` param splits errors into still-blocking vs admin-overridden — see §7.1; R7 (knockout day priority) — see `features/knockout-day-protection.md`; R8 (captain unavailable for this slot, non-blocking) — see `features/player-future-availability.md` |
| `src/components/admin/RuleCheckStrip.tsx` | Shared horizontal R1-R6 rule-check row + admin override UI, used by both `/admin/bookings/new` and `/admin/bookings/[id]`; `ruleChecksAllPassed()` is the shared Confirm/Save button gate — see §7.1 |
| `src/middleware.ts` | Route protection; redirects unauthenticated/unauthorised requests |
| `src/app/fixtures/page.tsx` | Main fixtures server component; fetches bookings, availability, squad; includes `cricheroes_points_table_url` in tournament select |
| `src/app/captains-corner/page.tsx` | Captain-only server page; feeds `CaptainsCornerGrid` |
| `src/app/gc-review/page.tsx` | GC-only server page; scoped to the next two rolling weekends (same `weekKey()` grouping as `/captains-corner`, not a fixed calendar week — see `features/squad-selection.md`); renders one `GCReviewClient` block per weekend |
| `src/app/gc/feedback/page.tsx` + `src/components/gc/GCFeedbackClient.tsx` | `/gc/feedback` — GC-collected feedback campaigns; campaign picker, per-player claim/collect/view flow — see `features/gc-feedback.md` |
| `src/app/admin/` | All admin pages (dashboard, new/edit booking, players, captains, tournaments) |
| `src/components/admin/AdminSidebar.tsx` | Admin-only desktop sidebar + mobile drawer nav (`AdminLayout`'s chrome, not `SiteNav`); `NAV`'s "Hub Views" block (below Utilities) is the admin's shortcut into every player-facing route — see the `AdminSidebar` — "Hub Views" note in §4 above |
| `src/app/admin/layout.tsx` + `src/components/admin/AdminSidebar.tsx` | Shared `/admin/**` chrome (top bar, desktop sidebar, mobile bottom bar/drawer) — converted to Light/Dark/System alongside `/admin/scorecard-backfill` (September 2026, see `features/post-match-scorecard.md` §8 and `ui-theme.md`'s Light/Dark/System section); every other `/admin/**` page body is still dark-only, an accepted seam matching the `SiteNav`/`MobileTabBar` precedent |
| `src/components/admin/DashboardBookingsTabs.tsx` | `/admin` dashboard's Upcoming/Past bookings tabs (`AdminPastMatchesPanel` backs the Past tab, paginated by `/api/admin/bookings/past`). Past tab gained the same combined-weekend `DateChipSlider` quick filter Upcoming Matches (`/fixtures`) and Past Matches (`/matches/history`) use — layered on top of the existing month stepper (`groupDatesIntoChips()` over whatever month's bookings are currently loaded; resets on month change), purely client-side, no new API param. See `features/post-match-scorecard.md` §8's matching note on `/admin/scorecard-backfill`, which got the identical treatment in the same pass. |
| `src/components/fixtures/FixturesCard.tsx` | Match card display; squad panel; CricHeroes match link; tournament name links to CricHeroes points table if `cricheroes_points_table_url` set |
| `src/components/fixtures/FixturesWeekend.tsx` | Shared weekend state; handles availability API calls |
| `src/components/fixtures/FixturesAvailability.tsx` | Y/N/O/E/L button row; `getBlockReason()` validation |
| `src/components/captains/CaptainsCornerGrid.tsx` | Per-slot and matrix views; squad selection; CricHeroes player links; `AddPlayerPanel` proxy flow |
| `src/app/api/captain-availability/route.ts` | Captain proxy availability override — flat route (not nested under `/api/captain/`); audit log |
| `src/app/api/tournaments/route.ts` | Tournament CRUD; POST explicitly destructures `cricheroes_points_table_url`/`pitch_type` (validated against the enum); PATCH spreads full body, with an added `pitch_type` enum guard when the field is present |
| `src/components/admin/GCReviewClient.tsx` | Fairness check table; per-slot approval panels |
| `src/app/tournament-planner/page.tsx` | Captain/GC/Admin server page — feeds `TournamentPlannerClient`; caps `.in()` at 100 booking IDs (S-4 partial fix); admin-only knockout qualification nudge + existing-hold lookup — see `features/knockout-day-protection.md` |
| `src/app/tournament-planner/share/[tournamentId]/page.tsx` | Public server page (`dynamic='force-dynamic'`, no ISR cache) — `TournamentShareCard` for WhatsApp sharing with tournament organisers; branches between `getSuggestedOpenDates` and `getSuggestedSlotDates` based on `tournament.organiser_self_service` — see `features/organiser-self-service.md` |
| `src/components/tournament-planner/TournamentPlannerClient.tsx` | Bandwidth meter, per-tournament pace timeline, `InlineGameCountEditor` (admin-only inline edit of `total_league_games`), WhatsApp nudge links; tournament name links to CricHeroes points table if URL set; admin-only knockout awareness block |
| `src/components/tournament-planner/TournamentShareCard.tsx` | Public-facing single tournament slot-balance card; `count/target` per-slot display; tournament name links to CricHeroes points table if `cricheroes_points_table_url` set (§8.5); renders `OrganiserSelfService` when the tournament has self-service enabled |
| `src/components/tournament-planner/OrganiserSelfService.tsx` | Public, unauthenticated per-slot-bucket reserve/decline/attach-URL widget — see `features/organiser-self-service.md` |
| `src/lib/slotTargets.ts` | Shared `distributeSlotTargets()` / `ALL_SLOTS` / `SlotKey` — used by the share card and the slot-bucket suggestion engine |
| `src/lib/suggestedSlots.ts` | `getSuggestedOpenDates()` (day-level, non-self-service tournaments — public share page only, the internal GC/Admin panel that also used this was removed, see `features/player-future-availability.md` §7); `getSuggestedSlotDates()` / `findNextSlotDate()` (per-slot-bucket, self-service tournaments); both factor in the tournament captain's `player_future_availability` (day-level whole-day exclusion for the former, exact-slot R8 warning for the latter two); `computeSuggestionWindow()` (shared anchor/horizon helper driven by `tentative_start_date`/`total_league_games`, see `features/tournament-planner.md` §3.2); `upcomingWeekendDates()` (plain Sat/Sun date list, feeds `/captains-corner/unavailable-dates`) |
| `src/app/api/player/future-availability/route.ts` | GET/POST/DELETE — captain-only, `L`-only mark/clear on a date/slot without a real booking yet; GET's `?player_id=` admin-only cross-player lookup; see `features/player-future-availability.md` §6.1 |
| `src/app/captains-corner/unavailable-dates/page.tsx` | Captain-only page — hard-redirect gate, filters the 16-week horizon down to open dates/slots via `computeSlotStatus()` (same slot-status engine as `/api/availability`, so a slot blocked by an adjacent game running over is excluded too, not just a direct booking); reachable via the "Captains' Corner ▾" nav dropdown; admin-only captain picker branch (`?captainId=`) |
| `src/components/captains/UnavailableDatesPanel.tsx` | Captain-facing UI — toggle-only (mark/clear `L`), whole-day quick action, scoped to only the open slots the server sends it; read-only when an admin is viewing another captain's dates via `viewingPlayerId` |
| `src/components/captains/CaptainPicker.tsx` | Admin-only dropdown on the Unavailable Dates page — switches which captain's calendar is shown via `?captainId=` |
| `src/components/schedule/ClashArrow.tsx` | Shared `getArrowDirection()`/`ArrowIcon` — directional-arrow convention for a blocked/clash slot, used by `ScheduleGrid.tsx` and `UnavailableDatesPanel.tsx` |
| `src/lib/familyAuth.ts` | *(Planned U-24)* `validateFamilySession()` — re-queries `family_sessions` table; never trusts cookie value alone |
| `src/lib/announcement.ts` | `buildSquadAnnouncement()` — WhatsApp message builder |
| `src/lib/bookingNotify.ts` | `buildOrganiserWhatsAppUrl()` / `buildCaptainWhatsAppUrl()` — shared message builders for `/admin/bookings/[id]`'s Notify panel; organiser message includes the tournament share page link, captain message includes the CricHeroes URL when set — see §8.1 |
| `src/lib/cricheroesMatchUrl.ts` | `opponentFromMatchSlug()` — shared, case-insensitive opponent-name guess from a pasted CricHeroes match URL's `<teamA>-vs-<teamB>` slug, matched against a known-squad roster (`KNOWN_SPARTANS_SLUGS`: "Spartans CC Bengaluru" + "Spartans United") rather than a bare "spartan" substring; used by both `/admin/bookings/new` and `/admin/bookings/[id]` — see §8.1 |
| `supabase/migrations/` | All schema migrations as SQL files — source of truth for DB state |
| `vercel.json` | Cron job config + security headers |
| src/lib/webpush.ts | Web push utility — sendPushToPlayer(playerId, payload); VAPID init inside function; 410 cleanup; notifyGCs()/notifyAllSubscribed()/notifyAdmins() broadcast helpers |
| src/app/api/push/subscribe/route.ts | POST — saves browser push subscription; player_id from session only |
| `src/lib/feeReminders.ts` | `resolvePendingFee()`/`getPendingFeeBookings()`/`notifyFeeReminderIfPending()` — match fee payment reminder eligibility, shared by the push trigger, the admin modal, and `/admin/wallet`'s pending-fees section; see `features/fee-reminders.md` |
| `src/lib/reservationExpiryReminders.ts` + `src/app/api/cron/reservation-expiry-reminders/route.ts` | `checkAndSendReservationExpiryReminders()` — 24h/12h/1h admin push reminders before a `soft_block` reservation's `reserved_until` deadline; see `features/reservation-expiry-reminders.md` |
| `src/lib/matchFeeSplit.ts` | `computeMatchFeeSplit()` — shared per-player fee/units/exemption computation used by both `POST` (apply) and `PATCH` (correction) `/api/fees/apply`; see `features/post-match-scorecard.md` §6.1 |
| `src/app/api/wallet/transactions/route.ts` | GET (own/admin/`scope=all`, paginated, Brought Forward calc), POST (top-up/debit), PATCH (admin corrections) — see `features/wallet-ledger.md` |
| `src/app/api/wallet/opening-balance/route.ts` | PATCH — admin override of a player's Brought Forward line |
| `src/app/api/wallet/transfers/route.ts` | POST — admin-recorded player-to-player sponsorship transfer; see `features/wallet-ledger.md` §14 |
| `src/app/wallet/page.tsx` + `src/components/wallet/WalletStatementClient.tsx` | `/wallet` — player's own bank-statement view; the client component is reused in `admin` mode by `/admin/wallet`, including its "🎁 Sponsor" player-to-player transfer action — see `features/wallet-ledger.md` §14 |
| `src/lib/walletExport.ts` + `src/app/api/admin/wallet/export/route.ts` + `src/components/admin/WalletExportMenu.tsx` | `/admin/wallet`'s top-right "⬇ Export" menu — downloadable `.xls` (Summary + Detailed sheets), no new npm dependency — see `features/wallet-ledger.md` §16 |
| `src/app/admin/wallet/page.tsx` | Admin wallet hub — pending fee applications, player search + drill-down, club-wide feed |
| `src/components/admin/FeeReminderModal.tsx` + `src/components/ui/GlobalFeeReminderModal.tsx` | Admin-only "fees pending" reminder modal, mounted once in the root layout |
| public/sw.js | Service worker — PWA caching + push notification display + notificationclick handler |
| `src/app/matches/history/page.tsx` + `src/components/matches/MatchHistoryClient.tsx` | `/matches/history` — past-match list, `MatchHistoryCard` (result badge, subtle sync status, ground/CricHeroes links, Did-not-bat line) |
| `src/app/api/matches/[id]/scorecard/route.ts` | Manual scorecard PDF upload — streamed progress, per-booking captain/VC or wrangler/admin auth |
| `src/app/api/matches/[id]/verify-scorecard/route.ts` | Marks a scorecard verified against CricHeroes — per-booking auth via `canActOnScorecard()` (captain/VC/wrangler/admin, or this match's own top performer); see `features/post-match-scorecard.md` §14/§15 |
| `src/app/api/matches/[id]/flag-reconciliation/route.ts` | POST reports a stats discrepancy (Zod-validated note), re-queuing into the backfill pipeline; DELETE is an admin-only clear-without-reprocessing override |
| `src/lib/scorecardAuth.ts` | `canActOnScorecard()` — shared per-booking verify/flag auth, includes the top-performer grant; see `features/post-match-scorecard.md` §15 |
| `src/lib/matchTopPerformers.ts` | Resolves a match's top scorer/wicket-taker to a Hub `player_id`; see `features/post-match-scorecard.md` §15 |
| `src/lib/matchStatsSync.ts` | `syncMatchStatsForBooking()` — shared by manual "Sync Stats" and the automated backfill/cron path; calls `autoResolveMatch()` before reading analytics rows (now including `fall_of_wickets`, ordered by `wicket_number`); calls `detectAndLogMilestones()`, `detectAndLogMatchPerformances()`, and `chargeMembershipFeeIfDue()` together as its last data-writing step |
| `src/lib/milestones.ts` | `MILESTONE_THRESHOLDS`, `detectAndLogMilestones()` (season) + `detectAndLogMatchPerformances()` (single-match highlights) — club-wide milestone recognition detection; see `features/milestone-recognition.md` |
| `src/lib/membershipFee.ts` | `chargeMembershipFeeIfDue()` — automatic ₹250 quarterly membership fee debit on a player's first role-fulfilling match of the quarter; called from `syncMatchStatsForBooking()` alongside milestone detection; see `features/wallet-ledger.md` §12 |
| `src/app/api/milestones/unseen/route.ts` + `src/app/api/milestones/mark-seen/route.ts` | Broadcast feed + seen-cursor advance for the milestone recognition modal |
| `src/components/milestones/MilestoneCelebrationModal.tsx` | Club-wide milestone recognition modal |
| `src/components/ui/GlobalMilestoneModal.tsx` | Mounts the modal once per session from the root layout — not from `SiteNav`, which isn't part of a shared layout and remounts per navigation; see `features/milestone-recognition.md` §7.1 |
| `src/lib/birthdays.ts` | `getTodaysBirthdays()` / `todayIST()` / `istDateString()` — birthday-wishes detection off `players.dob`; see `features/birthday-wishes.md` |
| `src/app/api/birthdays/today/route.ts` + `src/app/api/birthdays/mark-seen/route.ts` | Broadcast feed + seen-cursor advance for the birthday wishes modal |
| `src/components/birthdays/BirthdayWishesModal.tsx` | Club-wide birthday wishes modal — reuses `PlayerAvatar`; name links to a destination-free WhatsApp wish message |
| `src/components/ui/GlobalBirthdayModal.tsx` | Mounts the birthday modal once per session from the root layout, alongside `GlobalMilestoneModal` |
| `src/lib/scorecardBackfill.ts` | `backfillOneBooking()` — CricHeroes direct-fetch pipeline; chains parse → sync; never touches fees; also auto-clears a reconciliation flag on a successful re-sync |
| `src/app/api/cron/backfill-scorecards/route.ts` | Daily self-healing cron — see `features/post-match-scorecard.md` |
| `src/app/admin/scorecard-backfill/page.tsx` | One-time admin catch-up UI, client-driven sequential loop |
| supabase/migrations/009_push_subscriptions.sql | push_subscriptions table — one row per player per device |
| `src/lib/playerIdentityResolution.ts` | `resolvePlayerName()` / `backfillPlayerIdForName()` — analytics-DB `player_name` → Hub `players.id` resolution; see `features/player-identity-resolution.md` |
| `src/lib/nameMatch.ts` | Shared Levenshtein fuzzy-match helpers — extracted from `parse-announcement`, reused by player reconciliation |
| `src/app/api/wrangler/quick-add-player/route.ts` | Wrangler/admin-only — creates (or reuses, on an exact name match) a minimal `inactive` player record for a squad-backfill name with no roster match; no welcome push. See `features/squad-backfill.md` §3 |
| `src/lib/cricheroesId.ts` | `resolveCricheroesPlayerId()` / `withCricheroesPlayerId()` — extracts `players.cricheroes_player_id` from `cricheroes_url` on save (direct regex or `chshare.link` redirect-follow); `isCricheroesUrl()` shared with `schemas.ts` validation. See `features/player-identity-resolution.md` §3.1 |
| `src/app/api/admin/player-reconciliation/route.ts` | GET buckets pending scorecard names, POST confirms/ignores/reconciles |
| `src/app/admin/player-reconciliation/page.tsx` | Admin reconciliation UI + "Run Reconciliation Pass" client loop |
| `analytics-db/migrations/001_player_identity_resolution.sql` | Analytics DB (separate project) — `player_id` columns + alias/override/ignore tables |
| `src/app/leaderboard/page.tsx` | `/leaderboard` ("Yours Statistically") — any signed-in, non-expelled member; year/month/tournament/ground/format filters; see `features/leaderboard.md` |
| `src/lib/teamStats.ts` + `src/lib/teamStatsCore.ts` | Team Record data layer — `getTeamMatches()` (server-only fetch) and the pure, client-safe aggregators (`applyFilters`/`summarize`/`splitBy`/`computeRecords`/…); see `features/team-stats.md` §2 |
| `src/lib/opponents.ts` | `normaliseOpponentName()` / `resolveOpponentIdByName()` / `linkSpellingToOpponent()` — opponent master resolution, used by both booking routes and `/api/opponents*` |
| `src/app/team-stats/page.tsx` + `src/components/team/*` + `src/lib/teamStatsFilters.ts` | `/team-stats` — Team Record page; filter panel (chip summary row, desktop aside / mobile bottom sheet, staged apply), scrolling split row, expandable split table — see `features/team-stats.md` §3.1 |
| `src/components/stats/StatsSegmentedTabs.tsx` | "Yours Statistically \| Team Record" two-pill switcher rendered under both `/leaderboard`'s and `/team-stats`'s hero |
| `src/lib/captaincyStats.ts` + `src/lib/captaincyStatsCore.ts` + `src/components/captaincy/*` | Captaincy stats: `/captains-corner/my-players` and the "Under each captain" section on `/players/[id]/stats` (player themselves or GC/admin only). See `features/captaincy-stats.md` |
| `src/app/opponents/page.tsx` + `src/components/opponents/OpponentsClient.tsx` + `src/app/api/opponents/**` | `/opponents` — opponent master + reconciliation queue and its API |
| `src/components/admin/StageTypeToggle.tsx` | League/Knockout toggle on both admin booking forms → `bookings.stage_type` (defaults to `league` on a new booking) |
| `src/components/admin/PracticeToggle.tsx` | Per-booking practice-game checkbox on both admin booking forms → `bookings.is_practice`, additive to `tournaments.is_practice` — see `features/practice-games.md` |
| `src/lib/playerStats.ts` | `getLeaderboard()`, `getPerformances()`, `getPlayerCareerStats()`/`getPlayerSeasonStats()`/`getPlayerMatchHistory()` — shared analytics-DB query layer, also used by Captains' Corner recent-form |
| `src/lib/leaderboardMilestones.ts` | Plain (non-`'use client'`) module — `minGamesThreshold()`, `minDismissalsThreshold()`, `bestBy()`/`bestByAll()`, `totalDismissals()`; deliberately kept free of React/JSX so server-only callers like `leaderboardGlossary.ts` can import it safely — see `features/leaderboard.md` |
| `src/lib/leaderboardGlossary.ts` | Builds the "What do these numbers mean?" entries at the bottom of `/leaderboard`, quoting the real thresholds currently in effect |
| `src/components/leaderboard/LeaderboardMilestones.tsx` | "Overall" tab — milestone cards (tie-inclusive) + year-scoped collapsible Centuries/5-Wicket Hauls bands; see `features/leaderboard.md` |
| `src/components/leaderboard/LeaderboardMonthly.tsx` | "Monthly" tab — single-winner cards + always-open Centuries/Half-Centuries/5-for/3-for panels |
| `src/components/leaderboard/InningsRow.tsx` | Shared clickable-row-to-match-page primitives (`ClickableRow`, `BattingInningsRow`, `BowlingInningsRow`), used by both Milestones and Monthly |
| `src/components/leaderboard/LeaderboardTable.tsx` | Batting/Bowling/Fielding/MVP detailed-columns tabs |
| `src/app/wrangler/grounds/page.tsx` + `src/components/wrangler/GroundsClient.tsx` | `/wrangler/grounds` — grounds management, moved off `/admin/*`; `canAdd`/`canEdit` props gate GC-vs-wrangler UI; see `features/wrangler-grounds-menu.md` |
| `src/app/api/grounds/route.ts` | GET public; POST `isGC \|\| isAdmin`; PATCH `isWrangler \|\| isAdmin` |
 
---
 
## 12. Pending Backlog (Summary)
 
### Captain / Player UX
 
| Task | Priority | Ref |
|---|---|---|
| "taken elsewhere" ghost bug on squad re-edit after GC return (O/E player deselect not clearing `allSelected`) | 🔴 High | U-13 |
| GC Review page — include full `ground` join for announcement text | 🟡 Medium | admin_console |
| Notification to GC when squad submitted for review (WhatsApp/email nudge) | 🟡 Medium | captains_corner |
| Skill role badges (BAT/BOWL/BAT-AR/BOWL-AR) replacing text in squad selection | 🟢 Low | U-18 |
 
### Admin
 
| Task | Priority | Ref |
|---|---|---|
| Admin full schedule view (`/admin/schedule`) | 🟢 Low | admin_console |
| Rule violation badges on admin dashboard | 🟢 Low | admin_console |
| Filter by captain / tournament / month on dashboard | 🟢 Low | admin_console |
| `total_league_games` field on tournament admin form `/admin/tournaments` | ✅ Done | Field is editable both inline in Planner and in admin form |
| CricHeroes points table URL on tournament admin form + fixture card + tournament planner | ✅ Done | `cricheroes_points_table_url` column added; admin form, API route, FixturesCard, TournamentPlannerClient all updated |
 
### Infrastructure
 
| Task | Priority | Ref |
|---|---|---|
| GitHub Org migration (personal → club-owned org) | 🟡 Medium | TDD |
| Vercel Team + Supabase ownership transfer to club Gmail | 🟡 Medium | TDD |
| Seed `players.photo_url` passively on next sign-in (no migration needed) | 🟢 Low | site_navigation |
 
---
 
*Maintained by: Spartans Data Wranglers Team · Coordinator: Muthu, Spartans CC BLR · Last synced: June 2026*

