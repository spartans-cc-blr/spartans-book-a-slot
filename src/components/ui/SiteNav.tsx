'use client'
import Link from 'next/link'
import { useState } from 'react'
import { useSession, signIn, signOut } from 'next-auth/react'
import { JerseyIcon } from '@/components/ui/JerseyIcon'
import { MobileTabBar, type MobileTabBarTheme } from '@/components/ui/MobileTabBar'
import { GenerateInviteItem } from '@/components/ui/GenerateInviteItem'
import { ThemeToggleNav } from '@/components/ui/ThemeToggle'
import { BackButton } from '@/components/ui/BackButton'

// Where a page's mobile "‹ Back" should land when the player arrived cold
// (no in-app history) — see features/back-navigation.md §2. Omit on
// bottom-tab destinations; they are where back lands, not somewhere to go
// back from.
export interface SiteNavBack {
  fallbackHref: string
  label: string
}

interface SiteNavProps {
  activePage?: string
  // Explicit per-page override for the mobile bottom tab bar's theme.
  // Normally omitted — both the nav bar above and the tab bar below follow
  // the signed-in visitor's own Light/Dark/System preference (see
  // ui-theme.md and useTheme()). A page whose own body content hasn't been
  // made theme-aware yet (e.g. /matches/history, still Warm-Light-only) can
  // still pass this to keep its tab bar pinned to match, regardless of the
  // visitor's global choice.
  mobileTabBarTheme?: MobileTabBarTheme
  // Back affordance rendered at the far left of the top row, at every width
  // (an installed PWA on a tablet has no browser chrome). See
  // features/back-navigation.md.
  back?: SiteNavBack
}

