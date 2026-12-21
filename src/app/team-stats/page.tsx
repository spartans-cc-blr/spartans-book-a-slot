// /team-stats — "Team Record": Spartans' own win/loss record, sliced by
// tournament, ground, opponent (with marquee head-to-head), format,
// league/knockout, defending/chasing, toss, captain, year, month and slot,
// plus headline records and current form. See features/team-stats.md.
//
// Server Component, same access gate as /leaderboard (any signed-in,
// non-expelled member). One fetch (getTeamMatches) then pure in-memory
// slicing — see src/lib/teamStats.ts for why. Themed with the shared
// --stats-* tokens so this and Yours Statistically read as one stats area.

import { redirect } from 'next/navigation'
import Link from 'next/link'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { SiteNav } from '@/components/ui/SiteNav'
import { TeamFilterShell, SplitByRow } from '@/components/team/TeamFilterPanel'
import { TeamSplitTable, FormPills, MatchList } from '@/components/team/TeamSplitTable'
import { StatsSegmentedTabs } from '@/components/stats/StatsSegmentedTabs'
import {
  getTeamMatches, applyFilters, summarize, recentForm, currentStreak, splitByNested, computeRecords,
  filterOptions, sortNewestFirst, splitTournamentRowsByStatus, splitOpponentRowsByMarquee,
} from '@/lib/teamStats'
import { toTeamFilters, parseTeamFilterState, type TeamStatsRawSearchParams } from '@/lib/teamStatsFilters'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Team Record — Spartans CC' }
export const revalidate = 0

