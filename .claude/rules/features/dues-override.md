# Self-update Despite Dues (`dues_override`) — ends every month

**Spartans Hub · This doc added: January 2027**

---

## 1. Overview

A player with a negative wallet balance can't mark their own availability. **Allow self-update** on `/admin/players` lifts that for one player. Since January 2027 it ends by itself at 00:00 IST on the 1st of the next month, because salaried players are expected to have cleared their dues by then. Before this it stayed on until an admin turned it off. The admin can switch it on again for the new month, including on the 1st. It applies to everyone alike: the Hub doesn't record who is salaried.

## 2. How it ends — worked out on read, no cron

`players.dues_override_at` (migration `096_dues_override_at.sql`) records when it was last switched on. `isDuesOverrideActive()` is true only when the flag is on **and** that date is in the current IST month. There is no scheduled job, so nothing can run late (`limitations.md` H-2) or undo a switch the admin turned back on that day.

- The stored `dues_override` stays `true` after the month ends. **Never read it directly**: use `isDuesOverrideActive()` or `isBlockedByDues()`.
- A `NULL` date counts as ended. That covers all overrides from before this change: 28 players had the flag on at the time, none of them in dues, so nobody lost access. The button only shows for a player in dues, so those leftovers were invisible to the admin but would have let the player through the next time they owed.
- Writers must use `duesOverrideColumns()`, which sets both columns. `dues_override_at` is not client-writable.
- `GET` and `PATCH /api/players` return the current state as `dues_override`, and the edit form leaves the field out, so saving other details never renews it.

**Deploy order:** apply the migration before deploying the code (applied to the live Hub project on 1 Jan 2027). `POST /api/player-availability` selects the new column and fails for everyone without it.

## 3. File map

| File | Role |
|---|---|
| `src/lib/duesOverride.ts` (+ `.test.ts`) | The rule and the columns to write |
| `src/app/api/player-availability/route.ts` | Enforces it |
| `src/app/fixtures/page.tsx`, `src/app/fixtures/[id]/page.tsx` | Dues banner |
| `src/app/api/players/route.ts`, `src/app/api/players/dues-override/route.ts` | Switch it |
| `src/app/admin/players/page.tsx` | The button: "Self-update ✓ till 31 Jan" |

---

*Maintained by: Spartans CC BLR*
