# Player 2026 Cards — `/players/[id]/2026`

**Spartans Hub · Added: January 2027**

---

## 1. Overview

One player's 2026 as a swipeable deck of up to eight cards, each of which can be shared on its own, as a short video or a picture, to Instagram or WhatsApp. The individual counterpart of the club's `/records/2026` (`year-in-review.md`).

**It must work for everyone, not only the table toppers.** A card, row or title appears only when it says something good. Nobody is ranked and no card compares players. Of the 80 players with a 2026 match, each gets at least three cards, including those who played once.

Access is the same as the stats page: any signed-in, non-expelled member, for any player. Read-only: no API route, no migration.

| Entry point | When |
|---|---|
| Blue "Your 2026" banner on Home, beside the club one | January 2027 only, IST (`isReviewBannerLive()`) |
| The same banner on `/players/[id]/stats` | Always, if the player has 2026 matches |

## 2. The cards — `buildPlayerYear()` in `src/lib/playerYearCore.ts`

| Card | Drawing | Shown when |
|---|---|---|
| Matches | One ball per match, gold for a win | Always |
| Weeks with a match | The 53 weeks, played ones lit | 4+ weeks |
| The day to remember | Scoreboard of the best match by MVP points | Something to show: 10+ runs, a wicket, 6+ dot balls or a dismissal |
| Runs | One bat per innings, as tall as the score | 10+ runs |
| Bowling | One gold ball per wicket, one dot per dot ball | 3+ wickets, or 6+ dot balls. Under 3 wickets the dot balls lead |
| Fielding | A pile of balls, one per dismissal | 1+ |
| Teammates | One circle per teammate, closest for those played with most | Always |
| Title | The player's photo (or the crest), title and the year's totals | Always |

Rows follow the same rule: strike rate shows from 110, average from 20, economy up to 7.5, and never on a tiny sample.

**Titles** (`pickTitle()`): Run Machine, Six Hitter, Fast Scorer, Strike Bowler, Dot Ball Boss, Hard to Hit, Fast Gloves, Safe Hands, Complete Package, Lucky Charm, Early Riser, Ground Hopper, Ever Present. Each measure is divided by its own yardstick and the largest wins. If none reaches 1, the title is Ground Hopper (8+ grounds) or True Spartan. Several players can hold the same title.

## 3. Data

Confirmed 2026 bookings with a scorecard, practice games excluded, as on every stats page. Unlike the club deck this is **live**, so a scorecard correction reaches the cards. The match list and teams are cached for the whole club (`cachedStats`); the player's own rows are read per request. "Teammates" counts reconciled players only.

## 4. Drawing and sharing

- `drawYearCard()` (`src/lib/playerYearDraw.ts`) paints a 1080 × 1920 canvas. The deck, the shared PNG and the video are the same drawing at a given `ms` since the card appeared; leaving `ms` out gives the finished card. Names and figures keep clear of the top and bottom 250 px, which Instagram covers.
- **Video / Picture** (top right) picks the format for **Share** and **Save**. Video is the default; under reduced motion it is Picture. Each file holds **one card**, never the whole deck.
- **Share** opens the phone's share sheet with the file (`navigator.share`). Where a browser can't share files only **Save** shows. Instagram has no web link for posting, so the share sheet is the way in.
- The file is made when a card settles, **not on the tap**: iOS refuses to open the share sheet if the tap first waits for work. Share reads "Preparing…" until then. Finished videos are kept for the visit.

### Video

`makeCardVideo()` (`src/lib/playerYearVideo.ts`) redraws the card's 8 seconds and encodes them on the phone: H.264 MP4, 720 × 1280, 30 fps, about 1.5 to 2 MB. It uses the browser's WebCodecs through `mediabunny`, loaded only on this page when a video is needed. Nothing is uploaded, so there is no server cost.

The Video choice is hidden where the browser can't encode H.264. If encoding fails or stalls for 30 seconds, the deck falls back to pictures.

### Sound

Every video carries the same theme, `public/sounds/player-card.m4a`: a slow build, a crowd shouting "Spartans" twice, after the big hits at 2 and 6 s, echoing (the drums fade well down under each shout, so the name is easy to hear), and a blade ringing as the swords glint. `scripts/card-sound/make.py` synthesises all of it, so there is no copyright to clear; the crowd layers the free CMU Flite voices. Put a recording in `scripts/card-sound/shout.wav` and rerun the script to use a real voice. The file is already AAC and is copied into the MP4 as it is, because older iPhones can't encode audio. If it can't be fetched the video is silent.

In the deck the theme plays once the player taps **Sound** (top right), because browsers block sound until a tap. That tap replays the current card, and every card after it starts the theme again with its animation. It stops when the page is hidden or Share opens. It is off on each visit, so nobody is surprised by it. It is an `<audio>` element rather than Web Audio, which an iPhone's silent switch mutes.

The sound follows `GLINTS` in `src/lib/crest.ts`: change one and the other needs changing too.

### Logo

The crest sits at the top right of every card, and large in the middle of the title card when there is no photo. Light runs along both swords three times (`drawCrest()`, `GLINTS` in `src/lib/crest.ts`, shared with the club deck), then a small sparkle stays on each tip, which is what the picture shows. Drawing stops at `SETTLED_MS` to save battery. The blade outline (`BLADE`) is traced on `/icons/icon-512.png`: **retrace it if the logo changes.**

### Fonts and accessibility

- The cards load Cinzel and Rajdhani themselves. A canvas needs the generated `next/font` family name, and the site's `--font-cinzel` / `--font-rajdhani` are overridden by `:root` in `globals.css` with plain names that aren't loaded.
- Canvases carry their full text as an `aria-label`. Reduced motion shows finished cards, without confetti.

### Photo

The title card shows `players.photo_url` in place of the crest, in the shared file too. When built, 24 players had one saved, but 11 of those were placeholders (below). On their own deck a player without one gets their Google sign-in picture, and **Add photo / New photo** lets them pick another from the phone. That pick is drawn on the device only: it is never uploaded or saved, so it lasts for that visit. With no photo, one that fails to load, or Google's letter-on-a-plain-colour placeholder (`isPlaceholder()`), the crest stays.

Saved photos are Google addresses ending in `=s96-c`. `photoSrc()` asks for 640 px and loads them through `/_next/image`, because a picture from another site would block the canvas from being exported.

## 5. File map

| File | Role |
|---|---|
| `src/lib/playerYearCore.ts` (+ `.test.ts`) | Which cards, rows and title; pure |
| `src/lib/playerYear.ts` | The fetch, server-only |
| `src/lib/playerYearDraw.ts` | Canvas drawing |
| `src/lib/crest.ts` | The crest with shining swords |
| `src/lib/playerYearVideo.ts` | One card to an MP4 |
| `src/lib/confetti.ts` | Confetti, shared by the screen, the video and the club deck |
| `src/app/players/[id]/2026/page.tsx` (+ `loading.tsx`) | Auth guard, empty state |
| `src/components/players/PlayerYearDeck.tsx` (+ `.module.css`) | Deck, share and save |
| `src/components/records/useCardDeck.ts` | Scroll-snap deck and confetti, shared with the club deck |
| `src/components/records/YearReviewBanner.tsx` | `PlayerYearBanner` |

---

*Maintained by: Spartans CC BLR*
