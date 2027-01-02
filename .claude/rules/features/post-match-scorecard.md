# Post-Match Scorecard Integration

**Spartans Hub · Data Wranglers Integration**
*Prepared: June 2026 · Status: Implemented (July 2026)*

---

## 1. Overview

Match scorecards flow from CricHeroes into the Hub without any manual Python
runs. Two independent paths converge on the same pipeline:

- **Manual upload** — a wrangler, that match's captain/VC, or an admin
  uploads a CricHeroes PDF from the match card on `/matches/history`.
- **Automated fetch** — a daily cron (and an on-demand admin backfill page)
  pulls the PDF directly from CricHeroes's own PDF endpoint, no browser
  automation and no human needed. This was not part of the original plan —
  see Section 3 for why it turned out to be viable after all.

Both paths land in the same `scorecard_uploads` status machine and the same
analytics pipeline. Parsing and syncing stats into the Hub DB are now
seamless end-to-end for the automated path; **applying match fees is a
permanently separate, explicit, manual admin action** — nothing in this
feature ever triggers a wallet debit on its own. See Section 6.

Once a scorecard is synced, a captain/VC/wrangler/admin can additionally
mark it **verified** against the real CricHeroes page, or **flag it for
reconciliation** if something looks wrong — two independent flags layered
on top of the status machine above, never rewinding it. See Section 14.

---

## 2. Permanent Limitations (revised)