export default async function TeamStatsPage({ searchParams }: { searchParams?: TeamStatsRawSearchParams }) {
  const session = await getServerSession(authOptions)
  const user = session?.user as any
  if (!session) {
    const qs = new URLSearchParams(Object.entries(searchParams ?? {}).filter(([, v]) => v !== undefined) as [string, string][]).toString()
    redirect(`/login?callbackUrl=${encodeURIComponent('/team-stats' + (qs ? `?${qs}` : ''))}`)
  }
  if (user?.playerStatus === 'expelled') redirect('/')

  const canManageOpponents = !!user?.isCaptain || !!user?.isGC || !!user?.isWrangler || !!user?.isAdmin
  // Comparing captains' win rates against each other is exactly the kind
  // of thing that can stir up drama in the player community if it's open
  // to everyone — restricted to captains, GC and admin. See §3.6 in the
  // feature doc. This is the one server-side gate that decides it; the
  // filter/split UI just mirrors whatever it resolves to.
  const canUseCaptainDimension = !!user?.isCaptain || !!user?.isGC || !!user?.isAdmin

  const all = await getTeamMatches()
  const options = filterOptions(all)

  // Pre-filters to the current season by default, every dimension is
  // multi-select, and the Captain dimension is re-validated against the
  // same server-side gate `by`/`then` use — see parseTeamFilterState()'s
  // own header comment and features/team-stats.md §3.6/§3.8.
  const state = parseTeamFilterState(searchParams, options, canUseCaptainDimension)

  const matches = applyFilters(all, toTeamFilters(state))

  const summary = summarize(matches)
  const form = recentForm(matches, 5)
  const streak = currentStreak(matches)
  const rows = splitByNested(matches, state.by, state.then)
  // Tournament split only — one running-tournaments table, then a separate
  // finished-tournaments one below it, instead of mixing both under a
  // single Win %-sorted list. See §3.7 in the feature doc.
  const tournamentSplit = state.by === 'tournament' ? splitTournamentRowsByStatus(rows) : null
  const records = computeRecords(matches)
  // Opponent split only — marquee rivals get their own table, the rest of
  // the opponents a second one (no overlap), each alphabetical by team name.
  // Partitioned from `rows` so a "then by" breakdown applies to both.
  const opponentSplit = state.by === 'opponent' ? splitOpponentRowsByMarquee(rows) : null
  const marquee = opponentSplit?.marquee ?? []
  const anyMarqueeDefined = all.some(m => m.isMarquee)
  const unlinkedCount = new Set(matches.filter(m => !m.opponentId).map(m => m.opponentName.toLowerCase())).size
  const recent = sortNewestFirst(matches).slice(0, 5)

  return (
    <div className="min-h-screen bg-[var(--stats-shell-bg)] dark:bg-ink grain">
      <SiteNav activePage="team-stats" back={{ fallbackHref: '/', label: 'Home' }} />

      <main>

      <div className="bg-[var(--stats-card-bg)] dark:bg-ink-2 border-b border-[var(--stats-divider)] dark:border-ink-4 px-5 md:px-8 lg:px-10 py-7 relative overflow-hidden">
        <div className="absolute -top-8 -right-8 w-48 h-48 rounded-full pointer-events-none"
          style={{ background: 'radial-gradient(circle, rgba(201,168,76,0.1) 0%, transparent 70%)' }} />
        <p className="text-[var(--stats-accent)] dark:text-gold text-xs font-rajdhani font-semibold tracking-[3px] uppercase mb-2 flex items-center gap-2">
          <span className="w-4 h-px bg-[var(--stats-accent)] dark:bg-gold inline-block" />
          Performance
        </p>
        <h1 className="font-cinzel text-2xl md:text-3xl font-bold text-[var(--stats-text)] dark:text-parchment tracking-wide">Team Record</h1>
        <StatsSegmentedTabs active="team" />
      </div>

      <div className="px-5 md:px-8 lg:px-10 py-6">
        <TeamFilterShell state={state} options={options} matches={all} canUseCaptainDimension={canUseCaptainDimension}>

        {/* Headline strip */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-3">
          <Stat label="Played" value={String(summary.played)} />
          <Stat label="Won" value={String(summary.won)} tone="win" />
          <Stat label="Lost" value={String(summary.lost)} tone="loss" />
          <Stat label="Win %" value={summary.winPct === null ? '–' : `${summary.winPct}%`} sub={summary.tied + summary.nr > 0 ? `${summary.tied} tied · ${summary.nr} no result` : undefined} />
        </div>
        <div className="bg-[var(--stats-card-bg)] dark:bg-ink-3 border border-[var(--stats-card-border)] dark:border-ink-5 rounded-lg px-4 py-3 mb-6 flex flex-wrap items-center gap-x-6 gap-y-2">
          <div className="flex items-center gap-3">
            <span className="font-rajdhani text-[10px] font-bold tracking-widest uppercase text-[var(--stats-text-muted)] dark:text-zinc-500">Current form</span>
            <FormPills form={form} size="lg" />
          </div>
          {streak && (
            <span className="font-rajdhani text-sm text-[var(--stats-text-2)] dark:text-zinc-300">
              Streak: <span className={`font-bold ${streak.letter === 'W' ? 'text-emerald-600 dark:text-emerald-400' : streak.letter === 'L' ? 'text-red-600 dark:text-red-400' : 'text-amber-600 dark:text-amber-400'}`}>
                {streak.length} {streak.letter === 'W' ? 'win' : streak.letter === 'L' ? 'loss' : 'tie'}{streak.length === 1 ? '' : streak.letter === 'L' ? 'es' : 's'}
              </span>
            </span>
          )}
          <span className="font-rajdhani text-xs text-[var(--stats-text-faint)] dark:text-zinc-600 ml-auto">Most recent first</span>
        </div>

        {/* Recent matches */}
        {recent.length > 0 && (
          <section className="mb-6">
            <SectionHeading title="Recent matches" link={{ href: '/matches/history?month=all', label: 'Match history →' }} />
            <div className="bg-[var(--stats-card-bg)] dark:bg-ink-3 border border-[var(--stats-card-border)] dark:border-ink-5 rounded-lg overflow-hidden">
              <MatchList matches={recent} />
            </div>
          </section>
        )}

        {/* Records */}
        {records.length > 0 && (
          <section className="mb-6">
            <SectionHeading title="Records" />
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {records.map(r => (
                <Link key={r.title} href={`/matches/history/${r.match.bookingId}`}
                  className="bg-[var(--stats-card-bg)] dark:bg-ink-3 border border-[var(--stats-card-border)] dark:border-ink-5 rounded-lg px-4 py-3 hover:border-[var(--stats-accent-dim)] dark:hover:border-gold-dim transition-colors">
                  <p className="font-rajdhani text-[10px] font-bold tracking-widest uppercase text-[var(--stats-text-muted)] dark:text-zinc-500">{r.title}</p>
                  <p className="font-cinzel text-xl font-bold text-[var(--stats-accent)] dark:text-gold mt-1">{r.value}</p>
                  <p className="font-rajdhani text-xs text-[var(--stats-text-2)] dark:text-zinc-400 mt-1 truncate">vs {r.match.opponentLabel}</p>
                  <p className="font-rajdhani text-[11px] text-[var(--stats-text-faint)] dark:text-zinc-600 truncate">{r.match.tournamentName ?? '—'} · {r.match.gameDate}</p>
                </Link>
              ))}
            </div>
          </section>
        )}

        {/* Split by / Then by, the marquee highlight (opponent split only), then the table */}
        <section className="mb-6">
          <SplitByRow state={state} canUseCaptainDimension={canUseCaptainDimension} />

          {state.by === 'opponent' && (marquee.length > 0 || (canManageOpponents && !anyMarqueeDefined)) && (
            <div className="mb-4">
              <SectionHeading title="Marquee opponents" />
              {marquee.length > 0 ? (
                <TeamSplitTable rows={marquee} hideMarqueeBadge showOpponentInMatches={false} />
              ) : (
                <p className="font-rajdhani text-sm text-[var(--stats-text-muted)] dark:text-zinc-500">
                  No marquee opponents yet — mark the rivals you care about on <Link href="/opponents" className="text-[var(--stats-accent)] dark:text-gold underline decoration-dotted">Manage opponents</Link> and they&rsquo;ll show here.
                </p>
              )}
            </div>
          )}

          {tournamentSplit ? (
            rows.length === 0 ? (
              <TeamSplitTable rows={[]} />
            ) : (
              <>
                {tournamentSplit.ongoing.length > 0 && (
                  <div className="mb-4">
                    <SectionHeading title="Ongoing" />
                    <TeamSplitTable rows={tournamentSplit.ongoing} />
                  </div>
                )}
                {tournamentSplit.completed.length > 0 && (
                  <div>
                    <SectionHeading title="Completed" />
                    <TeamSplitTable rows={tournamentSplit.completed} />
                  </div>
                )}
              </>
            )
          ) : opponentSplit ? (
            (opponentSplit.others.length > 0 || marquee.length === 0) && (
              <div>
                {marquee.length > 0 && <SectionHeading title="Other opponents" />}
                <TeamSplitTable rows={opponentSplit.others} showOpponentInMatches={false} />
              </div>
            )
          ) : (
            <TeamSplitTable rows={rows} showOpponentInMatches={state.by !== 'opponent'} />
          )}
          {state.by === 'opponent' && unlinkedCount > 0 && (
            <p className="font-rajdhani text-xs text-[var(--stats-text-muted)] dark:text-zinc-500 mt-2">
              {unlinkedCount} {unlinkedCount === 1 ? 'spelling is' : 'spellings are'} not yet linked to an opponent — rows marked <span className="font-bold uppercase tracking-widest text-[10px]">unlinked</span> group by the exact spelling on the booking.{' '}
              {canManageOpponents
                ? <Link href="/opponents" className="font-semibold text-[var(--stats-accent)] dark:text-gold hover:underline">⚔️ Manage opponents →</Link>
                : 'Captains, GC and wranglers can link them on Manage opponents.'}
            </p>
          )}
        </section>

        <p className="font-rajdhani text-xs text-[var(--stats-text-muted)] dark:text-zinc-500 text-center mt-8 px-4">
          Covers every confirmed Hub booking whose CricHeroes scorecard has synced. Win % excludes no-results. Defending/chasing and toss splits come from the scorecard&rsquo;s toss line; League/Knockout from the booking&rsquo;s stage flag (unclassified games count as league); One Day/Regular from the tournament&rsquo;s One Day Tournament checkbox; Pitch Type from the ground&rsquo;s own classification, set on Grounds by a wrangler/admin (unclassified grounds group under &ldquo;Not set&rdquo;). Practice games are excluded unless the &ldquo;Practice games&rdquo; filter is added.
        </p>
        </TeamFilterShell>
      </div>

      </main>

      <footer className="border-t border-[var(--stats-divider)] dark:border-ink-4 py-5 text-center font-rajdhani text-xs text-[var(--stats-text-faint)] dark:text-zinc-600 mt-8">
        © 2026 <span className="text-[var(--stats-accent-dim)] dark:text-gold-dim">Spartans Cricket Club</span> · Bengaluru · Est. 2014
      </footer>
    </div>
  )
}

function Stat({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: 'win' | 'loss' }) {
  const colour = tone === 'win' ? 'text-emerald-600 dark:text-emerald-400' : tone === 'loss' ? 'text-red-600 dark:text-red-400' : 'text-[var(--stats-accent)] dark:text-gold'
  return (
    <div className="bg-[var(--stats-card-bg)] dark:bg-ink-3 border border-[var(--stats-card-border)] dark:border-ink-5 rounded-lg px-4 py-3">
      <p className="font-rajdhani text-[10px] font-bold tracking-widest uppercase text-[var(--stats-text-muted)] dark:text-zinc-500">{label}</p>
      <p className={`font-cinzel text-2xl font-bold mt-1 ${colour}`}>{value}</p>
      {sub && <p className="font-rajdhani text-[11px] text-[var(--stats-text-faint)] dark:text-zinc-600 mt-0.5">{sub}</p>}
    </div>
  )
}

function SectionHeading({ title, link }: { title: string; link?: { href: string; label: string } }) {
  return (
    <div className="flex items-baseline justify-between mb-2">
      <h2 className="font-rajdhani text-xs font-bold tracking-[3px] uppercase text-[var(--stats-text-muted)] dark:text-zinc-500">{title}</h2>
      {link && <Link href={link.href} className="font-rajdhani text-xs font-semibold text-[var(--stats-accent)] dark:text-gold hover:underline">{link.label}</Link>}
    </div>
  )
}
