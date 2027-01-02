# Ball-by-ball Commentary Upload — Feature Summary

**Spartans Hub · Added: October 2026**

---

## 1. Overview

Wranglers attach **ball-by-ball data** to a match whose scorecard is already
imported. For each match they upload two printed CricHeroes *commentary*
PDFs, one per innings (Spartans batting, opponent batting). The Python
microservice parses them into one row per delivery (bowler, striker, runs,
extras, shot/direction, dismissal and fielder) in the analytics DB's
`ball_by_ball` table.

Nothing refetches a scorecard. The page lists every finished, confirmed
booking that has a `match_stats_cache` row (the table the match history reads, so the two
lists agree; the analytics DB therefore already has the `match_stats` row), newest first, with
no row cap. A date-chip slider (same `DateChipSlider` as the history) narrows the dropdown.
It previously required a `scorecard_uploads` row and read only the newest 80 bookings, which
hid older and backfilled matches. The microservice only *reads* the `match_stats` row and
writes the two new tables.

---

## 2. Where things live

| Piece | Location |
|---|---|
| Page (wrangler/admin guard) | `src/app/wrangler/commentary/page.tsx` |
| Client UI | `src/components/wrangler/CommentaryClient.tsx` |
| API route | `src/app/api/wrangler/commentary/route.ts` |
| Shared types/validation | `src/lib/commentary.ts` |
| Parser, checks, storage | `spartans-python`: `utils/commentary_parser.py`, `utils/commentary_store.py`, `POST /parse-commentary` in `api.py` |
| Tables | analytics DB: `ball_by_ball`, `commentary_uploads`, view `bowler_over_summary` (`scripts/010_create_ball_by_ball.sql` in `spartans-python`, RLS on, service role only) |

Nav: 📊 Commentary in **Wrangler ⚒** (see `navigation.md`).

The uploaded data is shown to every signed-in member on the match scorecard tabs: see `ball-by-ball-tabs.md`.

---

## 3. Flow

1. Wrangler picks a finished match (newest first).
2. Picks a PDF for each side. Each is **dry-run checked immediately**
   (`dry_run=true`, the route's default): nothing is saved.
3. The checks, run by the microservice: every over's runs and wickets
   against the page's own "END OF OVER" summary; six legal balls per over;
   the running score; the batting side, date and opponent against the match;
   and the total against the runs already stored in `match_stats`.
4. **Save** posts again with `dry_run=false`. If any check failed the
   microservice answers 422 and saves nothing, unless the wrangler ticked
   **Save anyway** (`save_anyway=true`); the failures are then stored in
   `commentary_uploads.warnings`.
5. Re-saving the same innings replaces its balls; the UI warns first.

---

## 4. Security

- `POST /api/wrangler/commentary`: `isWrangler || isAdmin`, re-validated per
  request; rate-limited (`adminWrite`).
- The CricHeroes match id is **re-derived from the booking server-side**; a
  `match_id` sent by the client is ignored.
- `MICROSERVICE_SECRET` is only sent server-to-server (`x-secret`).
- PDF validated by magic bytes and size; the microservice's 4xx messages (e.g.
  "match not imported yet") are shown, 5xx details are logged not returned.

---

## 5. Limits (Vercel Hobby)

- **4MB file cap** (Hobby rejects bodies over ~4.5MB): see
  `limitations.md` → "Vercel Hobby — 4.5MB request body". A phone print is
  ~0.7MB; desktop prints with background graphics can exceed it, and the UI
  says how to shrink the file.
- The outbound call has a 45s timeout under `maxDuration = 60` to survive a
  cold Render dyno (H-4/H-5).
- No new dependencies.

---

## 6. Deploy order

(If the microservice has not been redeployed with `/parse-commentary`, FastAPI
answers a bare `404 Not Found`. The route turns that into "The analytics service
does not support commentary uploads yet" (502) rather than echoing it, so a
missing deploy is not mistaken for a missing match. A genuine "match not in
match_stats" 404 carries its own message and is shown as is.)


Merge and deploy `spartans-python` first (it adds `/parse-commentary`), then
this change. The tables already exist in the analytics DB.

## 7. Known gaps

- Individual flagged balls can't be edited here (the standalone Streamlit
  tool in `spartans-python/wrangler/` can). Fix a bad print by reprinting, or
  use *Save anyway*.
- No-ball, bye and leg-bye wording hasn't been seen in a real PDF yet; the
  parser flags unrecognised outcomes instead of guessing.


## Theme

The page and `CommentaryClient` follow the Light/Dark/System toggle: Warm Light colours with `dark:` variants (same pairs as `/admin/scorecard-backfill`), instead of the dark-only ink classes the other wrangler pages still use. The date chips use `DateChipSlider`'s default `auto` theme.


## Commentary needed panel

The page shows which matches still lack commentary (from the analytics `match_coverage` view) with CricHeroes links and an Upload shortcut. See `cricket-intelligence-foundation.md` §6.


## Over-by-over preview and "Spartans" in opponent names (October 2026)