> These were the original constraints. One of them turned out to be only
> partially true — see the correction below. Do not re-litigate the ones
> that still hold; do re-litigate assumptions this project already disproved
> once, elsewhere (that's how the CricHeroes one below got fixed).

| Limitation | Status |
|---|---|
| **CricHeroes blocks all automated access** | ⚠️ **Partially wrong — corrected in `limitations.md`.** The scorecard *webpage* is a JS-rendered SPA and is not scraped. But CricHeroes's own PDF endpoint (`pdf.cricheroes.in/scorecard-summary/{match_id}/...`) is a plain HTTP resource that returns a normal 200 with the right headers (`User-Agent`, `Accept`, `Referer: https://cricheroes.in/`) — no browser automation, no login, no rate-limit trouble observed. This is the entire basis for the automated fetch path in Section 3. Manual PDF download remains a fallback for matches this doesn't work for. |
| **Vercel cannot run Python** | ✅ Still true. All parsing stays in `spartans-python`, hosted separately. |
| **Google Drive OAuth not suitable for hosted services** | ✅ Still true. Bypassed — PDFs never touch Drive in the Hub flow. |
| **Supabase free tier — 50MB storage cap** | ✅ Still true, and irrelevant here — PDFs are never persisted in Supabase, only forwarded to the microservice. |

---

## 3. Architecture

### 3.1 Two Repos, Permanently Separate

```
spartans-python  (Python · Render)     spartans-hub  (Next.js · Vercel)
══════════════════════════════════    ══════════════════════════════════
pdf_extractor.py     ← touched        src/app/api/matches/[id]/scorecard
field_config.py      ← touched        src/app/api/admin/sync-match-stats
field_extractors.py  ← untouched      src/app/api/fees/apply (existing)
dismissal_parser.py  ← untouched      src/lib/matchStatsSync.ts
mvp_calculator.py    ← untouched      src/lib/scorecardBackfill.ts
csv_writers.py       ← touched        src/app/api/cron/backfill-scorecards
import_to_supabase.py ← touched       src/app/api/admin/scorecard-backfill
api.py               ← new
```

> **Real bug fixed here, worth knowing if fielding/bowling ever looks empty
> again:** `field_config.py`'s `PDFLayoutConfig.LAYOUT_RULES` originally
> pointed the extractor at PDF pages 2 and 3 for the batting/bowling
> scorecard content. Page 2 is actually the "Playing Squad" page, not a
> scorecard — this silently produced complete batting data (which happened
> to also appear on page 2) but zero bowling/fielding rows every time,
> because the real scorecard content is on pages 3 and 4. Verified against
> a real PDF: 0 → 7 bowlers once corrected. If a future CricHeroes export
> format changes page layout again, this is the first place to check.

> **Hosting note:** the microservice is deployed on **Render**, not Railway
> as originally planned — see the `Render's free/hobby tier spins down after
> inactivity` comment in `src/app/api/matches/[id]/scorecard/route.ts`. Cold
> starts take up to ~30s; every fetch to it carries a 45s client-side
> timeout to absorb that without hanging.

### 3.2 End-to-End Data Flow

```
                         CricHeroes
                             │
        ┌────────────────────┴────────────────────┐
        │ manual PDF download                      │ direct PDF fetch
        ▼                                           │ (Referer + UA headers,
Captain / VC / Wrangler opens match                 │  no browser needed)
in /matches/history                                 │
        │                                            │
        ▼                                            ▼
"Upload Scorecard" → file picker            Twice-daily cron (13:00/19:00
        │                                    IST) or /admin/scorecard-backfill
        ▼                                            │
POST /api/matches/[id]/scorecard             backfillOneBooking()
  (streamed progress events)                  (src/lib/scorecardBackfill.ts)
        │                                            │
        └─────────────────┬──────────────────────────┘
                           ▼
              spartans-python api.py
        (POST /parse-scorecard  — manual path)
        (POST /fetch-and-parse-scorecard — automated path)
                           │
                           ▼
              Analytics Supabase DB
   match_stats / batting_stats / bowling_stats / fielding_stats / team_list
                           │
        ┌──────────────────┴──────────────────┐
        │ manual path: stops at 'parsed'       │ automated path: chains
        │ — admin/wrangler/captain/VC clicks   │ straight into sync — no
        │ "Sync Stats" explicitly              │ separate click needed
        ▼                                      ▼
         syncMatchStatsForBooking()  (src/lib/matchStatsSync.ts)
              — upserts match_stats_cache in Hub DB
                           │
                           ▼
        Result + scorecard visible on /matches/history for everyone
                           │
                           ▼
        Admin explicitly runs POST /api/fees/apply — separate, manual,
        never automated by anything above
```

---

## 4. Data Wrangler Persona (`is_wrangler`)

Unchanged from the original plan — fully implemented, no action needed:

- `players.is_wrangler boolean not null default false` (migration `042_add_wrangler_role.sql`)
- Selected into the JWT in `src/lib/auth.ts`: `token.isWrangler = player?.is_wrangler ?? false`
- Surfaced on the session: `session.user.isWrangler`

### Access matrix (as actually shipped — wider than originally planned)

| Feature | Captain (own match) | VC (own match) | Wrangler | Admin |
|---|---|---|---|---|
| Upload scorecard | ✅ | ✅ | ✅ (any match) | ✅ |
| View completed matches / scorecards | ✅ | ✅ | ✅ | ✅ |
| **Sync stats from analytics DB** | ✅ (own match) | ✅ (own match) | ✅ | ✅ |
| **Verify scorecard / report discrepancy** | ✅ (own match) | ✅ (own match) | ✅ | ✅ |
| Apply match fees | ❌ | ❌ | ❌ | ✅ only |
| Clear a reconciliation flag without reprocessing | ❌ | ❌ | ❌ | ✅ only |
| Run the one-time backfill page | ❌ | ❌ | ❌ | ✅ only |
| Edit an existing ground (maps/hospital link) | ❌ | ❌ | ✅ | ✅ |
| Create a new ground | ❌ | ❌ | ❌ (GC only, not wrangler) | ✅ |

> **Grounds management (added July 2026):** wrangler also covers editing
> the `grounds` master-data table at `/wrangler/grounds`, reached via the
> new "Wrangler ⚒" nav dropdown (`src/components/ui/SiteNav.tsx`) that
> Squad Backfill also moved under. *Creating* a new ground is intentionally
> kept out of the wrangler role — it's GC/admin only, same tier as adding a
> tournament or captain. See `features/wrangler-grounds-menu.md` for the
> full permission split and the nav changes.

> **Change from the original plan:** "Sync stats" was originally admin-only.
> It's now open to the same audience as upload — a match's captain/VC, or
> any wrangler — because there was no reason to make someone wait on an
> admin to unstick a `parsed` scorecard they were already trusted to upload.
> `POST /api/admin/sync-match-stats` re-derives this server-side via the
> identical `squad` table lookup the upload route uses — never trusts the
> client-side gate that decided to show the button.

---

## 5. Database (Hub DB)

### `match_stats_cache` — migration `044_match_stats_cache.sql`
Read-through cache of analytics-DB stats, keyed by `match_id`, FK'd to
`booking_id`. `batting` / `bowling` / `fielding` / `team_list` are `jsonb`
arrays mirroring the analytics DB's column shapes exactly — no separate
per-stat tables in the Hub DB.

### `scorecard_uploads` — migration `045_scorecard_uploads.sql`
One row per booking (`UNIQUE(booking_id)`). `status` is a Postgres enum:
`pending_parse → parsed → synced → fees_applied`, forward-only. Set by
whichever path (manual or automated) is currently acting on that booking.

### RLS — migration `046_enable_rls_scorecard_tables.sql`
> ⚠️ **Both tables were created without RLS enabled** — a real gap, found
> and closed 2026-07-15. Unlike the rest of this app's tables, they were
> fully readable *and writable* via the public anon key until this
> migration. No policies added, matching the established pattern for
> `players` / `availability` / `fee_exemptions` — blanket deny for
> anon/authenticated, service-role-only access. Every read/write to these
> two tables already goes through `createServiceClient()`, so this closes
> the exposure without changing app behaviour.

### `players.is_wrangler` — migration `042_add_wrangler_role.sql`
See Section 4.

> **Repo/DB drift note:** migrations `044`–`046` were applied directly to
> the live project via Supabase MCP and were not checked into this repo
> until this documentation pass (2026-07-15). Same failure class the
> `availability-nudge.md` incident write-up warns about, just inverted —
> *applied* but not *checked in*, rather than the other way round. Always
> cross-check `list_migrations` against `supabase/migrations/*.sql` after a
> session that touched schema.

---

## 6. Status Lifecycle — and why fees are deliberately decoupled

```
pending_parse → parsed → synced → fees_applied
```

| Transition | Trigger | Who |
|---|---|---|
| *(none)* → `pending_parse` | Upload initiated / backfill run started | Upload route or `backfillOneBooking()` |
| `pending_parse` → `parsed` | Microservice parse succeeds | Both paths |
| `parsed` → `synced` | `syncMatchStatsForBooking()` succeeds | **Automatic** on the backfill/cron path; **explicit click** ("Sync Stats") on the manual-upload path |
| `synced` → `fees_applied` | Admin runs `POST /api/fees/apply` | **Always manual, always admin-only, never triggered by anything else in this feature** |

**Why fees stay manual:** past match fees are being handled through a
separate Hub-sheet export/import process, and going forward the club wants
fee application to always be an explicit admin decision — not something a
cron silently does on a schedule. `src/lib/scorecardBackfill.ts` and its
cron caller never call `/api/fees/apply`, by design, and the code comments
say so explicitly to prevent a future edit from "helpfully" wiring it up.

A sync failure on the automated path (e.g. analytics DB not reachable) just
leaves the booking at `parsed` — identical to where a manual upload would
sit before someone clicks "Sync Stats". No new failure-path UI was needed;
the existing admin Post-Match panel and match-card indicator already handle
that state.

**Fees staying manual doesn't mean admins have to remember on their own
(added September 2026).** The moment a sync leaves a booking `synced` with
a real fee configured and a squad announced, admins are pushed an
immediate reminder and nagged by a modal on their next Hub visit until the
fee is actually applied — see `features/fee-reminders.md`. This is a pure
reminder layered on top of the lifecycle above; it never applies a fee
itself, same decoupling as everything else in this section.

**`fees_applied` is still terminal even under a correction (see §6.1).**
Nothing — not a wallet PATCH, not a match-fee correction — ever moves
`scorecard_uploads.status` back off `fees_applied`. Fixing a wrong fee is
a ledger-level operation layered on top of the status machine, never a
rewind of it.

### 6.0.1 Scorecard players missing from the squad are included in the split (fixed November 2026)

**Symptom:** match `28082980` (6 Nov 2026, booking `09774af1…`) showed 11 players in the Apply Match Fee checklist, so the fee was split 11 ways although 12 played. The 12th, scorecard name "John", was correctly reconciled to Kathiresh Kumar (alias in `player_name_aliases`, `player_id` set in the analytics DB and `match_stats_cache`). Reconciliation was fine; he was simply never added to the announced squad, and `computeMatchFeeSplit()` only looked at `squad`.

**Fix:** `computeMatchFeeSplit()` (`src/lib/matchFeeSplit.ts`) now also adds any non-expelled player the synced scorecard credits with batting or bowling (by reconciled `player_id`) who is not in the announced squad. They get `in_squad: false`, the same default of 1 unit and the same exemption check, and appear in the checklist with a "not in squad" tag. Unit overrides are accepted for these ids too; every id is still server-derived. Applies to both Apply (POST) and Correct (PATCH). Adding the player to the squad is still worthwhile for roles and top-performer access; the fee no longer depends on it.

**Data fix (10 Nov 2026):** Kathiresh Kumar was added to this booking's squad directly by SQL (`status = 'announced'`, no C/VC/WK role), so the squad now has 12 rows. Fees had not been applied yet, so no correction was needed.

### 6.0.2 Run out without facing a ball counts as batting (fixed November 2026)

**Symptom:** match `28090623` (7 Nov 2026, booking `36f3558b…`): Ramesh Shanmugamoorthy (captain and keeper) was left out of the Apply Match Fee split as "no role recorded". He was run out for 0 off 0 balls and didn't bowl.

**Cause:** `computeMatchFeeSplit()` counted a batter only when `balls > 0`, so a non-striker run out before facing never counted. Keeping wicket isn't a fee signal.

**Fix:** the batting check now trusts the scorecard row's own `batted` flag (true for him), falling back to `balls > 0` only when the flag is missing; `did_not_bat` rows are still skipped.

### 6.1 Correcting an already-applied match fee (added September 2026)

**Background — how the fee split actually works.** `POST /api/fees/apply`
(dry-run with `confirm: false`, then a second call with `confirm: true`)
derives the fee from `bookings.match_fee_override ?? tournaments.match_fee`,
then splits it across the **announced squad** in whole "shares" (`units`):
a standing `fee_exemptions` row always forces `0` units; otherwise a
player defaults to `1` unit if the synced scorecard shows them batting or
bowling, else `0` (no recorded role ⇒ assumed not to have actually played,
never silently charged). An admin can override any player's units
(0–12 — `2` covers a guest riding on that player's account, say) from the
checklist on `/admin/bookings/[id]`'s Post-Match panel; any row that ends
up diverging from its server-computed default requires a shared reason,
logged to `match_fee_waivers` (`UNIQUE(booking_id, player_id)`, immutable,
distinct from the standing `fee_exemptions` table — a one-off judgment
call for this match only, never leaking into any other booking). The
total fee is divided by the total units (`Math.ceil`) to get a per-unit
price, and each included player is debited `unit_price × their units`, one
`wallet_transactions` row per player, `booking_id`-tagged.

**The gap this closes.** Once `fees_applied`, the only way to fix a wrong
fee used to be `PATCH /api/wallet/transactions` — a single admin
correcting one player's wallet row at a time (see `features/wallet-ledger.md`
§3). In practice a wrong fee is almost never a single-player mistake — the
*base* fee itself was often wrong (the organiser's ground fee got revised,
say), which means every included player's per-unit share needs
recalculating and re-applying across the whole squad, not just one row.
Doing that by hand, one `PATCH` per player, was tedious and error-prone
(easy to mis-key an amount, easy to forget a player).

**`PATCH /api/fees/apply`** — admin-only, rate-limited (`adminWrite`) —
recomputes the split at the match level, the identical way `POST` does
(shared `computeMatchFeeSplit()`, `src/lib/matchFeeSplit.ts`), against the
booking's **current** `match_fee_override`/`tournament.match_fee`, squad,
exemptions, and batted/bowled signals — so if the base fee was corrected
first (editing `match_fee_override` on the booking), or a player's
exemption changed, or the scorecard was re-synced with different
batted/bowled data, the correction reflects all of that, not just a
manually-typed new number.

- **Requires fees to have actually been applied already** — 400s
  ("use Apply Match Fees, not Correct Match Fee") if
  `scorecard_uploads.status !== 'fees_applied'`.
- **Diffs against the current *net* position, not the original debit
  amount** — every `wallet_transactions` row carrying this `booking_id` is
  summed (`debit − credit`) per player first. `booking_id` on a wallet
  transaction is exclusive to match-fee entries in this app (the admin
  top-up/debit route doesn't accept the field at all, and the quarterly
  membership fee deliberately omits it for this exact reason — see
  `features/wallet-ledger.md` §12), so this net is always "what this
  player has actually been charged for this match so far," correct even
  after an earlier correction already ran.
- **Never mutates an existing debit row.** For every player whose
  recomputed share differs from their current net, it inserts one fresh,
  self-descriptive adjusting entry — a `debit` for the shortfall if their
  share went up, a `credit` for the difference if it went down or they were
  removed from the split entirely, a fresh `debit` for their full new share
  if they're newly included. The ledger stays append-only; nothing already
  written is ever edited or deleted. `players.wallet_balance` is adjusted
  by exactly that entry's amount, same as every other wallet write in this
  app.
- **Requires a `correction_reason`** (distinct from `adjustment_reason`,
  which is per-player and only required when a share diverges from the
  default) — logged, along with a `base_fee`/`total_before`/`total_after`
  and a `changes` array (`added`/`removed`/`adjusted` per player), to
  `match_fee_corrections` (migration `075_match_fee_corrections.sql`) —
  one immutable audit row per correction *event*, independent of the
  individual adjusting ledger rows it produced.
- **Never touches `scorecard_uploads.status`** — stays `fees_applied`
  forever, exactly as before. A correction is a ledger-level fix, not a
  re-run of the apply step.
- Each affected player gets a push (`💰 Wallet Debited`/`💰 Wallet
  Credited`) naming the old and new total, linking to `/wallet`.

**UI:** `/admin/bookings/[id]`'s Post-Match panel — once fees are applied,
an "✏️ Correct Match Fee" toggle opens the same include/units checklist the
original apply flow uses, now showing each row's current charged amount
next to its recomputed one (`₹old → ₹new`), plus the squad-wide net change
(additional to collect, or a refund) before confirming.

**A player removed from the squad entirely is still refunded (fixed
September 2026).** The first cut only ever considered players in the
*current* announced squad (via `computeMatchFeeSplit()`) — a player set to
`0` units within an unchanged squad was correctly refunded, but a player
removed from the squad *entirely* after being charged (a squad edit made
after fees were applied, not just a units change) has no row in that
squad array at all, so the diff loop never saw them and never refunded
them. Fixed by resolving such players directly from the ledger instead:
after computing the diff against the current squad, any player with a
nonzero net charge on this `booking_id` who isn't in `computeMatchFeeSplit()`'s
squad array (`orphanIds`) is looked up by `player_id` and always fully
refunded (`old_fee → 0`) via the same adjusting-entry mechanism as every
other row — they owe nothing towards a match they're no longer squadded
for. Surfaced in the dry-run response as `removed_players` (no
include/units controls, since there's no squad row left to attach one to)
and rendered as a distinct amber "No longer in squad — will be refunded"
block in the UI, separate from the include checklist.

**The individual wallet editor can no longer touch a fee-split amount at
all (added September 2026).** Before this, nothing stopped an admin from
opening one player's own wallet row from `/wallet` or `/admin/wallet` and
editing a match-fee debit's `amount` directly via `PATCH
/api/wallet/transactions` — a single-row edit with no notion that the
figure being changed was one share of a squad-wide split, so it could
never recompute or re-propagate to the rest of the squad, silently
desyncing that one player's charge from what everyone else was actually
charged. `PATCH /api/wallet/transactions` now refuses any request that
would genuinely change `amount` or `type` on a row carrying `booking_id`
— checked against the *resulting* value, not just whether the field was
present in the request (the client always resends the current type/amount
alongside a reason-only edit, so "field present" alone would have wrongly
blocked a cosmetic fix too). `reason`/`notes`/`created_at` stay editable
on such a row exactly as before — only the money-moving fields are
blocked. `WalletStatementClient.tsx`'s edit form mirrors this (Type/Amount
disabled, an inline note pointing at "Correct Match Fee" on the booking
page) but the server check is the real gate. See
`features/wallet-ledger.md` §3 and §15.

**The Post-Match panel's fee breakdown lists one row per player, not one
per ledger entry (fixed September 2026).** The panel's "Fees Applied"
section (`GET /api/admin/matches/[id]/post-match`) originally fetched
every `debit`-type `wallet_transactions` row for the booking and listed
each one as its own line, sourced by `player_id` + `amount` with no
aggregation — correct back when a booking could only ever have exactly
one debit row per player, but once a match-fee correction can add a
second adjusting entry for the same player (§ above), the same name
started appearing twice in the list (their original share, then the
adjusting entry, as two separate lines an admin had to add up by hand),
and a `credit` (refund) row was silently dropped entirely since the query
only ever selected `type = 'debit'`. Fixed by fetching every
`wallet_transactions` row for the booking regardless of type, netting
`debit − credit` per `player_id`, and showing one line per player with
their true current total — a player netted to zero or less (fully
refunded, e.g. removed from the squad — see above) drops off the list
entirely rather than showing a stale or zero row. The "₹X collected · N
players charged" summary line above the list is unchanged code (it just
sums/counts `feeBreakdown`), so it self-corrects once the underlying rows
are netted correctly.

**"Correct Match Fee" asked for the same reason twice (fixed September
2026).** The correction UI originally had two separate required text
inputs — "Reason for this player's share" (`adjustment_reason`, shown
only when a unit diverges from the server-computed default) and "Reason
for this correction" (`correction_reason`, always shown) — mirroring the
two distinct fields the API accepts. In practice they're almost always
the same explanation ("didn't bat, exclude them" answers both "why does
this player's share differ" and "why is this match's fee being
revisited"), so showing both boxes just asked the admin to type the same
sentence twice. Collapsed to a single reason input in the UI, sent as
both `adjustment_reason` (when any row's units diverge from default) and
`correction_reason` in the same `PATCH /api/fees/apply` call — the API
itself is unchanged and still accepts the two as logically distinct
fields (`adjustment_reason` → `match_fee_waivers`, `correction_reason` →
`match_fee_corrections`), this is purely a client-side simplification of
what the admin has to type.

**Incident (9 Sep 2026) — a match fee was applied on the Hub for a booking
whose fee had already been collected offline, double-charging 8 players.**
The 14 Aug 2026 "BK Weekdays Bash-1" booking (vs Notorious Xi, 07:30 T30)
had its fee collected from the squad outside the Hub before this feature's
scorecard sync ever ran; `scorecard_uploads.fees_reconciled_externally` was
never set for it, so once the scorecard synced and an admin ran Apply Match
Fees, all 8 squad players were debited ₹532 each on top of what they'd
already paid — a real double-charge, not a bug in the split math itself
(`total_before` = 4256 = 8 × ₹532, matching `Math.ceil(4250 / 8)` exactly).

**Fixed via a direct, one-off database correction** (Supabase MCP SQL, not
a re-run of `PATCH /api/fees/apply` through the running app, since this was
diagnosed and applied outside a normal admin session): inserted one
`credit` row per affected player for the full ₹532 each (net effect on
that `booking_id` = ₹0, `players.wallet_balance` restored), zeroed
`bookings.match_fee_override` to `0` so the tournament's own `match_fee`
can never be silently re-applied to this booking again, set
`scorecard_uploads.fees_reconciled_externally = true` to correctly reflect
that this match's fee was always meant to be handled outside the Hub, and
logged one `match_fee_corrections` row summarising the reversal —
`scorecard_uploads.status` was left at `fees_applied`, unchanged, per the
architectural invariant that it never reverts.

**Why not fold this into `wallet_opening_balance` ("Brought Forward")
instead, as first suggested when reporting this.** That field
(`features/wallet-ledger.md` §5) is a pure display anchor for the
statement's oldest visible line — it never feeds `players.wallet_balance`,
which is the number every dues check, `/wallet` top balance, and squad-fee
projection actually reads. These 8 debits were a same-day, in-ledger
mistake, not a pre-ledger balance the app never had a transaction for — a
genuine reversing `credit` transaction (as above) is the correct fix and
is what actually restores the true balance; adjusting Brought Forward
alongside it would have double-corrected the same ₹532 without fixing the
real number anywhere the app checks it.

---

## 7. API Routes (as shipped)

| Route | Method | Auth | Purpose |
|---|---|---|---|
| `/api/matches/[id]/scorecard` | POST | Captain/VC (own booking) or wrangler/admin | Manual PDF upload. Streams newline-delimited JSON progress events (`recording` → `sending` → `finalizing` → `done`/`error`) so a slow parse shows exactly where it's stuck. 45s microservice timeout, `maxDuration=60` (Hobby ceiling). Magic-byte PDF validation (`%PDF`), 10MB cap, both enforced server-side. |
| `/api/admin/sync-match-stats` | POST | Captain/VC (own booking) or wrangler/admin | Manual "Sync Stats" trigger. Thin wrapper around `syncMatchStatsForBooking()` (shared with the automated path). |
| `/api/matches/[id]/verify-scorecard` | POST | Captain/VC (own booking) or wrangler/admin | Marks the scorecard as manually checked against CricHeroes. Requires `status IN ('synced','fees_applied')`; rejected while flagged. See Section 14. |
| `/api/matches/[id]/flag-reconciliation` | POST, DELETE | POST: captain/VC (own booking) or wrangler/admin. DELETE: admin only | POST reports a discrepancy with a required note, re-queuing the booking into the backfill pipeline and clearing any prior `verified`. DELETE clears the flag without reprocessing — a false-alarm override. See Section 14. |
| `/api/admin/matches/[id]/post-match` | GET, DELETE | Admin only | Feeds the admin Post-Match panel (upload status + uploader name + stats preview). DELETE resets a stuck/wrong `scorecard_uploads` row — admin-only override, never reverses a fee debit. |
| `/api/admin/scorecard-backfill` | GET, POST | Admin only | GET lists past confirmed bookings with a `match_id` that aren't yet `synced`/`fees_applied`. POST processes exactly one booking per call — the admin page drives the loop client-side, paced ~4s apart, never server-side (a single Vercel invocation can't safely loop a whole historical backlog). |
| `/api/cron/backfill-scorecards` | GET | `CRON_SECRET` bearer | Daily cron. See Section 8. |
| `/api/matches/history` | GET | Any signed-in, non-expelled member | Paginated match list feeding `/matches/history`. Computes `can_upload` and `roles_complete` server-side per booking; joins `scorecard_uploads` status and a `match_stats_cache` summary. |
| `/api/matches/history/[bookingId]` | GET | Any signed-in member | Squad detail for one booking (also resolves CricHeroes links for the scorecard tables). |
| `/api/matches/history/[bookingId]/scorecard` | GET | Any signed-in member | Full `batting`/`bowling`/`fielding`/`team_list` from `match_stats_cache` — stats aren't sensitive, so no role gate beyond being signed in. |
| `/api/matches/history/[bookingId]/roles` | PATCH | Same as `canEditRoles` (GC/admin/wrangler) | Corrects C/VC/WK on a past match. |
| `/api/matches/history/[bookingId]/tournament` | PATCH | Admin only | Reassigns a mis-tagged tournament after the fact. |
| `/api/fees/apply` | POST | Admin only | Pre-existing route, untouched in spirit. Only addition: sets `scorecard_uploads.status = 'fees_applied'` and `fees_applied_at`/`fees_applied_by` after a successful debit. |
| `/api/fees/apply` | PATCH | Admin only | Added September 2026 — corrects an already-`fees_applied` booking's fee split at the match level, adjusting every affected squad member's wallet via a fresh, append-only ledger entry each. Never mutates the original debit rows, never touches `scorecard_uploads.status`. See §6.1. |

### Microservice endpoints (`spartans-python/api.py`)

| Endpoint | Used by | Notes |
|---|---|---|
| `POST /parse-scorecard` | Manual upload route | Accepts a multipart PDF + optional `match_id` form field. `match_id` must be `Form(...)`-annotated — a bare parameter is silently read as a query param instead (a real bug hit and fixed during development). |
| `POST /fetch-and-parse-scorecard` | `backfillOneBooking()` (backfill page + cron) | Accepts `{ match_id, dry_run }` JSON. Downloads the PDF directly from `pdf.cricheroes.in` server-side with the CricHeroes-friendly headers, then runs the identical parse pipeline. `dry_run: true` parses without writing to the analytics DB — used to validate a new match_id safely. |
| `GET /health` | — | Liveness check. |

---

## 8. Automation — Backfill & Daily Cron

### `src/lib/scorecardBackfill.ts` — shared core
`backfillOneBooking(bookingId)` is the single function used by both the
one-time admin page and the daily cron. Per booking: validates the booking
is completed and has a `match_id`, upserts `scorecard_uploads` to
`pending_parse`, calls the microservice's `/fetch-and-parse-scorecard`
(45s timeout), flips to `parsed` on success, then **immediately** calls
`syncMatchStatsForBooking()` — this is what makes the automated path
seamless end-to-end. Never calls `/api/fees/apply`.

### `/admin/scorecard-backfill` — one-time catch-up UI
Lists every eligible past booking, admin selects which to run, and the
**client** drives a sequential loop (~4s pacing between CricHeroes fetches,
matching the wrangler's own `download_scorecard.py` etiquette) — the server
route only ever processes one booking per request, since a single Vercel
invocation can't safely absorb an entire historical backlog.

Since Section 14, the page splits into a **⚠ Needs Reconciliation** section
(flagged bookings, oldest flag first, pre-selected regardless of their
current `status`) above the regular list, each row showing the note and who
flagged it, with an admin-only **Resolve** action that clears the flag
without re-running the fetch (a false-alarm override, distinct from "Reset
Upload").

**📥 Needs CricHeroes Fetch section (added October 2026)** — a second
highlighted section, directly below Needs Reconciliation and above the
plain "All Matches" list: every row that's either never been uploaded at
all (`current_status === null`) or got stuck mid-fetch (`pending_parse`),
*excluding* anything already flagged (a flagged-and-unsynced row stays
solely in Needs Reconciliation — the flag is the more urgent reason to act
on it, and a row only ever lives in one highlighted section). Named to
mirror "Needs Reconciliation" grammatically (`needsCricheroesFetch()`,
`src/app/admin/scorecard-backfill/page.tsx`) rather than something vaguer
like "Pending"/"Never Synced," since "fetch" is the actual action this
section exists to prompt.

Sorted most-recently-played first (`game_date` descending) — the matches
CricHeroes is most likely to already have a scorecard ready for, and the
ones worth catching up on before they age further into the backlog. This
is purely a client-side re-derivation of the same `filtered` array the
existing flagged/rest split already works from (the `GET` route itself is
unchanged — see Section 7's own header comment on why it never filters by
`status` server-side); no new query, no new API field. Rows in this
section get a sky-tinted card background (`bg-sky-50`/`border-sky-300`,
dark `bg-sky-950/20`/`border-sky-800/60`) so they're visually distinct from
both a flagged (amber) row and a plain one — same "-50/-300, dark -950/40,
-800" stepping convention the rest of this page's status chips already
use.

**Date-chip quick filter (added September 2026)** — the same combined-
weekend-chip `DateChipSlider` used by Upcoming Matches (`/fixtures`, see
`features/player-availability.md` §10.1) and Past Matches
(`/matches/history`, see §16 below), reused here without any pagination
concept (this route's GET is unpaginated — every eligible booking is
fetched in one shot, see the `/api/admin/scorecard-backfill` row above),
so no `hasMore`/`onLoadMore` props are passed. Sits directly under the
Match ID search box; both filters compose (`matchIdFiltered` narrowed
further by the selected date group), so "Select all shown"/"Run Backfill"
and the ⚠ Needs Reconciliation/📥 Needs CricHeroes Fetch/All Matches split
all operate on whichever subset is currently narrowed by match ID *and*
date. Dates are derived from
whatever `matchIdFiltered` currently holds (`groupDatesIntoChips()`,
`src/lib/dateChipGroups.ts`) and shown reverse-chronologically — most
recently played first, since a recent match is the one most likely to need
a re-run. Uses `DateChipSlider`'s default `theme="auto"`, same as every
other call site.

**Page converted to Light/Dark/System (added September 2026, same week)** —
superseding the note above about this page "not yet" following the
toggle. Per a direct request that Upcoming Matches, Past Matches, and this
page all genuinely follow the visitor's theme choice, every structural
Tailwind class in `/admin/scorecard-backfill/page.tsx` (page shell,
search-box/date-chip-slider wrapper cards, `BookingRow`) now carries a
light base class alongside a `dark:`-prefixed copy of the exact original —
same conversion pattern `SiteNav.tsx`'s own Warm Light pass established
(`navigation.md` §4): dark is byte-identical to the page's original,
always-dark look; light is new, built from the same `#F8F4EE`/`#EEEAE2`/
`#D4C9B0`/stone-scale-text palette this doc's other Warm Light surfaces
already use. The `RUN_STATUS_CONFIG`/`CURRENT_STATUS_CONFIG` badges and the
flagged-row/fees-applied-warning banners follow the same `-950/40→-100,
-800→-300, -400→-700` stepping `squad-selection.md`'s own status-chip
Light/Dark/System pass already used — a tinted light background, mid-tone
border, darker text, with the original dark shades kept as the `dark:`
variant. `VerifiedBadge`'s own literal `#059669` fill is left unconverted,
same "small self-contained status graphic reads fine on either background"
call made for every other status icon in this app; `text-gold`/
`text-gold-dim`/`border-gold-dim`/`bg-gold/…`/`text-crimson`/
`border-crimson` accents are likewise left as-is in both themes.

**The shared `AdminLayout`/`AdminSidebar` chrome was converted alongside
it, not left dark** — leaving the admin top bar/sidebar permanently dark
while this one page's content went theme-aware would have put a
genuinely-light page body directly under still-dark chrome, a worse
mismatch than the one small-slider seam this pass replaces. `src/app/admin/layout.tsx`
(top bar + root wrapper) and `src/components/admin/AdminSidebar.tsx`
(desktop sidebar + mobile bottom bar/drawer) both now carry the same
light/`dark:` class pairing. Every *other* `/admin/**` page's own content
is still dark-only, unconverted — so a Light-preference visitor now sees
the admin chrome go light while every page body except this one stays
dark, which is the same "shared chrome always follows the toggle, page
content converts incrementally" seam `SiteNav`/`MobileTabBar` already made
site-wide (`ui-theme.md`'s Light/Dark/System section) — just applied to
the `/admin/**` subtree for the first time here, rather than a new kind of
inconsistency.

### `/api/cron/backfill-scorecards` — twice daily, self-healing, GitHub Actions only

Runs at 13:00 and 19:00 IST via GitHub Actions (`"30 7,13 * * *"`) only —
**there is no `vercel.json` entry for this route any more** (removed
2026-09-28). It originally carried a single-fire backup at `"30 13 * * *"`
(19:00 IST only) — **Vercel Hobby caps cron jobs at one invocation per day
per job**, so it was never possible to mirror both slots there, and this
one slot was the reason `vercel.json` only ever had one entry for this
route in the first place, not a drift from an intended twice-daily config.
19:00 was chosen over the earlier slot for that single Vercel-side backup
since it's the slot more likely to already have a CricHeroes scorecard to
fetch.

**Removed outright, not just left alone, during the 2026-09-28 Cloudflare
incident (see below).** With the GitHub Actions workflow already covering
both daily slots reliably (see `limitations.md`'s "Cron Jobs Do Not
Reliably Fire" — Vercel's own scheduler for this project has never been
trustworthy, and this route's entire `vercel.json` history is a backup for
that unreliability, not a primary path), the Vercel-side entry was pure
redundant request volume once Render's own edge started throttling this
route — a request from Vercel's cron at 13:30 UTC would land in the same
window as the GitHub Actions run at the same nominal time, doubling
outbound calls to the microservice for no benefit. Removing it doesn't lose
any coverage: the route is idempotent (only ever touches bookings not yet
`synced`/`fees_applied`), and GitHub Actions was already the trigger doing
the real work — see the 2026-07-16 incident further down, where this same
route was found to have **zero evidence of ever firing automatically on
Vercel's own schedule** in its entire history before the GitHub Actions
workflow existed.

Moved off the original 07:00 IST slot on 2026-08-01 (back when the
Vercel-side backup still existed): no games are ever played between 19:00
and 07:00 IST, so a 07:00 run never had any new backlog the prior 19:00 run
hadn't already seen — it was pure dead time. That slot was originally
12:00 IST, then moved to 13:00 IST on 2026-08-08 — either way it gives
CricHeroes room to publish the day's morning-slot (07:30/10:30) scorecards
before the fetch attempt runs. Queries **all** past unsynced
bookings with a `match_id`, not just "yesterday" — so a run that's cut
short, or a match that keeps failing, just rolls into the next run instead
of being permanently skipped. `MAX_PER_RUN = 3` bounds each individual run
(lowered from 5, see incident below); a backlog beyond that drains a few
more per run until clear. Pushes a GC notification on completion (success
count, or failures with reasons).

Eligibility (added with Section 14's verification/reconciliation feature):
a booking also qualifies here if `needs_reconciliation` is true, regardless
of its `status`. **No longer jumps the queue ahead of newer unflagged
bookings** (removed 2026-09-28 — a mass reconciliation-flagging pass made
that starve out genuinely newer matches; see the incident note below). A
flagged row is just part of the same newest-first pool as everything else
now. `backfillOneBooking()` still clears the flag itself on a successful
re-sync, so there's no separate "un-flag" step needed here.

> **Incident (2026-07-16) — this route had never actually fired
> automatically, and separately, its per-run cap was too high.** Two
> distinct problems, found the same day while investigating why two known
> past matches (4 & 5 Jul) hadn't synced:
>
> 1. **Vercel Hobby was never invoking the cron.** Every row in
>    `scorecard_uploads` had `uploaded_by` set to a real player — the
>    automated path always writes `uploaded_by: null`, and zero such rows
>    existed anywhere in the table's history. A ~33-booking backlog going
>    back to mid-March had quietly accumulated with no errors anywhere,
>    because nothing had ever actually run. Manually triggering the route
>    from the Vercel dashboard worked immediately and correctly. This is
>    the same failure class as `lock-availability` (see `pending-backlog.md`
>    S-8 and `limitations.md`) — not a bug in this route's code.
> 2. **The previously "accepted risk" below materialized for real.** A
>    manual run at `MAX_PER_RUN = 5` completed exactly 3 bookings and then
>    hit a `504 FUNCTION_INVOCATION_TIMEOUT` starting the 4th — confirming
>    the prediction that used to live in this callout as a hypothetical.
>    Nothing was left corrupted (each booking only reaches `synced` after
>    its full cycle completes, so the killed 4th attempt left no dangling
>    row), but it did confirm 5 was too high for a reliable single run.
>
> **Fixed:** `MAX_PER_RUN` lowered 5→3 (3 sequential bookings reliably fits
> the 60s Hobby ceiling even under a cold Render start); a GitHub Actions
> workflow (`.github/workflows/cron-backfill-scorecards.yml`) now calls this
> route twice daily as a reliable second trigger alongside the still-present
> `vercel.json` entry — safe since re-running only ever touches bookings not
> yet `synced`/`fees_applied`. The March–July backlog is being drained via
> `/admin/scorecard-backfill` (client-paced, one booking per request, not
> subject to the 60s ceiling at all) rather than repeated cron runs.

> **Incident (2026-08-02) — `MAX_PER_RUN = 3` still wasn't enough headroom
> once a cold Render dyno was back in the mix.** A manual `workflow_dispatch`
> run (draining 2 backlogged 1 Aug bookings, match_ids `26132477` and
> `25762143`) hit the exact 504 this section's `MAX_PER_RUN` fix was meant to
> prevent — except this time the cause wasn't too many bookings, it was one
> cold-starting Render dyno. The first booking's fetch ate the entire 45s
> microservice timeout just waking Render up (`scorecard_uploads.error_message:
> "Microservice did not respond within 45s"`, left at `pending_parse`); the
> second booking got as far as `parsed` but the whole Vercel function was then
> killed by the 60s ceiling before `syncMatchStatsForBooking()` could run. A
> second run immediately after (Render already warm) synced both bookings in
> under 10 seconds total — confirming the cold start, not the route logic,
> was the entire cost.
>
> **Fixed:** `cron-backfill-scorecards.yml` gained a "Warm up Render
> microservice" step that pings the microservice's own `GET /health` before
> the real cron call, on the same runner. This step isn't bound by Vercel's
> 60s ceiling, so it can afford to sit through Render's ~30s cold start for
> free — the real call then only ever hits an already-warm dyno. Requires a
> `MICROSERVICE_URL` GitHub Actions **repository variable** (not secret — see
> `architecture.md` §10, this value isn't sensitive) set to the same Render
> app URL as the Vercel env var of the same name; the step no-ops safely (and
> says so in the log) if that variable isn't set, so this is additive and
> can't newly break the workflow. This only covers the GitHub Actions
> trigger — the lone `vercel.json` backup entry (19:00 IST) has no equivalent
> external step to pre-warm Render from, and can still occasionally 504 on a
> cold dyno; acceptable since it's a backup, not the primary trigger.

> **Incident (2026-09-28) — `/admin/scorecard-backfill`'s manual "Run
> Backfill" path had no equivalent of the cron's own warm-up step, and a
> cold Render dyno was surfacing as a bare 429 with no CricHeroes-side
> detail text.** Reported as a persistent `Microservice returned HTTP 429`
> error from the admin backfill page, recurring across a 12+ hour window.
> Confirmed against `spartans-python/api.py` (the deployed FastAPI wrapper)
> that a genuine CricHeroes-side 429 always produces a JSON body —
> `fetch_and_parse_scorecard()` has an explicit
> `if resp.status_code == 429: raise HTTPException(429, detail="Rate
> limited by CricHeroes — wait before retrying")` — so Hub's own fallback
> string (`errBody?.detail ?? "Microservice returned HTTP ${msRes.status}"`,
> `src/lib/scorecardBackfill.ts`) only ever renders when the microservice's
> response carried **no** `detail` field at all.
>
> Every historical `scorecard_uploads.error_message` row mentioning 429
> (4 total, across two separate days) showed exactly that generic
> fallback text — never the friendlier CricHeroes-passthrough detail. Cross-
> checking against the `cron-backfill-scorecards.yml` GitHub Actions run
> logs for the same days showed the **cron itself succeeding cleanly** in
> the same windows, on different bookings — its own "Warm up Render
> microservice" step (added for the 2026-08-02 incident above) reliably
> shows a 32-42s `/health` response, i.e. a genuine cold-start every run,
> before the real fetch. The 429s themselves landed roughly 30 minutes to
> 12+ hours after the nearest known traffic to the microservice — squarely
> in "the free-tier Render dyno has spun back down from inactivity since
> the last request" territory. Put together: this was **Render's own edge
> answering for a still-asleep dyno**, not CricHeroes throttling anything —
> the request never reached `fetch_and_parse_scorecard()`'s own
> CricHeroes-status check at all, which is exactly why its `detail` text
> never showed up anywhere.
>
> The 2026-08-02 fix only ever touched the GitHub Actions workflow — the
> admin page's manual runs (`/admin/scorecard-backfill` → `POST
> /api/admin/scorecard-backfill` → `backfillOneBooking()`) never got an
> equivalent warm-up call, so every manual session's first click raced a
> cold dyno with nothing absorbing the wake-up cost first.
>
> **Fixed** by adding a new `GET /api/admin/scorecard-backfill/warmup`
> route (admin-only) that pings the microservice's `/health` with its own
> generous, separate 55s budget, and calling it once from the client's
> `runBackfill()` — before its selection loop starts, not inside
> `backfillOneBooking()` itself. Deliberately kept as a preceding, separate
> call rather than folded into the shared function: burning ~30-40s of a
> single booking's already-tight 60s Vercel budget on a wake-up wait would
> reintroduce the exact 504 risk the cron's own warm-up step exists to
> avoid. Best-effort — a failed or slow warm-up ping never blocks the
> actual backfill loop from proceeding, same "continuing anyway" posture
> as the cron workflow's own warm-up step. The button reads "Waking
> analytics service…" while this runs.

> **Follow-up (2026-09-28) — the 429 persisted after the warm-up fix
> shipped, including a repeat failure on the exact same booking, and the
> fallback error message itself was thrown away rather than logged
> anywhere useful.** Before assuming the warm-up fix above was wrong,
> Render's own dashboard was checked directly: the deployed commit was
> confirmed current (`e93c850`, the real tip of `spartans-python`'s `main`
> at the time), auto-deployed successfully and `Live` — ruling out a stale
> deploy entirely, since nothing had been pushed to that repo since the
> deploy date. With staleness ruled out and `api.py` re-confirmed to have
> exactly one 429-raising code path (always carrying a `detail` field),
> the generic fallback string could only mean one thing: a response that
> never reached the FastAPI app at all, most likely Render's own free-tier
> edge rejecting the request before the app saw it — but the code as
> written had no way to show *what* that rejection actually looked like.
> `!msRes.ok`'s handler called `msRes.json().catch(() => ({}))` — on a
> non-JSON response (the expected shape of an infra-level rejection, not
> an app-level one) this silently collapsed to an empty object and threw
> the real response body away, leaving `scorecard_uploads.error_message`
> with nothing more informative than the generic fallback every single
> time, regardless of what Render's edge actually sent back.
>
> **Fixed** by reading the response via `.text()` first instead of
> `.json()` directly, attempting a `JSON.parse()` only afterward, and — when
> that either fails or yields no `detail` — writing the raw response body
> (truncated to 200 chars) plus the response's own `server` header straight
> into `error_message`. This changes nothing about the expected-case path
> (a genuine CricHeroes 429/404/502 with a real `detail` field still
> resolves exactly as before); it only enriches the fallback path that was
> previously a dead end. The next time this 429 recurs, `scorecard_uploads`
> itself becomes the diagnostic — no need to separately dig through
> Render's or Vercel's own log UIs to find out what was actually returned.
>
> **Confirmed root cause, same day, first real occurrence after the fix
> above shipped:** `error_message` read `Microservice returned HTTP 429
> (raw: Too Many Requests · server header: cloudflare)`. Neither
> CricHeroes nor `spartans-python`'s own app code can produce this — a
> genuine CricHeroes 429 always comes back as JSON with a `detail` field
> (ruled out), and there is exactly one 429-raising site in the whole
> Python app, which also always sets `detail` (ruled out). A bare
> `server: cloudflare` response with a plain-text `Too Many Requests` body
> is Cloudflare's own rate-limit page — Render fronts every service,
> including free-tier ones, with Cloudflare for abuse/DDoS protection, and
> this request was rejected at that layer before it ever reached the
> Render dyno or the FastAPI app. **This means the cold-start/warm-up
> theory from earlier in this incident, while a real and worthwhile fix in
> its own right, was never the actual root cause of the persistent 429** —
> it's a separate layer entirely, one neither this repo nor
> `spartans-python` has any code-level control over (there's no
> Cloudflare/WAF setting exposed in Render's own dashboard for a hosted
> service). The most likely trigger was the sheer volume of repeated
> manual retries against the same `onrender.com` hostname during the
> multi-hour debugging window itself. No further code fix was made for
> this specific layer — the two realistic paths forward are waiting out
> whatever window Cloudflare enforces before retrying, or upgrading off
> Render's Free plan, which is understood to carry a materially higher
> (or absent) rate-limiting threshold at this edge layer than Free does.
>
> **Cause narrowed further the same day** by directly measuring
> `scorecard_uploads.uploaded_at` timestamps against the real GitHub
> Actions run history for this workflow: on 2026-09-24 (a normal, 429-free
> day) a single manual `/admin/scorecard-backfill` session pushed through
> 40 successful syncs across the day in clear multi-request bursts (11
> requests in a ~40-minute span at one point) — a far higher instantaneous
> rate than the scheduled cron ever produces (`MAX_PER_RUN = 3` sequential
> requests, twice a day, none of them anywhere near that day's actual burst
> windows). This makes the twice-daily cron a much less likely trigger for
> the Cloudflare block than the volume of manual retries during the
> multi-hour live debugging session — though since Cloudflare's exact
> rate-limit window (a tight burst limit vs. a longer cumulative quota)
> isn't visible from either repo, this isn't certain either way.
>
> **Given that uncertainty, `vercel.json`'s own entry for this route was
> removed outright the same day** (see the section header above) — it was
> redundant request volume once this route's own outbound calls were the
> thing being throttled, with GitHub Actions already covering both daily
> slots reliably. The GitHub Actions workflow itself was deliberately
> **left enabled** through the Cloudflare cooldown window, on the same
> "twice a day, 3 requests max" low-rate reasoning above — a decision made
> knowingly, not an oversight; manual `/admin/scorecard-backfill` runs were
> paused instead, since those are the higher-confidence contributor.
>
> **Corrected 2 Jan 2027: request volume was not the cause.** The 429 carries
> `x-render-routing: hibernate-rate-limited`: Render declining to wake the
> sleeping free service for another server. See `commentary-upload.md` →
> "Sleeping service". The warm-up ping has mostly failed since 18 Dec 2026,
> so this cron syncs only when the service happens to wake.

> **Changed (2026-09-27) — the eligible backlog is now processed
> newest-match-first, not oldest-first.** The query's ordering had been
> `game_date`/`slot_time` ascending since the 2026-07-16 incident above —
> deliberately, since a match that just ended usually isn't posted on
> CricHeroes yet, and putting it first would waste one of the scarce
> `MAX_PER_RUN` slots on a guaranteed-to-fail fetch while genuinely-ready
> older backlog got bumped to the next run. Per a direct request, this was
> reversed: the most recently played match is now always attempted first,
> ahead of older backlog (including anything jumped to the front via
> `needs_reconciliation` — see above — which is itself now newest-flagged-
> match-first within that bucket, not oldest).
>
> The known tradeoff from the pre-2026-07-16 newest-first behaviour is
> back, accepted rather than re-engineered around: a match still within its
> first few hours of ending can occasionally eat a run's slot on a "not yet
> posted" failure. This is judged low-risk in practice — the backlog this
> route actually drains (reconciliation re-flags, historical gaps) is
> always well past match day, so the exposure is narrow. `.limit(500)`'s
> own risk profile flipped for the better at the same time: with
> newest-first ordering, a too-small limit only ever truncates the oldest
> tail of history (harmless — it just waits for a later run) instead of
> starving the query of the recent rows that actually matter.
>
> **Superseded 2026-09-28 — see the incident note below.** The "flagged
> rows jump ahead of everything else, newest-flagged-first within that
> bucket" half of this change is reversed there, after a mass
> reconciliation-flagging pass made it starve out genuinely newer
> bookings. The plain newest-first ordering itself — no day-of-week
> special-casing, the `.limit(500)` risk flip — is unaffected and still
> stands exactly as described above.

> **Incident (2026-09-28) — a bulk reconciliation-flagging pass (~36
> bookings, flagged 26–27 Sep to backfill Fall of Wickets/Partnership data
> — see `features/partnerships.md`) starved out the two genuinely newest
> matches.** The "flagged bookings jump the queue" rule above (added for
> Section 14's single-urgent-report case — a human spots one wrong
> scorecard and wants it fixed sooner than routine backlog) was never
> designed for a bulk sweep this size. Once ~36 rows carried
> `needs_reconciliation: true` — mostly already `status: 'synced'`, just
> re-flagged to pick up newly-added FOW/partnership fields, per notes like
> "Partnership data to be added" — they permanently outranked every
> unflagged row regardless of date. Two real matches from 27 Sep
> (`match_id 26452955` vs Whackers Cricket Club, `25408938` vs Rising
> Phoenix Cricket Club — both still failing on the Cloudflare 429 from the
> incident above, `needs_reconciliation: false`) sat at the tail of the
> eligible pool behind the entire flagged backlog, so every run kept
> picking off whichever flagged row happened to be newest instead of
> these two actually-newest bookings — reported live as the two
> just-synced matches looking "very random" rather than the latest.
>
> **Fixed** by dropping the flag-priority split in
> `src/app/api/cron/backfill-scorecards/route.ts` — `eligible` is now
> just `withFlag.slice(0, MAX_PER_RUN)`, straight off the query's own
> `game_date`/`slot_time` descending order. A flagged row is still
> eligible (nothing about *which* bookings qualify changed) and still has
> its flag auto-cleared by `backfillOneBooking()` on a successful
> re-sync — it just no longer jumps ahead of a newer unflagged booking. In
> practice the pool now drains newest-first end to end: the two 27 Sep
> matches (once past the Cloudflare cooldown) sync first, then the run
> naturally descends into the flagged historical backlog in date order,
> down to the January 2026 tail — the same order a human would expect
> from "process the backlog latest first," with no special case for *why*
> a row needs (re-)processing.

> **Update (2026-10-09) — schedule moved off the :30 marks, third slot, retry.**
> Between 5 and 8 Oct the 07:30 UTC slot never fired and the 13:30 UTC slot
> started 1-3 hours late; on 8 Oct the one run that did start failed after
> ~61s (most likely the 60s Vercel ceiling). GitHub scheduled runs are
> best-effort, so `cron-backfill-scorecards.yml` now uses `17 7,13 * * *`
> plus a safety-net `43 16 * * *` (about 12:47, 18:47 and 22:13 IST). The
> route call no longer uses `curl --fail`: it prints the HTTP status and the
> first 600 characters of the body, and retries once after 20s on a 5xx or
> timeout. Extra runs are harmless because the route only touches bookings
> not yet synced.

### Why the daily-cron-plus-guard shape exists at all
Vercel Hobby does not support day-of-week-restricted cron expressions —
this was discovered the hard way on the *separate* `lock-availability`
cron (`"30 2 * * 4"` never fired at all on Hobby; see that route's git
history). `backfill-scorecards` doesn't need day-of-week restriction — it's
meant to run every day — so it isn't affected by that specific failure
mode, but it's worth knowing the platform constraint exists before adding
any future cron that does need one.

---

## 9. UI — `MatchHistoryCard` (`src/components/matches/MatchHistoryClient.tsx`)

### Result badge vs. sync status — deliberately asymmetric weight
A win gets a solid green pill (`WON`, celebratory). A loss, tie, or
no-result renders as **plain coloured text, no pill** — a bordered badge on
every outcome made a loss read as visually "achieved" as a win, which is
backwards. The scorecard's sync lifecycle is intentionally the quietest
thing on the card: originally a small icon + caption (`⏳ Awaiting sync`,
`✓ Stats synced`, `✓ Fees applied`) sat inline in the icon row rather than a
standalone highlighted box (a bordered badge used to outshine the actual
match result). Since Section 14, only `⏳ Awaiting sync` (`parsed`) still
renders here — `synced`/`fees_applied` are superseded by the verify line
below the icon row, which already implies "stats are synced" as a
precondition, so the old captions there were redundant.

### Icon row
Left to right: the subtle sync indicator described above (`parsed` only,
when `can_upload`), a spacer, then CricHeroes. **Ground was removed
entirely** — the ground name under the opponent (`@ <ground>`) was already
the clickable Maps link, so a second identical icon further down the card
was pure duplication. **CricHeroes is also hidden here** whenever the
verify line below is about to show the same icon instead (see Section 14's
`CricHeroesInlineLink` / `verifyRowHasCricHeroesLink`) — one real,
clickable icon per card, never two copies of it. Hidden entirely if
neither applies. Ball/jersey icons were removed from this card earlier
(they're still on `FixturesCard` for upcoming fixtures; here they added
nothing a completed-match viewer needed).

### "Did not bat" line
The batting table filters out players who didn't face a ball — that's the
right call for the table itself, but on its own it hides who else was in
the squad that day. A line under the batting table lists everyone from
`team_list` who isn't in the filtered batting rows, CricHeroes-linked the
same way every other player name is — mirrors CricHeroes's own scorecard
convention.

### Fielding table (added 1 Aug 2026)
A third table, `ScorecardTables.tsx`, rendered underneath Bowling: Player /
Ct / St / RO / Total. Sourced from `match_stats_cache.fielding` (already
being synced and returned by `/api/matches/history/[bookingId]/scorecard` —
it just wasn't rendered anywhere until now). `Ct` sums the analytics DB's
`catches` and `caught_behind` fields — both display as a plain "catch" on
a real scorecard, the DB just tracks keeper catches separately from
fielder catches. `RO` is `run_outs`, already the total credited to that
player regardless of whether they were the thrower or collector — the
`assisted_run_out_thrower`/`assisted_run_out_collector` fields are a
breakdown of that same number, not additional dismissals. `Total` is the
sum of all four. Rows with zero total are filtered out (same spirit as the
did-not-bat/did-not-bowl filters), and the whole table is hidden if no
player has a fielding dismissal — unlike Batting/Bowling, which always
render with a "No data" fallback row. Top fielder (by total dismissals) is
gold-highlighted, same convention as top batter/top bowler.

### Squad collapsible — hidden once redundant
Only shown when `!match.stats || !match.roles_complete` — i.e. hidden once
the scorecard has synced stats *and* C/VC/WK are all set, since at that
point the scorecard already answers "who played," and roles essentially
never need touching again after that. `roles_complete` is computed
server-side in `/api/matches/history` from the `squad` table (at least one
`is_captain`, one `is_vc`, one `is_wk` row for that booking).

### Actionable vs. passive states — where each renders
`ScorecardUploadButton` (file picker / "Processing…" spinner / "Stuck?
Retry upload") only renders for the two states that need a human action:
no upload yet, or a stuck `pending_parse`. `parsed` is passive and renders
as the subtle icon-row indicator. `synced`/`fees_applied` are passive too,
but render via the verify line described in Section 14 instead of the
icon row.

### Ground link
`match.ground` comes from a `tournaments → grounds` join added to
`/api/matches/history` specifically for this card, mirroring
`FixturesCard`'s pattern exactly. Falls back to the booking's free-text
`venue` column when no ground record is linked to the tournament. This is
now the card's only ground affordance — see the Icon row note above.

### Tournament name — hyperlink to "Yours Statistically"
Underlined in gold (same convention as `FixturesCard`'s tournament →
CricHeroes-points-table link), linking to `/leaderboard` pre-filtered to
`?tournament=<id>&category=mvp&year=all`. See Section 14 for why `mvp`
and `year=all` specifically.

### Default filters — faster first paint
`roleFilter` defaults to `'played'` ("I Played") for a viewer with a
`playerId`, rather than `'all'` — see Section 14. `monthFilter` defaults to
the current calendar month rather than all-time, for the same "smaller
result set, faster first paint" reason — see Section 16.1 for the one
deep-link (`?month=all`) that overrides it.

---

## 10. Security Checklist (vibe-security)

| Check | Status |
|---|---|
| Upload/sync auth is per-booking, not just role | ✅ `squad` table lookup scoped to this `booking_id` + this `player_id`, in both `/api/matches/[id]/scorecard` and `/api/admin/sync-match-stats` |
| `is_wrangler` bypasses per-booking check | ✅ Acceptable — wrangler is a trusted role, admin-writable only |
| PDF validated by magic bytes, not Content-Type | ✅ `%PDF` header check |
| File size capped at 10MB server-side | ✅ Both the Hub route and the microservice enforce independently |
| `MICROSERVICE_SECRET` / `ANALYTICS_SUPABASE_KEY` / `ANALYTICS_SUPABASE_URL` never in client bundle | ✅ No `NEXT_PUBLIC_` prefix on any of them |
| Fees never auto-triggered | ✅ `scorecardBackfill.ts` and its cron caller never call `/api/fees/apply` — verified by reading the file, not just by comment |
| `PATCH /api/fees/apply` (correction) admin-only, rate-limited, requires `fees_applied` status first | ✅ See §6.1 |
| Match-fee correction never mutates an existing ledger row — always a fresh, self-descriptive adjusting entry | ✅ Ledger stays append-only; `match_fee_corrections` is the separate summary audit trail |
| Match-fee correction never reverts `scorecard_uploads.status` off `fees_applied` | ✅ Verified by reading the route — no write to `scorecard_uploads` anywhere in the PATCH handler |
| Fee-exempt players skipped server-side | ✅ Pre-existing behaviour in `/api/fees/apply`, untouched |
| `match_stats_cache` / `scorecard_uploads` RLS | ✅ **Fixed 2026-07-15** — see Section 5. Was disabled since table creation; closed via migration `046`. |
| CricHeroes direct-fetch endpoint auth | ✅ Server-to-server only (`MICROSERVICE_SECRET` header), never called from the browser |
| Verify/flag auth is per-booking, not just role | ✅ Same `squad` lookup pattern reused in `verify-scorecard`/`flag-reconciliation` — see Section 14 |
| Reconciliation note validated server-side | ✅ Zod (`flagReconciliationSchema`/`resolveReconciliationSchema`, `src/lib/schemas.ts`), 3–500 chars |
| `verified`/`needs_reconciliation` mutually exclusive | ✅ Enforced server-side in both routes (flagging clears `verified`; verifying is rejected while flagged), not just in the UI |
| `scorecard_reconciliation_log` RLS | ✅ Blanket deny, service-role only — same pattern as `scorecard_uploads` |
| Top-performer verify/flag grant re-derived server-side per booking | ✅ `canActOnScorecard()` (`src/lib/scorecardAuth.ts`) recomputes from `match_stats_cache` + `squad` on every call — never trusted from the client, never a standing role, never widens `can_upload`/fees — see Section 15 |
| Standalone match page's `canAct` mirrors the API auth exactly | ✅ Page-local gating in `/matches/history/[bookingId]/page.tsx` is a display convenience only; `verify-scorecard`/`flag-reconciliation` re-check independently regardless of what the page renders |
| Wrangler-only share button visibility | ✅ Gated to `isWrangler` specifically (not paired with `isAdmin` like every other wrangler affordance in this app) — deliberate scoping, see Section 15 |
| `top_performers[].whatsapp` never sent to a non-privileged viewer | ✅ Redacted to `null` server-side in `/api/matches/history` unless `isWrangler \|\| isAdmin` — same posture as `emergency_contact_phone`, never relies on the client just not rendering it — see Section 15 |
| Share-list MVP scoping never narrows real access | ✅ `computeMatchMVP()` only changes what's serialized as `top_performers` (the share button's input) — `can_verify` and `canActOnScorecard()` still key off the tie-inclusive `computeTopPerformers()`, so a tied top batter/bowler who isn't picked as the share target keeps their own verify/flag access — see Section 15 |

---

## 11. File Map

| File | Role |
|---|---|
| `src/app/api/matches/[id]/scorecard/route.ts` | Manual upload — streamed progress, per-booking captain/VC or wrangler/admin auth |
| `src/lib/matchStatsSync.ts` | `syncMatchStatsForBooking()` — shared by manual "Sync Stats" and the automated backfill path |
| `src/lib/scorecardBackfill.ts` | `backfillOneBooking()` — shared core for the admin backfill page and the daily cron; chains parse → sync, never touches fees |
| `src/app/api/admin/sync-match-stats/route.ts` | Manual sync trigger — thin wrapper around `matchStatsSync.ts` |
| `src/app/api/admin/matches/[id]/post-match/route.ts` | Admin Post-Match panel feed (GET) + stuck-upload reset (DELETE) |
| `src/lib/matchFeeSplit.ts` | `computeMatchFeeSplit()` — shared per-player fee/units/exemption computation, used by both `POST` (initial apply) and `PATCH` (correction, §6.1) `/api/fees/apply` |
| `supabase/migrations/075_match_fee_corrections.sql` | `match_fee_corrections` — one immutable audit row per match-fee correction event (§6.1) |
| `src/app/api/admin/scorecard-backfill/route.ts` | One-time backfill: GET lists eligible bookings (via the shared `isPastMatch()`, so a same-day-but-ended match is included — see Section 13's 2026-09-13 incident), POST processes one |
| `src/app/api/admin/scorecard-backfill/warmup/route.ts` | Admin-only — pings the microservice's `/health` with its own separate budget; called once by the admin page before its backfill loop starts (see Section 8's 2026-09-28 incident) |
| `src/app/admin/scorecard-backfill/page.tsx` | Admin UI driving the client-side backfill loop |
| `src/app/api/cron/backfill-scorecards/route.ts` | Daily self-healing cron |
| `src/app/api/matches/history/route.ts` | Paginated match list — `can_upload`, `can_verify`, `top_performers`, `roles_complete`, `scorecard_status`, `ground` join. `top_performers` is built from `computeMatchMVP()` (single match MVP); `can_verify` still uses `computeTopPerformers()` (tie-inclusive) — see Section 15 |
| `src/app/api/matches/history/[bookingId]/route.ts` | Squad detail for one booking |
| `src/app/api/matches/history/[bookingId]/scorecard/route.ts` | Full batting/bowling/fielding/team_list |
| `src/app/api/matches/history/[bookingId]/roles/route.ts` | Correct C/VC/WK post-hoc |
| `src/app/api/matches/history/[bookingId]/tournament/route.ts` | Reassign tournament post-hoc |
| `src/app/matches/history/page.tsx` + `src/components/matches/MatchHistoryClient.tsx` | `/matches/history` page — filters, pagination, `MatchHistoryCard` |
| `src/components/matches/ScorecardUploadButton.tsx` | Upload button + actionable-state UI only (no-upload / stuck pending_parse) |
| `src/components/matches/ScorecardTables.tsx` | Batting/bowling/fielding tables + "Did not bat" line |
| `src/app/admin/bookings/[id]/page.tsx` | Admin booking edit page — Post-Match panel |
| `supabase/migrations/042_add_wrangler_role.sql` | `players.is_wrangler` |
| `supabase/migrations/044_match_stats_cache.sql` | `match_stats_cache` table (reconstructed — see Section 5) |
| `supabase/migrations/045_scorecard_uploads.sql` | `scorecard_uploads` table + enum (reconstructed — see Section 5) |
| `supabase/migrations/046_enable_rls_scorecard_tables.sql` | RLS fix (see Section 5) |
| `supabase/migrations/051_scorecard_verification_reconciliation.sql` | `scorecard_uploads` verify/reconciliation columns + `scorecard_reconciliation_log` table (see Section 14) |
| `src/app/api/matches/[id]/verify-scorecard/route.ts` | Mark scorecard verified (see Section 14; auth widened to top performers in Section 15) |
| `src/app/api/matches/[id]/flag-reconciliation/route.ts` | Report/resolve a stats discrepancy (see Section 14; auth widened to top performers in Section 15) |
| `src/app/matches/history/[bookingId]/page.tsx` | Standalone shareable match page — now also renders the verify/flag block (Section 15), not just a read-only scorecard |
| `src/lib/matchTopPerformers.ts` | Top-performer computation + resolution (Section 15) — `computeTopPerformers()`/`resolveMatchTopPerformers()` for authorization (tie-inclusive), `computeMatchMVP()`/`resolveMatchMVP()` for the single-target share list |
| `src/lib/scorecardAuth.ts` | Shared `canActOnScorecard()` auth helper (Section 15) |
| `src/components/matches/ScorecardVerifyPanel.tsx` | Shared verify/flag UI, extracted from `MatchHistoryClient.tsx` (Section 15) |
| `src/components/matches/MatchVerifyBlock.tsx` | Standalone page's client state wrapper (Section 15) |
| `src/components/matches/PerformerShareButton.tsx` | Wrangler-only share button (Section 15) |
| `spartans-python/api.py` | FastAPI wrapper — `/parse-scorecard`, `/fetch-and-parse-scorecard`, `/health` |
| `spartans-python/scripts/import_to_supabase.py` | `raise_on_error` param added — silent-failure bug fix |
| `spartans-python/utils/csv_writers.py` | `HOUSE_NAME = "SPARTANS"` constant — house system is defunct, replaced the old per-player house lookup |
| `spartans-python/utils/field_config.py` | `PDFLayoutConfig.LAYOUT_RULES` corrected to pages 3,4 (was 2,3) — see Section 3.1 note; the real cause of bowling/fielding always coming back empty |
| `spartans-python/utils/mvp_calculator.py` | Source of the `mvp_score` formula (`MVPCalculator`) written into `batting_stats`/`bowling_stats`/`fielding_stats` at parse time — untouched, but now the reference implementation `computeMatchMVP()` (Hub side) mirrors the *sum* of, not the formula itself — see Section 15 |

---

## 12. Environment Variables

Add to Vercel (never `NEXT_PUBLIC_` — all server-side only):

```
ANALYTICS_SUPABASE_URL     = <analytics Supabase project URL>
ANALYTICS_SUPABASE_KEY     = <analytics Supabase service role key>
MICROSERVICE_URL           = <Render app URL for spartans-python/api.py>
MICROSERVICE_SECRET        = <shared secret, same value set on Render>
```

On Render (`spartans-python`):

```
SUPABASE_URL         = <analytics Supabase project URL — must be the API
                        URL, e.g. https://<ref>.supabase.co, not a
                        dashboard URL — this was a real bug hit once>
SUPABASE_KEY         = <analytics Supabase SERVICE ROLE key, not anon —
                        also a real bug hit once, caused RLS violations>
MICROSERVICE_SECRET  = <same value as Hub's MICROSERVICE_SECRET>
```

---

## 13. Known Gaps / Follow-on

| Item | Status |
|---|---|
| `match_stats_cache` / `scorecard_uploads` RLS disabled | ✅ Fixed 2026-07-15, migration `046` |
| Migrations `044`–`046` applied but not checked in | ✅ Fixed 2026-07-15, this doc pass |
| Vercel Hobby cron duration risk on `backfill-scorecards` (`MAX_PER_RUN=5` vs. 60s ceiling) | ✅ Fixed 2026-07-16 — risk confirmed live (a run 504'd after 3/5 bookings), `MAX_PER_RUN` lowered to 3 — see Section 8 |
| `backfill-scorecards` never actually firing on its Vercel schedule (~33-booking backlog accumulated, mid-March–July) | ✅ Fixed 2026-07-16 — GitHub Actions backstop added (`.github/workflows/cron-backfill-scorecards.yml`); backlog drained via `/admin/scorecard-backfill` — see Section 8 and `pending-backlog.md` S-8 |
| Wrong PDF uploaded — admin override | ✅ Done — "Reset Upload" / `DELETE /api/admin/matches/[id]/post-match` |
| `import_from_dict` on `SupabaseImporter` | ✅ Done, live on Render |
| CricHeroes match URL backfill for pre-existing bookings | ⏳ See `pending-backlog.md` E-3 — separate, ongoing coordinator task |
| `match_stats_cache` carrying stale `player_id: null` for names reconciled in the analytics DB *after* that booking last synced — 63 of ~65 bookings affected | ✅ Bulk-patched 2026-08-01 — see Section 15's second incident write-up. No automated re-sync-on-reconcile hook exists yet, so this class of drift can recur for any newly-confirmed alias/override until one is built |
| A match played *today* 404'd when clicked through from the profile stats page (and, less visibly, from `/matches/history`'s own inline expand) | ✅ Fixed 2026-08-23 — see the incident write-up below |
| `/admin/scorecard-backfill` silently excluded every match played *today*, synced or not, with no visibility into a same-day match stuck at `pending_parse` | ✅ Fixed 2026-09-13 — a fourth call site missed by the 2026-08-23 pass; see the incident write-up below |

**Incident (2026-08-23) — the standalone match page and its squad-detail API
used a stricter "past match" test than the list route, 404-ing on any match
played today.** `GET /api/matches/history` (the list) has always resolved
"is this booking past" via `isPastMatch()` — `game_date < today` is
unambiguous, but `game_date === today` needs the real end time
(`hasMatchEnded()`, `src/lib/matchStatus.ts`: `slot_time` + a format-based
duration), since a match played today is still "upcoming" until it
actually ends. `/matches/history/[bookingId]/page.tsx` (the standalone page
`/players/[id]/stats`'s match-history rows, the Honour Board's
Centuries/5-Wicket-Hauls rows, and `PerformerShareButton`'s share link all
link to) and `GET /api/matches/history/[bookingId]` (the squad-detail
endpoint `MatchHistoryClient.tsx`'s own inline row-expand calls) instead
used a bare `.lt('game_date', today)` Supabase filter — correct for
yesterday-or-earlier, but wrong for today: it excluded a match the instant
it was created, and stayed wrong for the rest of that calendar day even
hours after the game had actually finished and its scorecard had synced.
Reported via the profile stats page specifically (its match-history table
is the only surface that always renders a match the moment analytics stats
exist for it, regardless of date — see `getPlayerMatchHistory()`'s own
lack of a date filter), but the squad-detail API carried the identical bug.

**Fixed** by extracting the list route's private `isPastMatch()` into
`src/lib/matchStatus.ts` (alongside `hasMatchEnded()`, which it already
wrapped) so all three call sites share one implementation instead of two
copies drifting apart. `/matches/history/[bookingId]/page.tsx` and
`GET /api/matches/history/[bookingId]` now both filter the DB query with
`.lte('game_date', today)` (ruling out only genuinely future dates) and
then apply `isPastMatch()` in code once `slot_time`/`format` are in hand —
same two-step shape the list route already used. `GET /api/matches/history`
itself was only touched to import the now-shared `isPastMatch()` instead of
defining its own; its behaviour is unchanged.

**Incident (2026-09-29) — orphan `match_stats_cache` rows showed real
matches under the "NR" filter, and the CricHeroes link didn't resolve.**
`match_stats_cache` is keyed on `match_id`, but `/matches/history`'s result
filter reads it by `booking_id`. Two bookings (28 Jun Trumphate vs Rising
Phoenix, 11 Jul PSG vs Republic Of Whitefield) had been synced once against
a wrong CricHeroes ID (taken from the pasted `bookings.cricheroes_url`,
24169717 / 23783143), producing an empty `NR` cache row with null scores.
When `bookings.match_id` was corrected and re-synced, the real row was
upserted under the right `match_id` and the empty one stayed behind, so each
booking had two cache rows. The hero banner showed the real result while the
NR filter matched the orphan. The stale ID in the URL is also why the
CricHeroes link 404'd. A third booking (6 Jun, `25099213`) had the same kind
of orphan.

**Fixed** by (1) deleting the three orphan rows and rewriting the two URLs to
the booking's verified `match_id` (direct SQL, data only); and (2) making
`syncMatchStatsForBooking()` delete every other `match_stats_cache` row for
the booking after a successful upsert, so one booking always has one cache
row. Take-away: when a booking's `match_id` changes, the `cricheroes_url`
must be corrected too — the two are entered separately and can disagree.

**Incident (2026-09-13) — `/admin/scorecard-backfill` carried the identical
bug, missed by the 2026-08-23 pass above because nobody had reason to look
at it that day.** Reported when today's own Mario Turner Flash 5 match
(already fully `synced`, so not itself broken) prompted the question of why
the admin backfill page's list "shows all other games until yesterday" —
i.e. it never shows *any* booking from today, regardless of whether that
match still needs attention. `GET /api/admin/scorecard-backfill` used a
bare `.lt('game_date', today)` Supabase filter, same as the three sites
fixed on 2026-08-23 — excluding every same-day booking outright, even one
genuinely stuck at `pending_parse` with a real `error_message` an admin
would want to see and re-run. Since this route deliberately does **not**
filter by `scorecard_uploads.status` (see its own header comment — a
`synced`/`fees_applied` match from a prior day is meant to show up here too,
for re-running after a parsing-pipeline fix), the bug wasn't about sync
status at all: it was purely the raw date cutoff hiding *anything* from
today, stuck or not.

**Fixed** the same way as 2026-08-23: the query widened to
`.lte('game_date', today)` and the result is filtered in code with the
shared `isPastMatch()` from `src/lib/matchStatus.ts` — a match still to
come later today is dropped, one that's already ended shows up
immediately regardless of its `scorecard_uploads.status`. No behaviour
changed for any booking from a prior day. Take-away, same as before: a
shared same-day-aware helper existing doesn't mean every call site that
needs it has actually adopted it — worth grepping for a bare
`game_date < today`/`.lt('game_date'` comparison across the codebase
whenever this class of bug is fixed again, rather than assuming the
2026-08-23 pass covered every site.

---

## 14. Scorecard Verification & Reconciliation (added 2026-07-28)

### Overview

A manual "does this match the real CricHeroes scorecard?" check, layered on
top of everything above without touching the forward-only `status` column
(`pending_parse → parsed → synced → fees_applied`) and without ever
reversing an applied fee. Two independent, **mutually exclusive** flags:

- **Verified** — a captain/VC (own booking) or wrangler/admin (any booking)
  confirms the synced stats match CricHeroes. Pure confidence flag, no
  reprocessing.
- **Flagged for reconciliation** — the same audience reports a discrepancy
  with a required note. This re-queues the booking into the existing
  backfill pipeline (Section 8) regardless of its current status —
  including `fees_applied`, which the reprocessing itself never touches —
  and jumps that queue ahead of routine never-synced backlog. Clears
  itself automatically the next time the booking re-syncs successfully; an
  admin can also clear it manually without reprocessing (a false-alarm
  override).

Flagging clears any prior `verified`; verifying is rejected server-side
while flagged — so a match is never both at once.

### Database — migration `051_scorecard_verification_reconciliation.sql`

New columns on `scorecard_uploads`: `verified boolean`, `verified_by`,
`verified_at`, `needs_reconciliation boolean`, `reconciliation_note`,
`reconciliation_flagged_by`, `reconciliation_flagged_at`.

New immutable audit table, same insert-only pattern as `availability_audit`:

```sql
CREATE TABLE scorecard_reconciliation_log (
  id, booking_id, action ('flagged'|'resolved'), note,
  actor_id  -- nullable; null = system (e.g. an auto-resolve on re-sync)
  created_at
)
```

RLS enabled on the new table, no anon/authenticated policies — same
blanket-deny pattern as `scorecard_uploads` itself (Section 5).

### API Routes

See the rows added to Section 7's table:
`POST /api/matches/[id]/verify-scorecard` and
`POST`/`DELETE /api/matches/[id]/flag-reconciliation`.

### Backfill integration

`backfillOneBooking()` (`src/lib/scorecardBackfill.ts`) clears
`needs_reconciliation` and writes a `'resolved'` audit row (`actor_id:
null`) the moment a re-sync succeeds — no admin click needed in the common
case. `/api/cron/backfill-scorecards`'s eligibility query widens from "not
yet synced" to include any `needs_reconciliation = true` booking regardless
of status, sorted first (Section 8). `/api/admin/scorecard-backfill` does
the same widening/sorting and additionally surfaces the note, who flagged
it, and when, in its own "⚠ Needs Reconciliation" section above the regular
list — with an admin-only "Resolve" action that clears the flag without
re-running the fetch.

### UI — `MatchHistoryCard`

- **Any viewer**, once verified: a read-only right-aligned line — "Stats
  verified with [CricHeroes icon]" — using a scalloped-seal "verified"
  badge (`VerifiedBadge`; the familiar Twitter/X shape — two rounded
  squares offset 45° with a checkmark) rather than a bare tick. **Not**
  gated to `can_upload` — everyone should be able to see a scorecard's
  been checked, not just the people who could check it.
- **Captain/VC/wrangler/admin only**, while not yet verified and not
  flagged: a checkbox prefixed to "Mark Scorecard as Verified with
  [CricHeroes icon]" — ticking it (or clicking the text) calls the verify
  route. Underneath, "🔔 Notify stats discrepancy" (renamed during
  development from an earlier "Flag for Reconciliation" + 🚩) opens a note
  field and calls the flag route. This whole block disappears the moment
  the match is verified — see the always-visible line above instead.
- **The CricHeroes icon is one real, independently-clickable link**
  (`CricHeroesInlineLink`) reused across both lines above — opens the
  match's CricHeroes page in a new tab, unrelated to the verify/notify
  action sitting next to it. The icon row's own separate CricHeroes link
  (Section 9) is hidden whenever one of these lines is about to show the
  same icon, so a card never shows two copies of it.
- **Flagged**: a banner above the result strip ("🔔 Stats Discrepancy
  Reported" + the note + who/when) visible to every viewer, plus a small
  "will clear automatically once re-synced" line for the privileged
  audience in the same spot the checkbox/notify controls would otherwise
  render.
- **Ground icon removed** from the icon row (Section 9) — the ground name
  under the opponent was already the clickable Maps link.
- **Tournament name is now a hyperlink** (Section 9) into `/leaderboard`
  ("Yours Statistically"), pre-filtered to
  `?tournament=<id>&category=mvp&year=all`. `year=all` because the
  leaderboard page's own default is the current calendar year, which would
  otherwise silently hide an older tournament; `category=mvp` rather than
  `milestones` because the Milestones tab resets/ignores tournament scoping
  entirely (see `LeaderboardFilters.tsx`).
- **`roleFilter` on `/matches/history` now defaults to `'played'`** ("I
  Played") for a viewer with a `playerId`, instead of `'all'` — a much
  smaller default result set, for a faster first paint. Falls back to
  `'all'` for a viewer with no `playerId` (the "I Played"/"I Led" chips
  aren't even rendered for them, and the API returns nothing for those
  filters without one).

### Security (vibe-security)

See the rows added to Section 10's checklist — per-booking auth reused
from the upload/sync routes, Zod-validated note, server-side mutual
exclusivity, and RLS on the new table.

### File Map additions

See the rows added to Section 11 — `verify-scorecard/route.ts`,
`flag-reconciliation/route.ts`, and migration `051`.

### Pending

| Item | Notes |
|---|---|
| No known gaps yet | Feature is fresh as of this pass — worth a follow-up note here once it's been exercised through a real cycle (a captain flags something for real, the cron/backfill picks it up, it auto-resolves). |

---

## 15. Top-Performer Verification Access (added 2026-07-28)

### Why

Section 14's verify/flag audience (captain/VC of the booking, or
wrangler/admin for any booking) doesn't scale well as the only recruiting
pool for manual verification — wranglers already have plenty to do, and a
match's captain/VC aren't necessarily the best-placed people to notice a
scorecard discrepancy. This extends the same two actions (mark verified /
flag a discrepancy) to **this match's own top performer** — whoever topped
batting (most runs) or bowling (most wickets) *for that match alone* — on
the theory that the standout player already has a reason to look closely at
their own scorecard, and asking them doubles as a small recognition
gesture.

Deliberately **not** a standing role: a player who topped one match's
scorecard gets no permission on any other match. Access is recomputed live
from `match_stats_cache` on every request, never granted-and-stored, so it
can't go stale or be revoked-and-forgotten.

> **Updated 28 Jul 2026:** the paragraph above still describes
> *authorization* exactly as shipped — `canActOnScorecard()`/`can_verify`
> remain tie-inclusive (every player tied for top runs or top wickets keeps
> real verify/flag access). What changed is which of them the wrangler's
> share button actually messages — see "Share target — narrowed to a single
> match MVP" below.

### "Top performer" — reuses the existing scorecard highlight, doesn't invent a new one

`src/lib/matchTopPerformers.ts`'s `computeTopPerformers()` is a direct port
of the `isTop` logic `ScorecardTables.tsx` already used to render gold text
on the highest run-scorer and highest wicket-taker — same filters (skip
`did_not_bat` / zero-overs rows), same strict-max comparison, same
all-ties-included behaviour (a tied top score highlights every player who
hit it, not an arbitrary single "winner" — unlike `summarizeStats()`'s
single-pick reduce in the history list route, which stays as its own
display-only convenience and is intentionally not reused for this). Each
row is resolved to a Hub `player_id` the same way `ScorecardTables.tsx`
already resolves CricHeroes links: prefer the analytics row's own
`player_id` (set once reconciled, see `player-identity-resolution.md`),
else fall back to a case-insensitive name match against the booking's own
squad. Opponent players and unreconciled rows resolve to `player_id: null`
and simply aren't grantable — there's no Hub account to grant to.

An all-rounder who tops both batting and bowling in the same match is one
performer, not two — the share button (below) dedupes by `player_id` and
combines both stat lines into one message.

**As of 28 Jul 2026, `computeTopPerformers()` feeds authorization only**
(`can_verify` / `canActOnScorecard()`) — it no longer feeds the share
button's target list. See the next subsection.

### Share target — narrowed to a single match MVP (added 28 Jul 2026)

`computeTopPerformers()` above is intentionally tie-inclusive — a match
with three bowlers tied at 2 wickets each surfaces all three as
`top_performer`s, because that's correct for *authorization* (any of them
genuinely earned verify/flag rights). It turned out to be the wrong input
for the wrangler's **share list** though: a real match hit exactly this
case (three bowlers tied at 2/16, 2/26, 2/17) and the "Request top
performer to verify" panel showed three separate WhatsApp targets for one
scorecard, when the ask should go to one person — the actual match MVP,
not everyone who happened to tie on one raw stat.

`computeMatchMVP()` (same file) is the fix. It sums the CricHeroes MVP
formula's `mvp_score` column — already computed per player per stat
category by spartans-python's `MVPCalculator` (`utils/mvp_calculator.py`)
at parse time and already flowing into `match_stats_cache.batting` /
`.bowling` / `.fielding` unchanged — across all three categories for each
player, and returns only the strict-max total. `computeMatchMVP()` does
**not** re-derive the MVP formula itself (batting-position strength,
strike-rate bonuses, wicket value by match type, multi-wicket and maiden
bonuses, fielding assist multipliers) — that stays a single source of
truth inside `spartans-python`; the Hub side only sums the `mvp_score`
values that formula already wrote. Ties are only ever a genuine exact-float
match, which the formula's various bonuses make vanishingly rare in
practice — realistically this returns exactly one performer per match.

Deliberately scoped to **this booking's own squad only**: a row that can't
be resolved to a Hub `player_id` (almost always an opponent) is excluded
before the max is taken, not filtered out afterwards. `computeTopPerformers()`
tolerates an unresolvable top-tied entry because its other ties usually
still include an own-team player; a single MVP pick has no such fallback —
without this scoping, a genuine match-wide MVP on the opposing side (who
has no Hub account to grant access to or message) could silently zero out
the whole share list even when one of our own players had a very good day.

This does **not** change who is allowed to verify or flag a scorecard —
`can_verify` and `canActOnScorecard()` both still key off the tie-inclusive
`computeTopPerformers()` result (see the update note in the previous
subsection), so the other tied bowlers who aren't picked as the share
target keep their own real access if they open the match page directly.
Only the array serialized as `top_performers` in `/api/matches/history` —
which is what `PerformerShareButton` iterates — is now MVP-scoped. The
match-card highlight line (top batter + top bowler, via `summarizeStats()`
in the same route) is a separate, always-unrelated computation and is
unaffected either way — a match still visibly credits its top batter and
top bowler there even when one of them isn't the share target.

### Match-card "Best Bowler" tie-break — fewest runs conceded → best economy (fixed October 2026)

`summarizeTopPerformance()` (`src/lib/matchTopPerformers.ts`) — the
single-winner pick behind `summarizeStats()`'s match-card headline and the
ball-by-ball Bowling tab's own "performer" callout (`features/ball-by-ball-tabs.md`)
— used to break a tie on equal wickets by **fewest raw runs conceded**,
with no regard at all for how many overs it took to get there. Reported
live: a 17 Oct match vs Rejigx had five bowlers tied at 2 wickets each,
and the headline picked Preetam Patil (2.0-0-8-2, economy 4.00) over
Ramesh Shanmugamoorthy (5.0-0-17-2, economy **3.40**) — Ramesh bowled
2.5x the overs at a *better* economy for the same wicket haul, but lost
the tie-break purely because his total runs conceded was a bigger raw
number. Cross-checked against `computeMatchMVP()`'s already-computed
`mvp_score` for the same match, which had already ranked Ramesh (3.00)
above Preetam (2.94) — i.e. the more sophisticated metric used elsewhere
in this feature agreed with the report; only this simpler headline's
tie-break was wrong.

**Fix:** the tie-break is now **best economy rate** (lower wins) instead
of raw runs conceded — `economyOf()`, a new helper in the same file,
prefers the analytics row's own pre-computed `economy`/`eco` field (the
exact number already shown in the Bowling tab's Econ column, so the
headline can never disagree with the table underneath it) and falls back
to deriving it from runs/overs (via a local `oversToBalls()` copy of
`ScorecardTables.tsx`'s own cricket "overs.balls" parsing — overs are
never a true decimal) only for a row missing that field outright.

Scoped narrowly: only `summarizeTopPerformance()`'s bowling tie-break
changed. `computeTopPerformers()` (tie-inclusive, feeds `can_verify`/
`canActOnScorecard()` — see above) and `computeMatchMVP()` (the share-list
picker) were both already unaffected by this bug, since neither of them
picks a single "winner" to then run a runs-conceded tie-break against.

### Authorization — `src/lib/scorecardAuth.ts`

`canActOnScorecard(supabase, bookingId, user)` replaces the auth blocks
that used to live separately (and had started to drift) inside
`verify-scorecard` and `flag-reconciliation`. Three independent ways in,
any one sufficient:

1. `isWrangler || isAdmin` — any booking
2. captain/VC of **this** booking (`squad` row lookup scoped to
   `booking_id` + `player_id`, never a role-only check)
3. this booking's own resolved top performer (`resolveMatchTopPerformers()`,
   the server-side counterpart of `computeTopPerformers()` for routes that
   only have a `booking_id` in hand, not the batting/bowling arrays already
   in memory)

Both `POST /api/matches/[id]/verify-scorecard` and
`POST`/`DELETE /api/matches/[id]/flag-reconciliation` call this same
function — see the rows added to Section 10's checklist. A top performer
can do everything a captain/VC could already do on their own match: mark
verified, or flag a discrepancy with a note. Nothing about `fees_applied`,
scorecard upload, or sync eligibility (`can_upload`) is widened by this —
those stay exactly as scoped in Sections 4 and 7. This function is
unaffected by the MVP narrowing above — it still resolves via
`resolveMatchTopPerformers()`/`computeTopPerformers()`, not
`computeMatchMVP()`.

### Known gap — the top-performer grant requires a populated `squad`

`resolveSquadMatch()` (`src/lib/matchTopPerformers.ts`) is the only place a
scorecard row gets turned into a Hub `player_id`, and both of its branches
depend on the `squad` array passed in:

```ts
function resolveSquadMatch(row, name, squad) {
  const rowPlayerId = pickField(row, ['player_id'])
  if (rowPlayerId) {
    const byId = squad.find(p => p.player_id === rowPlayerId)  // still needs squad
    if (byId) return byId
  }
  const byName = squad.find(p => p.player_name...=== name...)  // name fallback, also needs squad
  return byName ?? null
}
```

Note the first branch: even when the analytics row already carries a
`player_id` resolved via `player_name_aliases`/`match_name_overrides` (see
`player-identity-resolution.md`), the code doesn't trust that value
directly — it still requires finding that same `player_id` inside the
`squad` array before returning a match. If a booking has **no `squad`
rows at all** (e.g. it was never staffed through Captains Corner, or its
squad was wiped/never backfilled), `squad` is `[]`, so both branches
return `null` for every batting/bowling row — regardless of how well the
name is already reconciled.

Knock-on effects, all traced through the actual code, not just this
route:

- `resolveMatchTopPerformers()` → every performer resolves to
  `player_id: null` → `topPerformerPlayerIds()` returns an empty `Set` →
  the third path in `canActOnScorecard()`
  (`topPerformerPlayerIds(performers).has(user.playerId)`) is
  unconditionally `false`. No one can gain verify/flag access as "the top
  performer" on a squad-less booking.
- The **second** path in `canActOnScorecard()` — captain/VC of the
  booking — is a `squad` row lookup scoped to `booking_id` + `player_id`
  and *also* fails with zero squad rows, so nobody qualifies as captain/VC
  either.
- `computeMatchMVP()` uses the same `resolveSquadMatch()`/`ensure()` gate,
  so `PerformerShareButton`'s "Request top performer to verify" list would
  also come back empty for a squad-less booking.

**Net effect:** with no squad, `canActOnScorecard()` (and therefore
`can_verify`, `verify-scorecard`, `flag-reconciliation`) only succeeds via
the first path — `isWrangler || isAdmin`. This is consistent with the rest
of the feature (a `squad` row is how the app knows who was in the team at
all), but it's worth flagging explicitly here because a scorecard can be
synced and displayed on `/matches/history` without ever having a squad
(e.g. matches predating squad selection, or ones only reached via the
CricHeroes-fetch backfill path) — those matches silently reduce to
wrangler/admin-only verification with no UI cue explaining why the
verify/flag controls and share button aren't showing up.

Not yet fixed — flagged here so it isn't mistaken for a live bug report.
The fastest path to closing it, if it's ever prioritized, is populating
`squad` for the booking (e.g. via `/wrangler/backfill-squad`) rather than
changing `resolveSquadMatch()` itself, since requiring squad membership to
grant access is the correct security posture — the alternative (trusting
a bare `player_id` off the analytics row with no squad cross-check) would
let anyone whose name happens to alias-match get access even for a match
they were never part of.

### Where the performer actually acts — the standalone match page

`/matches/history/[bookingId]/page.tsx` (previously a read-only share page
with no verify/flag controls at all) now renders the same
`VerifiedStatusLine` / `ReconciliationControls` blocks the list page's
`MatchHistoryCard` does, gated by a page-local `canAct` boolean that
mirrors `canActOnScorecard()` exactly (server-recomputed from data already
fetched for the page — no extra round trip). This is deliberate: it's the
link a wrangler's share button (below) points a top performer at, so the
destination needed the actual controls, not just a read-only scorecard.

To avoid the two surfaces (list card, standalone page) drifting on what
"verify this scorecard" looks like, the shared UI —
`CricHeroesIcon`/`CricHeroesInlineLink`/`VerifiedBadge`/`NotifyIcon`/
`VerifiedStatusLine`/`ReconciliationControls` — was extracted out of
`MatchHistoryClient.tsx` into `src/components/matches/ScorecardVerifyPanel.tsx`,
and both surfaces import from there now. `ReconciliationControls` takes a
minimal `VerifiableMatch` shape (`booking_id`, `cricheroes_url`,
`needs_reconciliation`, `reconciliation_note`) rather than the list page's
full `MatchSummary`, and an `onPatch(patch)` callback instead of
`onMatchPatch(bookingId, patch)` — the standalone page's own
`MatchVerifyBlock.tsx` is a small client wrapper holding local state for
that one booking (no list to patch into).

### `can_verify` — a narrower sibling of `can_upload`, not a widening of it

`GET /api/matches/history` gained two new per-booking fields:

- `can_verify: boolean` — `can_upload` OR the signed-in viewer is this
  match's own resolved top performer (tie-inclusive — see
  `computeTopPerformers()` above). **Deliberately a separate field, not a
  widened `can_upload`** — a top performer gets verify/flag rights only,
  never scorecard upload/sync rights, which stay scoped to captain/VC/
  wrangler/admin exactly as before.
- `top_performers: { player_id, name, reason, statLine, whatsapp }[]` —
  **as of 28 Jul 2026, this match's single MVP** (see "Share target —
  narrowed to a single match MVP" above), computed by `computeMatchMVP()`
  from the `batting`/`bowling`/`fielding` arrays already fetched for
  `summarizeStats()`, plus the same batched `squad` roster query
  (`player_id, players(name, whatsapp)` per booking on the page, same
  one-round-trip-for-the-whole-page pattern as the existing `rolesRes`
  query) used to resolve names to Hub player IDs. Note this field is now
  computed from a *different* function than the one driving `can_verify`
  directly above — `can_verify` intentionally stayed on the broader
  tie-inclusive `performers` result computed in the same route, not on
  this narrowed array, so narrowing the share list couldn't accidentally
  narrow real access too. `whatsapp` is fetched for every booking
  regardless of viewer but redacted to `null` in the response unless the
  viewer is `isWrangler || isAdmin` — the share button that actually uses
  it is wrangler-only, but the API response is redacted independently
  rather than trusting the client to just not render it (same posture as
  `emergency_contact_phone` elsewhere in this app: "never returned to
  client" for a non-privileged role).

`MatchHistoryCard`'s verify/flag block now gates on `match.can_verify`
instead of `match.can_upload` (upload/sync buttons elsewhere on the card
are untouched, still `can_upload`-gated).

### Share button — wrangler-only, WhatsApp-first

`src/components/matches/PerformerShareButton.tsx`, rendered on
`MatchHistoryCard` only when `isWrangler` (deliberately narrower than the
usual `isWrangler || isAdmin` pairing used everywhere else in this app —
an explicit product decision, not an oversight) and the match has at least
one resolved top performer and isn't already verified or flagged. As of
28 Jul 2026 that list is the single match MVP (occasionally an all-rounder
combining a batting and a bowling line into one row, or — vanishingly
rarely — a genuine exact-float tie), not the full tie-inclusive top-scorer/
top-bowler set. Button label: **"Request top performer to verify"**.
Tapping it opens a small panel per resolved performer with:

- an italicised preview of the exact message text (see below), shown
  inline so the wrangler can read it before sending anything — added
  after the first cut only showed the performer's name and stat line,
  leaving the actual wording invisible until WhatsApp opened
- a single WhatsApp icon (no separate "Copy link" button) that opens
  `wa.me/<digits>?text=...` addressed directly to the performer's own
  `players.whatsapp` number (digits-only, non-digit characters stripped
  defensively) with the message pre-filled — unlike every other WhatsApp
  nudge in this app (all destination-free `wa.me/?text=...`, sender picks
  the recipient), this message is only ever meant for one specific person,
  so auto-targeting is the right call here. Falls back to the
  destination-free form when the performer has no WhatsApp number on
  file, so the icon still does something rather than being dead — the
  tooltip says so explicitly in that case
- a direct link to `/matches/history/<bookingId>` appended after the
  message text

**Message content** — `buildMessageText()` addresses the performer by
**first name only** (`firstName()` splits on whitespace — "Hi Kushal,"
not "Hi Kushal Vidya,", which read like a database field rather than a
person greeting them) and names the match's date and tournament
explicitly (never "today" — a wrangler could easily send this a day or
two after the match), using the same short-date convention as
`availability-nudge.md`'s design constraint ("Sun 19 Jul", not a relative
phrase):

```
Hi <first name>,

🏆 Great knock in <tournament> on <Sun 19 Jul>! <statLine> — well played 👏

Even as you relive the moment, could you help us out by checking the
*full match scorecard* on the Hub against CricHeroes — not just your own
numbers — and mark it verified (or flag anything that looks off)?

<link>
```

"Relive" over "rejoice": "rejoice in the moment" reads more formal/
declarative for a casual WhatsApp message, and — since this can be sent a
day or two after the match, never assumed to be "today" — "relive" fits a
look-back better than "rejoice", which implies celebrating something still
happening. "Not just your own numbers" was added after a real ambiguity:
the message is built entirely around the performer's individual stat line,
so without an explicit disclaimer a reader could easily assume the ask is
"check your own score is right" rather than "check the whole team's
scorecard on the Hub against CricHeroes." `*full match scorecard*` uses
WhatsApp's own `*bold*` markdown so the clarifying phrase actually stands
out in the sent message, not just in the source.

Falls back to just the date (drops the "in \<tournament\>" clause) when the
booking has no tournament assigned. "knock"/"bat" swap to "spell"/"ball"
for a top wicket-taker. An all-rounder who tops both gets one row with
both stat lines combined (see `dedupePerformers()`) rather than two
separate messages.

The button doesn't grant anything itself — `canActOnScorecard()` already
grants the performer access independently of whether anyone ever taps
share. It exists purely so a wrangler doesn't have to explain "go to
Past Matches, find the card, expand it, tap verify" over WhatsApp by hand.

### Security (vibe-security)

See the rows added to Section 10's checklist. In particular: the
top-performer grant is re-derived server-side on every request from
`match_stats_cache` + `squad` (never trusted from the client or from
anything the list/detail API responses send down), is scoped to the one
booking it was computed for, and never widens `can_upload`/fee/sync
eligibility — only the two actions Section 14 already exposed to
captain/VC. `top_performers[].whatsapp` is redacted to `null` server-side
for any viewer who isn't `isWrangler || isAdmin`, regardless of what the
share button itself would or wouldn't render — see the `can_verify`
section above. The MVP narrowing added 28 Jul 2026 only changes which
player(s) a wrangler is nudged to message — it never widens or narrows the
real `can_verify`/`canActOnScorecard()` grant, which stays on the separate,
tie-inclusive `computeTopPerformers()` path.

### File Map additions

| File | Role |
|---|---|
| `src/lib/matchTopPerformers.ts` | `computeTopPerformers()` (pure, mirrors `ScorecardTables.tsx`'s `isTop` highlight; feeds authorization) + `resolveMatchTopPerformers()` (server-side auth resolver) + `computeMatchMVP()` (pure, sums `mvp_score` across batting/bowling/fielding per squad member, strict-max; feeds the share list) + `resolveMatchMVP()` (server-side MVP resolver, for any future caller with only a `booking_id`) |
| `src/lib/scorecardAuth.ts` | `canActOnScorecard()` — shared per-booking auth for verify-scorecard and flag-reconciliation, now including the top-performer grant |
| `src/components/matches/ScorecardVerifyPanel.tsx` | Extracted shared UI (icons, `VerifiedStatusLine`, `ReconciliationControls`) — used by both `MatchHistoryClient.tsx` and the standalone match page |
| `src/components/matches/MatchVerifyBlock.tsx` | Client state wrapper for the standalone page's verify block |
| `src/components/matches/PerformerShareButton.tsx` | Wrangler-only share button — WhatsApp icon per resolved top performer (single match MVP as of 28 Jul 2026), auto-targeted to their own number |
| `src/components/matches/BallIcon.tsx` | Red/white/pink cricket ball icon, extracted out of `MatchHistoryClient.tsx` so `PerformerShareButton.tsx`'s wicket-taker row uses the same icon as the card's own top-bowler line, not a generic emoji |

### Pending

| Item | Notes |
|---|---|
| Share list surfaced every tied top scorer/bowler instead of one MVP | ✅ Fixed 28 Jul 2026 — see "Share target — narrowed to a single match MVP" above. `computeMatchMVP()` added to `matchTopPerformers.ts`; `top_performers` in `/api/matches/history` now built from it instead of the tie-inclusive `computeTopPerformers()`. `can_verify`/`canActOnScorecard()` deliberately left unchanged. |
| `computeMatchMVP()` picked the wrong player when the true MVP's scorecard name didn't byte-match their squad name | ✅ Fixed 31 Jul 2026 — see the incident write-up below. Resolution order flipped: max-then-resolve, not resolve-then-max. |
| Same stale-`match_stats_cache` root cause, fleet-wide | ✅ Audited and bulk-fixed 1 Aug 2026 — see the second incident write-up below. 63 of ~65 synced bookings were affected; all patched in one pass. |
| No other known gaps | Fresh as of this pass — worth a follow-up note here once a real top performer has actually verified or flagged a scorecard through this path. |

> **Incident (28 Jul 2026) — stale `match_stats_cache` silently hid the
> verify/share controls on a already-`synced` match, with no self-service
> way to fix it.** The 11 Jul PSG Champions Trophy match (vs Republic Of
> Whitefield CC) synced on 14 Jul — *before* five of its scorecard names
> ("Sagar", "Ashish Gupta", "Kathiresh", "Nagarjun H", "DS Sakketha") were
> reconciled via `/admin/player-reconciliation`. `player-identity-resolution.md`
> §5 already documents that rows synced before reconciliation carry
> `player_id: null` "until the next sync" — but there was no UI path to
> trigger that next sync once a booking was already `synced`:
> `ScorecardUploadButton`/the "Sync Stats" button (`MatchHistoryClient.tsx`,
> the admin Post-Match panel) only rendered for `parsed` status, and
> `/admin/scorecard-backfill` only lists bookings not yet
> `synced`/`fees_applied`. Result: `computeTopPerformers()` couldn't resolve
> a `player_id` for either the top scorer or top wicket-taker (the
> analytics-scraped names don't exactly match the squad's full names, so the
> case-insensitive fallback also missed), `top_performers.some(p =>
> p.player_id)` was false, and `showsPerformerShare` never rendered even for
> the wrangler viewing it — despite `can_verify`/`showsVerifyAction` being
> true the whole time. Fixed by re-syncing that one booking (idempotent —
> `syncMatchStatsForBooking()` just re-reads the analytics DB, which by then
> had all five names correctly aliased) and by adding a permanent secondary
> "Re-sync stats from Analytics DB" affordance for `can_upload` viewers
> whenever `scorecard_status === 'synced'`, in both `MatchHistoryClient.tsx`
> and the admin Post-Match panel (`src/app/admin/bookings/[id]/page.tsx`) —
> deliberately **not** offered once `fees_applied`, matching a second fix in
> `matchStatsSync.ts` itself: the status-flip at the end of a sync now has
> `.neq('status', 'fees_applied')`, so a re-sync can never regress the
> forward-only status machine back to `synced` and make a fees-applied
> booking look eligible for another fee debit.

> **Incident (31 Jul 2026) — `computeMatchMVP()` surfaced the wrong player
> as match MVP on a real match, not just an empty share list.** A club
> coordinator asked why Tejas Lengade (MVP score 2.3) was shown as the top
> performer for the 12 Apr Blendin practice game (booking `13b951c8`) when
> Keshav Renganathan (33 runs + 2 wickets, true MVP 6.74) and Aarit
> Srivatsava (45 runs, MVP 4.5) clearly outscored him. Root cause: the
> first cut of `computeMatchMVP()` (see the 28 Jul entry above and the
> function's own header comment) resolved each scorecard name to a Hub
> `player_id` **before** taking the max, dropping any candidate that
> couldn't resolve. Keshav's and Aarit's CricHeroes scorecard names
> ("Keshav", "Aarit S") don't byte-match their full Hub squad names
> ("Keshav Renganathan", "Aarit Srivatsava") — a case
> `player-identity-resolution.md`'s alias table already had covered
> correctly, but this booking's `match_stats_cache` predated that
> reconciliation and was still carrying `player_id: null` for every row
> (the exact same stale-cache class as the 28 Jul incident above, just
> with a worse symptom this time: instead of an empty share list, the
> function silently substituted a lesser, resolvable candidate — Tejas,
> whose scorecard name happens to equal his squad name exactly — and
> reported him as "the MVP" with full confidence). Confirmed via direct
> query: `batting_stats`/`bowling_stats`/`fielding_stats` in the analytics
> DB already had correct `player_id`s reconciled for every name in this
> match; only the Hub-side `match_stats_cache` copy was stale. Fixed two
> ways: (1) `computeMatchMVP()` now mirrors `computeTopPerformers()`'s
> order of operations — sum and max across *all* scorecard names first,
> resolve `player_id` only on the winner(s) afterward, so an unresolvable
> winner now correctly yields no share target instead of a wrong one; see
> the updated header comment on `computeMatchMVP()` for the full
> before/after; (2) this one booking's `match_stats_cache` was manually
> re-synced from the analytics DB so it now carries the correct
> `player_id`s — confirmed Keshav now resolves correctly as MVP 6.74.
> Take-away, same as 28 Jul's: a name being present in
> `player_name_aliases` doesn't mean every match that name appears in has
> picked it up yet — only a sync after the alias existed does that.

> **Incident (1 Aug 2026) — the 31 Jul root cause turned out to be
> fleet-wide, not a one-off on a single booking.** After fixing the 12 Apr
> and 18 Apr Blendin matches individually, a full audit was run across
> every row in `match_stats_cache`: for each booking, count how many
> `batting`/`bowling`/`fielding`/`team_list` entries still carry
> `player_id: null` despite the analytics DB's own `batting_stats` /
> `bowling_stats` / `fielding_stats` / `team_list` rows for that same
> `(match_id, player_name)` already having a resolved `player_id`. **63 of
> the ~65 synced bookings** had at least one such row — the same class of
> drift as both incidents above (a scorecard nickname like "Siva", "Uday",
> "Sagar", "Kathiresh", "Venkat R", "Trinadh Gondu", or "Ganapathy
> Rajeswaran" gets reconciled in the analytics DB sometime *after* that
> booking's Hub-side cache was last synced, and nothing re-syncs it
> automatically). This had been silently suppressing or misdirecting the
> MVP share target on the large majority of match history, not just the
> two reported cases.
>
> **Fix — a database-side patch, not a re-sync loop.** Re-running
> `syncMatchStatsForBooking()` 63 times (the "correct", ordinary path) was
> considered but skipped in favour of a direct, one-shot SQL correction:
> a lookup of every `(match_id, player_name, player_id)` triple already
> resolved in the analytics DB (744 rows across the affected matches) was
> joined against `match_stats_cache` and used to patch *only* the missing
> `player_id` key inside each existing JSON array element — every other
> field (runs, balls, `mvp_score`, etc.) was left untouched, and `synced_at`
> was bumped to record the correction. This was deliberately narrower than
> a full re-sync: it fixes exactly the known symptom (stale `player_id`)
> without re-pulling or overwriting anything else from the analytics DB in
> the same pass.
>
> **Verification, not just execution.** A follow-up null-count sweep
> across all bookings confirmed the fix, and also caught its own gap: one
> row (`Nirmal Kumar`, match `23938237`, the same 18 Apr booking from the
> incident above) was still stale after the bulk patch even though the
> analytics DB had a resolved `player_id` for it in all four tables —
> the earlier 744-row extraction had missed this one row for reasons not
> fully root-caused (not a name-formatting issue — the string matched
> byte-for-byte). Patched individually once found. The remaining 16
> matches with a leftover null (one player each, two in one case) were
> cross-checked directly against the analytics DB and confirmed to have
> **no** resolution there either, in any of the four stat tables — names
> like "Shivam Malhotra", "KARAN", "Jenish", "Nitish", "Selva" read as
> opponent-team players who were never Hub members, not a caching bug.
> These are expected `player_id: null` and need no action (an admin could
> optionally mark them `ignored_names` via `/admin/player-reconciliation`
> to keep them off future reconciliation queues, but nothing depends on
> that).
>
> **Take-away for next time this class of bug is suspected:** don't
> assume a reported stale-cache symptom is isolated to the one booking a
> user noticed. `player_name_aliases`/`match_name_overrides` reconciliation
> in the analytics DB and `match_stats_cache` syncs on the Hub side are two
> independently-timed operations with no trigger linking them — a booking
> synced even a day before its scorecard names were reconciled will carry
> this drift indefinitely until something re-syncs or patches it. There is
> still no automated re-sync-on-reconcile hook; each new alias/override
> confirmed via `/admin/player-reconciliation` can leave every
> already-synced match containing that name freshly stale again.

---

## 16. Date-Chip Quick Filter on `/matches/history` (added September 2026)

A horizontal date-chip row ("All" + one chip per group, Warm Light
palette — `#F8F4EE` panel, `#D97706` active chip) sits in
`MatchHistoryClient.tsx` between the existing filter bar and the match
list. Unlike the month stepper and the role (`I Played`/`I Led (C/VC)`/`All
Matches`, unchanged — see §9's file map) and tournament/ground/format
filters, which are all server-side query params on `GET
/api/matches/history`, the date-chip filter is **purely client-side**: it
narrows whatever `matches` the page has already fetched for the current
month/role/tournament/ground/format combination, with no new API call and
no new route param.

`distinctDates` (sorted ascending, deduped `game_date`s currently loaded)
feeds `dateChipGroups` — see "Combined weekend chips" below for the pairing
itself and the reverse-chronological chip order. `visibleMatches`
(the day-filtered subset actually rendered) is derived from the currently
selected group's `dates` array, or `matches` unfiltered when nothing is
selected. Both are recomputed inline from the existing `matches` state on
every render — no new fetch, no new loading state. `dayFilter` resets to
`null` inside the same effect that already resets `matches` on any
server-side filter change, so it can never silently point at a date no
longer present in the loaded set. The flagged ("⚠ Needs Reconciliation") /
rest split, the "N matches" count line, and the empty-state message all now
read from `visibleMatches` rather than `matches` directly; pagination
(`loadMore`/`nextCursor`) is otherwise unaffected — "Load Older Matches"
still pages the server-side `matches` array regardless of whether a day
chip is currently narrowing what's shown. See "Load Older from inside the
slider" below for the one addition to this.

**Load Older from inside the slider (added September 2026).** Before this,
the only way to reach an older match not yet loaded was the "Load Older
Matches" button at the bottom of the whole page — the date-chip row itself
just stopped at whatever `distinctDates` currently held, with no
indication from the slider that more history existed. Reported directly:
the slider should be able to grow itself, not just display whatever's
already been paged in. `DateChipSlider` (`src/components/ui/DateChipSlider.tsx`)
gained three optional props — `hasMore`, `loadingMore`, `onLoadMore` — all
omitted by `/fixtures`' own use of the same component (`FixturesDateFilterBar.tsx`,
which has nothing to paginate), so that page's behaviour is byte-for-byte
unchanged. `MatchHistoryClient.tsx` passes `hasMore={!!nextCursor}`,
`loadingMore={loadingMore}`, `onLoadMore={loadMore}` — the exact same
`loadMore()`/`nextCursor` state the bottom button already drove, just
wired to a second trigger. When present, a trailing dashed "+ Older" chip
renders after the date groups; tapping it calls the same `loadMore()`,
which appends matches to `matches` — `distinctDates`/`dateChipGroups` are
recomputed on every render, so the slider grows in place as older matches
land, with no separate "refresh the chip row" step needed. The bottom
"Load Older Matches" button is unchanged and still present — this is an
added entry point, not a replacement.

**Shares `DateChipSlider` with `/fixtures`'s own date-chip filter**
(`features/player-availability.md` §10.1) — same component, same Warm
Light styling, so the two "date slider" surfaces requested together don't
visually drift. The two integrations are otherwise unrelated: `/fixtures`
toggles CSS visibility over server-rendered weekend groups (to avoid
touching `FixturesWeekendGroup`'s live validation state), while this page —
already a fully client-managed list with its own `matches` state — just
filters an array in React, no CSS trick needed.

**Combined weekend chips (added September 2026).** Requested as a
follow-on once `/fixtures`' own chip row got the same treatment for the
same reason — a Sat+Sun weekend where Spartans played both days used to
render as two separate date chips here too. Unlike `/fixtures`, this page
has no per-match weekend grouping of its own to derive chips from (every
match here is an independent card, not two games sharing live validation
state) — so it reuses `groupDatesIntoChips()` (`src/lib/dateChipGroups.ts`),
a pure helper extracted specifically for this: given a plain list of ISO
dates, it pairs a Saturday with its immediately-following Sunday into one
`DateChipGroup` only when *both* are actually present in the list, leaving
an orphan Sat/Sun (only one day played that weekend) or a weekday as its
own single-date chip. `dayFilter` still stores just the selected group's
`key` (its earliest date); `visibleMatches` looks up that group's full
`dates` array to filter `matches` by, rather than comparing `game_date`
against a single string, so a weekend selection correctly shows both days'
matches together. `/fixtures` itself was **not** changed to use this
helper — its own `weekendMap`/`weekendOrder` grouping is already tied to
real booking membership, so deriving chips from it directly stays the more
authoritative source there.

> **Incident (fixed same week) — every Saturday paired with itself instead
> of the real Sunday.** `groupDatesIntoChips()`'s `nextDay()` helper
> computed "Saturday + 1 day" via `d.setDate(d.getDate() + 1)` followed by
> `d.toISOString().split('T')[0]` — but `toISOString()` formats in **UTC**,
> while the `Date` was constructed and read back in the browser's **local**
> time. For any positive-offset timezone — IST (UTC+5:30) is what this
> club's users are actually in — local midnight plus one full day is still
> within the *previous* UTC calendar day, so the UTC-formatted result
> silently landed back on the same date the function started from:
> `nextDay('2026-09-05')` returned `'2026-09-05'`, not `'2026-09-06'`.
> Since the pairing check is `dateSet.has(nextDay(date))`, and a date is
> always a member of the set it was drawn from, this made **every**
> Saturday in the list match its own bogus "Sunday" and pair with itself —
> reported live as a chip rendering `SAT–SAT · 5–5 · SEP` instead of either
> combining with the real Sunday or standing alone. Fixed by reading the
> incremented date back via local `getFullYear()`/`getMonth()`/`getDate()`
> components instead of `toISOString()`, matching the same
> local-components-only pattern `dayOfWeek()` (right above it in the same
> file) and `chipParts()` in `DateChipSlider.tsx` already use — never
> round-tripping a calendar date through a UTC string when the app's date
> strings are meant to represent IST wall-clock dates, not UTC ones.
> Verified in a `TZ=Asia/Kolkata` Node repro before and after the fix.

**Reverse-chronological chip order (added September 2026).** `matches`
itself is already returned most-recent-first, but the chip row initially
read left-to-right chronologically (oldest first) regardless — the
opposite of what a "recent history" page should lead with, and the
opposite of `/fixtures`' own chip row (soonest-upcoming-first, correct for
*that* page since it's about what's coming up next).
`groupDatesIntoChips()` always re-sorts its input ascending internally
before pairing weekends — required for the Sat-then-Sunday adjacency check
— so passing it an already-reversed `distinctDates` has no effect on the
output order. `dateChipGroups` is instead built as
`groupDatesIntoChips(distinctDates).reverse()` — the pairing logic still
runs on correctly-ordered input, and only the *display* order of the
resulting groups flips to newest-first.

**Page shell widened to Warm Light too (added September 2026).** Beyond
the date-chip slider itself, `/matches/history`'s page heading and the
`MatchHistoryClient.tsx` filter bar (result chips, month stepper, role
chips, the three `<select>`s, "Clear filters", the flagged-section
headings, "Load Older Matches") all switched from the dark ink theme to
the same Warm Light palette as `/fixtures` (`navigation.md` §4.1,
`player-availability.md` §10.1). `MatchHistoryCard` itself — the actual
scorecard/verify panel — was deliberately left untouched: it already
carries its own hardcoded dark gradient background via inline `style`
(the same pattern `FixturesCard` uses), so it renders correctly as a dark
card sitting on the new light page shell with no changes needed. `SiteNav`
on this page now passes `mobileTabBarTheme="light"` so the bottom tab bar
matches. Scope is this page and `/fixtures` only, not a site-wide reskin.

**Superseded a week later — the same page shell converted from fixed
Warm Light to genuinely Light/Dark/System-aware (September 2026), after a
live report that the "Past Matches" tab wasn't following the toggle.**
The `mobileTabBarTheme="light"` pin above was removed, and every literal
hex colour in `page.tsx` and `MatchHistoryClient.tsx`'s filter chrome was
swapped for the matching `--fx-*` CSS variable (see
`player-availability.md` §10.1's own note on this, added in the same
pass, for the full list of what changed and the two new
`--fx-success-*` tokens it needed). `MatchesSegmentedTabs`'s and
`DateChipSlider`'s `theme="light"` overrides on this page's call sites
were removed too, so both now default to `theme="auto"` the same as on
`/fixtures`. `MatchHistoryCard` and the standalone
`/matches/history/[bookingId]` page were unaffected by *this* pass and
stayed permanently dark, exactly as this note originally described — only
the page shell around them changed. **That gap was closed a few days
later — see §16.2.**

**Month stepper works from a month with no matches (fixed October 2026).**
The page defaults to the current month, which isn't in
`filterOptions.months` until a match is played in it. The ‹ › arrows used
`months.indexOf(monthFilter)`, got -1, and both stayed disabled, so a
viewer early in a month couldn't step back. `MatchHistoryClient.tsx` now
finds the nearest older/newer month by comparing `YYYY-MM` strings instead
of by index.

## 16.1 Deep-link support — `?month=all` (added September 2026)

Every filter on this page is local `useState`, not driven by the URL — with
one deliberate exception, added so the Home dashboard's Matches Played stat
tile (`navigation.md` §3.1) has somewhere useful to link to.
`MatchHistoryClient.tsx` reads `useSearchParams()` once, at mount, and seeds
`monthFilter`'s initial state from it: `?month=all` starts the page on the
all-time view (`monthFilter = ''`) instead of the usual current-month
default (§9's "Default filters — faster first paint"). Nothing else reads
the URL — `roleFilter`, `tournamentId`, `groundSelection`, `format`,
`resultFilter`, `dayFilter` are all still plain component state exactly as
before, and the month value is read only once (no ongoing sync if the URL
changes after mount, which nothing on this page does anyway since filter
changes are applied via `setState`, not `router.push`).

No equivalent param was added for the role filter — `roleFilter` already
defaults to `'played'` ("I Played") for any viewer with a `playerId`, and
the Matches Played tile is only ever rendered for exactly that audience
(`isPlayer` on the Home dashboard), so the existing default already lines
up with what the tile promises without needing to say so explicitly in the
URL.

### File Map addition

| File | Role |
|---|---|
| `src/components/ui/DateChipSlider.tsx` | Shared Warm Light date-chip row — controlled component (`groups: DateChipGroup[]`, `selected`, `onSelect`), plus optional `hasMore`/`loadingMore`/`onLoadMore` for a trailing "Load Older" chip (used here only — `/fixtures` omits them, unaffected) |
| `src/lib/dateChipGroups.ts` | `groupDatesIntoChips()` — pure Sat+Sun pairing helper Match History uses to build combined weekend chips from its own flat date list, mirroring `/fixtures`' booking-level grouping without needing one |

## 16.2 The scorecard itself converted (added September 2026)

**"MatchHistoryCard stays permanently dark, deliberately" — reversed,
same reasoning as `FixturesCard`'s own reversal (`player-availability.md`
§10.3).** Reported directly: with the page shell now following Light/
Dark/System, the actual per-match scorecard card — result strip, icon
row, verify/reconciliation controls, the collapsible SQUAD/SCORECARD
panels — was the one remaining piece still hardcoded dark, an obvious
seam once everything around it could go light. Converted the whole
"scorecard family":

- `MatchHistoryCard` (in `MatchHistoryClient.tsx`) and the `SquadPanel`/
  `RoleBadge`/`RoleToggle`/`TournamentReassign` sub-components it renders
  inside its collapsible SQUAD panel
- `ScorecardTables.tsx` — the actual batting/bowling/fielding/
  partnerships tables
- `ScorecardVerifyPanel.tsx` — the shared verify/flag UI (§14/§15),
  used by both this card and the standalone page's `MatchVerifyBlock.tsx`
- `PerformerShareButton.tsx` — the wrangler-only share panel (§15)
- `ScorecardUploadButton.tsx` — the upload/status pill (§9)
- the standalone `/matches/history/[bookingId]/page.tsx` — a Server
  Component, so it can't call `useTheme()` the way the rest of this
  family does; converted via the same CSS-variable mechanism its own page
  shell already used for `/matches/history`

**New `--scorecard-*` CSS variable set** (`src/app/globals.css`, both
`[data-theme="light"]` and `[data-theme="dark"]` blocks), rather than the
local `LIGHT`/`DARK` JS-object-plus-`useTheme()` pattern `FixturesCard.tsx`
uses for an otherwise near-identical dark-gradient card. CSS vars were the
better fit here specifically because the standalone page is a genuine
Server Component — it has no client-side theme knowledge at request time,
so a JS-object branch isn't an option for it the way it is for `FixturesCard`
(always rendered client-side) — and reusing one CSS variable set across
every file in the family (client and server alike) avoids maintaining the
same palette as two separate representations that could drift. Dark values
are this card's original, always-dark palette, copied byte-for-byte;
light is new, built from the same Warm Light "match card" palette
`FixturesCard.tsx`/`SelectedMatchCard.tsx` already use for an identical
layout (`--scorecard-card-bg`'s light gradient is byte-identical to
`FixturesCard`'s own `LIGHT.cardBg`).

Ten new tokens (`--scorecard-page-bg`, `--scorecard-card-bg`,
`--scorecard-card-border`, `--scorecard-accent-gradient`,
`--scorecard-heading-text`, `--scorecard-text-2`, `--scorecard-text-muted`,
`--scorecard-text-faint`, `--scorecard-divider`, `--scorecard-table-bg`,
`--scorecard-table-border`, `--scorecard-panel-bg`) plus four for the
reconciliation/warning banner (`--scorecard-warn-bg`/`-border`/`-text`/
`-text-2`) and one for the wrangler-only "Request top performer to verify"
link (`--scorecard-link-text`). Everywhere a role already had a good match
among the existing Fixtures-area tokens, those are reused directly rather
than duplicated: `--fx-accent` (date/time label, tournament-link underline,
SQUAD/SCORECARD section headers, top-bat/top-bowl name highlight),
`--fx-badge-bg`/`--fx-badge-border`/`--fx-badge-text` (Upload/Sync/Save-
role-changes buttons, the amber "Awaiting Admin Sync" pill, C/VC role
badges/toggles — the same gold-accent-button contrast fix Captains'
Corner's own light-theme pass already made, see `squad-selection.md`
§9.1), `--fx-success-bg`/`-border`/`-text` (the emerald "Stats Synced"/
"Fees Applied" pill, the "Mark Scorecard as Verified"/`VerifiedStatusLine`
green), and `--fx-danger-text` (every inline error message in this
family).

**Small, self-contained status chips are left as plain literals in both
themes**, same call every other themed surface in this app has made: the
format pill (`#1E3A5F`/`#93C5FD`), the ground/maps green link (`#34A853`),
`isTop`'s `text-gold`/the partnership bar's `bg-gold/40` fill (both already
established as reading fine on either background — see
`player-stats-batting-position.md` §8), and `ResultBadge`'s own win/loss/
tie colours (unchanged, already Tailwind-class-based and legible on
either background — see below).

**The standalone page's duplicate result-badge logic was deleted, not
themed.** `page.tsx` had its own local `resultBadgeStyle()`/inline JSX —
a second, independent implementation of the exact win/pill-vs-plain-text
convention `MatchHistoryClient.tsx` had already extracted into the shared
`<ResultBadge>` component specifically to prevent this kind of drift (see
§9's "Result rendering itself now comes from the shared `<ResultBadge>`"
note). Rather than adding a fourth colour-theming pass to a duplicate that
shouldn't have existed, the page now imports and renders `<ResultBadge>`
directly — one less place to theme, and the two surfaces can no longer
disagree on what a result badge looks like. `resultBadgeStyle()` and its
local literal colours (`#059669`/`#F87171`/`#FBBF24`/`#94A3B8`) were
removed entirely.

**`bg-ink-1`, the standalone page's original `<main>` background class,
was a silent no-op the whole time — a real, separate bug this pass also
closed.** `tailwind.config.ts`'s `ink` scale only ever defined `DEFAULT`/
`2`/`3`/`4`/`5` — there has never been an `ink-1` shade, so this class
compiled to nothing and the page had no explicit background at all,
relying entirely on whatever the browser's own default happened to be.
Replaced with `style={{ background: 'var(--scorecard-page-bg)' }}` (light
`#F8F4EE`, dark `#080808`, matching `--fx-shell-bg`'s values).

**`RoleToggle`'s inactive-state hover effect was dropped, not re-themed** —
its Tailwind hover class (`hover:text-zinc-400`) has no clean equivalent
once the base colours moved to inline-style CSS vars (inline `style`
doesn't support pseudo-classes); the button is still fully functional,
just without that one hover tint. Not reported as a problem, and not worth
a second mechanism (e.g. a scoped `<style>` block) for a single toggle
button's hover state.

**Fixed shortly after this shipped — every row divider in Batting/Bowling/
Fielding rendered as a solid, glaring line in dark theme, not the subtle
fade it used to be.** `ScorecardTables.tsx`'s three table-body row classes
carried forward the original `border-ink-5/50` shape verbatim, just
swapping in the new CSS-var token for the real Tailwind colour it replaced:
`border-b border-[var(--scorecard-table-border)]/50`. That swap is what
broke it — Tailwind can resolve `ink-5`'s `/50` opacity modifier at build
time because it's a real theme colour with known RGB channels; it has no
equivalent way to blend an opacity into an opaque `var(--x)` reference, so
the generated declaration either resolves incorrectly or gets dropped by
the browser as invalid, falling back to `currentColor` — a full-opacity
line in the row's own text colour, far more visible in dark mode (a light
gray) than light mode (a darker brown-gray), matching exactly what was
reported.

**Fixed** by adding a pre-blended `--scorecard-table-divider` token (a real
`rgba(...)` value, alpha already baked in) to both theme blocks in
`globals.css`, and referencing it with no `/NN` suffix at all
(`border-b border-[var(--scorecard-table-divider)]`) — sidesteps the
ambiguity entirely, and reproduces the pre-theming dark-mode value
byte-for-byte (`rgba(46, 46, 46, 0.5)`, the same numbers `ink-5/50`
resolves to). See `ui-theme.md`'s own "Fixed" note under Light/Dark/
System for the general rule this establishes: never pair a Tailwind
opacity modifier with a bare CSS-var arbitrary value — bake the alpha
into the variable itself instead.

**Briefly overcorrected, then reverted.** Reported as still visible right
after that fix deployed — almost certainly a deploy-propagation or
service-worker cache lag (the PWA can serve a stale page for a beat after
a merge), not a real failure of the fix. Rather than confirm that first,
the per-row border was removed outright as a "can't possibly still look
wrong" measure. That overcorrected: the border was never the problem
once correctly blended — it's the same always-present, deliberately faint
separator the scorecard has had since before any of this theming work,
and removing it left a visible gap where a subtle divider used to sit.
Reinstated with the exact same pre-blended token described above; nothing
about the divider is different from the original pre-theming design.

### File Map addition

| File | Role |
|---|---|
| `src/app/globals.css` | New `--scorecard-*` token set (§16.2) — light + dark, reused alongside `--fx-accent`/`--fx-badge-*`/`--fx-success-*`/`--fx-danger-text` |

---

## 17. Toss line, batting-order score line, match-margin line, and match-specific role tags (added September 2026)

Three small, related additions to the result strip shown above a synced
scorecard (`MatchHistoryCard` on `/matches/history` and the standalone
`/matches/history/[bookingId]` page), plus one addition to `ScorecardTables`
itself — all sourced from data this feature already fetches, no new upload
or sync step.

### 17.1 Shared logic — `src/lib/matchResultDisplay.ts`

A small, pure, client-safe module (no server imports) with the toss-line,
score-ordering, and margin-line derivations, used by both the list card and
the standalone page so the two surfaces can't drift on wording:

- **`buildTossLine(tossWon, tossDecision)`** — "Spartans CC won the toss
  and elected to bat/field" when we won it, or "Spartans CC lost the toss
  and was put in to bat/field" when we didn't (the opposite of what the
  actual toss winner — the opponent — chose, since a toss decision is
  always framed as the winner's own action). `null` without toss data.
- **`buildOrderedScoreLine(battedFirst, ...)`** — the two innings shown
  **in batting order** (whoever batted first, then whoever chased), rather
  than always leading with our own score. Falls back to the pre-existing
  own-first order when `battedFirst` can't be derived (no toss synced yet).
- **`computeMatchMargin(result, battedFirst, ...)`** — the numeric margin
  (`{ kind: 'runs' | 'wickets', value }`), mirroring
  `src/lib/teamStatsCore.ts`'s existing `winMargin()` for a win (defending
  a total is a runs margin, chasing successfully is a wickets margin) and
  extending the identical logic symmetrically for a loss (the opponent
  chasing us down is a wickets margin *for them*; us falling short of a
  chase is a runs margin). `null` for a no-result or when the underlying
  scores/toss data aren't available.
- **`buildResultLine(rawResult, margin)`** — returns `{ kind, word,
  marginText }`: `word` is just the result word (`"WON"`/`"LOST"`/`"MATCH
  TIED"`/a raw uppercased fallback), `marginText` is the margin phrase
  alone (`"by 30 runs"`/`"by 6 wickets"`, or `null` when no margin can be
  computed yet, or the result has none — a tie or an unrecognised result).
  Deliberately two separate fields, not one combined string — see §17.6
  for why `MatchResultBadge.tsx` styles them differently: only `word` gets
  the pill/coloured-text badge, `marginText` renders as plain muted text.
- **`deriveBattedFirst`** / **`normaliseMatchResultKind`** — the same
  toss-derivation and result-string-normalisation `src/lib/playerStats.ts`'s
  `deriveBattedFirst()` and `src/lib/teamStatsCore.ts`'s `normaliseResult()`
  already use, kept as small local copies (per this file's own established
  convention — see `src/lib/teamStats.ts`'s inline toss derivation) rather
  than importing either of those larger, differently-scoped modules.

Unit-tested end to end (`matchResultDisplay.test.ts`) — every toss/win/loss/
tie combination, plus the "no toss data" and "no result" fallbacks.

### 17.2 Where toss is fetched from

Neither `match_stats_cache` (Hub DB) nor the list/detail routes previously
fetched toss at all — `features/team-stats.md` §2 already documents that
toss is deliberately **not** copied into `match_stats_cache`, and is read
live from the analytics DB's own `match_stats.toss_won`/`toss_decision`
columns instead, same as Team Record and the Defending/Chasing filters
already do.

- **`GET /api/matches/history`** (the list route) now also selects
  `bookings.match_id` and, once the page's bookings are resolved, does one
  batched `analytics.from('match_stats').select('match_id, toss_won,
  toss_decision').in('match_id', matchIds)` call (via
  `createAnalyticsClient()`) — a single unchunked `.in()`, since a page is
  at most `limit + TODAY_SLOT_BUFFER` (≤54) bookings, well under any
  chunking concern elsewhere in this codebase. `summarizeStats()` now takes
  the resolved toss row as a second argument and includes
  `toss_won`/`toss_decision` in each card's `stats` payload. Missing
  entirely (no analytics client configured, or no toss synced for that
  match) just omits the toss line for that card, same as any other
  not-yet-synced field.
- **`/matches/history/[bookingId]/page.tsx`** (the standalone page) fetches
  the same two columns for its one `match_id`, in the same `Promise.all` as
  its other reads (squad, match_stats_cache, scorecard_uploads).

### 17.3 Rendering

Both surfaces show, top to bottom: the toss line (small, muted) → the
ordered score line (plain text, no badge) → the result+margin badge
(§17.6) → the existing top-bat/top-bowl summary. Any of these is simply
omitted when its inputs aren't available (no toss synced yet, or a
no-result match) — nothing renders an empty placeholder.

### 17.4 Match-specific role tags in `ScorecardTables`

`ScorecardTables.tsx`'s `SquadRef` gained three optional fields —
`is_captain`/`is_vc`/`is_wk` (the per-match `squad` designation, not
`players.is_captain` — see `features/squad-selection.md` §3). A new
`RoleTag` component renders `(C)`/`(VC)`/`(WK)`, or every role a player
holds for this one match combined into a single tag (e.g. `(C, WK)` for a
player who is both match captain and wicket-keeper), next to their name in
the Batting, Bowling, and Fielding tables and the "Did not bat" line.
Resolved via `findSquadMember()` — the same player_id-then-name resolution
order `findPlayerId()`/`findCricHeroesUrl()` already use — so a squad-less
match or an unreconciled scorecard row simply shows no tag, same as it
already shows no CricHeroes link.

**Deliberately left off the Partnerships bar chart.** That bar already
shortens both names to first-name-only and drops the wicket's own "(out)"
marker purely for space (see that section's own comment) — a two-name bar
already at its limit is the wrong place to add a third piece of text.

**Callers already fetching the roles get this for free.** The standalone
page's own squad select was widened from `is_captain, is_vc` to also
include `is_wk` (it already had the first two, for the verify/flag
`canAct` check) — the list card's `MatchHistoryClient.tsx` and the admin
Post-Match panel's scorecard preview (`/admin/bookings/[id]`) already
fetched all three via their own existing squad queries, so both picked up
role tags with no changes beyond `ScorecardTables` itself.

### 17.5 Security (vibe-security)

Purely additive, read-only display logic — no new write path, no new
client-reachable input. The toss fetch reuses the existing
`ANALYTICS_SUPABASE_KEY` service-role analytics client already used
throughout this feature (never exposed to the browser); the role tags read
data already returned by each page's existing, already-authorized squad
query. No new access surface introduced anywhere in this section.

### 17.6 Merged result+margin line — `MatchResultBadge.tsx` (fixed September 2026, then corrected)

**The redundancy this closes.** The first cut of §17.3 kept the
pre-existing `<ResultBadge>` (a solid "WON" pill, or plain "LOST" text)
next to the score line, and added the new margin line ("Won by 30 runs")
as a second, separate line below it — so a win showed both a "WON" pill
*and* a "Won by 30 runs" line right underneath it, saying the same thing
twice. Reported directly: the pill is now redundant once the margin line
exists, so remove it and have the margin line itself carry the result.

**First fix, then a correction.** The first pass folded the *entire*
line into the pill/coloured-text treatment — `"WON BY 30 RUNS"` rendered
as one solid emerald pill, `"LOST BY 6 WICKETS"` as one red text string.
Reported back the same day: only the result *word* ("WON"/"LOST") was
meant to carry the badge styling — the margin detail ("by 30 runs") should
render in the original plain, muted margin-line font, not swept into the
badge with it. `buildResultLine(rawResult, margin)` (§17.1) now returns
`{ kind, word, marginText }` as two separate fields instead of one
combined `label` string — `word` is the bare result ("WON"/"LOST"/"MATCH
TIED"/a raw uppercased fallback), `marginText` is the margin phrase alone
("by 30 runs"/"by 6 wickets", or `null` with no margin or none applicable).
`MatchResultBadge.tsx` renders them as two adjacent inline elements: a
small `ResultWord` sub-component wraps just `word` in the pill/coloured-text
treatment (solid emerald pill for a win, plain red/amber/grey text
otherwise — identical colour rules to `src/components/shared/ResultBadge.tsx`,
a sibling component rather than an edit to it, since `ResultBadge`'s other
callers — Tournament Planner, the organiser share page — have no margin to
show and stay on the original), and `marginText` renders right next to it
in the exact original margin-line style (`fontSize: '10px', fontWeight:
600, color: 'var(--scorecard-text-muted)'`) — restored byte-for-byte from
what the pre-merge margin line used, just repositioned onto the same line
as the word instead of a separate line below it. The old `<ResultBadge>`
next to the score line is still gone — the score line itself stays plain
text with no badge beside it, and `MatchResultBadge` renders in the one
spot where the old separate margin line used to sit.

### File Map additions

| File | Role |
|---|---|
| `src/lib/matchResultDisplay.ts` | `buildTossLine()`, `buildOrderedScoreLine()`, `computeMatchMargin()`, `buildResultLine()` (§17.6) — returns `{ kind, word, marginText }`, `deriveBattedFirst()`, `normaliseMatchResultKind()` — pure, client-safe (§17.1) |
| `src/lib/matchResultDisplay.test.ts` | Unit coverage for every toss/win/loss/tie combination, including `buildResultLine()`'s `word`/`marginText` split |
| `src/app/api/matches/history/route.ts` | Selects `bookings.match_id`; batched analytics toss fetch; `summarizeStats()` now includes `toss_won`/`toss_decision` (§17.2) |
| `src/components/matches/MatchHistoryClient.tsx` | `StatsSummary.toss_won`/`toss_decision`; result strip renders the toss line, plain score line, and `<MatchResultBadge>` (§17.3/§17.6) |
| `src/app/matches/history/[bookingId]/page.tsx` | Analytics toss fetch for the single `match_id`; squad select widened to include `is_wk`; result strip renders the toss line, plain score line, and `<MatchResultBadge>` (§17.2/§17.3/§17.6) |
| `src/components/matches/MatchResultBadge.tsx` | Renders the result word as a pill (win) or plain coloured text (otherwise), with the margin phrase alongside it in the original plain, muted margin-line style — never inside the pill (§17.6) |
| `src/components/matches/ScorecardTables.tsx` | `SquadRef.is_captain`/`is_vc`/`is_wk`, `findSquadMember()`, `roleLabel()`, `RoleTag` — rendered next to a name in Batting/Bowling/Fielding/Did-not-bat, deliberately omitted from the Partnerships bar (§17.4) |

## 17.7 Batting table layout — left-aligned names, right-aligned numbers, contribution bar (added September 2026)

`ScorecardTables.tsx`'s Batting table was reworked to match a reference
layout the club coordinator shared, **without changing the theme** (all
colours still come from the `--scorecard-*`/`--fx-*` tokens):

- Player column is left-aligned (header included); R / B / 4s / 6s / SR are
  right-aligned, with column widths 38/10/10/10/10/22%.
- A thin bar under each name shows that batter's share of the team score
  (`runs / teamTotal`, falling back to the sum of batters' runs when
  `teamTotal` isn't synced). Track uses `--scorecard-divider`, fill uses
  `--fx-accent`; the share % is in the bar's `title` tooltip. Purely
  derived from data already passed in — no new fetch.
- SR is always shown with two decimals (`formatStrikeRate()`, `tabular-nums`) so the right-aligned column lines up.
- The Bowling table follows the same layout: left-aligned bowler names,
  right-aligned O / Dots / R / W / Eco, Eco always two decimals, and a bar
  under each name showing that bowler's share of all wickets taken by
  Spartans bowlers (sum of `wickets` across the bowling rows; run-outs
  aren't bowler wickets so they're excluded).
- The Fielding table uses the same alignment (left-aligned names, right-aligned
  Ct / St / RO / Total) but deliberately has no contribution bar.
- Partnerships keep their original bar chart (bar length, runs + balls
  in the original font/format, first-name links, `*` and "ret.") — the only
  changes are that the wicket number now sits in a ring on a vertical
  timeline rail, and player names inside the bar are left-aligned.

## 17.8 Match hero summary — batting-order sides, result pill, toss / top scorer / best bowler (added September 2026)

The result strip on `MatchHistoryCard` and the standalone
`/matches/history/[bookingId]` page is now `MatchHeroSummary.tsx` (replacing
the stacked toss line + score line + `MatchResultBadge` + top-bat/bowl line;
`MatchResultBadge.tsx` was deleted):

- Top row: the team that **batted first on the left**, the team that batted
  second on the right (Spartans on the left when toss data is missing), each
  with name, score (`223/3`) and overs. Between them a **WON / LOST / TIED
  pill** (emerald / red / amber) with the margin ("by 47 runs") under it.
- Bottom row (divider above): 🪙 toss line, 🏏 top scorer (`69 (43)`), and the
  ball icon (`BallIcon`, matches the booking's ball type) for the best bowler
  (`1/29 (4 ov)`), labelled "Top Scorer" / "Best Bowler".
- Polish (same week): the "vs opponent" line under the tournament name is
  hidden once stats exist (the hero names both teams; it still shows for
  matches with no synced stats). The bottom row is three equal columns —
  toss left, top scorer centred, best bowler right — separated by vertical
  rules in the batting-scorecard row-divider colour
  (`--scorecard-table-divider`, also used for the rule above the row).
  Top scorer / best bowler names use the squad-selection matrix
  convention ("Kushal V." — first name + last initial). The team / margin /
  team row is capped at 380px and centred so it doesn't spread out on
  desktop.
- All data was already fetched; `buildTossLine()`/`buildResultLine()` are
  reused. `buildOrderedScoreLine()` is no longer used by the UI.

- Batters who remained not out (`not_out = 'Y'`) carry a `*` right after their name in the Batting table.

- The toss cell's icon is `RupeeCoin` (inline SVG of an Indian ₹1 coin: steel disc, dotted rim, a single ₹) instead of the 🪙 emoji.

## 18. Re-pulling older scorecards — no fee, milestone or performer prompts (added September 2026)

**Why.** New stats are being added to the CricHeroes extraction, so older
scorecards get re-pulled (re-fetched, re-parsed, re-synced) repeatedly. Each
sync runs the tail of `syncMatchStatsForBooking()`, which used to fire the
fee reminder push/modal, season-milestone detection and single-match
performer recognition. For history that is noise.

**Policy.**
- A re-pull of any game with `game_date` **before 1 Oct 2026** never needs
  match fees applied, and never triggers a fee reminder, milestone or
  "Performer of the Match" recognition.
- A game that has already had match fees applied (`fees_applied`) never needs
  them applied again. This was already true: `resolvePendingFee()` only
  considers `status = 'synced'`, and a re-sync never regresses `fees_applied`
  (see §15's 28 Jul 2026 incident note).

**Implementation.** `src/lib/repullCutoff.ts` exports
`RECOGNITION_AND_FEE_PROMPTS_START` (`'2026-10-01'`) and
`isBeforePromptCutoff(gameDate)`.
- `syncMatchStatsForBooking()` skips `detectAndLogMilestones()`,
  `detectAndLogMatchPerformances()` and `notifyFeeReminderIfPending()` for a
  pre-cutoff game. Stats sync into `match_stats_cache` as normal, and the
  quarterly membership fee is unaffected (it has its own Q3 2026 floor,
  `wallet-ledger.md` §12.3).
- `resolvePendingFee()` (`src/lib/feeReminders.ts`) drops pre-cutoff bookings,
  so they also vanish from the admin fee-reminder modal and `/admin/wallet`'s
  pending-fees list.

**Consequences.** A pre-Oct-2026 match never gets an achievement row written
on re-pull, so nothing can surface later. An admin can still apply a fee to
one by hand from `/admin/bookings/[id]`; it just isn't nagged. To move the
cutoff, change the one constant. The wrangler's "Request top performer to
verify" share button (§15) is a manual action and is unchanged.

## 18.1 Past Matches includes a game as soon as its scorecard syncs (October 2026)

`GET /api/matches/history` now treats a game as past when it has ended **or** its scorecard has synced (`isCompletedMatch()`, `src/lib/matchCompletion.ts`), mirroring `/fixtures`, so an early-finishing game is never missing from both lists. See `admin-matches-view.md` §2.1.

## 19. Share button on Past Matches cards (added October 2026)

Each `MatchHistoryCard` on `/matches/history` has a share icon beside the
format pill (`MatchShareButton`, `MatchHistoryClient.tsx`). It shares
`<origin>/matches/history/<bookingId>`, the standalone match page any signed-in
member can open (§9, §15): the native share sheet where available, else it
copies the link and shows "Link copied" for two seconds. The upcoming-fixture
cards already had an equivalent (`FixtureShareButton`, pointing at
`/fixtures/<id>`); past matches had none. Viewers who aren't signed in are sent
to login by that page, same as any direct link.

---

## 18. Booking Backfill — creating a missing booking from CricHeroes (added October 2026)

### Overview

A different gap from everything in §8: Scorecard Backfill assumes a Hub
`bookings` row already exists and only needs its scorecard parsed/synced.
**Booking Backfill** (`/admin/booking-backfill`) is for a match that was
genuinely played on CricHeroes but never got a Hub booking at all — it
predates the Hub portal going live for that tournament, or was simply
missed. Admin enters a bare CricHeroes `match_id`, previews what would be
created, then confirms — which inserts the `bookings` row itself and
immediately chains into the identical parse+sync pipeline
(`backfillOneBooking()`, §8) that the daily cron and Scorecard Backfill
already use.

R1–R6 (`src/lib/validation.ts`) are deliberately never run here — those
rules protect future ground-scheduling conflicts, which are meaningless
for a match that already happened. The only scheduling-shaped guard that
still applies is `game_date < today`, so this path can never be used to
sneak a future booking in under the guise of a backfill. Fees are never
touched here either, same rule as Scorecard Backfill.

Admin-only — not wrangler. Unlike sync-match-stats/upload, this route
creates real booking rows and bypasses R1–R6, so it's gated no wider than
the admin-only page that serves it.

### Shares the CricHeroes throttle budget with §8 — and spends it 3x per match

`src/lib/bookingBackfill.ts`'s `callMicroservice()` posts to the exact same
`/fetch-and-parse-scorecard` endpoint on the exact same Render microservice
that the daily `backfill-scorecards` cron and the Scorecard Backfill admin
page use (`api.py`'s `requests.get(pdf.cricheroes.in/...)`). CricHeroes has
no way to tell these callers apart — a 429 ("Rate limited by CricHeroes")
from one tool is drawing on the identical budget as the other two.

Before the fix below, a single Preview-then-Create cycle for **one** match
fired **three** separate CricHeroes fetches, with no pacing between them at
all (unlike Scorecard Backfill's page, which paces its own loop 4s apart —
see §8):

1. The explicit "Preview" click → `previewBackfillMatch()` → 1 fetch (`dry_run: true`).
2. The "Create" click → `createBackfillBooking()` called `previewBackfillMatch()`
   a second time internally, to re-derive `game_date`/`opponent_name`/
   `ground` server-side rather than trust whatever the admin's browser last
   displayed → a 2nd fetch, almost always for byte-identical data.
3. `createBackfillBooking()` then chains into `backfillOneBooking()` (§8) →
   a 3rd fetch, this time `dry_run: false` — the real, unavoidable write.

### Fix — cache the preview, don't skip the re-derivation

`previewBackfillMatch()` now checks a short-TTL Upstash Redis cache (keyed
`spartans:booking-backfill-preview:<match_id>`, `PREVIEW_CACHE_TTL_SECONDS
= 600`) before calling the microservice, and populates it after a real
fetch. This closes the 2nd fetch above **without weakening the "re-derive
from CricHeroes, never from the client" guarantee that comment describes**
— the cached value is still the server's own prior CricHeroes response,
never anything the browser supplied. `createBackfillBooking()`'s own call
needed no change at all; it already calls `previewBackfillMatch()`, which
now transparently returns the cached result from the Preview click a
moment earlier instead of re-fetching.

10 minutes was chosen as long enough to cover normal Preview → review →
pick tournament/format → Create human pacing, short enough that an admin
who walks away and comes back much later still forces a fresh fetch before
the write — i.e. a genuinely stale preview is never silently trusted,
exactly as before this change.

Net effect of this Hub-side fix alone: one backfill cycle for one match
costs 2 CricHeroes fetches instead of 3 — the explicit Preview fetch, plus
the final, unavoidable `dry_run: false` write fetch inside
`backfillOneBooking()`. That third fetch can't be removed from the Hub
side alone — it's the actual parse-and-persist call, not a redundant read.

`src/lib/rateLimit.ts`'s existing Upstash `Redis` client is now `export`ed
and reused for this — no new dependency, no new connection; it's a
stateless REST client, so sharing the one instance across unrelated
caching needs costs nothing.

Both cache operations (`redis.get`/`redis.set`) fail open: a cache-layer
error of any kind just means this call pays for a fresh CricHeroes fetch,
exactly as it always did before this change — a cache outage can never
block a backfill, only make it slightly more expensive against the
CricHeroes budget.

### Second fix — the real reduction lives in `spartans-python`, not Hub (added October 2026)

The Hub-side cache above only ever closes the *middle* fetch (the Hub's own
redundant internal re-derivation call) — it can't touch the 3rd fetch,
since that one is the genuine write and Hub has no way to persist a
scorecard without asking the microservice to. The fetch that actually
matters for the CricHeroes budget is the one inside `spartans-python`
itself, so that's where the real fix landed: `api.py` gained
`_fetch_cricheroes_pdf(match_id)`, which wraps the existing
`requests.get(pdf.cricheroes.in/...)` call in a short-lived (10 min),
plain in-process `dict` cache keyed by `match_id`. `/fetch-and-parse-scorecard`
now calls this helper instead of fetching inline, for both `dry_run: true`
and `dry_run: false` requests alike.

**This makes the two fixes compose, not compete.** With both in place, one
full Booking Backfill cycle (Preview → Create) now costs exactly **1**
real CricHeroes fetch, not 2 or 3:

1. Preview click → Hub's own Redis cache is empty → calls the microservice
   → `_fetch_cricheroes_pdf()` cache is also empty → real CricHeroes fetch,
   cached on both sides.
2. Create click → `createBackfillBooking()`'s internal re-derivation hits
   Hub's own Redis cache (§ above) → **never even calls the microservice**
   for this step.
3. `backfillOneBooking()`'s own `dry_run: false` call → does reach the
   microservice (this step was never skippable from Hub) → but
   `_fetch_cricheroes_pdf()`'s cache is still warm from step 1 → reuses the
   already-fetched PDF bytes → **zero additional CricHeroes fetches**.

Even without Hub's own Redis cache, the Python-side cache alone would still
get to 1 fetch total — step 2's call to the microservice would itself be a
cache hit there. The two layers are complementary: Hub's cache additionally
saves a network hop to Render (useful given this microservice's documented
cold-start latency, §3.1), while the Python-side cache is what actually
protects the CricHeroes-facing budget regardless of which caller, or how
many, ask for the same `match_id` in a short window — including any future
caller neither side has to know about in advance.

Only a genuine, verified `%PDF`-magic-byte response is ever cached on the
Python side — a 404/429/non-PDF response is never remembered, so a failure
is always retried fresh on the very next call rather than being stuck
replaying a cached failure. Deliberately a plain in-process `dict`, not
Redis or a file cache: the microservice runs as a single Render dyno for a
low-traffic pipeline, so the cache only ever needs to survive a few minutes
within one running process — if the dyno restarts between two calls (a
cold start, a redeploy), the cache is simply empty and the next call pays
for a fresh fetch, same safe fallback as before this existed.

Covered by `spartans-python/tests/test_pdf_cache.py` (cache hit within
TTL, independent cache per `match_id`, expiry forces a refetch, and —
critically — a 404/429/non-PDF response is never cached and the next call
retries fresh).

### Third fix — a no-CricHeroes-fetch-at-all manual fallback (added October 2026)

The two fixes above reduce a Booking Backfill cycle's *own* CricHeroes
footprint, but they can't do anything about CricHeroes already rate-
limiting the service from earlier, unrelated traffic (the cron, other
admin activity) — at that point even the single remaining fetch 429s, and
retrying sooner just spends more of the same budget. The only real answer
to that is to not fetch at all for a while, which the two caches can't
offer on their own.

`/admin/booking-backfill` now offers a manual fallback the moment Preview
fails for any reason (429 included, but also a timeout, a 502, or any
other "CricHeroes isn't answering right now" shape): **"Create booking
manually instead (no CricHeroes fetch)"**. This switches the form to admin-
supplied fields instead of a CricHeroes-derived preview — a CricHeroes
match URL (optional, parsed client-side with zero network calls via
`extractMatchIdFromUrl()`/`opponentFromMatchSlug()`, same "-vs-" slug
parsing `/admin/bookings/new` already uses to prefill Opponent from a
pasted URL), Match ID, Match date (since there's no CricHeroes response to
read `game_date` from any more), Opponent, Tournament, Format, and Slot
label.

Submitting this form hits the same `POST /api/admin/booking-backfill`
route with `manual: true` alongside `dry_run: false`, routed to a new
`createManualBackfillBooking()` in `src/lib/bookingBackfill.ts`. It keeps
every guard that doesn't need CricHeroes — the duplicate-`match_id` check,
the tournament-exists check, the past-date-only rule (checked against the
admin's own typed date, since there's no CricHeroes "date" field to check
it against instead) — but **inserts the `bookings` row directly and never
calls `backfillOneBooking()`**. No CricHeroes request happens anywhere in
this path.

**"Queued" means nothing more than "exists, unsynced"** — there's no new
queue table or scheduling mechanism. A booking created this way is, from
that point on, indistinguishable from any other confirmed booking with a
real `match_id` and no synced scorecard: exactly the shape
`backfill-scorecards`' own eligibility query already looks for (§8 —
confirmed, non-practice, has `match_id`, not yet `synced`/`fees_applied`).
Its very next scheduled run (13:00/19:00 IST) will pick it up and attempt
the real parse+sync itself, by which point CricHeroes' own rate-limit
window has had a chance to clear. An admin impatient to see it sync sooner
can also just open `/admin/scorecard-backfill`, which lists this exact
class of booking and lets them pace retries themselves.

**Why this doesn't need a `.strict()`-adjacent trust relaxation beyond
`game_date`/`opponent_name`.** Every other field this route already
trusted the admin for (`tournament_id`, `format`, `slot_time`) is
unchanged. The two new admin-supplied fields are the two that the auto
path previously re-derived from CricHeroes specifically to avoid trusting
the browser's last-displayed preview — but there's no CricHeroes response
left to re-derive them from in this path, so admin input is the only
remaining source. `opponent_name` is free text at the same trust level as
`venue`/`notes` already are elsewhere on a booking (never used to derive
an identity match or a security decision); `game_date` is still validated
format- and past-only server-side exactly like the auto path's CricHeroes-
derived value was.

**Schema disambiguation note:** `bookingBackfillRequestSchema` moved from
a `z.discriminatedUnion('dry_run', [...])` of two variants to a
`z.union([...])` of three (`bookingBackfillPreviewSchema`,
`bookingBackfillManualSchema`, `bookingBackfillConfirmSchema`), each now
`.strict()`. `.strict()` here isn't cosmetic — without it, a manual-mode
payload (which carries every field the confirm schema requires, plus a few
it's never heard of) would validate against the confirm schema too, and
whichever schema a plain `z.union` tries first would silently win,
dropping `game_date`/`opponent_name`/`manual` and routing a manual request
through the CricHeroes-dependent auto path instead.

### Fourth fix — ground, captain and CricHeroes URL are now saved (added October 2026)

Both create paths (auto and manual) only ever inserted date, slot, format,
tournament, opponent, venue text and `match_id`, so every backfilled booking
had to be reopened in the matches admin to add its ground, captain and
CricHeroes URL. `/admin/booking-backfill` now has Ground and Captain pickers
(both modes) and a CricHeroes URL field (the existing one in manual mode, a
new one in the preview step), all optional. Ground and captain default from the
chosen tournament; the captain picker is `BookingCaptainSelect`, so as for any
past match it offers inactive captains and any player (`captain_player_id`,
`features/tournament-planner.md` §7.1). `resolveExtras()` in
`src/lib/bookingBackfill.ts` validates the ground, resolves the captain via
`resolveBookingCaptain()` and passes `ground_id`, `captain_id` and
`cricheroes_url` into the insert; the CricHeroes URL is checked with
`isCricheroesUrl()` in the Zod schema (`backfillExtras` in `schemas.ts`).

### Security (vibe-security)

| Check | Status |
|---|---|
| Route stays admin-only (`isAdmin`), rate-limited (`adminWrite`) — unchanged by any of the three fixes | ✅ |
| Hub-side preview cache never introduces client trust — the cached value is always a prior *server-side* CricHeroes response, never anything read from the request body | ✅ |
| Hub-side cache key is derived from `match_id` only, read back as a typed `BackfillPreview` — no arbitrary key/value ever reachable from client input | ✅ |
| Either cache layer's read/write failure fails open to a fresh fetch, never to a stale or wrong result | ✅ |
| The real write (`dry_run: false` → `backfillOneBooking()`) still always resolves to a genuine CricHeroes-sourced PDF — the Python-side cache only ever serves bytes it itself verified (`%PDF` magic bytes, a 200 status) on a prior fetch, never anything client-supplied | ✅ |
| Python-side cache never remembers a failure (404/429/non-PDF) — only ever caches a verified successful fetch | ✅ |
| Manual-mode booking creation keeps the duplicate-`match_id`, tournament-exists, and past-date-only guards — only `game_date`/`opponent_name` are admin-supplied instead of CricHeroes-derived, and both are validated/trust-scoped the same way every other free-text or date booking field already is | ✅ |
| `bookingBackfillRequestSchema`'s three variants are all `.strict()` so a manual-mode payload can never be silently parsed as an auto-mode confirm (or vice versa) | ✅ |
| Manual mode never calls the microservice — verified by reading `createManualBackfillBooking()`, not just by the absence of a `backfillOneBooking()` call in the diff | ✅ |

### File Map

| File | Role |
|---|---|
| `src/lib/bookingBackfill.ts` | `previewBackfillMatch()` (cache-backed), `createBackfillBooking()`, `callMicroservice()`, `createManualBackfillBooking()` (no-CricHeroes-fetch fallback) |
| `src/app/api/admin/booking-backfill/route.ts` | POST — `dry_run: true` preview / `dry_run: false` create (auto or `manual: true`), admin-only |
| `src/app/admin/booking-backfill/page.tsx` | Admin UI — match_id entry, Preview, tournament/format/slot pickers, Create; manual-fallback form shown on any preview failure |
| `src/lib/schemas.ts` | `bookingBackfillRequestSchema` — `z.union` of three `.strict()` variants (preview / confirm / manual) |
| `src/lib/cricheroesMatchUrl.ts` | `extractMatchIdFromUrl()` — pure URL-path parsing, used by the manual fallback form; `opponentFromMatchSlug()` (pre-existing, reused here too) |
| `src/lib/rateLimit.ts` | `redis` client, now exported for reuse by `bookingBackfill.ts`'s preview cache |
| `spartans-python/api.py` | `_fetch_cricheroes_pdf()` — the short-lived per-`match_id` PDF cache; `/fetch-and-parse-scorecard` now calls it instead of fetching inline |
| `spartans-python/tests/test_pdf_cache.py` | Cache-hit/miss/expiry/never-caches-a-failure coverage for `_fetch_cricheroes_pdf()` |

---

## 20. "Recently Synced" panel on `/admin/scorecard-backfill` (added October 2026)

### Why

An admin asked whether any match had actually been caught up for scorecard
sync "today" — answering that meant hand-querying `match_stats_cache.synced_at`
directly, since nothing in the app showed sync activity ordered by *when it
happened*. `/admin/scorecard-backfill`'s own list (§8's eligibility query) is
sorted newest-match-first by `game_date` — the right order for "what to
re-run next," but the wrong order for "what just happened," since a sync run
mostly works through old backlog, not recently-played matches (see the real
example surfaced the same day: the cron's last successful run synced a
January 2026 match and a February 2026 match, both months old).

### What was added

A small panel, **"🕒 Recently Synced"**, at the top of
`/admin/scorecard-backfill` — above the Match ID search box, and
deliberately **unaffected by it**: it's derived from the full, unfiltered
booking list, not from `matchIdFiltered`/`filtered`, since its whole point
is "what happened lately" regardless of whatever the admin is currently
searching the main list for.

- **Data** — `GET /api/admin/scorecard-backfill` now also batch-fetches
  `match_stats_cache.synced_at`/`match_result` for every past booking
  already being listed (`.in('booking_id', ids)`, chunked at 200 — same
  inline `chunk()` convention `teamStats.ts`/`captaincyStats.ts` already
  use — rather than an embedded `bookings` select, matching the existing
  join-avoidance pattern this exact table already uses in
  `/api/matches/history`). Both fields ride along on each row as
  `synced_at: string | null` / `match_result: string | null`; a booking
  that's never been synced simply has `synced_at: null` and is excluded
  from the panel.
- **UI** — `recentlySynced` (`page.tsx`) sorts the full list by `synced_at`
  descending and caps it at `RECENT_SYNCED_LIMIT = 10`, a glance-level "what
  just happened" list, not a full history browser; a trailing "+N synced
  earlier" line shows the rest exist without listing them. Each row shows
  the sync time (IST, date + time — this is genuinely when the sync
  happened, not the match's own `game_date`, so the full timestamp matters
  here unlike everywhere else on this page), the match's own date/format/
  opponent/match_id, a result tag (WON/LOST/TIED/NR — `ResultTag`, reusing
  `normaliseResult()` from `teamStatsCore.ts` rather than re-deriving match-
  result parsing a second time), a "Fees applied" chip when relevant, and
  the same scalloped `VerifiedBadge` the main list already uses when the
  scorecard has been verified.
- **Each row is a real link to its match card** — a plain Next.js
  `<Link href={`/matches/history/${booking_id}`}>` wrapping the whole row,
  navigating same-tab to the standalone shareable match page (the same
  destination every other "View Scorecard"/match-link in this app points
  at — `/admin/wallet`, `WalletStatementClient.tsx`, Team Record, the
  leaderboard's innings rows, Captaincy stats — see `architecture.md`'s
  File Map for the full list). First cut (same day) instead set
  `matchIdQuery` to jump the admin to that match's row in the main list
  below; changed per direct feedback to go straight to the actual match
  card instead, since that's genuinely where an admin wants to end up
  from a "what just synced" glance, not back into this page's own list.

### Security (vibe-security)

Purely additive, read-only — no new route, no new write path. The two new
fields are sourced from `match_stats_cache`, already readable by this
admin-only page's existing query; no new access surface, no new
client-reachable input.

### File Map

| File | Role |
|---|---|
| `src/app/api/admin/scorecard-backfill/route.ts` | Batches `match_stats_cache.synced_at`/`match_result` alongside the existing booking fetch |
| `src/app/admin/scorecard-backfill/page.tsx` | `recentlySynced`/`recentlySyncedTotal`, the "🕒 Recently Synced" panel, `ResultTag`, `formatSyncedAt()` |
| `src/lib/teamStatsCore.ts` | `normaliseResult()` — reused as-is for the result tag, not re-implemented |

---

## 21. Incident (9 Oct 2026) — re-pull rewound `fees_applied` to `synced`

**Symptom:** the admin Past list offered "Apply fee" for a match (26 Sep Glanz) whose fees were already applied. **Cause:** `backfillOneBooking()` upserted `scorecard_uploads.status = 'pending_parse'` then `'parsed'` unconditionally before syncing, so any re-pull (e.g. the 1 Oct reconciliation re-sync) rewound `fees_applied` to `synced`. The `matchStatsSync.ts` guard only stopped the final flip. Wallet debits were never duplicated, since `POST /api/fees/apply` checks `wallet_transactions`.

**Fix:** `backfillOneBooking()` now reads the existing status and omits `status` from the upsert when it is `fees_applied`, and the `parsed` update has `.neq('status', 'fees_applied')`. Data: 14 bookings (8 Aug – 27 Sep) with `fees_applied_at` set and live debits were restored to `fees_applied` by SQL.


## 22. Signed-in player's name highlighted in the scorecard (added October 2026)

`PlayerNameLink` takes `highlightSelf`; `ScorecardTables` passes it on every name (batting, bowling, fielding, did-not-bat, partnerships, FOW bowler). When the name's resolved Hub `player_id` equals the viewer's session `playerId` it renders purple and semibold (`purple-700` light / `purple-400` dark). Matching is by `player_id` (via the alias/override resolution), not by spelling, so a scorecard nickname like "Sagar" lights up for Gunasagar. Unreconciled rows have no id and are never highlighted. Other `PlayerNameLink` users are unchanged.

---

*Maintained by: Spartans CC BLR · Coordinator: Muthu*
*Security audit: vibe-security patterns applied per SKILL.md*
*Analytics pipeline: `spartans-python` repo (Render) · Hub: `spartans-book-a-slot` repo (Vercel)*

## 23. Two-digit year on the Past Matches card date (added November 2026)

The first line of each `MatchHistoryCard` on `/matches/history` (`formatDate()` in `MatchHistoryClient.tsx`) now appends the year as `'YY`, e.g. "Sat, 22 Mar '25", so matches from different seasons are distinguishable when the month filter is "All time". The standalone `/matches/history/[bookingId]` page already showed the full year and is unchanged.

## 24. Organiser payment recorded on fee apply (added November 2026)

`POST /api/fees/apply` now also records the full match fee as paid to the organiser (`organiser_payments`), and `PATCH` updates it to the corrected base fee. Best-effort via `recordOrganiserPayment()`; it never blocks or fails the fee action. It feeds "Match Fees Paid" on the club balance sheet from 2027. See `finance-balance-sheet.md` §3.

## 25. Incident (6 Dec 2026) — both scorecard pages attributed to the opponent (match 28670130)

**Symptom:** the 4 Dec 2026 match vs NAMMA (booking `819d7cac…`) showed Insights/Batting/Bowling/Commentary (built from ball-by-ball) but no Full Scorecard. `scorecard_uploads` was `synced`, yet `match_stats_cache.batting`/`bowling` were empty. Re-running Scorecard Backfill reproduced it.

**Cause (spartans-python):** `ScorecardExtractor` assigned each of the two scorecard pages to whichever team name appeared first in its top 50 lines, independently. The opponent's name is the short token "NAMMA", which also appears above the Spartans innings heading (the ground/tournament is "Namma Legends …"), so both pages went to NAMMA. In the analytics DB the match had a `match_stats` row and 390 ball-by-ball rows but zero `batting_stats`/`bowling_stats`/`fielding_stats`/`team_list`/`fall_of_wickets` rows, and `opponent_team_list` held both XIs (24 names). No other match since June 2026 shows this shape.

**Fix (spartans-python, branch `claude/blissful-volta-8nvesj`):** `_page_batting_teams()` decides both pages together and never gives both the same team; lines repeated on both pages and lines naming both teams are ignored, and a line starting with a team name beats one that only contains it. Used by team lists, player stats, FOW and extras. Tests in `tests/test_page_team_detection.py`.

**After deploying to Render:** delete the stale `opponent_team_list` rows for `28670130` (the upsert keys on player name, so the 12 Spartans names would otherwise stay), then run Scorecard Backfill for that booking. No Hub code change.
