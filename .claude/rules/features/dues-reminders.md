# Outstanding Dues Reminders

**Spartans Hub · Added: December 2026**

---

## 1. Overview

Players with a negative `players.wallet_balance` are reminded in two ways:

- **Weekly push**, automatic, Saturday late morning IST.
- **WhatsApp**, one tap per player by the admin, from **Outstanding Dues** on `/admin/wallet`. This covers players without push: when built, 30 players owed ₹35,816, only 7 had push on, and all 30 had a WhatsApp number.

Event-based wallet pushes (fee coming up, debited, topped up) are separate and unchanged; see `fee-reminders.md` §9 and `wallet-ledger.md`.

## 2. Who gets the push (`qualifiesForPush()`)

Active **and inactive** players owing ₹100 or more (`MIN_DUES_FOR_PUSH`). Skipped: expelled players, and anyone whose latest absence reason is Left the club. Wallet alerts are a locked-on notification group, so there is no preference check.

The body names the balance and opens `/wallet`. The UPI ID is deliberately not in the push: Chrome has flagged a Hub push as possible spam before (`availability-nudge.md` §4a), so payment details stay on the page. Saturday avoids the Sun–Wed availability reminders.

## 3. Schedule and once-a-week guard

`.github/workflows/cron-dues-reminder.yml` is the only trigger (no `vercel.json` entry, `limitations.md` H-3): 10:53 IST, plus 13:17 IST in case GitHub skips the first. Each push first inserts a `dues_reminders` row; the partial unique index on `(player_id, week_start)` (Monday, IST) rejects a second one that week. A failed push is logged as `failed` and is not retried until the next week. A manual run (`workflow_dispatch`) counts as that week's reminder.

## 4. Admin list

`DuesList.tsx`, fed by `GET /api/admin/dues`: everyone with a negative balance except expelled players, largest first, including those under ₹100 or marked Left the club (tagged), since the admin decides whom to message. Filters: All, Active, Inactive, Push off. Tapping a name opens their statement below. The WhatsApp button opens a pre-filled `wa.me` message and records it via `POST /api/admin/dues`; "WhatsApp 26 Dec" therefore means the message was opened, not confirmed as sent.

## 5. UPI ID — `CLUB_UPI_ID`

A server-only Vercel env var (needs a redeploy after changing). **Never commit the value**: the repo is public and the ID contains a phone number. It appears in the WhatsApp message and in `HowToPayCard` on `/wallet`, for every signed-in player at any balance (since January 2027; before that, only in dues). The card shows the dues amount in amber when the balance is negative, and "Top up your wallet" otherwise. If unset, both leave it out and the admin list says so. Nothing verifies payments: the admin still records the top-up.

## 6. Database

`dues_reminders`, migration `094_dues_reminders.sql`. RLS on, no policies (service role only). Applied to the live Hub project on 23 Dec 2026.

## 7. Security

| Check | Status |
|---|---|
| Cron needs the `CRON_SECRET` bearer token, and refuses if the secret is unset | ✅ |
| `/api/admin/dues` re-checks `isAdmin`; POST is rate-limited and Zod `.strict()`; balance and sender are server-derived | ✅ |
| `/wallet` uses the session's own balance; the UPI ID is only sent to signed-in players, or to the admin | ✅ |
| No balance or ledger row is ever changed here | ✅ |

## 8. File map

| File | Role |
|---|---|
| `src/lib/duesRemindersCore.ts` (+ `.test.ts`) | Rules, wording, WhatsApp link; client-safe |
| `src/lib/duesReminders.ts` | `getDuesList()`, `sendWeeklyDuesReminders()`, `clubUpiId()` |
| `src/app/api/cron/dues-reminder/route.ts`, `.github/workflows/cron-dues-reminder.yml` | Weekly run |
| `src/app/api/admin/dues/route.ts` | List and WhatsApp log |
| `src/components/admin/DuesList.tsx` | Admin list |
| `src/components/wallet/HowToPayCard.tsx` | UPI card on `/wallet` |

## 9. Not built

Automatic WhatsApp (needs the paid Business API), UPI deep links or payment verification, and escalating reminders.

---

*Maintained by: Spartans CC BLR*
