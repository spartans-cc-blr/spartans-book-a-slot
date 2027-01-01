# Holidays — wishes and holiday-weekend capacity (R9)

**Spartans Hub · `/admin/holidays` · Added: December 2026**

---

## 1. Overview

One admin-managed holiday calendar with two uses:

- **Wishes** to the club on the day, by push and/or a pop-up, switched on per holiday.
- **Holiday weekends**: the weekend next to a holiday, when many players travel. The club takes fewer games, so the coordinator is warned before giving dates to organisers.

## 2. What counts as a holiday weekend — `src/lib/holidayWeekends.ts`

Only holidays with `affects_weekend` on. Each joins the weekend it touches:

| Holiday falls on | Stretch |
|---|---|
| Fri / Mon | Holiday plus Sat–Sun |
| Sat / Sun | Sat–Sun |
| Thu / Tue | Holiday, the bridge day, and Sat–Sun |
| Wed | None (adjoins neither side) |

The form defaults the switch on for Fri–Mon and off for Tue–Thu. In the 2027 seed, national days that fall on a Saturday or Sunday (May Day, Independence Day, Gandhi Jayanti) are off, since they add no day off. Holidays around the same weekend merge into one (28 Oct to 1 Nov 2027).

## 3. Rule R9

| Games already in the stretch | Result for the next one |
|---|---|
| 0 | Allowed |
| 1 | Warning: a second is a risk |
| 2+ | Error, overridable with a logged reason like R1 |

- Games on the holiday Friday or Monday count too. Every game counts, so a one-day cup's games each count.
- **Organiser reservations count too** (`soft_block` with `reserved_until` set), unlike R1, since each is a promised game. A reservation stops counting when it is released or expires. Plain soft blocks and knockout holds don't count.
- A separate rule rather than a lower R1 limit: the override log shows which limit was bypassed, and R1 has no "risky" level.
- **Past dates skip R9** (match backfills). Editing a game already confirmed on that date gets a warning instead of an error, since it adds nothing (`/api/validate`).
- T10/T25 skip it with the rest of the rules. A linked knockout hold is refused on a full holiday weekend, as with R1.
- Reads fail open: without the `holidays` table, R9 never fires.

| Surface | Effect |
|---|---|
| New / edit booking | R9 chip. `RuleCheckStrip` now prints warning text too, which was hover-only |
| New booking, reservation, soft block | `HolidayWeekendNotice` with the weekend and its game count |
| Admin Matches cards | "This Weekend" and "Open Slots" count out of 2, with the holiday weekend named in the alert |
| Admin calendar | Banner with the weekend's name (admin payload only) |
| Public `/schedule` | The weekend is full at 2 games, so organisers can't enquire about a third. The holiday isn't named |
| Organiser suggestions and self-service | Both drop anything with a warning, so only the **first** game of a holiday weekend is ever offered. A second needs the admin |

## 4. Wishes

- **Push:** `cron-holiday-wishes.yml` (GitHub Actions only, no `vercel.json` entry) hourly from 02:07 to 12:07 IST. The route does nothing before 8 AM IST, so the first run to arrive after that sends. Goes to everyone with push on, minus expelled players and anyone who muted `news_holiday`.
- **Why so many attempts:** GitHub starts schedules hours late. On 1 Jan 2027 the two slots then in use (08:11 and 10:07) had not started by 10:30, and the New Year push was sent by starting the workflow by hand. An early slot that runs late still lands in the morning. This makes a morning send likely, not certain; if one is missed, run the workflow from the Actions tab.
- **Once only:** each holiday is claimed through `push_claimed_at` before sending. A failure while building the audience releases the claim so the later run retries. Changing the date clears it.
- **Pop-up:** `GlobalHolidayModal`, through `/api/modals/pending`, all day IST, once per player (`players.holiday_wishes_seen_date`). The admin's Preview uses the same dialog.
- A push switched on after the day's last run (due 12:07, often later) is not sent. The pop-up works immediately.
- **Special dates** that are not holidays (New Year, say) use the same table with `affects_weekend` off: they carry a wish and never trigger R9. New Year 2027 was added straight to the live table, not in the migration.
- **Seeded wishes start switched off**, so nothing goes out until the admin turns it on.

## 5. Database — migration `095_holidays.sql`

`holidays`: `id, holiday_date, name, affects_weekend, wish_title, wish_message, send_push, show_modal, push_claimed_at, push_sent_count, created_by, created_at, updated_at`; unique on `(holiday_date, name)`. RLS on, no policies. Plus `players.holiday_wishes_seen_date`. Applied to the live Hub project on 31 Dec 2026.

**2027 dates** come from several sites reporting notification DPAR 12 HHL 2026; the official PDF could not be opened from the build environment. They disagree on Makara Sankranti (14 or 15 Jan; 15 used), Ramzan (9 or 10 Mar; 10 used) and Ugadi (7 or 8 Apr; 7 used). Add each new year on the page.

`KARNATAKA_WEEKDAY_HOLIDAYS` in `src/lib/holidays.ts` is still a separate list for Availability Patterns, because the table may hold wish-only days that are not days off. Add public holidays to both.

## 6. Security

| Check | Status |
|---|---|
| `/api/admin/holidays` re-checks `isAdmin`; writes are rate-limited and Zod `.strict()` | ✅ |
| Push state can't be set from the client | ✅ |
| Cron needs `CRON_SECRET`, and refuses if it is unset | ✅ |
| `mark-seen` derives player and date from the server | ✅ |

## 7. File map

| File | Role |
|---|---|
| `src/lib/holidayWeekends.ts` (+ `.test.ts`) | Weekend stretch, counts, wording; client-safe |
| `src/lib/holidayCalendar.ts` | Table readers, `sendHolidayWishes()` |
| `src/lib/validation.ts` | R9 |
| `src/app/admin/holidays/page.tsx` | Admin page |
| `src/app/api/admin/holidays/route.ts`, `[id]/route.ts` | List, add, edit, delete |
| `src/app/api/cron/holiday-wishes/route.ts`, `.github/workflows/cron-holiday-wishes.yml` | Daily push |
| `src/app/api/holidays/mark-seen/route.ts` | Pop-up dismissed |
| `src/components/ui/GlobalHolidayModal.tsx`, `src/components/holidays/HolidayWishesDialog.tsx` | Pop-up |
| `src/components/admin/HolidayWeekendNotice.tsx` | Form notice |

---

*Maintained by: Spartans CC BLR*
