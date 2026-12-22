import { redirect } from 'next/navigation'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { createServiceClient } from '@/lib/supabase'
import { getLeaderboard, getFilterOptions, getAvailableMonths, getPerformances, getTopScorersByBattingPosition, getPartnershipLeaders, getBreakthroughLeaders, getBowlingPhaseLeaders } from '@/lib/playerStats'
import { SiteNav } from '@/components/ui/SiteNav'
import { LeaderboardFilters, type LeaderboardCategory, type Format, type InningsKey } from '@/components/leaderboard/LeaderboardFilters'
import { LeaderboardTable } from '@/components/leaderboard/LeaderboardTable'
import { BattingPositionLeaders } from '@/components/leaderboard/BattingPositionLeaders'
import { BowlingControlLeaders } from '@/components/leaderboard/BowlingControlLeaders'
import { PitchTypeTabs } from '@/components/leaderboard/PitchTypeTabs'
import { PhaseTabs } from '@/components/leaderboard/PhaseTabs'
import { PartnershipLeadersView } from '@/components/leaderboard/PartnershipLeaders'
import { BreakthroughLeadersView } from '@/components/leaderboard/BreakthroughLeaders'
import { LeaderboardMilestones } from '@/components/leaderboard/LeaderboardMilestones'
import { LeaderboardMonthly } from '@/components/leaderboard/LeaderboardMonthly'
import { LeaderboardGlossary } from '@/components/leaderboard/LeaderboardGlossary'
import { StatsSegmentedTabs } from '@/components/stats/StatsSegmentedTabs'
import { CricHeroesIcon } from '@/components/matches/ScorecardVerifyPanel'
import { buildOverallGlossary, buildMonthlyGlossary, buildDetailedGlossary, buildPartnershipsGlossary, buildBreakthroughsGlossary, detailedGlossaryTitle } from '@/lib/leaderboardGlossary'
import { getMonthSyncStatus } from '@/lib/monthlyRecognition'
import { availablePhases, isPhaseKey, itemsForPhase, itemsFromRows, itemsFromPhaseTotals, isFullyCovered, stackedAllPasses, PHASE_FULL_MIN_BALLS, PHASE_MIN_BALLS } from '@/lib/bowlingPhaseLeaders'
import { PHASE_KEYS, PHASE_LABEL, phaseRangeLabel } from '@/lib/ballByBall'
import { MIN_BALLS_FOR_ECONOMY } from '@/lib/leaderboardMilestones'
import { isSmallSampleScope, matchesEvent, parseEvent, parseStage } from '@/lib/leaderboardScope'
import type { PitchType } from '@/types'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Yours Statistically — Spartans CC' }
export const revalidate = 0

function isCategory(v: string | undefined): v is LeaderboardCategory {
  return v === 'overall' || v === 'monthly' || v === 'batting' || v === 'bowling' || v === 'fielding' || v === 'mvp' || v === 'partnerships' || v === 'breakthroughs'
}