export function SiteNav({ activePage, mobileTabBarTheme, back }: SiteNavProps) {
  const [profileOpen,  setProfileOpen]  = useState(false)
  const [gcOpen,       setGcOpen]       = useState(false)
  const [matchesOpen,  setMatchesOpen]  = useState(false)
  const [captainsOpen, setCaptainsOpen] = useState(false)
  const [wranglerOpen, setWranglerOpen] = useState(false)
  const [statsOpen,    setStatsOpen]    = useState(false)
  const { data: session, status }     = useSession()

  const player     = session?.user as any
  const isLoggedIn = status === 'authenticated'
  const isExpelled = player?.playerStatus === 'expelled'
  const isAdmin    = !!player?.isAdmin
  const isGC       = !!player?.isGC || isAdmin
  const isCaptain  = !!player?.isCaptain
  const isWrangler = !!player?.isWrangler || isAdmin

  const links = [
    { href: 'https://spartanscricketclub.vercel.app', label: 'Club Site' },
    // Schedule only for public (signed-out) or admin — players use Fixtures
    ...(!isLoggedIn || isAdmin
      ? [{ href: '/schedule', label: 'Schedule', key: 'schedule' }]
      : []),
    ...(isLoggedIn && !isExpelled
      ? [{ href: '/dugout', label: 'The Dugout', key: 'dugout' }]
      : []),
    // Stats — its own dropdown now (Yours Statistically + Team Record),
    // rendered separately below alongside Matches / Captains' Corner.
    // Captains' Corner — its own dropdown now (Squad Selection + Unavailable
    // Dates), rendered separately below, not a flat link here.
    // Tournament Planner — captains, GC, admin
    ...(isCaptain || isGC || isAdmin
      ? [{ href: '/tournament-planner', label: 'Tournaments', key: 'planner' }]
      : []),
    // My Profile lives in the avatar menu — a second copy here pushed an
    // admin's row past the edge of an iPad in landscape.
  ]

  return (
    <>
    {/* transform-gpu + will-change-transform: forces this sticky nav onto its
        own GPU compositor layer, so iOS WebKit recomputes its position
        against the live viewport instead of occasionally leaving it painted
        at a stale scroll offset ("stuck" mid-page) — the same rendering bug
        class MobileTabBar.tsx's FIXED_LAYER_STYLE fixes for the bottom tab
        bar, here applied to a `position: sticky` element instead of `fixed`.
        [backface-visibility:hidden] (added September 2026) is the standard
        complementary hint paired with translateZ(0)/transform-gpu for this
        exact WebKit bug class — see FIXED_LAYER_STYLE's own comment in
        MobileTabBar.tsx for the same pairing there. See navigation.md
        §4.1's "Fixed tab bar detaching mid-scroll on iOS" note. */}
    {/* Spacer: the nav is position:fixed (a bare `sticky` failed to pin on
        iPad WebKit), so reserve its height in the document flow. */}
    <div className="h-14" aria-hidden="true" />
    <nav className="vt-site-nav bg-white/95 dark:bg-ink-2/95 backdrop-blur border-b border-[#D4C9B0] dark:border-ink-5 fixed inset-x-0 top-0 z-50 transform-gpu will-change-transform [backface-visibility:hidden] [-webkit-backface-visibility:hidden]">
      <div className="flex items-center px-5 md:px-8 xl:px-6 2xl:px-10 h-14">
        {/* Back — router.back() with in-app history, else the page's parent.
            Shown at every width: an installed PWA on an iPad (≥ md) has no
            browser chrome either, so hiding it on desktop widths stranded
            tablet users. */}
        {back && (
          <div className="mr-3 flex-none">
            <BackButton variant="nav" fallbackHref={back.fallbackHref} fallbackLabel={back.label} />
          </div>
        )}
        {/* Logo */}
        <Link href="/" className="flex items-center gap-2.5">
          <img src="/images/logo-64.png" alt="Spartans CC" className="w-8 h-8 object-contain" />
          <span className="font-cinzel font-bold text-gold tracking-[2px] text-[13px] hidden sm:block whitespace-nowrap">
            SPARTANS CC
          </span>
        </Link>

        {/* Desktop nav */}
        <div className="hidden xl:flex items-center ml-auto gap-0 whitespace-nowrap">
          {/* Matches submenu — desktop */}
          {isLoggedIn && !isExpelled && (
            <div className="relative"
              onMouseEnter={() => setMatchesOpen(true)}
              onMouseLeave={() => setMatchesOpen(false)}>
              <button
                className={`font-rajdhani text-xs font-semibold tracking-[0.5px] uppercase px-2 2xl:px-3 h-14 flex items-center gap-1 border-b-2 transition-all
                  ${activePage === 'fixtures' || activePage === 'matches'
                    ? 'text-gold border-crimson'
                    : 'text-[#78716C] dark:text-zinc-500 border-transparent hover:text-gold'}`}>
                Matches <span className="text-[8px] mt-0.5">▾</span>
              </button>
              {matchesOpen && (
                <div className="absolute top-14 left-0 w-44 bg-white dark:bg-ink-2 border border-[#D4C9B0] dark:border-ink-5 rounded-b shadow-xl z-50">
                  <Link href="/fixtures"
                    onClick={() => setMatchesOpen(false)}
                    className={`block px-4 py-3 font-rajdhani text-xs font-semibold tracking-wide uppercase transition-colors border-b border-[#D4C9B0] dark:border-ink-5
                      ${activePage === 'fixtures' ? 'text-gold bg-[#FEF3C7] dark:bg-ink-3' : 'text-[#44403C] dark:text-zinc-400 hover:text-gold hover:bg-[#F8F4EE] dark:hover:bg-ink-3'}`}>
                    🏏 Upcoming
                  </Link>
                  <Link href="/matches/history"
                    onClick={() => setMatchesOpen(false)}
                    className={`block px-4 py-3 font-rajdhani text-xs font-semibold tracking-wide uppercase transition-colors
                      ${activePage === 'matches' ? 'text-gold bg-[#FEF3C7] dark:bg-ink-3' : 'text-[#44403C] dark:text-zinc-400 hover:text-gold hover:bg-[#F8F4EE] dark:hover:bg-ink-3'}`}>
                    📜 Past Matches
                  </Link>
                </div>
              )}
            </div>
          )}

          {/* Captains' Corner submenu — desktop */}
          {(isCaptain || isAdmin) && (
            <div className="relative ml-1"
              onMouseEnter={() => setCaptainsOpen(true)}
              onMouseLeave={() => setCaptainsOpen(false)}>
              <button
                className={`font-rajdhani text-xs font-semibold tracking-[0.5px] uppercase px-2 2xl:px-3 h-14 flex items-center gap-1 border-b-2 transition-all
                  ${activePage === 'captains' || activePage === 'captains-unavailable' || activePage === 'captains-players' || activePage === 'captains-planning'
                    ? 'text-gold border-crimson'
                    : 'text-[#78716C] dark:text-zinc-500 border-transparent hover:text-gold'}`}>
                Captains' Corner <span className="text-[8px] mt-0.5">▾</span>
              </button>
              {captainsOpen && (
                <div className="absolute top-14 left-0 w-52 bg-white dark:bg-ink-2 border border-[#D4C9B0] dark:border-ink-5 rounded-b shadow-xl z-50">
                  <Link href="/captains-corner"
                    onClick={() => setCaptainsOpen(false)}
                    className={`block px-4 py-3 font-rajdhani text-xs font-semibold tracking-wide uppercase transition-colors border-b border-[#D4C9B0] dark:border-ink-5
                      ${activePage === 'captains' ? 'text-gold bg-[#FEF3C7] dark:bg-ink-3' : 'text-[#44403C] dark:text-zinc-400 hover:text-gold hover:bg-[#F8F4EE] dark:hover:bg-ink-3'}`}>
                    🏏 Squad Selection
                  </Link>
                  <Link href="/captains-corner/unavailable-dates"
                    onClick={() => setCaptainsOpen(false)}
                    className={`block px-4 py-3 font-rajdhani text-xs font-semibold tracking-wide uppercase transition-colors
                      ${activePage === 'captains-unavailable' ? 'text-gold bg-[#FEF3C7] dark:bg-ink-3' : 'text-[#44403C] dark:text-zinc-400 hover:text-gold hover:bg-[#F8F4EE] dark:hover:bg-ink-3'}`}>
                    🚫 Unavailable Dates
                  </Link>
                  <Link href="/captains-corner/my-players"
                    onClick={() => setCaptainsOpen(false)}
                    className={`block px-4 py-3 font-rajdhani text-xs font-semibold tracking-wide uppercase transition-colors border-t border-[#D4C9B0] dark:border-ink-5
                      ${activePage === 'captains-players' ? 'text-gold bg-[#FEF3C7] dark:bg-ink-3' : 'text-[#44403C] dark:text-zinc-400 hover:text-gold hover:bg-[#F8F4EE] dark:hover:bg-ink-3'}`}>
                    📈 My Players
                  </Link>
                  <Link href="/captains-corner/match-planning"
                    onClick={() => setCaptainsOpen(false)}
                    className={`block px-4 py-3 font-rajdhani text-xs font-semibold tracking-wide uppercase transition-colors border-t border-[#D4C9B0] dark:border-ink-5
                      ${activePage === 'captains-planning' ? 'text-gold bg-[#FEF3C7] dark:bg-ink-3' : 'text-[#44403C] dark:text-zinc-400 hover:text-gold hover:bg-[#F8F4EE] dark:hover:bg-ink-3'}`}>
                    🧭 Match Planning
                  </Link>
                  <Link href="/opponents"
                    onClick={() => setCaptainsOpen(false)}
                    className={`block px-4 py-3 font-rajdhani text-xs font-semibold tracking-wide uppercase transition-colors border-t border-[#D4C9B0] dark:border-ink-5
                      ${activePage === 'opponents' ? 'text-gold bg-[#FEF3C7] dark:bg-ink-3' : 'text-[#44403C] dark:text-zinc-400 hover:text-gold hover:bg-[#F8F4EE] dark:hover:bg-ink-3'}`}>
                    ⚔️ Opponents
                  </Link>
                </div>
              )}
            </div>
          )}


          {/* Stats submenu — desktop: player stats + team record */}
          {isLoggedIn && !isExpelled && (
            <div className="relative ml-1"
              onMouseEnter={() => setStatsOpen(true)}
              onMouseLeave={() => setStatsOpen(false)}>
              <button
                className={`font-rajdhani text-xs font-semibold tracking-[0.5px] uppercase px-2 2xl:px-3 h-14 flex items-center gap-1 border-b-2 transition-all
                  ${activePage === 'leaderboard' || activePage === 'team-stats' || activePage === 'players' || activePage === 'records'
                    ? 'text-gold border-crimson'
                    : 'text-[#78716C] dark:text-zinc-500 border-transparent hover:text-gold'}`}>
                Stats <span className="text-[8px] mt-0.5">▾</span>
              </button>
              {statsOpen && (
                <div className="absolute top-14 left-0 w-52 bg-white dark:bg-ink-2 border border-[#D4C9B0] dark:border-ink-5 rounded-b shadow-xl z-50">
                  <Link href="/leaderboard"
                    onClick={() => setStatsOpen(false)}
                    className={`block px-4 py-3 font-rajdhani text-xs font-semibold tracking-wide uppercase transition-colors border-b border-[#D4C9B0] dark:border-ink-5
                      ${activePage === 'leaderboard' ? 'text-gold bg-[#FEF3C7] dark:bg-ink-3' : 'text-[#44403C] dark:text-zinc-400 hover:text-gold hover:bg-[#F8F4EE] dark:hover:bg-ink-3'}`}>
                    📊 Yours Statistically
                  </Link>
                  <Link href="/team-stats"
                    onClick={() => setStatsOpen(false)}
                    className={`block px-4 py-3 font-rajdhani text-xs font-semibold tracking-wide uppercase transition-colors border-b border-[#D4C9B0] dark:border-ink-5
                      ${activePage === 'team-stats' ? 'text-gold bg-[#FEF3C7] dark:bg-ink-3' : 'text-[#44403C] dark:text-zinc-400 hover:text-gold hover:bg-[#F8F4EE] dark:hover:bg-ink-3'}`}>
                    🛡️ Team Record
                  </Link>
                  <Link href="/players"
                    onClick={() => setStatsOpen(false)}
                    className={`block px-4 py-3 font-rajdhani text-xs font-semibold tracking-wide uppercase transition-colors border-b border-[#D4C9B0] dark:border-ink-5
                      ${activePage === 'players' ? 'text-gold bg-[#FEF3C7] dark:bg-ink-3' : 'text-[#44403C] dark:text-zinc-400 hover:text-gold hover:bg-[#F8F4EE] dark:hover:bg-ink-3'}`}>
                    👤 Players
                  </Link>
                  <Link href="/records"
                    onClick={() => setStatsOpen(false)}
                    className={`block px-4 py-3 font-rajdhani text-xs font-semibold tracking-wide uppercase transition-colors
                      ${activePage === 'records' ? 'text-gold bg-[#FEF3C7] dark:bg-ink-3' : 'text-[#44403C] dark:text-zinc-400 hover:text-gold hover:bg-[#F8F4EE] dark:hover:bg-ink-3'}`}>
                    📖 Record Book
                  </Link>
                </div>
              )}
            </div>
          )}

          {links.map(item => (
            <Link key={item.label} href={item.href}
              className={`font-rajdhani text-xs font-semibold tracking-[0.5px] uppercase px-2 2xl:px-3 h-14 items-center border-b-2 transition-all
                ${item.key ? 'flex' : 'hidden 2xl:flex'}
                ${activePage === item.key ? 'text-gold border-crimson' : 'text-[#78716C] dark:text-zinc-500 border-transparent hover:text-gold'}`}>
              {item.label}
            </Link>
          ))}

          {/* GC submenu — desktop */}
          {isGC && (
            <div className="relative ml-1"
              onMouseEnter={() => setGcOpen(true)}
              onMouseLeave={() => setGcOpen(false)}>
              <button
                className={`font-rajdhani text-xs font-semibold tracking-[0.5px] uppercase px-2 2xl:px-3 h-14 flex items-center gap-1 border-b-2 transition-all
                  ${activePage === 'gc' || activePage === 'gc-finance' || activePage === 'gc-patterns' || activePage === 'invite'
                    ? 'text-gold border-gold'
                    : 'text-[#78716C] dark:text-zinc-500 border-transparent hover:text-gold'}`}>
                Council ⚖ <span className="text-[8px] mt-0.5">▾</span>
              </button>
              {gcOpen && (
                <div className="absolute top-14 left-0 w-52 bg-white dark:bg-ink-2 border border-[#D4C9B0] dark:border-ink-5 rounded-b shadow-xl z-50">
                  <Link href="/gc-review"
                    onClick={() => setGcOpen(false)}
                    className="flex items-center gap-2.5 px-4 py-3 font-rajdhani text-xs font-semibold tracking-wide uppercase text-[#44403C] dark:text-zinc-400 hover:text-gold hover:bg-[#F8F4EE] dark:hover:bg-ink-3 transition-colors border-b border-[#D4C9B0] dark:border-ink-5">
                    ⚖ Squad Review
                  </Link>
                  <Link href="/captains-corner/my-players"
                    onClick={() => setGcOpen(false)}
                    className="flex items-center gap-2.5 px-4 py-3 font-rajdhani text-xs font-semibold tracking-wide uppercase text-[#44403C] dark:text-zinc-400 hover:text-gold hover:bg-[#F8F4EE] dark:hover:bg-ink-3 transition-colors border-b border-[#D4C9B0] dark:border-ink-5">
                    📈 Captaincy Records
                  </Link>
                  <Link href="/gc/feedback"
                    onClick={() => setGcOpen(false)}
                    className="flex items-center gap-2.5 px-4 py-3 font-rajdhani text-xs font-semibold tracking-wide uppercase text-[#44403C] dark:text-zinc-400 hover:text-gold hover:bg-[#F8F4EE] dark:hover:bg-ink-3 transition-colors border-b border-[#D4C9B0] dark:border-ink-5">
                    📋 Feedback
                  </Link>
                  <Link href="/gc/availability-patterns"
                    onClick={() => setGcOpen(false)}
                    className="flex items-center gap-2.5 px-4 py-3 font-rajdhani text-xs font-semibold tracking-wide uppercase text-[#44403C] dark:text-zinc-400 hover:text-gold hover:bg-[#F8F4EE] dark:hover:bg-ink-3 transition-colors border-b border-[#D4C9B0] dark:border-ink-5">
                    🧭 Availability Patterns
                  </Link>
                  <Link href="/gc/finance"
                    onClick={() => setGcOpen(false)}
                    className="flex items-center gap-2.5 px-4 py-3 font-rajdhani text-xs font-semibold tracking-wide uppercase text-[#44403C] dark:text-zinc-400 hover:text-gold hover:bg-[#F8F4EE] dark:hover:bg-ink-3 transition-colors border-b border-[#D4C9B0] dark:border-ink-5">
                    🏦 Finance
                  </Link>
                  <Link href="/dugout/store-orders"
                    onClick={() => setGcOpen(false)}
                    className="flex items-center gap-2.5 px-4 py-3 font-rajdhani text-xs font-semibold tracking-wide uppercase text-[#44403C] dark:text-zinc-400 hover:text-gold hover:bg-[#F8F4EE] dark:hover:bg-ink-3 transition-colors border-b border-[#D4C9B0] dark:border-ink-5">
                    <JerseyIcon colour="gold" size={16} />
                    Store Orders
                  </Link>
                  <Link href="/wrangler/grounds"
                    onClick={() => setGcOpen(false)}
                    className="flex items-center gap-2.5 px-4 py-3 font-rajdhani text-xs font-semibold tracking-wide uppercase text-[#44403C] dark:text-zinc-400 hover:text-gold hover:bg-[#F8F4EE] dark:hover:bg-ink-3 transition-colors border-b border-[#D4C9B0] dark:border-ink-5">
                    📍 Grounds
                  </Link>
                  <Link href="/opponents"
                    onClick={() => setGcOpen(false)}
                    className="flex items-center gap-2.5 px-4 py-3 font-rajdhani text-xs font-semibold tracking-wide uppercase text-[#44403C] dark:text-zinc-400 hover:text-gold hover:bg-[#F8F4EE] dark:hover:bg-ink-3 transition-colors border-b border-[#D4C9B0] dark:border-ink-5">
                    ⚔️ Opponents
                  </Link>
                  <GenerateInviteItem />
                </div>
              )}
            </div>
          )}

          {/* Wrangler submenu — desktop */}
          {isWrangler && (
            <div className="relative ml-1"
              onMouseEnter={() => setWranglerOpen(true)}
              onMouseLeave={() => setWranglerOpen(false)}>
              <button
                className={`font-rajdhani text-xs font-semibold tracking-[0.5px] uppercase px-2 2xl:px-3 h-14 flex items-center gap-1 border-b-2 transition-all
                  ${activePage === 'wrangler'
                    ? 'text-gold border-gold'
                    : 'text-[#78716C] dark:text-zinc-500 border-transparent hover:text-gold'}`}>
                Wrangler ⚒ <span className="text-[8px] mt-0.5">▾</span>
              </button>
              {wranglerOpen && (
                <div className="absolute top-14 left-0 w-52 bg-white dark:bg-ink-2 border border-[#D4C9B0] dark:border-ink-5 rounded-b shadow-xl z-50">
                  <Link href="/wrangler/backfill-squad"
                    onClick={() => setWranglerOpen(false)}
                    className="flex items-center gap-2.5 px-4 py-3 font-rajdhani text-xs font-semibold tracking-wide uppercase text-[#44403C] dark:text-zinc-400 hover:text-gold hover:bg-[#F8F4EE] dark:hover:bg-ink-3 transition-colors border-b border-[#D4C9B0] dark:border-ink-5">
                    🧩 Squad Backfill
                  </Link>
                  <Link href="/wrangler/grounds"
                    onClick={() => setWranglerOpen(false)}
                    className="flex items-center gap-2.5 px-4 py-3 font-rajdhani text-xs font-semibold tracking-wide uppercase text-[#44403C] dark:text-zinc-400 hover:text-gold hover:bg-[#F8F4EE] dark:hover:bg-ink-3 transition-colors border-b border-[#D4C9B0] dark:border-ink-5">
                    📍 Grounds
                  </Link>
                  <Link href="/wrangler/commentary"
                    onClick={() => setWranglerOpen(false)}
                    className="flex items-center gap-2.5 px-4 py-3 font-rajdhani text-xs font-semibold tracking-wide uppercase text-[#44403C] dark:text-zinc-400 hover:text-gold hover:bg-[#F8F4EE] dark:hover:bg-ink-3 transition-colors border-b border-[#D4C9B0] dark:border-ink-5">
                    📊 Commentary
                  </Link>
                  <Link href="/opponents"
                    onClick={() => setWranglerOpen(false)}
                    className="flex items-center gap-2.5 px-4 py-3 font-rajdhani text-xs font-semibold tracking-wide uppercase text-[#44403C] dark:text-zinc-400 hover:text-gold hover:bg-[#F8F4EE] dark:hover:bg-ink-3 transition-colors">
                    ⚔️ Opponents
                  </Link>
                </div>
              )}
            </div>
          )}

          {isAdmin && (
            <Link href="/admin"
              className="ml-3 whitespace-nowrap font-rajdhani text-xs font-bold tracking-widest uppercase bg-crimson hover:bg-crimson-dark text-white px-4 py-2 rounded transition-colors">
              Admin ⚙
            </Link>
          )}

          {/* Auth button — desktop */}
          <div className="ml-3 2xl:ml-4 relative">
            {!isLoggedIn ? (
              <button onClick={() => signIn('google')}
                className="font-rajdhani text-xs font-bold tracking-wide border border-gold-dim text-gold hover:bg-gold/10 px-4 py-2 rounded transition-colors flex items-center gap-2">
                <GoogleIcon /> Sign in
              </button>
            ) : (
              <button onClick={() => setProfileOpen(v => !v)}
                className="flex items-center gap-2 hover:opacity-80 transition-opacity">
                <img
                  src={player?.photoUrl ?? player?.image ?? '/default-avatar.png'}
                  alt={player?.playerName ?? player?.name ?? ''}
                  className="w-7 h-7 rounded-full object-cover border border-gold-dim"
                />
                <span className="hidden 2xl:block font-rajdhani text-xs text-[#44403C] dark:text-zinc-400 max-w-[100px] truncate">
                  {player?.playerName ?? player?.name?.split(' ')[0]}
                </span>
              </button>
            )}

            {/* Profile dropdown */}
            {profileOpen && isLoggedIn && (
              <div className="absolute right-0 top-10 w-48 bg-white dark:bg-ink-2 border border-[#D4C9B0] dark:border-ink-5 rounded shadow-xl z-50">
                <div className="px-4 py-3 border-b border-[#D4C9B0] dark:border-ink-5">
                  <p className="font-rajdhani text-xs font-bold text-[#1C1917] dark:text-parchment truncate">
                    {player?.playerName ?? player?.name}
                  </p>
                  <p className="font-rajdhani text-[10px] text-[#78716C] dark:text-zinc-500 truncate">{player?.email}</p>
                  {player?.isCaptain && (
                    <span className="font-rajdhani text-[9px] font-bold bg-gold/10 border border-gold-dim text-gold px-1.5 py-0.5 rounded mt-1 inline-block">
                      CAPTAIN
                    </span>
                  )}
                  {player?.isGC && !player?.isAdmin && (
                    <span className="font-rajdhani text-[9px] font-bold bg-sky-50 dark:bg-sky-900/40 border border-sky-300 dark:border-sky-700 text-sky-700 dark:text-sky-400 px-1.5 py-0.5 rounded mt-1 inline-block ml-1">
                      GC
                    </span>
                  )}
                </div>
                {player?.playerId && !isExpelled && (
                  <Link href="/profile" onClick={() => setProfileOpen(false)}
                    className="block px-4 py-2.5 font-rajdhani text-xs text-[#44403C] dark:text-zinc-400 hover:text-gold hover:bg-[#F8F4EE] dark:hover:bg-ink-3 transition-colors">
                    My Profile
                  </Link>
                )}
                {player?.playerId && !isExpelled && (
                  <Link href="/wallet" onClick={() => setProfileOpen(false)}
                    className="block px-4 py-2.5 font-rajdhani text-xs text-[#44403C] dark:text-zinc-400 hover:text-gold hover:bg-[#F8F4EE] dark:hover:bg-ink-3 transition-colors">
                    💰 My Wallet
                  </Link>
                )}
                {isExpelled && (
                  <div className="px-4 py-2.5 font-rajdhani text-xs text-[#B91C1C] dark:text-red-400">
                    Account suspended
                  </div>
                )}
                {!player?.playerId && !isExpelled && (
                  <Link href="/join" onClick={() => setProfileOpen(false)}
                    className="block px-4 py-2.5 font-rajdhani text-xs text-[#44403C] dark:text-zinc-400 hover:text-gold hover:bg-[#F8F4EE] dark:hover:bg-ink-3 transition-colors">
                    Complete Registration
                  </Link>
                )}
                <ThemeToggleNav />
                <button onClick={() => { signOut(); setProfileOpen(false) }}
                  className="w-full text-left px-4 py-2.5 font-rajdhani text-xs text-[#78716C] dark:text-zinc-500 hover:text-[#44403C] dark:hover:text-zinc-300 hover:bg-[#F8F4EE] dark:hover:bg-ink-3 transition-colors border-t border-[#D4C9B0] dark:border-ink-5">
                  Sign out
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Mobile: profile shortcut + auth (nav destinations live in the bottom tab bar) */}
        <div className="xl:hidden ml-auto flex items-center gap-3">
          {isAdmin && (
            <Link href="/admin" className="font-rajdhani text-xs font-bold text-crimson">Admin</Link>
          )}
          {isGC && !isAdmin && (
            <Link href="/gc-review" className="font-rajdhani text-xs font-bold text-gold">GC</Link>
          )}
          {isLoggedIn ? (
            <Link href={isExpelled ? '/profile' : player?.playerId ? '/profile' : '/join'} aria-label={player?.playerId && !isExpelled ? 'My profile' : isExpelled ? 'Account' : 'Complete registration'}>
              <img
                src={player?.photoUrl ?? player?.image ?? '/default-avatar.png'}
                alt=""
                className="w-7 h-7 rounded-full object-cover border border-gold-dim"
              />
            </Link>
          ) : (
            <button onClick={() => signIn('google')}
              className="font-rajdhani text-[10px] font-bold text-gold border border-gold-dim px-2 py-1 rounded">
              Sign in
            </button>
          )}
        </div>
      </div>
    </nav>

    <MobileTabBar
      activePage={activePage}
      isLoggedIn={isLoggedIn}
      isExpelled={isExpelled}
      isAdmin={isAdmin}
      isGC={isGC}
      isCaptain={isCaptain}
      isWrangler={isWrangler}
      playerId={player?.playerId ?? null}
      theme={mobileTabBarTheme}
    />
    </>
  )
}

function GoogleIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24">
      <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
      <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
      <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z"/>
      <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/>
    </svg>
  )
}