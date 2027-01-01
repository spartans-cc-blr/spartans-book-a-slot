# Spartans Hub — UI Theme & Design System

**Applies to:** All pages and components in `hub.spartanscricketclub.in`
**Last updated: September 2026**
**Status: Option 1 (Warm Light) — approved as the default for all new work (see Rollout Policy below)**

---

## Rollout Policy (added September 2026)

**Warm Light (Option 1, this document's palette) is the approved theme for
all *new* pages and components going forward.** Anything built from here
on should use this palette directly — no need to ask before a new page
goes Warm Light; it's the default, not an opt-in.

**(Superseded for theming in October 2026, see "Rollout scope" in the Light/Dark/System section: every page now follows the toggle.) Existing pages were originally not to be migrated proactively.** The
dark-ink theme still in use across most of the app (`/captains-corner`,
`/profile`, `/leaderboard`, `/admin/**`, and everything else that hasn't
had its own Warm Light rebuild) stays as-is until a session is already
touching that specific page for some other reason — and even then, only
migrate its theme after asking the user to confirm first. Don't fold a
theme migration into an unrelated change as a drive-by improvement.

**Two pieces of shared chrome are the exception, already migrated
site-wide** — not page bodies, but persistent UI that wraps every page
regardless of that page's own theme: the top nav bar (`SiteNav.tsx`) and
the mobile bottom tab bar (`MobileTabBar.tsx`, defaults to `'light'` as of
September 2026). Both are documented in `navigation.md` §4/§4.1. Neither
migration touched any page body — a light nav/tab bar sitting above or
below a still-dark page is an accepted seam, not a bug (see `navigation.md`
§4's "Deliberately still just the nav bar, not a wider reskin" note).

---

## Light/Dark/System Theme (added September 2026)

Alongside the Warm Light rollout above, the Hub gained a real OS-style
appearance toggle — **Light / Dark / System** — mirroring a phone's own
theme setting. This is a genuinely new mechanism, not a reskin: before this,
the whole app was hardcoded to one theme (the dark "ink" palette), with a
handful of pages hand-built as permanently-light Warm Light islands (no
toggle, no OS awareness, no dark counterpart). "System" now means "follow
the visitor's OS `prefers-color-scheme`, live" — flip the phone's own
appearance setting and, if the visitor picked System, the Hub follows
without reopening the app.

### Storage — device-only, not account-synced

The preference (`light` / `dark` / `system`) is stored in `localStorage`
(`hub-theme` key) only — no `players` column, no API route, no migration.
This was a deliberate choice: it matches how most phone apps' own theme
setting works (per-device, not account-wide), needs no sign-in to work at
all (a logged-out visitor on `/schedule` gets it too), and avoids a real
schema/API change for what's fundamentally a display preference, not data.
Switching devices or browsers resets it to `system`.

### Mechanism

| Piece | File | Role |
|---|---|---|
| `ThemeProvider` / `useTheme()` | `src/components/ui/ThemeProvider.tsx` | Client-side context — reads/writes `localStorage`, resolves `system` via `window.matchMedia('(prefers-color-scheme: dark)')` (live — listens for OS-level changes while `system` is selected), and keeps a `data-theme="light"\|"dark"` attribute on `<html>` in sync. Exposes `{ preference, resolvedTheme, setPreference }`. |
| No-FOUC script | `src/app/layout.tsx` (`themeInitScript`, exported from `ThemeProvider.tsx`) | A synchronous inline `<script>` in `<head>`, before `<body>` paints — reads the stored preference (or OS default) and stamps `data-theme` immediately, so the first frame is already correct instead of flashing the wrong theme. `<html>` carries `suppressHydrationWarning` since this one attribute is set by the script before React hydrates. |
| Tailwind `dark:` variant | `tailwind.config.ts` | `darkMode: ['selector', '[data-theme="dark"]']` — any `dark:`-prefixed Tailwind class now responds to the `data-theme` attribute via pure CSS, live, with **no React re-render needed** — this works even inside a Server Component, since it's the browser's CSS engine reacting to an attribute change, not a hook. |
| CSS custom properties | `src/app/globals.css` | For anywhere colour is set via an inline `style={{...}}` prop rather than a Tailwind class (common on Server Components, which can't call `useTheme()`) — a `var(--xxx)` reference resolves live off `[data-theme="light"]`/`[data-theme="dark"]` blocks in this file, the CSS equivalent of the Tailwind `dark:` mechanism above. Scoped per-surface (`--home-*`, `--fx-*`, `--stats-*` — see the per-page sections below) rather than one global palette, matching this doc's existing "Warm Light island" precedent of bespoke-but-consistent per-page palettes. |
| `ThemeToggleNav` / `ThemeToggleSheet` | `src/components/ui/ThemeToggle.tsx` | The actual Light/Dark/System control — two presentational variants sharing `useTheme()`: `ThemeToggleNav` (Tailwind `dark:`-aware, styled to match `SiteNav`'s dropdown rows) and `ThemeToggleSheet` (styled from `MobileTabBar`'s own inline colour-token dictionary, so it matches whichever of that component's two token sets — light/dark — is currently active). |

### Fixed — `preference` state seeded from a stale closure, not localStorage (September 2026)

`ThemeProvider`'s `preference` state originally defaulted to the literal
`'system'` via a plain `useState('system')`, corrected only afterward by an
async `useEffect([])` that read `localStorage` and called
`setPreferenceState()`. `resolvedTheme` (the value everything actually
renders off) was always correctly *lazy-initialized* by reading the
`data-theme` attribute the no-FOUC head script had already stamped — but a
second effect (`useEffect(apply, [preference])`, the one that keeps
`resolvedTheme`/`data-theme` in sync with `preference`) runs in the same
initial commit as the first, using whatever `preference` its render closed
over — which, on the very first render, was still the hardcoded `'system'`
default, regardless of what was actually stored. That effect then computed
`resolveSystem()` (the OS-level `prefers-color-scheme`) and overwrote both
`resolvedTheme` state and the `data-theme` DOM attribute with it — even for
a visitor who had explicitly picked a *different* stored preference (e.g.
"Light" while their phone's OS-level setting is dark). Only once the first
effect's `setPreferenceState(stored)` triggered a second render did the
second effect re-run with the correct value and self-correct. Net effect: a
visible flash to the wrong theme on every fresh load for anyone with a
non-`system` stored preference, and — since components that read
`resolvedTheme` via `useTheme()` (rather than the `dark:` CSS mechanism,
which reads the DOM attribute directly) render off this same stale first
pass — a real risk of a `useTheme()`-driven component staying on the wrong
theme past that first commit too, depending on render timing.

**Fixed** by converting `preference`'s `useState` into a lazy initializer
that synchronously reads `localStorage` on the client — the identical
pattern `resolvedTheme` already used for the DOM attribute — removing the
race outright instead of trying to out-order two effects. The now-redundant
first `useEffect` was deleted.

### Fixed — a Tailwind opacity modifier on a bare CSS-var arbitrary value silently dropped the border (September 2026)

Reported as "a line after every row in the scorecard in dark theme" on
`ScorecardTables.tsx`'s Batting/Bowling/Fielding tables (`features/post-match-scorecard.md`
§16.2). Every row's divider was `border-b border-[var(--scorecard-table-border)]/50`
— reusing the exact `border-ink-5/50` shape the pre-theming code used, just
with a CSS-var arbitrary value swapped in for the real Tailwind colour
token. That swap is what broke it: Tailwind can resolve `ink-5`'s opacity
modifier at build time because it's a real theme colour it knows the RGB
channels of, but it has no way to blend an opacity into an opaque `var(--x)`
reference the same way — the generated `border-color` declaration is either
invalid (silently dropped by the browser, falling back to the UA default of
`currentColor` — i.e. a solid, full-opacity line in the row's own *text*
colour, exactly the "ugly line" reported, more visible in dark mode where
that text colour is a light gray) or resolved via `color-mix()` depending on
the exact Tailwind/browser combination — either way, not the same subtle
half-opacity fade the original `ink-5/50` produced.

**Fixed** by adding a pre-blended `--scorecard-table-divider` token (a real
`rgba(...)` value, alpha baked in) to both theme blocks in `globals.css`,
referenced with no `/NN` opacity suffix at all
(`border-b border-[var(--scorecard-table-divider)]`) — sidesteps the
opacity-modifier-on-CSS-var ambiguity entirely, and reproduces the
pre-theming dark-mode value byte-for-byte (`rgba(46, 46, 46, 0.5)`, the
same numbers `ink-5/50` resolves to). **General rule going forward: never
pair a Tailwind opacity modifier (`/NN`) with a `var(--x)` arbitrary
value** — bake the alpha into the CSS variable itself (as an `rgba()`/
`hsla()` value) instead, the way `--scorecard-panel-bg`/`--scorecard-warn-bg`
already did correctly from the start.

**Briefly overcorrected, then reverted the same day.** The visitor
reported still seeing a line right after this fix went out — most likely
deploy/cache propagation lag on a PWA with a service worker, not a real
failure of the fix — but rather than confirm that, the per-row border was
removed outright as a belt-and-braces measure. That went too far: the
divider was never the defect once correctly blended, it's the same
always-present, deliberately faint separator the scorecard has had since
before any theming work — pre-theming code always carried
`border-b border-ink-5/50` on every row (confirmed by reading the
pre-theming commit directly). Removing it left a visible gap where that
faint line used to sit. Reinstated with the exact same pre-blended token;
the divider is unchanged from its original pre-theming design, only the
CSS mechanism producing it is different.

### Where the toggle lives

Reachable from every page, next to Sign Out — not a separate settings page:
- **Desktop/mobile-top nav** — `SiteNav`'s profile dropdown, `ThemeToggleNav` rendered just above the Sign out button.
- **Mobile bottom tab bar** — `MobileTabBar`'s "More" sheet, `ThemeToggleSheet` rendered in the logged-in, logged-out, *and* expelled branches (so even a suspended account can still flip the theme).

### Two conversion patterns — pick per component

1. **Pure Tailwind `dark:` classes** — for any component already styled with Tailwind utility classes (not inline `style`). Add a light *base* class (no prefix) alongside a `dark:`-prefixed copy of whatever the class already was. Used throughout `SiteNav.tsx` and `GenerateInviteItem.tsx` (e.g. `bg-white dark:bg-ink-2`, `text-[#44403C] dark:text-zinc-400`, `border-[#D4C9B0] dark:border-ink-5`) — see those files for the exact mapping used to un-reverse the September-2026 "Warm Light nav, site-wide" change (§4 below) back into a real toggle.
2. **CSS variables / client-side token objects** — for anywhere colour is set via inline `style` (common on Server Components, and on client components that already computed hex literals inline rather than via classes). Two sub-flavours, both valid:
   - A **Server Component** (can't call `useTheme()`) reads `var(--xxx)` from the per-surface CSS variable set in `globals.css` — see `src/app/page.tsx`'s `StatTile`/`QuickActionRow` functions and the `isPlayer` dashboard JSX, using `--home-*`.
   - A **Client Component** that already computes inline styles can instead call `useTheme()` directly and pick between two local plain-object literals (`LIGHT`/`DARK`, same key shape) — see `src/components/home/SelectedMatchCard.tsx`. Slightly more verbose than the CSS-variable route but keeps all the colour values colocated in one file rather than round-tripping through `globals.css`.

Either pattern is fine — match whichever the surrounding code already leans toward. Semantic/status colours (a win/loss badge, the Y/O/E/L response chip colours, a role badge like WK's blue) are deliberately **not** threaded through either mechanism — they're small, self-contained, already-saturated accent chips that read fine on both a white and a dark card, so they stay literal and unchanged in both themes. Only structural chrome (page/card background, borders, primary/secondary/muted/faint text, dividers, the gold accent) needs to actually flip.

### Rollout scope — whole app converted (October 2026)

**Every page and component now follows Light / Dark / System**, including the
previously fixed-theme surfaces, per a direct request to apply the toggle
everywhere (the earlier "don't migrate untouched pages" Rollout Policy above is
superseded for the theme toggle). Decisions confirmed with the club coordinator:
the always-light pages (`/schedule`, `/dugout/*`, `/tournament-planner` and its
public share page), the fixed-navy shareable match page `/fixtures/[id]`, the
whole `/admin/**` subtree, and the sign-in screens (`/login`, `/admin/login`,
`/join`) all follow the toggle.

How it was done, so future edits stay consistent:

- **`<body>`** is `bg-parchment text-[#1C1917] dark:bg-ink dark:text-parchment`
  (and `globals.css`'s base `body` rule has a `[data-theme="dark"]` override), so
  any page with no explicit background inherits the right one.
- **Dark-styled files** (admin, profile, wallet, join, login, GC review, wrangler,
  modals, `Dialog`, `ScheduleGrid`, ...) got a light base class with the original
  class kept as the `dark:` copy, so dark is byte-identical to before. Mapping:
  `bg-ink` to `bg-parchment`, `bg-ink-2/3` to `bg-white`, `bg-ink-4` to
  `bg-parchment-2`, `border-ink-5` to `border-[#D4C9B0]`, `text-parchment` to
  `text-[#1C1917]`, `text-zinc-300..600` to `#44403C/#57534E/#78716C`,
  `text-gold` to `text-amber-700`, `*-950/900/800` tinted backgrounds to `*-50`,
  `text-*-400` to `text-*-700`, `border-*-700/800` to `border-*-300`. A line with
  a solid coloured background (`bg-crimson`, `bg-emerald-600`, ...) keeps its
  `text-parchment`.
- **Light-styled files** (dugout, GC feedback, tournament planner, share card,
  `ResultBadge`) got the reverse: the existing Warm Light classes stay and a
  `dark:` counterpart was added (`bg-parchment-2` to `dark:bg-ink-3`,
  `text-stone-500` to `dark:text-zinc-400`, ...).
- **Inline-style pages** (`/schedule`, tournament planner dots) use the new
  generic **`--app-*` CSS variables** in `globals.css` (`--app-bg`,
  `--app-surface`, `--app-surface-deep`, `--app-border`, `--app-text`,
  `--app-text-2`, `--app-muted`, `--app-faint`, `--app-accent`,
  `--app-accent-dim`), defined for both themes. `/fixtures/[id]` reuses
  `--fx-shell-bg`; the GC review Y/O/E chips reuse `--captains-resp-*`.
- `.slot-open/.slot-booked/.slot-softblock/.slot-clash` component classes now
  carry light colours with `dark:` variants.
- **Global component classes in `globals.css`** (`.form-input`, `.form-label`, the scrollbar track) are themed too — they are used ~120 times across admin forms and are invisible to a per-file class audit, so check `globals.css` `@layer components` first when an input looks wrong. `color-scheme` is also set per theme so native date pickers/selects match.
- Left as literals in both themes on purpose: Google logo colours, brand/jersey/
  ball SVG icons, solid status buttons, and small status chips.
- **New work:** use `bg-parchment dark:bg-ink`-style pairs (or the `--app-*`
  vars for inline styles) so a page never ships single-theme again.

---

## Dark theme aligned to the club site's `/vision` palette (November 2026)

The dark state now borrows the palette of the legacy club site
(`spartanscricketclub.vercel.app`, shadcn tokens there), applied as a
**token-only change**: no layout, font or component-structure edits.

| Role | Old dark | New dark |
|---|---|---|
| Page bg (`ink`) | `#080808` | `#02040A` |
| Surfaces (`ink-2/3/4`) | `#111` / `#1A1A1A` / `#242424` | `#0A0A0A` / `#121214` / `#18181B` |
| Border (`ink-5`) | `#2E2E2E` | `#27272A` |
| Accent (`gold`) | `#C9A84C` khaki | `#F59E0B` amber (`light #FBBF24`, `dim #B45309`) |
| Danger (`crimson`) | `#C0132C` | `#DC2626` (`dark #B91C1C`) |
| Text (`--*-text`, body) | cream `#F0E8D0` family | `#FAFAFA` / `#D4D4D8` / `#A1A1AA` / `#71717A` |

Where it lives: the `ink`/`gold`/`crimson` scales in `tailwind.config.ts`, the
whole `[data-theme="dark"]` block, the dark `body` and scrollbar rules in
`globals.css`, `viewport.themeColor` (dark) in `layout.tsx`, and the dark token
objects in `MobileTabBar`, `FixturesCard`, `FixturesAvailability`,
`SelectedMatchCard`, `CaptainsCornerGrid`, the leaderboard cards and
`GCFeedbackClient`. Brand icons (ball, wicket, jersey) keep their own colours,
and the scorecard card's navy gradient is unchanged.

Side effect worth knowing: `gold` and `crimson` are bare Tailwind tokens, so the
few places that still use them in the **light** theme now render amber/red
instead of khaki/maroon. This also moves the shipped tokens toward the Option 1
values documented below. Not adopted: Teko/Inter fonts, glow shadows, gradient
buttons (see the comparison in the session that introduced this).

### One "selected" style for pills and chips (November 2026)

The Upcoming/Past pill (`MatchesSegmentedTabs`), the date chips
(`DateChipSlider`, shared by Fixtures, Past Matches, the admin Past tab,
Scorecard Backfill and Commentary) and the month picker's active pill
(`MonthStepper`) now read one token set instead of mixing `--fx-accent`,
`--fx-accent-dim` and `--fx-badge-*`: `--fx-selected-bg`,
`--fx-selected-text`, `--fx-selected-text-muted` (globals.css, both themes).
Dark: `#F59E0B` fill with `#02040A` text (about 9:1; white on that amber was
about 2:1). Light: `#B45309` with white. The pinned `theme="light"` variants
use `#B45309` too. Month stepper arrows are slightly larger and less faded when
disabled. Use these tokens for any new selected-state control.

**Never put amber text on a `bg-gold-dim` fill (January 2027).** `gold-dim` and
Tailwind's `amber-700` are both `#B45309`, so the selected label vanished in
light mode on the `/admin/players` status tabs, and was barely readable on the
mode and format toggles of the new/edit booking forms. All now use the
`--fx-selected-*` tokens. Captains' Corner's Slot/Matrix toggle uses
`dark:bg-gold dark:text-ink`, and round arrow buttons that fill with `gold-dim`
on hover turn their arrow white.

### Neutral dark cards and a tighter Fixtures header (November 2026)

The navy match-card family (`#1C2333` / `#111827`, border `#2D3748`, inner
rules `#1F2937` / `#374151`) was replaced with the neutral dark palette so cards
sit on the near-black page without a blue cast: gradient `#18181B` to `#0A0A0A`,
borders `#27272A`, rules `#1F1F23` / `#3F3F46`. Applies to `FixturesCard`,
`FixturesAvailability`, `FixturesWeekend` (dues strip), `ShareMatchButton`,
`SelectedMatchCard`, the Captains' Corner and leaderboard cards, and the
`--scorecard-*` variables in `globals.css`.

`/fixtures` hero: shorter eyebrow ("Spartans CC · Bengaluru", muted text instead
of an accent colour, so it no longer wraps or competes with the selected pill),
less vertical padding on mobile, a one-line subtitle, and a single compact legend
row ("Either game", "One this weekend"). Rule of thumb: amber is for selected
states, the active tab and the card date; labels and eyebrows use muted text.

---

## Motion (Phases 1–3 added December 2026)

The Hub's motion system. CSS only, no animation library (an extra ~50KB on every page would worsen cold starts, `limitations.md` H-6). The proposal and live demos were shared as an artifact. All three phases are built; Phase 3 (page transitions) ships behind a flag, off by default.

### Tokens

Defined as CSS variables at the end of `src/app/globals.css` and exposed through `tailwind.config.ts`:

| Token | CSS var | Tailwind | Use |
|---|---|---|---|
| fast, 120ms | `--motion-fast` | `duration-fast` | Tap feedback, colour changes |
| base, 200ms | `--motion-base` | `duration-base` | Dialogs, sliding pill highlights, chevrons |
| slow, 320ms | `--motion-slow` | `duration-slow` | Bottom sheets, collapsibles, chart bars |
| standard | `--ease-standard` | `ease-standard` | Moving within the screen |
| enter | `--ease-enter` | `ease-enter` | Arriving on screen |
| exit | `--ease-exit` | `ease-exit` | Leaving the screen |

Named animations: `animate-fade-in`, `animate-rise-in`, `animate-sheet-up`, `animate-dialog-in`, `animate-bar-grow` / `animate-bar-grow-y`, `animate-pop`, `animate-expand`. Each entrance keyframe defines only its `from` state and uses `backwards` fill, so a finished animation leaves no transform behind. Exit animations (`animate-fade-out`, `animate-sheet-down`, `animate-dialog-out`) use `forwards`, which is safe because the element unmounts as soon as they finish. Bar animations reveal with `clip-path`, not scale, so labels drawn inside a bar are never squashed. The older `.animate-fade-up` (used on `/schedule`) was switched to the tokens and to `backwards` for the same reason. Stagger with an inline `animationDelay`.

### Press feedback

`.press` (scale 0.96 while pressed) and `.press-soft` (0.985, for whole cards and rows). They use the individual CSS `scale` property, so they don't override an element's own `transform`, and they are unlayered rules placed after the Tailwind utilities, so they still animate on an element that also has `transition-colors`. Disabled and `aria-disabled="true"` elements don't shrink. Applied to: `DateChipSlider` chips, `MatchesSegmentedTabs`, `StatsSegmentedTabs`, `MonthStepper` buttons, `BackButton`, the `MobileTabBar` tabs and More button, both `ThemeToggle` variants, the Y/O/E/L availability buttons (`FixturesAvailability`, whose inline `transition: all` already covers `scale`), and Home's stat tiles and Quick Actions (`press-soft`). Add `press` to new buttons and pills.

### Reduce motion

Under `prefers-reduced-motion: reduce` the three duration variables drop to 1ms, a global rule makes every animation and transition finish in 1ms and play once (the infinite `/schedule` open-slot pulse stops), smooth scrolling is turned off, and press scaling is off. `.animate-spin` is exempt, because a spinner shows that something is loading.

### Rules

- **Never animate a transform on an ancestor of `SiteNav` or `MobileTabBar`** (a page wrapper, `<main>`, `<body>`). A transform there re-anchors the fixed nav bars and brings back the iOS detach bug (`navigation.md` §4.1). Animate the moving element itself, or a sibling subtree of the nav.
- No scroll-linked animation, no new infinite loops, nothing that delays an action, and nothing slower than about 350ms.
- Use the tokens; don't hard-code durations or curves in new code.

### Phase 2 — where motion is used

Helpers in `src/lib/motion.ts` (client): `usePresence(open, exitMs)` keeps an element mounted for its exit animation (unmounts at once under reduced motion); `useSlidingIndicator(activeKey)` positions a highlight under the option marked `aria-pressed`/`aria-selected` (callback ref, so a container that mounts after data loads is still measured; until measured, `ready` is false and the selected option keeps its own background); `hapticTick()` vibrates ~10ms where `navigator.vibrate` exists (Android) and not under reduced motion. `src/components/ui/Expand.tsx` animates height on mount (grid rows 0fr→1fr), clipping only while the animation runs.

| Surface | Motion | File |
|---|---|---|
| Mobile More sheet | Slides up, scrim fades in; slides down and fades out on close | `MobileTabBar.tsx` |
| Team Record filter sheet (mobile) | Same | `TeamFilterPanel.tsx` (`FilterSheet` / `FilterSheetBody`) |
| Shared `Dialog` (milestone, birthday, fee reminder, Top 3, …) | Fades and scales in from 96%; quick reverse on close | `Dialog.tsx` |
| Collapsible panels | Smooth height on open (close is instant) | `MatchHistoryClient.tsx` squad + scorecard, `FixturesCard.tsx` squad, `SelectedMatchCard.tsx` squad, `PlayerStatsClient.tsx` `CollapsibleHistory` |
| Batting / Bowling / Fielding tabs | Highlight slides between tabs | `PlayerStatsClient.tsx` |
| Match tabs (Full Scorecard, Insights, …) | Underline slides between tabs | `MatchTabs.tsx` |
| Y/O/E/L availability | Saved button pops once, haptic tick on Android; the initial server value never pops | `FixturesAvailability.tsx` |
| Chart bars | Reveal once on mount; filter changes don't replay | `PlayerStatsClient.tsx` (position chart, vertical), `BattingPositionLeaders`, `PartnershipLeaders`, `BreakthroughLeaders`, `BowlingControlLeaders`, `ScorecardTables` |
| Match cards | Rise in on load; Fixtures staggers by 40ms within a weekend (max 4 steps) | `FixturesWeekend.tsx`, `MatchHistoryCard` |
| Milestone modal | One ~1.8s confetti burst, a deliberate exception to the 350ms ceiling (decorative, non-blocking, hidden under reduced motion) | `Confetti.tsx`, `MilestoneCelebrationModal.tsx` |

Deliberately left alone: `MatchesSegmentedTabs` and `StatsSegmentedTabs` switch pages, so the new page renders fresh and there is nothing to slide; the theme toggles' inactive buttons have their own backgrounds, so a sliding highlight doesn't fit.

### Phase 3 — page transitions (behind a flag)

`src/components/ui/PageTransitions.tsx` (mounted in `providers.tsx` inside `NavHistoryProvider`) wraps Next's client-side navigation in the browser's View Transitions API: the old page fades out (`fast`) and the new one fades and rises 8px in (`base`). The top nav and bottom tab bar are captured under their own names (`site-nav`, `tab-bar`) so they stay still while the page underneath changes. Next 14.2 has no built-in support, so the provider calls `document.startViewTransition()` itself and resolves its update callback when `usePathname()`/`useSearchParams()` report the new URL (or after 1.5s, so a cold serverless start never holds the old snapshot longer).

**Flag, off by default:**
- `NEXT_PUBLIC_PAGE_TRANSITIONS=on` (Vercel env, needs a redeploy) turns it on for everyone.
- Opening any Hub URL with `?vt=1` turns it on for that device only (localStorage `hub-vt`); `?vt=0` turns it off again and overrides the env flag. Use this to try it on a real iPhone in production first.
- While on, `<html data-vt="on">` is set; the CSS that names the nav bars for capture only applies then, so with the flag off nothing changes at all.
- Also requires browser support (Chrome/Android 111+, Safari/iOS 18+) and is skipped under reduced motion. Unsupported browsers navigate normally.

**Opt-in per link:** only `<a data-vt>` links and `BackButton` transition: the bottom-tab links (`Tab`), More-sheet rows (`SheetLink`, internal links only) and its Admin row, Home's stat tiles and Quick Actions, and `BackButton` (its `router.back()` goes through `usePageTransitions().back()`; its fallback link has `data-vt`). A capture-phase click listener calls `preventDefault()` (Next's `<Link>` then skips its own navigation; the link's own `onClick`, e.g. closing the More sheet, still runs) and does `router.push(href)` inside the transition. It is deliberately not global: a `<Link replace>` (Team Record and leaderboard filters) looks like any other `<a>` in the DOM, so a global interceptor would turn replaces into pushes and break back navigation (`features/back-navigation.md` §2). Add `data-vt` only to links that should push.

**Not covered:** the browser/OS back gesture (popstate can't be wrapped), desktop `SiteNav` links, and every other link in the app.

**iOS nav rule:** the animations run on the view-transition pseudo-elements (snapshots), never on a real ancestor of the fixed nav bars. Still, Safari's handling of fixed elements during a view transition hasn't been checked on a device, which is why this is flagged.

**Verified** (Playwright, Chromium, 390px, production build): flag on, a tab tap runs one transition that finishes in ~290ms and Back still works; flag off and reduced motion navigate with no transition; no console errors. An earlier version waited for `requestAnimationFrame` before resolving the update callback, which never fires while the browser is suppressing rendering for the transition, so every navigation hung until Chrome's ~4s DOM-update timeout; it now resolves directly from the route-change effect.

## Page Content Width (added October 2026)

`/fixtures` sets the reference: content in a left-aligned `px-5 md:px-8 lg:px-10 max-w-2xl` column, with the page background on a full-width wrapper (not on the width-capped element, or the colour stops at the column edge). Card-style pages now match it: Home's player dashboard, `/matches/history` and `/matches/history/[bookingId]`, `/players/[id]/stats`, `/wallet` and `/profile`. Previously these were a mix of `max-w-3xl`/`4xl`, centred (`mx-auto`) or left-aligned, and `px-4` or `px-5` padding, so the column moved when switching tabs on an iPad. Data-dense pages (`/leaderboard`, `/team-stats`, `/players`) deliberately stay wide because of their tables and filter panel. New card-style pages should use the same container. The Dugout hub, Gear Exchange (list and item) and Kit Room follow it too (`px-5 md:px-8 lg:px-10`, `max-w-2xl`, left-aligned, no `mx-auto`); My Players and Match Planning under Captains' Corner are left-aligned with the same padding but keep their wider `max-w-3xl`/`max-w-4xl` because of their tables. Deliberately different: wide data pages (Leaderboard, Team Record, Players, Schedule, Captains' Corner, `/admin/**`), forms (Login, Join), GC Review, Store Orders, wrangler tools, and the public share pages (`/fixtures/[id]` is capped at 480px and centred; the tournament share card is centred) since those are opened from WhatsApp links.

**Two columns on iPad landscape / desktop (added October 2026).** The match-list pages are the exception to the single `max-w-2xl` column: `/fixtures` and `/matches/history` widen to `max-w-5xl` and lay cards out as `grid grid-cols-1 lg:grid-cols-2 items-start` (one column below 1024px, so phones and iPad portrait are unchanged). On `/fixtures` the grid lives *inside* each weekend group (`FixturesWeekendGroup`), so a Saturday and Sunday game sit side by side and each card stays with its own availability strip; the hero, legend, month stepper and date chips stay full width, and the date filter still hides whole group wrappers. On Past Matches it is a flat grid (flagged and normal lists). `items-start` keeps an expanded squad or scorecard from stretching its neighbour. Each weekend group after the first on `/fixtures` is preceded by a full-width `border-t` (`--fx-border`) separator so groups read as distinct blocks.

---

## Design Principles

1. **Daylight-first** — primary users are on mobile outdoors. Every colour decision
   must pass a sunlight legibility test. Light backgrounds, dark high-contrast text.
2. **Scale-aware** — font sizes must use CSS custom properties so user preference
   scales all text proportionally (see Font Scale section).
3. **Theme-aware** — all colours must use CSS custom properties so theme switching
   works without touching components.
4. **Security-first** — any new profile preference fields (font_scale, color_theme)
   must be read server-side and injected at render time. Never trust client-sent
   theme values for security-sensitive UI.

---

## Approved Colour Palette — Option 1 (Warm Light / Slate & Saffron)

### Page & Surface
| Token | Value | Usage |
|---|---|---|
| `--color-bg` | `#F8F4EE` | Page background |
| `--color-surface` | `#EEEAE2` | Card background |
| `--color-surface-deep` | `#E2DACE` | Input bg, date blocks, deeper cards |
| `--color-border` | `#D4C9B0` | All borders and dividers |

### Text
| Token | Value | Usage |
|---|---|---|
| `--color-text` | `#1C1917` | Primary body text (stone-950) |
| `--color-text-2` | `#44403C` | Secondary text (stone-700) |
| `--color-text-muted` | `#78716C` | Labels, sublabels, metadata (stone-500) |
| `--color-text-faint` | `#A8A29E` | Placeholder, disabled (stone-400) |

### Accent
| Token | Value | Usage |
|---|---|---|
| `--color-gold` | `#D97706` | Primary accent, links, active states (amber-600) |
| `--color-gold-hover` | `#B45309` | Hover state, headings, captain names (amber-700) |
| `--color-gold-light` | `#FEF3C7` | Tinted backgrounds (amber-50) |
| `--color-crimson` | `#DC2626` | Errors, danger states (red-600) |
| `--color-crimson-dark` | `#B91C1C` | Hover on danger (red-700) |

### Status / Semantic
| Token | Value | Usage |
|---|---|---|
| `--color-success` | `#059669` | Completed, confirmed (emerald-600) |
| `--color-success-bg` | `#D1FAE5` | Success tinted surface (emerald-100) |
| `--color-warning` | `#D97706` | Scheduled, pending (amber-600) |
| `--color-warning-bg` | `#FEF3C7` | Warning tinted surface (amber-50) |
| `--color-neutral` | `#78716C` | Unbooked, inactive (stone-500) |

### Navigation Bar (Warm Light, site-wide — changed September 2026; now Light/Dark/System-aware)
Previously an intentional dark exception, kept dark regardless of what
theme the page content below it used (see `navigation.md` §4's changelog
note). Reversed per a direct request for the top nav to match the rest of
the Warm Light palette everywhere, not just on the pages that had already
adopted it — `SiteNav.tsx` now renders on `bg-white` (`#FFFFFF`) with a
`border-[#D4C9B0]` bottom border on every page, dropdown panels included.

**Further updated (see "Light/Dark/System Theme" above):** `bg-white`/
`border-[#D4C9B0]` and every other colour value in this section is now
specifically the **light** state — `SiteNav.tsx` carries a `dark:`-prefixed
counterpart on every one of these classes (`bg-white dark:bg-ink-2`, etc.),
reusing the exact pre-September-2026 dark nav values this section describes
being reversed away from. The nav is Warm Light *by default* (matches the
device's `prefers-color-scheme` unless the visitor picks otherwise) rather
than unconditionally light — "site-wide" now means "site-wide, theme-aware"
rather than "site-wide, fixed light."

**The border is a literal arbitrary-value class, not `border-ink-5`
(corrected September 2026, same pass as the "still a black band" fix
below)** — the first cut of this change kept `border-ink-5`, on the
mistaken belief (this doc's own "Tailwind Token Mapping" section said so)
that `ink-5` already resolved to this same light `#D4C9B0` tan. It
doesn't — see the ⚠️ correction note under Tailwind Token Mapping below;
`ink-5` actually ships as `#2E2E2E`, a dark gray. Every `border-ink-5` in
`SiteNav.tsx` was switched to the literal `border-[#D4C9B0]` to get the
colour this section always intended.
| Token | Value | Usage |
|---|---|---|
| `--color-nav-bg` | `#FFFFFF` | Nav background |
| `--color-nav-border` | `#D4C9B0` | Nav bottom border, dropdown panel borders (literal hex — not the `ink-5` token, see above) |
| `--color-nav-text` | `#D97706` | Active nav label, icons — this is the *intended* value; the bare `text-gold` class actually renders `#C9A84C` (see the Tailwind Token Mapping correction below), a close but not identical muted gold |

---

## Tailwind Token Mapping

> ⚠️ **Correction (September 2026) — this section describes the *planned*
> Option 1 palette, not what `tailwind.config.ts` actually ships.** This
> was discovered live while chasing a "still a black band at the bottom"
> report: `ink-5`, documented below as the light `#D4C9B0` border token,
> was assumed unchanged when `SiteNav.tsx` went Warm Light (PR #234) —
> its real value is `#2E2E2E`, a dark gray, since the real `ink` scale was
> never migrated off the original dark-ink palette. Every `border-ink-5`
> in `SiteNav.tsx` has since been corrected to the literal `border-[#D4C9B0]`
> (§4's changelog note has the fix). The real, currently-shipped tokens are:
>
> ```ts
> // tailwind.config.ts — colors block, as actually shipped
> colors: {
>   gold: {
>     DEFAULT: '#C9A84C',   // muted khaki-gold, NOT #D97706
>     light: '#E8C97A',
>     dim: '#7A6030',        // NOT #B45309
>     glow: 'rgba(201,168,76,0.15)',
>   },
>   crimson: {
>     DEFAULT: '#C0132C',   // deep maroon-red, NOT #DC2626
>     dark: '#8B0000',
>   },
>   ink: {
>     DEFAULT: '#080808',   // near-black — matches globals.css's `body` bg
>     2: '#111111',
>     3: '#1A1A1A',
>     4: '#242424',
>     5: '#2E2E2E',          // dark gray border, NOT light tan
>   },
>   parchment: {
>     DEFAULT: '#F8F4EE',   // this one *does* match the table below
>     2: '#EEEAE2',
>     3: '#E2DACE',
>   },
> }
> ```
>
> Every Home dashboard/`FixturesCard`/`SelectedMatchCard` colour cited
> elsewhere in this file as a hex literal (`#D97706`, `#B45309`, `#DC2626`,
> `#D4C9B0`, …) is a plain inline `style={{ color: '...' }}` or a Tailwind
> arbitrary-value class (`bg-[#...]`) — those are unaffected by this gap,
> since they never went through the `gold`/`crimson`/`ink` token names at
> all. Only code using the bare Tailwind utility classes (`text-gold`,
> `border-ink-5`, `bg-ink-2`, etc.) is actually rendering the *shipped*
> palette below, not the aspirational one in the rest of this doc. Not
> re-audited further as part of this fix — the gold/crimson shift (muted
> khaki vs. punchy amber, deep maroon vs. bright red) doesn't read as
> "broken" the way a dark-gray border or a near-black background did, so
> it wasn't in scope for the reported bug. Worth a dedicated pass if the
> two palettes are ever meant to fully converge — either update
> `tailwind.config.ts` to match this table, or update this table to match
> the config.

The table below (and the rest of this document) still describes the
**intended** Option 1 values — useful as the target design, just not a
reliable source for what a bare `text-gold`/`border-ink-5`/`bg-ink-2`
class actually renders today. Prefer literal hex (inline `style` or
`bg-[#...]`) over the `gold`/`crimson`/`ink` Tailwind tokens when the exact
Warm Light value matters, until the two are reconciled.

```ts
// tailwind.config.ts — colors block (as intended, still not shipped for gold/crimson/ink)
colors: {
  gold: {
    DEFAULT: '#D97706',
    light: '#F59E0B',
    dim: '#B45309',
    glow: 'rgba(217,119,6,0.12)',
  },
  crimson: {
    DEFAULT: '#DC2626',
    dark: '#B91C1C',
  },
  ink: {
    DEFAULT: '#1C1917',
    2: '#292524',
    3: '#44403C',
    4: '#EEEAE2',   // card surface
    5: '#D4C9B0',   // borders
  },
  parchment: {
    DEFAULT: '#F8F4EE',   // page bg — this one is actually shipped
    2: '#EEEAE2',          // card bg
    3: '#E2DACE',          // deep surface
  },
}
```

---

## Font Scale System

### How it works
A single CSS variable `--font-scale` on `<html>` drives all text sizes.
Inject server-side from `players.font_scale` (default: `1`):
```html
<html style="--font-scale: 1.125" data-theme="warm-light">
```

### Scale stops
| Label | Value | Tailwind equivalent |
|---|---|---|
| Small | `0.875` | ~14px base |
| Default | `1.0` | 16px base |
| Large | `1.125` | ~18px base |
| Extra Large | `1.25` | 20px base |

### Rules for font sizes in components
- **Never use hardcoded `text-[9px]`, `text-[10px]`** — these bypass scaling
- Use Tailwind scale classes (`text-xs`, `text-sm`, `text-base`) which will be
  multiplied by `--font-scale` via the Tailwind plugin (to be added)
- Minimum readable size: `text-xs` (12px × scale). Nothing smaller in production UI.
- Stat numbers, headings: `text-lg` minimum

---

### Reading text vs Structural UI text

Font scale applies to TWO separate variables — not one:

```css
--font-scale: 1.125;      /* reading text — user controlled */
--font-scale-ui: 1.0;     /* structural text — always fixed at 1.0 */
```

| Category | Variable | Examples |
|---|---|---|
| **Reading text** ✅ scales | `--font-scale` | Captain names, organiser names, section headings, descriptions, stat numbers, body copy |
| **Structural UI text** ❌ fixed | `--font-scale-ui` | Pill labels (Sat/Sun, T20, 12:30), stat bar column headers, nav labels, date block (day/month/dayname), gap column label |

**Why:** Scaling structural text causes card distortion — pills overflow,
date blocks clip, column headers push into neighbours. Scaling reading text
gives users the outdoor legibility benefit without breaking any layouts.

**Rule:** When adding a new text element, decide which category it belongs to
before assigning a font size.


## Colour Theme System (planned — implement after Warm Light baseline)

### How it works
`data-theme` attribute on `<html>` swaps CSS variable sets.
Saved to `players.color_theme` (default: `warm-light`).

### Planned themes
| Key | Name | Feel |
|---|---|---|
| `warm-light` | Warm Light | Parchment + saffron — **current default** |
| `dark-classic` | Dark Classic | Original dark + gold |
| `high-contrast` | High Contrast | Pure white + black + amber — accessibility |
| `slate-teal` | Slate & Teal | Cool grey + teal — modern indoor |

---

## Component Patterns

### Captain name
Always render with `PlayerNameLink` component.
Colour: `text-gold-dim` (`#B45309`) + `font-semibold`.
If `cricheroes_url` is set on the player profile, wrap in `<a>` linking to it.

### Stat numbers (e.g. tournament totals)
`font-cinzel text-2xl font-bold` — never smaller than `text-lg`.

### Section labels / eyebrows
`font-rajdhani text-xs font-bold tracking-widest uppercase text-muted`
Never `text-[9px]` or `text-[10px]`.

### Status pills (Sat/Sun day badges)
- Sat: `bg-blue-100 text-blue-700 border border-blue-300`
- Sun: `bg-pink-100 text-pink-700 border border-pink-300`

### "Verified" badge (scorecard verification, `/matches/history`)
Scalloped-seal shape — two rounded squares (`rx=4`) offset 45° from each
other, overlaid to form an 8-point rosette, with a white checkmark path on
top. Fill `#059669` (emerald). This is the familiar Twitter/X verified
look, in the app's own success colour rather than Twitter blue. Use this
shape (not a bare `✓`/tick) anywhere a "this has been manually verified"
status needs an icon — see `VerifiedBadge` in
`src/components/matches/MatchHistoryClient.tsx` for the reference SVG, and
`features/post-match-scorecard.md` §14 for where it's used.

### Slot time / format pills
`bg-parchment-3 text-ink-3 border border-ink-5`

### Game row left accent strip
3px left border by status:
- Completed: `border-l-2 border-success`
- Scheduled: `border-l-2 border-gold`
- Unbooked: `border-l-2 border-neutral`

### Stat bar layout
Use 2-row layout instead of 5 cramped columns:
- Row 1: Total · Completed · Scheduled (3 cols)
- Row 2: Unbooked · Avg Gap (2 cols)

### WhatsApp / nudge banners
`bg-emerald-50 border border-emerald-200 text-emerald-700`

---

## Page-level background

Every page `<main>` must use:
```tsx
<main className="min-h-screen bg-parchment px-4 py-8 ...">
```
Not `bg-ink-1`, not `bg-zinc-900`.

Admin pages may retain dark sidebar but page content area uses `bg-parchment`.

---

## Checklist — when touching any page or component

Before submitting any code change, verify:

- [ ] No `bg-zinc-800`, `bg-zinc-900`, `bg-ink-1` on page backgrounds
- [ ] No `text-zinc-400`, `text-zinc-500`, `text-zinc-600` on light backgrounds
  (use `text-stone-*` equivalents instead)
- [ ] No hardcoded `text-[9px]` or `text-[10px]` font sizes
- [ ] Captain names use `PlayerNameLink` with `text-gold-dim font-semibold`
- [ ] Stat numbers are `text-lg` minimum
- [ ] `*-400` colour shades replaced with `*-600`/`*-700` for text on light bg
- [ ] Page `<main>` uses `bg-parchment`
- [ ] Nav bar (`SiteNav.tsx`) stays Warm Light (`bg-white`/`border-ink-5`) — do not re-darken it (changed September 2026, see `navigation.md` §4)

---

## Schema additions required (not yet implemented)

```sql
-- players table
ALTER TABLE players
  ADD COLUMN font_scale   numeric(4,3) NOT NULL DEFAULT 1.0
    CHECK (font_scale IN (0.875, 1.0, 1.125, 1.25)),
  ADD COLUMN color_theme  text NOT NULL DEFAULT 'warm-light'
    CHECK (color_theme IN ('warm-light', 'dark-classic', 'high-contrast', 'slate-teal'));
```

---

*Maintained by: Muthu, Spartans CC BLR · May 2026*
*Design direction approved: Option 1 Warm Light (Slate & Saffron)*