function currentMonthStr(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

function monthLabel(m: string): string {
  const [y, mo] = m.split('-').map(Number)
  return new Date(Date.UTC(y, mo - 1, 1)).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' })
}

function isPitchType(v: string | undefined): v is PitchType {
  return v === 'Matted' || v === 'Astro' || v === 'Turf'
}

export default async function LeaderboardPage({
  searchParams,
}: {
  searchParams?: { year?: string; month?: string; tournament?: string; ground?: string; category?: string; format?: string; innings?: string; stage?: string; event?: string; pitch?: string; phase?: string }
}) {
  const session = await getServerSession(authOptions)
  const user = session?.user as any

  // Preserve the deep link (month/category etc.) through sign-in — a
  // Monthly Recognition link shared to WhatsApp is often opened signed-out,
  // and without this an unauthenticated visitor lands on '/' after signing
  // in instead of back on the specific month they were sent. See
  // src/app/login/page.tsx for the other half of this.
  if (!session) {
    const qs = new URLSearchParams(
      Object.entries(searchParams ?? {}).filter(([, v]) => v !== undefined) as [string, string][]
    ).toString()
    redirect(`/login?callbackUrl=${encodeURIComponent('/leaderboard' + (qs ? `?${qs}` : ''))}`)
  }
  if (user?.playerStatus === 'expelled') redirect('/')

  const currentYear = new Date().getFullYear()
  const yearParam = searchParams?.year
  const year: number | 'all' = yearParam === 'all' ? 'all' : (Number(yearParam) || currentYear)
  const category: LeaderboardCategory = isCategory(searchParams?.category) ? searchParams!.category as LeaderboardCategory : 'overall'

  // Clamped to the current month — a hand-edited URL (?month=2026-12)
  // shouldn't be able to request a month that hasn't happened yet.
  const monthParam = searchParams?.month
  const requestedMonth = monthParam && /^\d{4}-\d{2}$/.test(monthParam) ? monthParam : currentMonthStr()
  const month = requestedMonth > currentMonthStr() ? currentMonthStr() : requestedMonth

  // Format is checkboxes, not a single-select: only a strict one-format
  // restriction is ever encoded in the URL (see LeaderboardFilters' toggle
  // logic) — both checked, or the param absent/invalid, both mean "no
  // restriction" and are treated identically.
  const formatParam = searchParams?.format
  const restrictedFormats: Format[] | undefined = formatParam === 'T20' || formatParam === 'T30' ? [formatParam] : undefined
  const formats: Set<Format> = new Set(restrictedFormats ?? (['T20', 'T30'] as Format[]))

  // Defending/Chasing — same both-checked-means-no-restriction convention
  // as Format. Only ever surfaced (and therefore only ever meaningful) on
  // Detailed → MVP; a hand-edited URL setting it alongside another
  // category is simply ignored rather than silently scoping a table the
  // control isn't shown next to.
  const inningsParam = searchParams?.innings
  const restrictedInnings: InningsKey[] | undefined =
    inningsParam === 'defending' || inningsParam === 'chasing' ? [inningsParam] : undefined
  const innings: Set<InningsKey> = new Set(restrictedInnings ?? (['defending', 'chasing'] as InningsKey[]))

  // League/Knockout and One Day/Regular — apply to every view, like Format.
  const stage = parseStage(searchParams?.stage)
  const event = parseEvent(searchParams?.event)

  // Tournament/Ground option lists are themselves scoped by the current
  // Format selection, so picking T20-only immediately narrows both
  // dropdowns to tournaments/grounds that actually have a T20 match.
  const supabase = createServiceClient()
  const [{ tournaments: allTournaments, grounds }, availableMonths, myCricheroesUrl] = await Promise.all([
    getFilterOptions(restrictedFormats),
    getAvailableMonths(),
    user?.playerId
      ? supabase.from('players').select('cricheroes_url').eq('id', user.playerId).single()
          .then(({ data }) => data?.cricheroes_url ?? null)
      : Promise.resolve(null),
  ])

  // Only offer tournaments of the chosen type, so One Day + a regular
  // tournament can't be combined into a guaranteed-empty view.
  const tournaments = allTournaments.filter(t => matchesEvent(t.isOneDay, event))

  // Year dropdown — derived from the same real match data `availableMonths`
  // already carries, instead of a fixed "current year + 2 back" list. That
  // hardcoded list is what silently hid every season before 2024 here while
  // Team Record's own Season filter (derived straight from match data, see
  // filterOptions() in teamStatsCore.ts) already went back to 2019 — see
  // features/leaderboard.md for the full incident note.
  const availableYears = Array.from(new Set(availableMonths.map(m => Number(m.slice(0, 4)))))
  if (!availableYears.includes(currentYear)) availableYears.push(currentYear)
  availableYears.sort((a, b) => b - a)

  const tournamentParam = searchParams?.tournament && searchParams.tournament !== 'all' ? searchParams.tournament : 'all'
  const groundParam = searchParams?.ground && searchParams.ground !== 'all' ? searchParams.ground : 'all'
  // If a previously-selected Tournament/Ground falls outside the current
  // Format-scoped list (e.g. it only ever played T30 and the captain just
  // restricted to T20), fall back to "All" rather than showing a <select>
  // with no matching option or silently querying an inconsistent combo.
  const tournamentId = tournamentParam === 'all' || tournaments.some(t => t.id === tournamentParam) ? tournamentParam : 'all'
  const groundId = groundParam === 'all' || grounds.some(g => g.id === groundParam) ? groundParam : 'all'
  const tournamentName = tournamentId === 'all' ? null : (tournaments.find(t => t.id === tournamentId)?.name ?? null)
  const groundName = groundId === 'all' ? null : (grounds.find(g => g.id === groundId)?.name ?? null)

  // Monthly is scoped by month alone (no tournament/ground — see
  // LeaderboardFilters' Honor Board treatment); every other view keeps the
  // existing year/tournament/ground/format scoping.
  const overallFilters = {
    year: year === 'all' ? undefined : year,
    tournamentId: tournamentId === 'all' ? undefined : tournamentId,
    groundId: groundId === 'all' ? undefined : groundId,
    formats: restrictedFormats,
    stage,
    event,
    innings: category === 'mvp' ? restrictedInnings?.[0] : undefined,
  }

  // Pitch Type tabs (Detailed → Bat/Bowl only) — see PitchTypeTabs.tsx.
  // Only shown, and only ever applied, when no Tournament/Ground is already
  // selected: a tournament already pins one specific pitch_type (or none at
  // all), so a second, independent pitch filter alongside it would either be
  // redundant or silently contradict the tournament's own surface. Same
  // "no 'not set' bucket, All/Matted/Astro/Turf only" convention Team
  // Record's own Pitch Type filter already uses — see features/team-stats.md §6.
  const pitchParam = searchParams?.pitch
  const pitch: PitchType | 'all' = isPitchType(pitchParam) ? pitchParam : 'all'
  const showPitchTabs = (category === 'batting' || category === 'bowling') && tournamentId === 'all' && groundId === 'all'
  const pitchType: PitchType | undefined = showPitchTabs && pitch !== 'all' ? pitch : undefined

  // Individual centuries/5-wicket-haul lists for the Overall tab's bands —
  // fetched for a specific year (not "All Time") or whenever a
  // Tournament/Ground filter is active (scoped), matching the same scope as
  // `rows` below. Neither condition met ("All Time", no scope) keeps the
  // plain tied-cards Most 100s/50s treatment instead.
  const scoped = !!(tournamentName || groundName) || isSmallSampleScope(stage, event)

  // Every one of these is an independent analytics-DB read — none depends on
  // another's result — so they're fired together instead of one after
  // another. This page used to await them sequentially (up to 4 full
  // analytics-DB round trips back to back on the default view alone), which
  // was a large share of its slow load; see features/leaderboard.md.
  //
  // Two calls for Monthly — `getPerformances()`'s `includePractice` scopes
  // the *whole* match set a call draws from, so Centuries/5-Wicket Hauls
  // (practice-inclusive) and Half-Centuries/3-Wicket Hauls (practice-
  // exclusive, same as every other aggregate/ranking metric) can't come off
  // one shared call without one side leaking into the other. A century or
  // 5-wicket haul is still worth surfacing even from a practice game; the
  // two more common bands stay "real stats only". See `features/leaderboard.md`
  // §5/§5.1/§10 for the full history (removed, then restored, on the
  // Monthly tab specifically).
  const [rows, monthlyPerformances, monthlyPerformancesNoPractice, monthSyncStatus, yearlyPerformances, battingPositionLeaders, partnershipLeaders, breakthroughLeaders, phaseData] = await Promise.all([
    // pitchType only ever narrows `rows` (the Detailed table) — the batting
    // position chart below (battingPositionLeaders) and, on Overall, the
    // Centuries/5-Wicket Hauls lists (yearlyPerformances) deliberately stay
    // scoped to `overallFilters` alone, unaffected by the pitch tabs.
    // Partnerships renders its own charts, not a LeaderboardTable — skip
    // the (otherwise unused) per-player aggregate fetch entirely.
    category === 'partnerships' || category === 'breakthroughs' ? Promise.resolve([])
      : category === 'monthly' ? getLeaderboard({ month, formats: restrictedFormats, stage, event }) : getLeaderboard({ ...overallFilters, pitchType }),
    category === 'monthly' ? getPerformances({ month, stage, event, includePractice: true }) : Promise.resolve(null),
    category === 'monthly' ? getPerformances({ month, stage, event }) : Promise.resolve(null),
    // WhatsApp share for the Monthly tab, open to any signed-in player — see
    // src/lib/monthlyRecognition.ts. The share button itself only renders
    // once every real match scheduled this month has a synced scorecard.
    category === 'monthly' ? getMonthSyncStatus(month) : Promise.resolve(null),
    category === 'overall' && (year !== 'all' || scoped) ? getPerformances({ ...overallFilters, includePractice: true }) : Promise.resolve(null),
    // Bar chart above Detailed → Bat — leading run-scorer(s) at each batting
    // position, same scope as `rows` (overallFilters, practice excluded by
    // default). See features/leaderboard.md.
    category === 'batting' ? getTopScorersByBattingPosition(overallFilters) : Promise.resolve(null),
    // Detailed → Partnerships — same Year/Tournament/Ground/Format scope as
    // every other Detailed tab. See features/partnerships.md §10.
    category === 'partnerships' ? getPartnershipLeaders(overallFilters) : Promise.resolve(null),
    // Detailed → Breakthroughs — opponent stands broken by Spartans bowlers.
    // See features/partnerships.md §13.
    category === 'breakthroughs' ? getBreakthroughLeaders(overallFilters) : Promise.resolve(null),
    // Detailed → Bowl phase tabs (powerplay / middle / death) — ball-by-ball based, so only fetched
    // when exactly one format is selected (phases differ per format). Best-effort: a failure just
    // hides the tabs. See features/leaderboard.md §6.2.3.
    // With no format ticked, a tournament/ground view infers the format when its matches share one.
    category === 'bowling' && (restrictedFormats?.length === 1 || (!restrictedFormats && scoped))
      ? getBowlingPhaseLeaders({
          year: overallFilters.year, tournamentId: overallFilters.tournamentId, groundId: overallFilters.groundId,
          format: restrictedFormats?.[0], stage, event, pitchType,
        }).catch(err => { console.error('[leaderboard] phase data failed:', err?.message ?? err); return null })
      : Promise.resolve(null),
  ])

  const phases = phaseData ? availablePhases(phaseData.bowlers, phaseData.coverage, scoped) : []
  const phaseParam = searchParams?.phase
  const phase = isPhaseKey(phaseParam) && phases.includes(phaseParam) ? phaseParam : null
  // "All" becomes a stacked-by-phase view (from commentary) once all three phases pass their gates;
  // otherwise it stays the scorecard-based view.
  const phaseFloor = scoped && phaseData && isFullyCovered(phaseData.coverage) ? PHASE_FULL_MIN_BALLS : PHASE_MIN_BALLS
  const stackedAll = !phase && !!phaseData && stackedAllPasses(phaseData.bowlers, phaseData.coverage, scoped, phaseFloor === PHASE_FULL_MIN_BALLS ? PHASE_FULL_MIN_BALLS : MIN_BALLS_FOR_ECONOMY)

  const glossaryTitle = category === 'overall' ? 'Overall'
    : category === 'monthly' ? 'Monthly'
    : category === 'partnerships' ? 'Partnerships'
    : category === 'breakthroughs' ? 'Breakthroughs'
    : detailedGlossaryTitle(category)
  const glossaryEntries = category === 'overall' ? buildOverallGlossary(year, tournamentName, groundName, stage, event)
    : category === 'monthly' ? buildMonthlyGlossary(monthLabel(month), stage, event)
    : category === 'partnerships' ? buildPartnershipsGlossary()
    : category === 'breakthroughs' ? buildBreakthroughsGlossary()
    : buildDetailedGlossary(category)

  return (
    <div className="min-h-screen bg-[var(--stats-shell-bg)] dark:bg-ink grain">
      {/* Deliberately given a back affordance despite being a mobile
          bottom-tab "root" (see features/back-navigation.md §4's rule) —
          now reachable as a genuine tournament-filtered drill-down from
          Captains' Corner's per-slot game names (features/squad-selection.md
          §12), which needs a way back on a PWA with no browser chrome.
          router.back() (via BackButton) returns to wherever the visitor
          actually came from; Home is the fallback for a cold open. */}
      <SiteNav activePage="leaderboard" back={{ fallbackHref: '/', label: 'Home' }} />

      <main>

      <div className="bg-[var(--stats-card-bg)] dark:bg-ink-2 border-b border-[var(--stats-divider)] dark:border-ink-4 px-5 md:px-8 lg:px-10 py-7 relative overflow-hidden">
        <div className="absolute -top-8 -right-8 w-48 h-48 rounded-full pointer-events-none"
          style={{ background: 'radial-gradient(circle, rgba(201,168,76,0.1) 0%, transparent 70%)' }} />
        <p className="text-[var(--stats-accent)] dark:text-gold text-xs font-rajdhani font-semibold tracking-[3px] uppercase mb-2 flex items-center gap-2">
          <span className="w-4 h-px bg-[var(--stats-accent)] dark:bg-gold inline-block" />
          Performance
        </p>
        <h1 className="font-cinzel text-2xl md:text-3xl font-bold text-[var(--stats-text)] dark:text-parchment tracking-wide">Yours Statistically</h1>
        <StatsSegmentedTabs active="players" />

        {user?.playerId && (
          <div className="flex flex-wrap items-center gap-4 mt-3">
            <a href={`/players/${user.playerId}/stats`}
              className="font-rajdhani text-sm font-semibold text-[var(--stats-accent)] dark:text-gold hover:text-[var(--stats-accent-dim)] dark:hover:text-gold-light transition-colors">
              My stats on Hub →
            </a>
            {myCricheroesUrl ? (
              <a href={myCricheroesUrl} target="_blank" rel="noopener noreferrer"
                className="font-rajdhani text-sm font-semibold text-[var(--stats-text)] dark:text-parchment hover:text-[var(--stats-accent)] dark:hover:text-gold transition-colors flex items-center gap-1.5">
                <CricHeroesIcon size={16} /> My stats on CricHeroes
              </a>
            ) : (
              <a href="/profile"
                className="font-rajdhani text-xs text-[var(--stats-accent-dim)] dark:text-amber-400 hover:text-[#92400E] dark:hover:text-amber-300 bg-[var(--stats-badge-bg)] dark:bg-amber-950/30 border border-[var(--stats-badge-border)] dark:border-amber-800/50 rounded px-2.5 py-1 flex items-center gap-1.5 transition-colors">
                <CricHeroesIcon size={14} /> Add your CricHeroes profile to see your stats there
              </a>
            )}
          </div>
        )}
      </div>

      <div className="px-5 md:px-8 lg:px-10 py-6">
        <LeaderboardFilters
          years={availableYears}
          months={availableMonths}
          tournaments={allTournaments}
          grounds={grounds}
          year={year}
          month={month}
          tournamentId={tournamentId}
          groundId={groundId}
          formats={formats}
          innings={innings}
          stage={stage}
          event={event}
          category={category}
          monthFullLabel={category === 'monthly' ? monthLabel(month) : null}
          monthSyncStatus={monthSyncStatus}
        />

        {category === 'overall' ? (
          <LeaderboardMilestones
            rows={rows}
            year={year}
            scoped={scoped}
            centuries={yearlyPerformances?.centuries ?? null}
            fiveWicketHauls={yearlyPerformances?.fiveWicketHauls ?? null}
          />
        ) : category === 'monthly' ? (
          <LeaderboardMonthly
            rows={rows}
            centuries={monthlyPerformances!.centuries}
            halfCenturies={monthlyPerformancesNoPractice!.halfCenturies}
            fiveWicketHauls={monthlyPerformances!.fiveWicketHauls}
            threeWicketHauls={monthlyPerformancesNoPractice!.threeWicketHauls}
            monthLabel={monthLabel(month)}
          />
        ) : category === 'partnerships' ? (
          <PartnershipLeadersView leaders={partnershipLeaders!} />
        ) : category === 'breakthroughs' ? (
          <BreakthroughLeadersView leaders={breakthroughLeaders!} />
        ) : (
          <>
            {battingPositionLeaders && battingPositionLeaders.length > 0 && (
              <BattingPositionLeaders leaders={battingPositionLeaders} />
            )}
            {showPitchTabs && <PitchTypeTabs active={pitch} />}
            {category === 'bowling' && phaseData && phases.length > 0 && (
              <PhaseTabs
                active={phase ?? 'all'} phases={phases} format={phaseData.format} totalOvers={phaseData.totalOvers}
                covered={phaseData.coverage.covered} total={phaseData.coverage.total} mismatched={phaseData.coverage.mismatched}
              />
            )}
            {category === 'bowling' && (
              <BowlingControlLeaders
                items={phase && phaseData ? itemsForPhase(phaseData, phase) : stackedAll && phaseData ? itemsFromPhaseTotals(phaseData) : itemsFromRows(rows)}
                minBalls={phase ? phaseFloor : stackedAll ? (phaseFloor === PHASE_FULL_MIN_BALLS ? PHASE_FULL_MIN_BALLS : MIN_BALLS_FOR_ECONOMY) : MIN_BALLS_FOR_ECONOMY}
                phaseMinBalls={stackedAll ? phaseFloor : undefined}
                source={stackedAll && phaseData ? `From ball-by-ball commentary (${phaseData.coverage.covered} of ${phaseData.coverage.total} ${phaseData.format} matches).` : null}
                phaseLabel={phase && phaseData ? `${PHASE_LABEL[phase]} (${phaseRangeLabel(phase, phaseData.totalOvers).toLowerCase()})` : null}
              />
            )}
            <LeaderboardTable key={category} rows={rows} category={category} tournamentFiltered={tournamentId !== 'all'} />
          </>
        )}

        <p className="font-rajdhani text-xs text-[var(--stats-text-muted)] dark:text-zinc-500 text-center mt-8 px-4">
          Stats are synced from CricHeroes, a third-party platform, on a best-effort basis. Small discrepancies may appear from time to time — we're actively working to catch these up. Practice games are excluded from every ranking and aggregate above — only real tournament fixtures count towards these numbers — though a century or 5-wicket haul from a practice game is still recognised in the Centuries/5-Wicket Hauls lists.
        </p>

        <LeaderboardGlossary title={glossaryTitle} entries={glossaryEntries} />
      </div>

      </main>

      <footer className="border-t border-[var(--stats-divider)] dark:border-ink-4 py-5 text-center font-rajdhani text-xs text-[var(--stats-text-faint)] dark:text-zinc-600 mt-8">
        © 2026 <span className="text-[var(--stats-accent-dim)] dark:text-gold-dim">Spartans Cricket Club</span> · Bengaluru · Est. 2014
      </footer>
    </div>
  )
}
