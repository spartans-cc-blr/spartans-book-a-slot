# 2026 Year in Review — `/records/2026`

**Spartans Hub · Added: January 2027**

---

## 1. Overview

A full-screen, swipeable deck of animated flash cards: one for each club record set in 2026, then knockouts reached, runners-up finishes and trophies. Each record card lands showing the record going into 2026, flips by itself to the new one, counts the figure up and throws confetti. A closing list jumps back to any card.

Any signed-in, non-expelled member, same as `/records`. Read-only: no API route, no query, no migration.

| Entry point | When |
|---|---|
| Red banner on the Home dashboard, under the welcome header | January 2027 only, IST (`isReviewBannerLive()`); it stops by itself |
| The same banner above the book on `/records` | Always |

## 2. Why a fixed snapshot

The cards are data in `src/lib/yearReview.ts`, not read from the live Record Book. The book holds only *standing* records, so the first 2027 match to break one would remove its card from the 2026 review. Later scorecard corrections therefore don't reach this page: edit the file.

The figures were taken from the Hub on 1 Jan 2027, when all 135 confirmed, non-practice 2026 matches had a synced scorecard (73 won).

## 3. What counts

- **17 records:** the Record Book's all-time T20 and T30 records set in 2026 that strictly beat everything from before 2026.
- **Left out, product decision:** "Biggest stand broken in a win" (`breakthrough_w*`, `record-breaking.md` §3.3).
- **Left out, equalled not beaten:** T20 stumpings (3), T30 catches (4), T30 run-outs (2). The Record Book still marks these "set in 2026", because on a tie it shows the latest match.
- **"Stood for"** runs from the old record to the *first* 2026 match that beat it. Four records fell more than once in the year (`timesBroken`) and say "Broken twice in 2026" instead.
- **Names** are Hub player names where the scorecard used another spelling (e.g. "KV" is Kushal Vidya).

### Tournaments

The Hub has no trophy or final-result field, so these were settled with the admin:

| Card | Basis |
|---|---|
| Trophies, 2 | Republic Day Cup and Christmas Cup: the only one-day cups where both games were won |
| Runners-up, 1 | Glanz T20 Premier League, 19th Edition: the only 2026 match both the Hub and CricHeroes call a final |
| Knockouts, 7 | Tournaments with a confirmed 2026 booking where `stage_type = 'knockout'` |

Known disagreement: the SSL 15.0 match on 4 Apr 2026 is a quarter-final in the Hub and a final on CricHeroes. The card follows the Hub.

## 4. Behaviour

- The deck is a native horizontal scroll-snap container. Swipes, buttons, arrow keys and the closing list only scroll it; an `IntersectionObserver` sets the current slide, so there is one source of truth.
- Off-screen slides are `inert`.
- **Reduced motion:** cards open already flipped, with no count-up, confetti or moving shine.
- **Logo:** `ShiningCrest` draws the crest with light running along the swords. On the cover it repeats while the cover is showing; on each record card it shines before the card flips. Same drawing as the players' cards (`src/lib/crest.ts`).
- No `SiteNav`: the page is `fixed inset-0` at `z-index: 55`, under dialogs (60). Its exit is the shared `BackButton` with `/records` as the fallback.
- One palette in both themes, on purpose: it is a celebration screen.

## 5. File map

| File | Role |
|---|---|
| `src/lib/yearReview.ts` (+ `.test.ts`) | The cards, the banner date check, small formatters |
| `src/app/records/2026/page.tsx` (+ `loading.tsx`) | Auth guard and deck |
| `src/components/records/YearReviewDeck.tsx` (+ `.module.css`) | Deck, flash card, count-up |
| `src/components/records/useCardDeck.ts` | Scroll-snap deck and confetti, shared with each player's own 2026 cards (`player-year-in-review.md`) |
| `src/components/records/ShiningCrest.tsx` | The crest with shining swords |
| `src/components/records/YearReviewArt.tsx` | SVG drawings |
| `src/components/records/YearReviewBanner.tsx` | Link card used on Home and `/records` |

---

*Maintained by: Spartans CC BLR*
