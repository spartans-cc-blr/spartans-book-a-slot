'use client'
// Filter bar for /leaderboard. Grouped nav tree, two branches:
//
//   Honor Board — Overall (career milestones, unchanged) · Monthly (new)
//   Detailed    — MVP / Bat / Bowl / Field (the sortable tables) /
//                 Partnerships (bar charts — PartnershipLeaders.tsx)
//                 Breakthroughs (bar charts — BreakthroughLeaders.tsx)
//
//   Row 1 — Honor Board / Detailed segmented control, Year on the right
//           (Monthly has its own month stepper instead of Year)
//   Row 2 — the active branch's sub-tabs, one scrolling underline-tab row
//   Row 3 — filters (LeaderboardFilterBar.tsx): a labelled bar on md+, a
//           "Filters" button + removable chips + bottom sheet on phones
//   Row 4 — month stepper, only rendered for Honor Board → Monthly; reuses
//           the exact stepper/picker pattern from MatchHistoryClient.tsx's
//           month navigator on /matches/history
//
// Server component owns the actual data fetch (see
// src/app/leaderboard/page.tsx); this just pushes new searchParams on
// change so the page re-renders server-side with the new filter/category.

import { useEffect, useRef, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { MonthlyRecognitionShare } from './MonthlyRecognitionShare'
import { LeaderboardFilterBar, type LeaderboardFilterValues } from './LeaderboardFilterBar'
import type { MonthSyncStatus } from '@/lib/monthlyRecognition'
import type { EventFilter, StageFilter } from '@/lib/leaderboardScope'

// Table-backed categories — each renders a sortable LeaderboardTable, and
// together make up the "Detailed" branch.
export type TableCategory = 'batting' | 'bowling' | 'fielding' | 'mvp'
// "Honor Board" branch — 'overall' is the renamed Milestones view
// (LeaderboardMilestones.tsx, unchanged internally), 'monthly' is the new
// month-scoped view (LeaderboardMonthly.tsx).
export type HonorCategory = 'overall' | 'monthly'
// Every Detailed sub-tab — the four table-backed ones plus Partnerships,
// which renders bar charts (PartnershipLeaders.tsx) rather than a
// LeaderboardTable, so it's deliberately not a TableCategory.
export type DetailedCategory = TableCategory | 'partnerships' | 'breakthroughs'
export type LeaderboardCategory = HonorCategory | DetailedCategory

export type Format = 'T20' | 'T30'
// Defending = our team batted first and set a target. Chasing = our team
// batted second, chasing the target. Only surfaced on Detailed → MVP — see
// LeaderboardTable.tsx's MVP tab and getLeaderboard()'s innings scoping in
// src/lib/playerStats.ts (same toss_won/toss_decision derivation as the
// player stats page's Defending/Chasing filter). Same convention as
// `formats`: both checked means no restriction, unchecking one scopes to
// the other, and unchecking both snaps back to both checked.
export type InningsKey = 'defending' | 'chasing'

const DETAILED_LABEL: Record<DetailedCategory, string> = {
  mvp: 'MVP', batting: 'Bat', bowling: 'Bowl', fielding: 'Field', partnerships: 'Partnerships', breakthroughs: 'Breakthroughs',
}

// Exported so PitchTypeTabs.tsx (Detailed → Bat/Bowl's pitch-type tab row)
// reuses this exact pill treatment instead of a second, drifting copy.
export function pillClass(active: boolean): string {
  return `font-rajdhani text-xs font-bold tracking-widest uppercase px-3 py-1.5 rounded border transition-colors whitespace-nowrap
    ${active
      ? 'bg-[var(--stats-badge-bg)] dark:bg-gold/20 border-[var(--stats-accent-dim)] dark:border-gold-dim text-[var(--stats-accent)] dark:text-gold'
      : 'border-[var(--stats-card-border)] dark:border-ink-5 text-[var(--stats-text-muted)] dark:text-zinc-500 hover:text-[var(--stats-text-2)] dark:hover:text-zinc-300'}`
}

function shiftMonth(m: string, delta: number): string {
  const [y, mo] = m.split('-').map(Number)
  const d = new Date(Date.UTC(y, mo - 1 + delta, 1))
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}
function currentMonthStr(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}
function monthChipLabel(m: string): string {
  const [y, mo] = m.split('-').map(Number)
  return new Date(Date.UTC(y, mo - 1, 1)).toLocaleDateString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' })
}
function monthOnlyLabel(m: string): string {
  const [y, mo] = m.split('-').map(Number)
  return new Date(Date.UTC(y, mo - 1, 1)).toLocaleDateString('en-IN', { month: 'short', timeZone: 'UTC' })
}
// months arrives sorted most-recent-first with each year's months
// contiguous, so a simple running-group walk keeps that order intact —
// same approach as MatchHistoryClient.tsx's groupMonthsByYear().
function groupMonthsByYear(months: string[]): { year: string; months: string[] }[] {
  const groups: { year: string; months: string[] }[] = []
  for (const m of months) {
    const y = m.slice(0, 4)
    const last = groups[groups.length - 1]
    if (last && last.year === y) last.months.push(m)
    else groups.push({ year: y, months: [m] })
  }
  return groups
}

interface Props {
  years:        number[]
  months:       string[]  // available months with data, most-recent-first
  tournaments:  { id: string; name: string; isOneDay: boolean }[]
  grounds:      { id: string; name: string }[]
  year:         number | 'all'
  month:        string     // currently selected month, 'YYYY-MM'
  tournamentId: string | 'all'
  groundId:     string | 'all'
  formats:      Set<Format>
  innings:      Set<InningsKey>
  stage?:       StageFilter   // undefined = both, same as every filter here
  event?:       EventFilter
  category:     LeaderboardCategory
  // Monthly Recognition share — full "August 2026"-style label (for the
  // WhatsApp message text, distinct from this file's own short
  // monthChipLabel()) and the readiness check it's gated on. Both null
  // outside Honor Board → Monthly, where the share button never renders.
  monthFullLabel:   string | null
  monthSyncStatus:  MonthSyncStatus | null
}

export function LeaderboardFilters({ years, months, tournaments, grounds, year, month, tournamentId, groundId, formats, innings, stage, event, category, monthFullLabel, monthSyncStatus }: Props) {
  const router = useRouter()
  // Keeps the current numbers on screen (dimmed bar) while the server re-renders.
  const [pending, startTransition] = useTransition()
  const [monthPickerOpen, setMonthPickerOpen] = useState(false)

  const topGroup: 'honor' | 'detailed' = (category === 'overall' || category === 'monthly') ? 'honor' : 'detailed'
  const isMonthly = category === 'monthly'
  // Year shows for Detailed and for Honor Board → Overall — both are
  // genuinely year-scoped views. Monthly has its own, more specific
  // timeframe control (the stepper below) instead. Once a Tournament is
  // picked it's disabled (not hidden — the layout stays put) rather than
  // combined with Year, since narrowing an already-specific tournament
  // down to one year on top would usually just produce an empty result.
  const showYear = topGroup === 'detailed' || category === 'overall'

  function navigate(next: Partial<{ year: string; month: string; tournament: string; ground: string; category: string; format: string; innings: string; stage: string; event: string }>) {
    const params = new URLSearchParams({
      year: String(year),
      month,
      tournament: tournamentId,
      ground: groundId,
      category,
      // Carry the current format restriction forward on unrelated
      // navigations (e.g. changing Tournament shouldn't reset Format).
      ...(formats.size === 1 ? { format: Array.from(formats)[0] } : {}),
      ...(innings.size === 1 ? { innings: Array.from(innings)[0] } : {}),
      ...(stage ? { stage } : {}),
      ...(event ? { event } : {}),
      ...next,
    })
    // '' means "back to no restriction" — an empty query param isn't the
    // same as an absent one, so strip it.
    for (const k of ['format', 'innings', 'stage', 'event']) if (!params.get(k)) params.delete(k)
    startTransition(() => router.replace(`/leaderboard?${params.toString()}`, { scroll: false }))
  }

  const values: LeaderboardFilterValues = {
    format:     formats.size === 1 ? Array.from(formats)[0] : '',
    innings:    innings.size === 1 ? Array.from(innings)[0] : '',
    stage:      stage ?? '',
    event:      event ?? '',
    tournament: tournamentId,
    ground:     groundId,
  }
  function applyFilters(next: LeaderboardFilterValues) {
    // A tournament shows all of its games, so picking one widens Year.
    const pickedTournament = next.tournament !== 'all' && next.tournament !== tournamentId
    navigate({ ...next, ...(pickedTournament ? { year: 'all' } : {}) })
  }

  // Monthly is a strictly month-scoped view — its own stepper is the
  // timeframe control, so tournament/ground get forced back to "all" (and
  // hidden entirely, see Row 3 below) whenever it's selected. Overall does
  // allow tournament/ground scoping (with a loosened qualification bar —
  // see minGamesThreshold() in LeaderboardMilestones.tsx), so switching to
  // it deliberately does NOT reset them — whatever was selected on
  // Detailed carries over.
  function selectHonorSub(sub: HonorCategory) {
    navigate(sub === 'monthly' ? { category: sub, tournament: 'all', ground: 'all', innings: '' } : { category: sub, innings: '' })
  }
  function selectDetailedSub(sub: DetailedCategory) {
    // Defending/Chasing only ever shows next to MVP — clear it on every
    // other sub-tab so it can't keep scoping a table it's no longer
    // visibly filtering.
    navigate(sub === 'mvp' ? { category: sub } : { category: sub, innings: '' })
  }
  // Clicking a top-level branch button jumps to that branch's default
  // sub-tab — but only when actually switching branches, so re-clicking
  // "Honor Board" while already on Monthly doesn't silently bounce back
  // to Overall and lose the selected month.
  function selectTopGroup(top: 'honor' | 'detailed') {
    if (top === 'honor' && topGroup !== 'honor') selectHonorSub('overall')
    if (top === 'detailed' && topGroup !== 'detailed') selectDetailedSub('mvp')
  }

  const earliestMonth = months.length ? months[months.length - 1] : currentMonthStr()
  const canGoOlder = month > earliestMonth
  const canGoNewer = month < currentMonthStr()
  function goOlder() { if (canGoOlder) navigate({ category: 'monthly', month: shiftMonth(month, -1), tournament: 'all', ground: 'all' }) }
  function goNewer() { if (canGoNewer) navigate({ category: 'monthly', month: shiftMonth(month, 1), tournament: 'all', ground: 'all' }) }
  function selectMonth(m: string) { setMonthPickerOpen(false); navigate({ category: 'monthly', month: m, tournament: 'all', ground: 'all' }) }

  const monthGroups = groupMonthsByYear(months)

  const subTabs: { key: LeaderboardCategory; label: string }[] = topGroup === 'honor'
    ? [{ key: 'overall', label: 'Overall' }, { key: 'monthly', label: 'Monthly' }]
    : (['mvp', 'batting', 'bowling', 'fielding', 'partnerships', 'breakthroughs'] as DetailedCategory[]).map(c => ({ key: c, label: DETAILED_LABEL[c] }))

  // The tab row scrolls sideways on a phone — keep the active tab in view.
  const tabRow = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const row = tabRow.current
    const el = row?.querySelector<HTMLElement>('[aria-pressed="true"]')
    if (row && el) row.scrollTo({ left: Math.max(0, el.offsetLeft - (row.clientWidth - el.offsetWidth) / 2) })
  }, [category])

  return (
    <div className={`flex flex-col gap-4 mb-5 transition-opacity ${pending ? 'opacity-60' : ''}`} aria-busy={pending}>
      <div>
        {/* Row 1 — Honor Board | Detailed, then Year (Detailed / Overall only) */}
        <div className="flex items-center justify-between gap-3">
          <div className="flex rounded-lg p-1 gap-1 bg-[var(--stats-row-bg)] border border-[var(--stats-card-border)]">
            {([['honor', 'Honor Board'], ['detailed', 'Detailed']] as const).map(([key, label]) => (
              <button key={key} onClick={() => selectTopGroup(key)} aria-pressed={topGroup === key}
                className={`press font-rajdhani text-sm font-bold px-3 sm:px-4 min-h-[36px] rounded-md transition-colors whitespace-nowrap
                  ${topGroup === key ? 'bg-[var(--fx-selected-bg)] text-[var(--fx-selected-text)]' : 'text-[var(--stats-text-muted)] hover:text-[var(--stats-text)]'}`}>
                {label}
              </button>
            ))}
          </div>
          {showYear && (
            <select
              aria-label="Season"
              value={String(year)}
              onChange={e => navigate({ year: e.target.value })}
              disabled={tournamentId !== 'all'}
              title={tournamentId !== 'all' ? 'A tournament is already selected — every one of its games is shown, regardless of year' : undefined}
              className="form-input !w-auto flex-none !text-base md:!text-sm !py-0 h-11 md:h-10 !rounded-lg disabled:opacity-50 disabled:cursor-not-allowed">
              <option value="all">All time</option>
              {years.map(y => <option key={y} value={y}>{y}</option>)}
            </select>
          )}
        </div>

        {/* Row 2 — the active branch's sub-tabs */}
        <div ref={tabRow} className="relative flex gap-1 mt-3 overflow-x-auto border-b border-[var(--stats-card-border)]" style={{ scrollbarWidth: 'none' }}>
          {subTabs.map(t => (
            <button key={t.key} aria-pressed={category === t.key}
              onClick={() => topGroup === 'honor' ? selectHonorSub(t.key as HonorCategory) : selectDetailedSub(t.key as DetailedCategory)}
              className={`flex-none font-rajdhani text-sm font-semibold px-3 min-h-[44px] border-b-2 transition-colors whitespace-nowrap
                ${category === t.key
                  ? 'border-[var(--stats-accent)] text-[var(--stats-text)]'
                  : 'border-transparent text-[var(--stats-text-muted)] hover:text-[var(--stats-text)]'}`}>
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* Row 3 — filters. Defending/Chasing is MVP-only; Tournament and
          Ground don't apply to Monthly, which is strictly month-scoped. */}
      <LeaderboardFilterBar
        values={values}
        onChange={applyFilters}
        tournaments={tournaments}
        grounds={grounds}
        showInnings={category === 'mvp'}
        showPlace={!isMonthly}
      />

      {/* Row 4 — month stepper, Monthly only. 90/10 split with the
          Monthly Recognition share button — the button itself only
          renders once monthSyncStatus.allSynced, so most of the time
          that 10% slot is simply empty rather than shifting the
          stepper's own width around. */}
      {isMonthly && (
        <div>
          <div className="flex items-stretch gap-2">
            <div className="w-[90%] flex items-center gap-2 bg-[var(--stats-row-bg)] dark:bg-ink-4 border border-[var(--stats-card-border)] dark:border-ink-5 rounded-full px-2 py-1.5">
              <button
                onClick={goOlder}
                disabled={!canGoOlder}
                aria-label="Older month"
                className="w-7 h-7 flex-shrink-0 flex items-center justify-center border border-[var(--stats-accent-dim)] dark:border-gold-dim text-[var(--stats-accent)] dark:text-gold rounded-full text-sm disabled:opacity-30 disabled:border-[var(--stats-card-border)] dark:disabled:border-ink-5 disabled:text-[var(--stats-text-faint)] dark:disabled:text-zinc-600 hover:bg-[var(--stats-accent-dim)] dark:hover:bg-gold-dim transition-colors">
                ‹
              </button>
              <button
                onClick={() => setMonthPickerOpen(v => !v)}
                className="flex-1 flex items-center justify-center gap-1.5 font-rajdhani text-xs font-bold tracking-wide text-[var(--stats-accent)] dark:text-gold py-1">
                {monthChipLabel(month)}
                <span className="text-[var(--stats-text-muted)] dark:text-zinc-500 text-[10px]">{monthPickerOpen ? '▲' : '▾'}</span>
              </button>
              <button
                onClick={goNewer}
                disabled={!canGoNewer}
                aria-label="Newer month"
                className="w-7 h-7 flex-shrink-0 flex items-center justify-center border border-[var(--stats-accent-dim)] dark:border-gold-dim text-[var(--stats-accent)] dark:text-gold rounded-full text-sm disabled:opacity-30 disabled:border-[var(--stats-card-border)] dark:disabled:border-ink-5 disabled:text-[var(--stats-text-faint)] dark:disabled:text-zinc-600 hover:bg-[var(--stats-accent-dim)] dark:hover:bg-gold-dim transition-colors">
                ›
              </button>
            </div>
            <div className="w-[10%] flex items-center justify-center">
              {monthFullLabel && monthSyncStatus && (
                <MonthlyRecognitionShare month={month} monthLabel={monthFullLabel} syncStatus={monthSyncStatus} />
              )}
            </div>
          </div>

          {monthPickerOpen && (
            <div className="mt-2 bg-[var(--stats-row-bg)] dark:bg-ink-4 border border-[var(--stats-card-border)] dark:border-ink-5 rounded-lg p-3 space-y-3">
              {monthGroups.length === 0 && (
                <p className="font-rajdhani text-xs text-[var(--stats-text-faint)] dark:text-zinc-600">No months with stats yet.</p>
              )}
              {monthGroups.map(group => (
                <div key={group.year} className="space-y-1.5">
                  <span className="font-rajdhani text-[10px] font-bold tracking-widest uppercase text-[var(--stats-text-faint)] dark:text-zinc-600">
                    {group.year}
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {group.months.map(m => (
                      <button
                        key={m}
                        onClick={() => selectMonth(m)}
                        className={`font-rajdhani text-xs font-bold tracking-wide px-3 py-1.5 rounded-full border transition-colors ${
                          month === m
                            ? 'bg-[var(--stats-badge-bg)] dark:bg-gold/20 border-[var(--stats-accent-dim)] dark:border-gold-dim text-[var(--stats-accent)] dark:text-gold'
                            : 'bg-[var(--stats-card-bg)] dark:bg-ink-3 border-[var(--stats-card-border)] dark:border-ink-5 text-[var(--stats-text-muted)] dark:text-zinc-500 hover:text-[var(--stats-text-2)] dark:hover:text-zinc-300'
                        }`}>
                        {monthOnlyLabel(m)}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