The "Over by over" preview on the upload form shows the bowler only for the **opponent batting** innings (our bowlers). For **Spartans batting** it shows the runs and wickets of each over by our batters together, plus the running score, since the opposition bowler per over isn't useful there.

The microservice's side check (`is_spartans()` in `spartans-python/utils/commentary_store.py`) used to match any team containing "spartans", so an opponent called "CG Spartans" was rejected as "Spartans batting". It now requires the name to start with "spartans" and not to closely match the booked opponent.


## Page background (October 2026)

The page background sits on a full-width wrapper (`bg-parchment dark:bg-ink`) around the `max-w-3xl` content column, so the margins either side of the column follow the theme instead of showing black. The same wrapper is used on `/wrangler/backfill-squad` and `/wrangler/grounds`. The earlier `dark:bg-ink-1` class was a no-op (no such token), which left the column light in dark mode.


## Clearer upstream errors (October 2026)

`POST /api/wrangler/commentary` used to turn every unexplained microservice reply into "The analytics service failed to process this PDF", which hid whether it was a rate limit, a bad secret or a parser crash. It now reads the reply as text first (an edge-level Cloudflare 429 in front of Render is not JSON), logs the status, `server` header and first 200 characters of the body, and answers: **429** → the wake-up prompt (see "Sleeping service" below); **401/403** → "rejected this request (HTTP n)… secret may be misconfigured; tell an admin" (502); anything else → the old message plus "(HTTP n)". Upstream 4xx replies that carry a text `detail` are still shown as before.


## Sleeping service: wake it from the browser (January 2027)

Render's free plan puts the microservice to sleep after 15 idle minutes, and its edge often refuses to wake it for another server. The reply is a 429 with `x-render-routing: hibernate-rate-limited`, or a Cloudflare "Just a moment" challenge page. It is not a limit on our request volume.

- **Evidence:** the `cron-backfill-scorecards` warm-up ping got 200 almost every time until 18 Dec 2026, then 429 on most runs. A probe from GitHub Actions on 2 Jan 2027 was refused six times over 3.5 minutes, so waiting or retrying server-side does not work.
- **What the page does:** a 429 or 503 with no JSON `detail` is returned as 503 `{ service_asleep: true, wake_url }`. The card shows **Wake service** (opens `/health` in a new tab, as an ordinary browser visit) and **Try again**, which repeats the check or save with the file already picked.
- **Not fixed here:** the unattended scorecard fetch, `/admin/scorecard-backfill` and the match-card PDF upload call the same service and can fail the same way. Only a plan without sleep fixes those.


## Fewer microservice calls: parse token (October 2026)

A commentary upload is a check (`dry_run=true`) then a save (`dry_run=false`) of the same PDF, which used to upload and parse the file twice per innings (4 requests per match). The dry run now returns `parse_token`; `spartans-python` keeps the parsed result in memory for 10 minutes (max 20), bound to match id, side and overs. `CommentaryClient` saves with the token and **no file**, and the route forwards it (`PARSE_TOKEN_RE`; only honoured when `dry_run=false`). If the token is unknown, expired or from a restart, the microservice answers 410 `parse_expired`, the route returns 410 with `parse_expired: true`, and the client resends the file once. Cross-checks still run again on save against the current `match_stats`. Deploy `spartans-python` first; until then no token comes back and the flow works as before.


## Deep link: `?booking=<id>` (October 2026)

`/wrangler/commentary?booking=<bookingId>` opens with that game pre-selected (`initialBookingId` on `CommentaryClient`). The id is checked server-side against the list of eligible matches; an unknown or ineligible id is ignored and the newest match is selected as before. Used by the "Upload →" link in Match Planning's Commentary-missing table (`match-planning.md` §14).


## Penalty runs (October 2026)

Penalty runs (e.g. 5 awarded to the batting side for a fielding offence) are in the scorecard total but are not a delivery, so the printed commentary never has them and the innings was flagged `mismatch` (match 22711244: commentary 228 vs scorecard 233). `commentary_uploads.penalty_runs` / `penalty_note` (analytics migration `018_commentary_penalty_runs.sql`, applied live) record them per innings, and the `ball_by_ball_validation` view now reconciles `bbb_runs + penalty_runs` with the scorecard (new last column `penalty_runs`), which makes `match_coverage` read `complete`. Set via `PATCH /api/wrangler/commentary/penalty` `{ booking_id, side, penalty_runs, note? }` (**admin only**, `adminWrite` rate limit, Zod `commentaryPenaltySchema`, only after that innings is uploaded). 22711244's opponent innings was set to 5 by SQL. Ball-derived charts (worm, partnerships) still total the delivery runs, so they sit 5 below the scorecard for that innings. Deliberately no control in the upload form: the gap must stay visible to the uploader and be reviewed by an admin, who sets it through this route (or SQL) once the reason, e.g. a penalty, is confirmed. The dry-run check in the upload form (spartans-python) still reports the gap, so a wrangler saves with *Save anyway* and tells an admin.
