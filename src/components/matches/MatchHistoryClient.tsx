'use client'

import { Expand } from '@/components/ui/Expand'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { PlayerNameLink } from '@/lib/playerLink'
import { ScorecardUploadButton, type ScorecardStatus } from '@/components/matches/ScorecardUploadButton'
import { MatchTabs } from '@/components/matches/MatchTabs'
import { MatchHeroSummary } from '@/components/matches/MatchHeroSummary'
import {
  CricHeroesIcon, CricHeroesInlineLink, VerifiedStatusLine, ReconciliationControls, NotifyIcon,
} from '@/components/matches/ScorecardVerifyPanel'
import { PerformerShareButton, type TopPerformerInfo } from '@/components/matches/PerformerShareButton'
import { BallIcon, type BallType } from '@/components/matches/BallIcon'
import { DateChipSlider } from '@/components/ui/DateChipSlider'
import { groupDatesIntoChips } from '@/lib/dateChipGroups'
import {
  deriveBattedFirst, buildTossLine, computeMatchMargin, buildResultLine,
  normaliseMatchResultKind,
} from '@/lib/matchResultDisplay'

interface Ground {
  name:          string
  maps_url:      string | null
  hospital_url:  string | null
}

interface StatsSummary {
  match_result:     string | null
  team_total:       number | null
  team_wickets:     number | null
  team_overs:       number | null
  opponent_total:   number | null
  opponent_wickets: number | null
  opponent_overs:   number | null
  // Analytics DB's own toss_won ('Y'/'N', relative to our team)/
  // toss_decision ('bat'/'field') — see matchResultDisplay.ts. Null when no
  // toss data has been synced for this match yet.
  toss_won:      string | null
  toss_decision: string | null
  top_bat:  { name: string; runs: number; balls: number } | null
  top_bowl: { name: string; wickets: number; runs: number; overs: number } | null
}

interface MatchSummary {
  booking_id:      string
  game_date:       string
  slot_time:       string
  match_time:      string | null
  opponent_name:   string | null
  format:          string | null
  tournament_id:   string | null
  tournament_name: string | null
  ball_type:       BallType | null
  venue:           string | null
  ground:          Ground | null
  cricheroes_url:  string | null
  scorecard_status:      ScorecardStatus | null
  scorecard_uploaded_at: string | null
  can_upload:      boolean
  // Same audience as can_upload, plus this match's own resolved top
  // performer (batting or bowling) acting on this one booking — see
  // matchTopPerformers.ts / scorecardAuth.ts. Never widen can_upload
  // itself for this: a top performer gets verify/flag rights only, not
  // scorecard upload/sync rights.
  can_verify:      boolean
  top_performers:  TopPerformerInfo[]
  stats:           StatsSummary | null
  roles_complete:  boolean
  verified:                       boolean
  needs_reconciliation:           boolean
  reconciliation_note:            string | null
  reconciliation_flagged_at:      string | null
  reconciliation_flagged_by_name: string | null
}

type RoleFilter = 'all' | 'played' | 'led'

interface FilterOptions {
  tournaments: { id: string; name: string }[]
  grounds:     { id: string; name: string }[]
  venues:      string[]
  formats:     string[]
  months:      string[]
  results:     string[]
}

interface SquadPlayer {
  player_id:      string
  player_name:    string
  cricheroes_url: string | null
  is_captain:     boolean
  is_vc:          boolean
  is_wk:          boolean
}

interface MatchDetail {
  booking: { booking_id: string; tournament_id: string | null; tournament_name: string | null }
  squad:   SquadPlayer[]
}

interface FullScorecard {
  batting:         any[]
  bowling:         any[]
  fielding:        any[]
  team_list:       any[]
  fall_of_wickets: any[]
  opponent_fall_of_wickets?: any[]
}

interface Tournament {
  id:     string
  name:   string
  active: boolean
}

function monthChipLabel(month: string): string {
  const [y, m] = month.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' })
}

// Month-only label for pills inside the year-grouped picker, where the year
// is already shown once as the group heading.
function monthOnlyLabel(month: string): string {
  const [y, m] = month.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-IN', { month: 'short', timeZone: 'UTC' })
}

// filterOptions.months arrives sorted most-recent-first with each year's
// months contiguous, so a simple running-group walk (no Map needed) keeps
// that order intact.
function groupMonthsByYear(months: string[]): { year: string; months: string[] }[] {
  const groups: { year: string; months: string[] }[] = []
  for (const month of months) {
    const year = month.slice(0, 4)
    const last = groups[groups.length - 1]
    if (last && last.year === year) last.months.push(month)
    else groups.push({ year, months: [month] })
  }
  return groups
}

// Matches the server's own month bucketing (plain UTC date-string slicing,
// no local-timezone conversion) so the default view lines up with the
// month chip the server would actually return matches for.
function currentMonthStr(): string {
  const d = new Date()
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}

function formatDate(dateStr: string): string {
  const d = new Date(dateStr)
  const base = d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })
  const yy = String(d.getFullYear()).slice(-2)
  return `${base} '${yy}`
}

function slotLabel(slot: string): string {
  const map: Record<string, string> = { '07:30': '7:15 AM', '10:30': '10:15 AM', '12:30': '12:15 PM', '14:30': '2:15 PM' }
  return map[slot] || slot
}

// BallIcon (red/white/pink) now lives in BallIcon.tsx — shared with
// PerformerShareButton.tsx so the wicket-taker row uses the same cricket
// ball icon as this card's top-bowler line, not a generic emoji.

// CricHeroesIcon, CricHeroesInlineLink, VerifiedBadge, VerifiedStatusLine,
// NotifyIcon, and ReconciliationControls all now live in
// ScorecardVerifyPanel.tsx — shared with the standalone
// /matches/history/[bookingId] page so the two surfaces can't drift on what
// a "verify this scorecard" action looks like. See that file for the
// original doc comments on each.

// The result strip is rendered by <MatchHeroSummary> (see
// features/post-match-scorecard.md §17.8).

// Passive, read-only checkpoint for the one scorecard_uploads state that
// isn't already covered by the verification row below (ReconciliationControls
// only renders once status reaches synced/fees_applied). 'synced' and
// 'fees_applied' used to duplicate that same information here as a plain
// "Stats synced"/"Fees applied" caption — redundant once the verification
// row exists, so only the pre-verification-eligible 'parsed' state remains.
const SYNC_INDICATOR: Partial<Record<ScorecardStatus, { icon: string; label: string; color: string }>> = {
  parsed: { icon: '⏳', label: 'Awaiting sync', color: 'var(--scorecard-text-muted)' },
}

function ScorecardSyncIndicator({ status }: { status: ScorecardStatus }) {
  const cfg = SYNC_INDICATOR[status]
  if (!cfg) return null
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '3px' }} title={cfg.label}>
      <span style={{ fontSize: '15px', lineHeight: 1, color: cfg.color }}>{cfg.icon}</span>
      <span style={{ fontSize: '9px', color: 'var(--scorecard-text-faint)', whiteSpace: 'nowrap' }}>{cfg.label}</span>
    </div>
  )
}

export function MatchHistoryClient({
  canEditRoles, canEditTournament, viewerPlayerId, isWrangler,
}: {
  canEditRoles: boolean
  canEditTournament: boolean
  viewerPlayerId: string | null
  // Gates the "Share for verification" button only — deliberately narrower
  // than canEditRoles (which also includes GC). Admin sees it too, same
  // house convention as every other wrangler-gated affordance in this app.
  isWrangler: boolean
}) {
  // Deep-link support — e.g. the Home dashboard's "Matches Played" stat
  // tile links here as `/matches/history?month=all` so a player lands
  // straight on their full career history instead of just this month.
  // Read once at mount; nothing re-syncs from the URL after that (matching
  // every other filter on this page, which are local React state, not
  // URL-driven).
  const searchParams = useSearchParams()

  // Defaults to "I Played" for registered players — a much smaller result
  // set than the full club history, so the page's first paint is faster.
  // Falls back to 'all' for a viewer with no playerId (organiser/unmatched
  // Gmail) since the API returns an empty list for 'played'/'led' without
  // one, and the role-filter chips themselves aren't even rendered for
  // that viewer (see the viewerPlayerId-gated block below) — 'all' is the
  // only filter such a viewer can actually reach anyway.
  const [roleFilter, setRoleFilter]     = useState<RoleFilter>(viewerPlayerId ? 'played' : 'all')
  const [resultFilter, setResultFilter] = useState('')
  // Defaults to the current month rather than all-time — the unfiltered
  // view was slow to load, and most visits are for "what happened
  // recently" anyway. Explicitly deselecting the month chip still shows
  // everything. `?month=all` overrides this to start on the all-time view.
  const [monthFilter, setMonthFilter]   = useState(() => searchParams.get('month') === 'all' ? '' : currentMonthStr())
  const [monthPickerOpen, setMonthPickerOpen] = useState(false)
  const [tournamentId, setTournamentId] = useState('')
  // Encodes the selected ground option: 'g:<ground_id>' for a resolved
  // grounds-table entry, 'v:<venue text>' for a raw fallback venue with no
  // grounds row (a genuine one-off away venue) — see buildParams().
  const [groundSelection, setGroundSelection] = useState('')
  const [format, setFormat]             = useState('')
  // Day-level refinement on top of everything else above — purely
  // client-side, narrowing whatever's already been fetched for the current
  // month/role/tournament/ground/format combination. Reset whenever those
  // server-side filters change (see the fetch effect below), so it can
  // never silently point at a date that's no longer in `matches`.
  const [dayFilter, setDayFilter]       = useState<string | null>(null)

  const [filterOptions, setFilterOptions] = useState<FilterOptions>({ tournaments: [], grounds: [], venues: [], months: [], results: [], formats: ['T20', 'T30'] })

  const [matches, setMatches]         = useState<MatchSummary[]>([])
  const [nextCursor, setNextCursor]   = useState<string | null>(null)
  const [totalCount, setTotalCount]   = useState(0)
  const [loading, setLoading]         = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError]             = useState('')

  useEffect(() => {
    fetch('/api/matches/history/filters')
      .then(res => res.json())
      .then(data => { if (!data.error) setFilterOptions(data) })
      .catch(() => {})
  }, [])

  function buildParams(cursor?: string | null) {
    const p = new URLSearchParams()
    if (cursor) p.set('cursor', cursor)
    if (roleFilter === 'played') p.set('mine', '1')
    if (roleFilter === 'led')    p.set('led', '1')
    if (resultFilter) p.set('result', resultFilter)
    if (monthFilter)  p.set('month', monthFilter)
    if (tournamentId) p.set('tournament_id', tournamentId)
    if (groundSelection.startsWith('g:')) p.set('ground_id', groundSelection.slice(2))
    else if (groundSelection.startsWith('v:')) p.set('venue', groundSelection.slice(2))
    if (format)       p.set('format', format)
    return p.toString()
  }

  // Re-run from scratch whenever a filter changes.
  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError('')
    setDayFilter(null)
    fetch(`/api/matches/history?${buildParams()}`)
      .then(res => res.json())
      .then(data => {
        if (cancelled) return
        if (data.error) { setError(data.error); return }
        setMatches(data.matches ?? [])
        setNextCursor(data.nextCursor ?? null)
        setTotalCount(data.totalCount ?? 0)
      })
      .catch(() => { if (!cancelled) setError('Network error') })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roleFilter, resultFilter, monthFilter, tournamentId, groundSelection, format])

  async function loadMore() {
    if (!nextCursor) return
    setLoadingMore(true)
    try {
      const res = await fetch(`/api/matches/history?${buildParams(nextCursor)}`)
      const data = await res.json()
      if (data.error) { setError(data.error); return }
      setMatches(prev => [...prev, ...(data.matches ?? [])])
      setNextCursor(data.nextCursor ?? null)
    } catch {
      setError('Network error')
    } finally {
      setLoadingMore(false)
    }
  }

  // The current month is the default landing view, not a user-applied
  // filter — only flag it as "active" (and offer "Clear filters") once it
  // differs from that default.
  const hasActiveFilters = roleFilter !== 'all' || !!resultFilter
    || (!!monthFilter && monthFilter !== currentMonthStr())
    || !!tournamentId || !!groundSelection || !!format

  function clearFilters() {
    setRoleFilter('all'); setResultFilter(''); setMonthFilter(currentMonthStr()); setTournamentId(''); setGroundSelection(''); setFormat('')
  }

  // Month stepper — filterOptions.months is sorted most-recent-first, so
  // index 0 is newest. "Older" moves toward the end of the array, "newer"
  // moves toward index 0. Both arrows are disabled once monthFilter is ''
  // (All time) — stepping only makes sense from a specific month.
  // The selected month may not be in the list at all (the default current
  // month before any match is played), so step relative to its position
  // ('YYYY-MM' strings compare chronologically) rather than by indexOf.
  const olderMonth  = monthFilter ? filterOptions.months.find(m => m < monthFilter) : undefined
  const newerMonth  = monthFilter ? [...filterOptions.months].reverse().find(m => m > monthFilter) : undefined
  const canGoNewer  = !!newerMonth
  const canGoOlder  = !!olderMonth
  function goNewerMonth() { if (newerMonth) setMonthFilter(newerMonth) }
  function goOlderMonth() { if (olderMonth) setMonthFilter(olderMonth) }
  function selectMonth(month: string) {
    setMonthFilter(prev => prev === month ? '' : month)
    setMonthPickerOpen(false)
  }
  const monthGroups = groupMonthsByYear(filterOptions.months)

  // Distinct match dates currently loaded (already scoped by every
  // server-side filter above) — feeds the date-chip slider.
  const distinctDates = Array.from(new Set(matches.map(m => m.game_date))).sort()
  // Match History has no per-match weekend-pairing of its own (unlike
  // /fixtures' FixturesWeekendGroup, each match here is an independent
  // card) — but a Sat+Sun weekend where Spartans played both days still
  // reads better as one combined chip than two, same as /fixtures. Reuses
  // the shared pairing helper rather than re-deriving booking groups this
  // page doesn't have — see `features/player-availability.md` §10.1.
  // groupDatesIntoChips() always re-sorts its input ascending internally
  // (required for its Sat+Sun pairing), so the `.reverse()` here is what
  // actually puts the chip row in reverse-chronological (most recent
  // first) order — matching how `matches` itself is already returned by
  // the API, unlike /fixtures' chip row, which stays soonest-first since
  // that page is about what's coming up next.
  const dateChipGroups = groupDatesIntoChips(distinctDates).reverse()
  const selectedGroup = dayFilter ? dateChipGroups.find(g => g.key === dayFilter) : undefined
  const visibleMatches = selectedGroup
    ? matches.filter(m => selectedGroup.dates.includes(m.game_date))
    : matches

  return (
    <div className="space-y-4">
      {/* Filter bar — reads the --fx-* CSS variables (shared with /fixtures)
          so it follows the app's Light/Dark/System toggle instead of being
          pinned to a single Warm Light palette; stacks on mobile, single row
          from sm up */}
      <div className="rounded-xl px-4 py-3 space-y-3" style={{ background: 'var(--fx-hero-bg)', border: '1px solid var(--fx-border)' }}>
        {/* Won/Lost — top of the filter bar, per request */}
        {filterOptions.results.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {filterOptions.results.map(r => (
              <button
                key={r}
                onClick={() => setResultFilter(prev => prev === r ? '' : r)}
                className="font-rajdhani text-xs font-bold tracking-wide uppercase px-3 py-1.5 rounded-full border transition-colors"
                style={resultFilter === r
                  ? r === 'WON'
                    ? { background: 'var(--fx-success-bg)', borderColor: 'var(--fx-success-border)', color: 'var(--fx-success-text)' }
                    : r === 'LOST'
                      ? { background: 'var(--fx-danger-bg)', borderColor: 'var(--fx-danger-border)', color: 'var(--fx-danger-text)' }
                      : { background: 'var(--fx-badge-bg)', borderColor: 'var(--fx-badge-border)', color: 'var(--fx-badge-text)' }
                  : { background: 'var(--fx-shell-bg)', borderColor: 'var(--fx-border)', color: 'var(--fx-text-muted)' }}>
                {r === 'WON' ? 'Won' : r === 'LOST' ? 'Lost' : r}
              </button>
            ))}
          </div>
        )}

        {/* Month navigator — a stepper for adjacent months plus a
            tap-to-expand picker grouped by year, independent of every other
            filter below (an AND'd param, not a replacement for them).
            Replaces a horizontally-scrolling pill row that only ever grew
            longer as match history accumulated. */}
        {filterOptions.months.length > 0 && (
          <div>
            <div className="flex items-center gap-2 rounded-full px-2 py-1.5" style={{ background: 'var(--fx-shell-bg)', border: '1px solid var(--fx-border)' }}>
              <button
                onClick={goOlderMonth}
                disabled={!canGoOlder}
                aria-label="Older month"
                className="w-7 h-7 flex-shrink-0 flex items-center justify-center rounded-full text-sm transition-colors disabled:opacity-30"
                style={{ border: '1px solid var(--fx-accent)', color: 'var(--fx-accent)' }}>
                ‹
              </button>
              <button
                onClick={() => setMonthPickerOpen(v => !v)}
                className="flex-1 flex items-center justify-center gap-1.5 font-rajdhani text-xs font-bold tracking-wide py-1"
                style={{ color: 'var(--fx-accent)' }}>
                {monthFilter ? monthChipLabel(monthFilter) : 'All time'}
                <span className="text-[10px]" style={{ color: 'var(--fx-text-faint)' }}>{monthPickerOpen ? '▲' : '▾'}</span>
              </button>
              <button
                onClick={goNewerMonth}
                disabled={!canGoNewer}
                aria-label="Newer month"
                className="w-7 h-7 flex-shrink-0 flex items-center justify-center rounded-full text-sm transition-colors disabled:opacity-30"
                style={{ border: '1px solid var(--fx-accent)', color: 'var(--fx-accent)' }}>
                ›
              </button>
            </div>

            {monthPickerOpen && (
              <div className="mt-2 rounded-lg p-3 space-y-3" style={{ background: 'var(--fx-shell-bg)', border: '1px solid var(--fx-border)' }}>
                <button
                  onClick={() => { setMonthFilter(''); setMonthPickerOpen(false) }}
                  className="font-rajdhani text-xs font-bold tracking-wide px-3 py-1.5 rounded-full border transition-colors"
                  style={!monthFilter
                    ? { background: 'var(--fx-badge-bg)', borderColor: 'var(--fx-badge-border)', color: 'var(--fx-badge-text)' }
                    : { background: 'var(--fx-hero-bg)', borderColor: 'var(--fx-border)', color: 'var(--fx-text-muted)' }}>
                  All time
                </button>
                {monthGroups.map(group => (
                  <div key={group.year} className="space-y-1.5">
                    <span className="font-rajdhani text-[10px] font-bold tracking-widest uppercase" style={{ color: 'var(--fx-text-faint)' }}>
                      {group.year}
                    </span>
                    <div className="flex flex-wrap gap-2">
                      {group.months.map(month => (
                        <button
                          key={month}
                          onClick={() => selectMonth(month)}
                          className="font-rajdhani text-xs font-bold tracking-wide px-3 py-1.5 rounded-full border transition-colors"
                          style={monthFilter === month
                            ? { background: 'var(--fx-badge-bg)', borderColor: 'var(--fx-badge-border)', color: 'var(--fx-badge-text)' }
                            : { background: 'var(--fx-hero-bg)', borderColor: 'var(--fx-border)', color: 'var(--fx-text-muted)' }}>
                          {monthOnlyLabel(month)}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {viewerPlayerId && (
          <div className="flex flex-wrap gap-2">
            {(['all', 'played', 'led'] as RoleFilter[]).map(rf => (
              <button
                key={rf}
                onClick={() => setRoleFilter(rf)}
                className="font-rajdhani text-xs font-bold tracking-wide uppercase px-3 py-1.5 rounded-full border transition-colors"
                style={roleFilter === rf
                  ? { background: 'var(--fx-badge-bg)', borderColor: 'var(--fx-badge-border)', color: 'var(--fx-badge-text)' }
                  : { background: 'var(--fx-shell-bg)', borderColor: 'var(--fx-border)', color: 'var(--fx-text-muted)' }}>
                {rf === 'all' ? 'All Matches' : rf === 'played' ? 'I Played' : 'I Led (C/VC)'}
              </button>
            ))}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <select value={tournamentId} onChange={e => setTournamentId(e.target.value)} className="font-rajdhani text-xs rounded px-3 py-2.5"
            style={{ background: 'var(--fx-shell-bg)', border: '1px solid var(--fx-border)', color: 'var(--fx-text)' }}>
            <option value="">All tournaments</option>
            {filterOptions.tournaments.map(t => (
              <option key={t.id} value={t.id}>{t.name}</option>
            ))}
          </select>
          <select value={groundSelection} onChange={e => setGroundSelection(e.target.value)} className="font-rajdhani text-xs rounded px-3 py-2.5"
            style={{ background: 'var(--fx-shell-bg)', border: '1px solid var(--fx-border)', color: 'var(--fx-text)' }}>
            <option value="">All grounds</option>
            {filterOptions.grounds.map(g => (
              <option key={g.id} value={`g:${g.id}`}>{g.name}</option>
            ))}
            {filterOptions.venues.map(v => (
              <option key={v} value={`v:${v}`}>{v}</option>
            ))}
          </select>
          <select value={format} onChange={e => setFormat(e.target.value)} className="font-rajdhani text-xs rounded px-3 py-2.5"
            style={{ background: 'var(--fx-shell-bg)', border: '1px solid var(--fx-border)', color: 'var(--fx-text)' }}>
            <option value="">All formats</option>
            {filterOptions.formats.map(f => (
              <option key={f} value={f}>{f}</option>
            ))}
          </select>
        </div>

        {hasActiveFilters && (
          <button
            onClick={clearFilters}
            className="font-rajdhani text-xs font-semibold transition-colors"
            style={{ color: 'var(--fx-text-muted)' }}>
            ✕ Clear filters
          </button>
        )}
      </div>

      {error && (
        <p className="font-rajdhani text-sm rounded px-4 py-2.5" style={{ color: 'var(--fx-danger-text)', background: 'var(--fx-danger-bg)', border: '1px solid var(--fx-danger-border)' }}>{error}</p>
      )}
      {/* Placeholder cards hold roughly the height the real list will take, so
          nothing below jumps when results arrive (was a bare "Loading…" line:
          CLS 0.5 on Lighthouse). */}
      {loading && (
        <div role="status" aria-busy="true" className="grid grid-cols-1 lg:grid-cols-2 gap-4 animate-pulse">
          <span className="sr-only">Loading matches…</span>
          {[0, 1, 2, 3].map(i => (
            <div key={i} className="rounded-xl min-h-[330px]" style={{ background: 'var(--scorecard-card-bg)', border: '1px solid var(--scorecard-card-border)' }} />
          ))}
        </div>
      )}

      {/* Date-chip slider — theme="auto" (default) so it reads the --fx-*
          variables the same way the filter bar above it does, instead of
          being pinned to Warm Light. Purely a client-side refinement over
          whatever `matches` already holds — see the
          `distinctDates`/`visibleMatches` derivation above. */}
      {!loading && !error && (distinctDates.length > 0 || !!nextCursor) && (
        <div className="rounded-xl p-3" style={{ background: 'var(--fx-hero-bg)', border: '1px solid var(--fx-border)' }}>
          <DateChipSlider
            groups={dateChipGroups}
            selected={dayFilter}
            onSelect={setDayFilter}
            hasMore={!!nextCursor}
            loadingMore={loadingMore}
            onLoadMore={loadMore}
          />
        </div>
      )}

      {!loading && !error && visibleMatches.length === 0 && (
        <p className="font-rajdhani text-sm text-center py-6" style={{ color: 'var(--fx-text-faint)' }}>
          {dayFilter ? (
            <>
              No matches on {selectedGroup && selectedGroup.dates.length > 1 ? 'those dates' : 'that date'}.{' '}
              <button onClick={() => setDayFilter(null)} className="underline" style={{ color: 'var(--fx-accent)' }}>
                Show all dates
              </button>
            </>
          ) : hasActiveFilters ? (
            'No matches found for these filters.'
          ) : (
            <>
              No completed matches yet this month.{' '}
              <button onClick={() => setMonthFilter('')} className="underline" style={{ color: 'var(--fx-accent)' }}>
                Show all matches
              </button>
            </>
          )}
        </p>
      )}

      {/* Always reflects every active filter together (role + month +
          tournament + venue + format) — unlike a per-chip count, this can't
          go stale relative to whatever's currently selected. */}
      {!loading && !error && matches.length > 0 && (
        <p className="font-rajdhani text-xs" style={{ color: 'var(--fx-text-faint)' }}>
          {totalCount} match{totalCount === 1 ? '' : 'es'}
          {matches.length < totalCount ? ` · showing ${matches.length}` : ''}
          {dayFilter ? ` · ${visibleMatches.length} on ${selectedGroup && selectedGroup.dates.length > 1 ? 'these dates' : 'this date'}` : ''}
        </p>
      )}

      {/* Flagged matches pinned above the rest — scoped to whatever page is
          currently loaded (this list is cursor-paginated, so a flag on a
          match many pages back won't jump here until that page is loaded;
          the admin backfill page at /admin/scorecard-backfill has the full,
          unpaginated view across every flagged match). */}
      {(() => {
        const flagged = visibleMatches.filter(m => m.needs_reconciliation)
        const rest    = visibleMatches.filter(m => !m.needs_reconciliation)
        function patchMatch(bookingId: string, patch: Partial<MatchSummary>) {
          setMatches(prev => prev.map(x => x.booking_id === bookingId ? { ...x, ...patch } : x))
        }
        return (
          <>
            {flagged.length > 0 && (
              <div className="space-y-3">
                <h2 className="font-rajdhani text-xs font-bold tracking-widest uppercase" style={{ color: 'var(--fx-accent-dim)' }}>
                  ⚠ Needs Reconciliation
                </h2>
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-x-4 gap-y-3 items-start">
                {flagged.map(m => (
                  <MatchHistoryCard
                    key={m.booking_id}
                    match={m}
                    canEditRoles={canEditRoles}
                    canEditTournament={canEditTournament}
                    isWrangler={isWrangler}
                    onScorecardStatusChange={(bookingId, status) => patchMatch(bookingId, { scorecard_status: status })}
                    onMatchPatch={patchMatch}
                  />
                ))}
                </div>
              </div>
            )}
            <div className="space-y-3">
              {flagged.length > 0 && rest.length > 0 && (
                <h2 className="font-rajdhani text-xs font-bold tracking-widest uppercase" style={{ color: 'var(--fx-text-faint)' }}>
                  All Matches
                </h2>
              )}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-x-4 gap-y-3 items-start">
              {rest.map(m => (
                <MatchHistoryCard
                  key={m.booking_id}
                  match={m}
                  canEditRoles={canEditRoles}
                  canEditTournament={canEditTournament}
                  isWrangler={isWrangler}
                  onScorecardStatusChange={(bookingId, status) => patchMatch(bookingId, { scorecard_status: status })}
                  onMatchPatch={patchMatch}
                />
              ))}
              </div>
            </div>
          </>
        )
      })()}

      {!loading && nextCursor && (
        <div className="text-center pt-2">
          <button
            onClick={loadMore}
            disabled={loadingMore}
            className="font-rajdhani text-xs font-bold tracking-wide uppercase disabled:opacity-40 px-5 py-2.5 rounded transition-colors"
            style={{ background: 'var(--fx-hero-bg)', border: '1px solid var(--fx-border)', color: 'var(--fx-text-muted)' }}>
            {loadingMore ? 'Loading…' : 'Load Older Matches'}
          </button>
        </div>
      )}
    </div>
  )
}

// Share the standalone match page (/matches/history/[bookingId], visible to any
// signed-in member). Native share sheet where available, else copies the link.
function MatchShareButton({ bookingId }: { bookingId: string }) {
  const [copied, setCopied] = useState(false)
  async function share() {
    const url = `${window.location.origin}/matches/history/${bookingId}`
    try {
      if (navigator.share) { await navigator.share({ title: 'Spartans Match', url }); return }
      await navigator.clipboard.writeText(url)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch { /* user cancelled the share sheet */ }
  }
  return (
    <button type="button" onClick={share} title="Share this match" aria-label="Share this match"
      style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', background: 'none', border: 'none', padding: 0, cursor: 'pointer', color: 'var(--scorecard-text-muted)', fontSize: '10px', fontWeight: 600 }}>
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="18" cy="5" r="3" /><circle cx="6" cy="12" r="3" /><circle cx="18" cy="19" r="3" />
        <line x1="8.6" y1="13.5" x2="15.4" y2="17.5" /><line x1="15.4" y1="6.5" x2="8.6" y2="10.5" />
      </svg>
      {copied && <span>Link copied</span>}
    </button>
  )
}

function MatchHistoryCard({
  match, canEditRoles, canEditTournament, isWrangler, onScorecardStatusChange, onMatchPatch,
}: {
  match: MatchSummary
  canEditRoles: boolean
  canEditTournament: boolean
  isWrangler: boolean
  onScorecardStatusChange: (bookingId: string, status: ScorecardStatus) => void
  onMatchPatch: (bookingId: string, patch: Partial<MatchSummary>) => void
}) {
  const [squadOpen, setSquadOpen]     = useState(false)
  const [detail, setDetail]           = useState<MatchDetail | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError] = useState('')

  const [scorecardOpen, setScorecardOpen]       = useState(false)
  const [scorecard, setScorecard]               = useState<FullScorecard | null>(null)
  const [scorecardLoading, setScorecardLoading] = useState(false)
  const [scorecardError, setScorecardError]     = useState('')

  const [syncLoading, setSyncLoading] = useState(false)
  const [syncError, setSyncError]     = useState('')

  const ballType = match.ball_type ?? 'red'
  const showSyncIndicator = match.can_upload && !!match.scorecard_status && match.scorecard_status !== 'pending_parse'
  // Whether the verify area below will render its own CricHeroes icon —
  // either the universal "Stats verified with" line (any viewer, once
  // verified) or, for captain/VC/wrangler/admin/top-performer only, the
  // "Mark Scorecard as Verified" action line (not yet verified, not
  // flagged — the flagged branch has no icon). When true, the icon row's
  // separate CricHeroes link is hidden — that same icon is repurposed
  // below instead of rendering a second, non-interactive decorative copy.
  const showsVerifyAction = match.can_verify
    && ['synced', 'fees_applied'].includes(match.scorecard_status ?? '')
    && !match.needs_reconciliation
    && !match.verified
  const verifyRowHasCricHeroesLink = match.verified || showsVerifyAction
  // Wrangler-only share affordance — never shown once already verified
  // (nothing left to ask the performer to do) or flagged (no actionable
  // control on the receiving end either, see ReconciliationControls).
  const showsPerformerShare = isWrangler && showsVerifyAction && match.top_performers.some(p => p.player_id)

  // Squad detail is also needed to resolve CricHeroes links in the
  // scorecard tables, so either panel opening triggers the same fetch.
  useEffect(() => {
    if (!(squadOpen || scorecardOpen) || detail || detailLoading) return
    setDetailLoading(true)
    setDetailError('')
    fetch(`/api/matches/history/${match.booking_id}`)
      .then(res => res.json())
      .then(data => {
        if (data.error) { setDetailError(data.error); return }
        setDetail(data)
      })
      .catch(() => setDetailError('Network error'))
      .finally(() => setDetailLoading(false))
  }, [squadOpen, scorecardOpen, detail, detailLoading, match.booking_id])

  useEffect(() => {
    if (!scorecardOpen || scorecard || scorecardLoading) return
    setScorecardLoading(true)
    setScorecardError('')
    fetch(`/api/matches/history/${match.booking_id}/scorecard`)
      .then(res => res.json().then(data => ({ ok: res.ok, data })))
      .then(({ ok, data }) => {
        if (!ok) { setScorecardError(data.error ?? 'Failed to load scorecard'); return }
        setScorecard(data)
      })
      .catch(() => setScorecardError('Network error'))
      .finally(() => setScorecardLoading(false))
  }, [scorecardOpen, scorecard, scorecardLoading, match.booking_id])

  async function handleSyncStats() {
    setSyncLoading(true)
    setSyncError('')
    try {
      const res = await fetch('/api/admin/sync-match-stats', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ booking_id: match.booking_id }),
      })
      const data = await res.json()
      if (!res.ok) { setSyncError(data.error ?? 'Sync failed'); return }
      onScorecardStatusChange(match.booking_id, 'synced')
    } catch {
      setSyncError('Network error')
    } finally {
      setSyncLoading(false)
    }
  }

  return (
    <div className="animate-rise-in" style={{
      background: 'var(--scorecard-card-bg)',
      border: '1px solid var(--scorecard-card-border)',
      borderRadius: '12px',
      padding: '14px 16px',
      display: 'flex',
      flexDirection: 'column',
      gap: '10px',
      fontFamily: "'DM Sans', 'Segoe UI', sans-serif",
      boxShadow: '0 4px 20px rgba(0,0,0,0.4)',
      position: 'relative',
      overflow: 'hidden',
    }}>
      <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: '3px', background: 'var(--scorecard-accent-gradient)' }} />

      {/* Date + slot + format */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span style={{ fontSize: '12px', fontWeight: 600, color: 'var(--fx-accent)', letterSpacing: '0.05em' }}>
          {formatDate(match.game_date)} · {match.match_time
            ? match.match_time.slice(0, 5).replace(/^0/, '') + ' ' + (parseInt(match.match_time) < 12 ? 'AM' : 'PM')
            : slotLabel(match.slot_time)}
        </span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '10px' }}>
          {match.format && (
            <span style={{ background: '#1E3A5F', color: '#93C5FD', fontSize: '10px', fontWeight: 700, padding: '2px 8px', borderRadius: '999px', letterSpacing: '0.08em' }}>
              {match.format}
            </span>
          )}
          <MatchShareButton bookingId={match.booking_id} />
        </span>
      </div>

      {/* Tournament + opponent */}
      <div>
        <div style={{ fontSize: '15px', fontWeight: 700, color: 'var(--scorecard-heading-text)', lineHeight: 1.3, marginBottom: '3px' }}>
          {/* Links into "Yours Statistically" (/leaderboard) pre-filtered to
              this tournament — category defaults to mvp (Honor Board's
              Overall/Monthly sub-tabs ignore/reset tournament scoping, see
              LeaderboardFilters.tsx) and year
              is forced to 'all' so a tournament spanning outside the current
              calendar year isn't silently hidden by the page's own
              current-year default. Underlined in gold — same hyperlink
              convention as the tournament name → CricHeroes points table
              link on FixturesCard.tsx — so it reads as clickable at a glance
              rather than blending into the plain white heading text. */}
          {match.tournament_id ? (
            <Link prefetch={false} href={`/leaderboard?tournament=${match.tournament_id}&category=mvp&year=all`}
              style={{ color: 'var(--scorecard-heading-text)', textDecoration: 'underline', textDecorationColor: 'var(--fx-accent)', textUnderlineOffset: '3px' }}
              title="View stats for this tournament">
              {match.tournament_name ?? 'Unassigned'}
            </Link>
          ) : (
            match.tournament_name ?? 'Unassigned'
          )}
        </div>
        {/* The hero summary below already names the opponent once stats exist. */}
        {!match.stats && (
          <div style={{ fontSize: '12px', color: 'var(--scorecard-text-muted)' }}>
            vs <span style={{ color: 'var(--scorecard-text-2)', fontWeight: 500 }}>{match.opponent_name || 'TBD'}</span>
          </div>
        )}
        {/* Ground link mirrors FixturesCard: hyperlinked when the tournament
            has a maps_url, falling back to the booking's free-text venue
            when no ground record is attached. */}
        {match.ground?.name ? (
          <div style={{ fontSize: '11px', color: 'var(--scorecard-text-faint)', marginTop: '4px' }}>
            {'@ '}
            {match.ground.maps_url ? (
              <a href={match.ground.maps_url} target="_blank" rel="noopener noreferrer"
                style={{ color: '#34A853', textDecoration: 'none' }}>
                {match.ground.name}
              </a>
            ) : (
              <span>{match.ground.name}</span>
            )}
          </div>
        ) : match.venue ? (
          <div style={{ fontSize: '11px', color: 'var(--scorecard-text-faint)', marginTop: '4px' }}>📍 {match.venue}</div>
        ) : null}
      </div>

      {/* Reconciliation banner — deliberately placed above the result strip
          so it's the first thing anyone sees on a flagged match, not a
          detail buried after the score. */}
      {match.needs_reconciliation && (
        <div style={{ background: 'var(--scorecard-warn-bg)', border: '1px solid var(--scorecard-warn-border)', borderRadius: '8px', padding: '8px 10px' }}>
          <p style={{ fontSize: '11px', fontWeight: 700, color: 'var(--scorecard-warn-text)', display: 'flex', alignItems: 'center', gap: '5px' }}>
            <NotifyIcon size={12} /> Stats Discrepancy Reported
          </p>
          <p style={{ fontSize: '11px', color: 'var(--scorecard-warn-text-2)', marginTop: '2px' }}>{match.reconciliation_note}</p>
          <p style={{ fontSize: '10px', color: 'var(--scorecard-text-muted)', marginTop: '2px' }}>
            Reported by {match.reconciliation_flagged_by_name ?? 'someone'}
            {match.reconciliation_flagged_at ? ` on ${new Date(match.reconciliation_flagged_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}` : ''}
            {' '}· queued for re-fetch
          </p>
        </div>
      )}

      {/* Result strip — only once stats have been synced. This is the
          headline of a completed match, so it gets the bordered/prominent
          treatment — a passive "stats synced" note should never outshine it.
          Toss line above the score, the result+margin badge below it — see
          matchResultDisplay.ts and features/post-match-scorecard.md §17. */}
      {match.stats && (() => {
        const battedFirst = deriveBattedFirst(match.stats.toss_won, match.stats.toss_decision)
        const tossLine = buildTossLine(match.stats.toss_won, match.stats.toss_decision)
        const resultKind = normaliseMatchResultKind(match.stats.match_result)
        const margin = computeMatchMargin(
          resultKind, battedFirst,
          match.stats.team_total, match.stats.team_wickets,
          match.stats.opponent_total, match.stats.opponent_wickets,
        )
        const resultLine = buildResultLine(match.stats.match_result, margin)
        return (
          <MatchHeroSummary
            battedFirst={battedFirst}
            opponentName={match.opponent_name}
            own={{ total: match.stats.team_total, wickets: match.stats.team_wickets, overs: match.stats.team_overs }}
            opp={{ total: match.stats.opponent_total, wickets: match.stats.opponent_wickets, overs: match.stats.opponent_overs }}
            resultLine={resultLine}
            tossLine={tossLine}
            topBat={match.stats.top_bat}
            topBowl={match.stats.top_bowl}
            ballType={ballType}
          />
        )
      })()}

      {/* Only the actionable states render here — no upload yet, or a stuck
          pending_parse needing retry. Once a status is confirmed (parsed,
          synced, fees_applied) it's a passive checkpoint, not something to
          act on, so it moves into the subtle icon-row indicator below. */}
      {match.can_upload && (!match.scorecard_status || match.scorecard_status === 'pending_parse') && (
        <ScorecardUploadButton
          bookingId={match.booking_id}
          uploadStatus={match.scorecard_status}
          canUpload={match.can_upload}
          onStatusChange={onScorecardStatusChange}
        />
      )}

      {/* Same audience as the upload button — wrangler/admin (any booking)
          or captain/VC for this specific booking (match.can_upload) — not
          gated to admin alone. Server-side re-checks the identical set. */}
      {match.scorecard_status === 'parsed' && match.can_upload && (
        <div>
          <button onClick={handleSyncStats} disabled={syncLoading}
            className="font-rajdhani text-xs font-bold tracking-wide bg-[var(--fx-badge-bg)] border border-[var(--fx-badge-border)] text-[var(--fx-badge-text)] hover:opacity-80 disabled:opacity-40 px-3 py-1.5 rounded transition-opacity">
            {syncLoading ? 'Syncing…' : 'Sync Stats from Analytics DB'}
          </button>
          {syncError && <p className="font-rajdhani text-xs mt-1" style={{ color: 'var(--fx-danger-text)' }}>{syncError}</p>}
        </div>
      )}

      {/* A match can be re-synced after it's already 'synced' — e.g. a
          player_name gets reconciled (see player-identity-resolution.md)
          after the first sync, so the cached batting/bowling rows here are
          still missing player_id and can't resolve a top performer. Never
          offered once fees are applied — matchStatsSync.ts refuses to
          regress that status anyway, so there's nothing for a re-sync to
          fix there beyond what's already cached. */}
      {match.scorecard_status === 'synced' && match.can_upload && (
        <div>
          <button onClick={handleSyncStats} disabled={syncLoading}
            className="font-rajdhani text-[10px] font-semibold text-[var(--scorecard-text-faint)] hover:text-[var(--fx-accent)] disabled:opacity-40 underline underline-offset-2 transition-colors">
            {syncLoading ? 'Re-syncing…' : 'Re-sync stats from Analytics DB'}
          </button>
          {syncError && <p className="font-rajdhani text-[10px] mt-1" style={{ color: 'var(--fx-danger-text)' }}>{syncError}</p>}
        </div>
      )}

      {/* Icons row — sync status (subtle) and CricHeroes. The Ground icon
          was removed here — the ground name under the opponent above is
          already the clickable affordance for opening the map, so a second
          identical link further down the card was pure redundancy. The
          CricHeroes icon is hidden here whenever the verification row below
          is about to show it instead (verifyRowHasCricHeroesLink) — same
          reasoning as Ground: one real, clickable icon, reused, not two. */}
      {(showSyncIndicator || (match.cricheroes_url && !verifyRowHasCricHeroesLink)) && (
        <>
          <div style={{ height: '1px', background: 'var(--scorecard-divider)' }} />
          <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
            {showSyncIndicator && match.scorecard_status && (
              <ScorecardSyncIndicator status={match.scorecard_status} />
            )}
            <div style={{ flex: 1 }} />
            {match.cricheroes_url && !verifyRowHasCricHeroesLink && (
              <a href={match.cricheroes_url} target="_blank" rel="noopener noreferrer" title="Open in CricHeroes"
                style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '3px', textDecoration: 'none' }}>
                <CricHeroesIcon size={22} />
                <span style={{ fontSize: '9px', color: 'var(--scorecard-text-faint)' }}>CricHeroes</span>
              </a>
            )}
          </div>
        </>
      )}

      {/* Verified status — visible to every viewer, not just the
          captain/VC/wrangler/admin audience that can act on it. Once a
          scorecard is verified there's nothing left to do with it, so this
          is the same read-only line for everyone. */}
      {match.verified && <VerifiedStatusLine cricheroesUrl={match.cricheroes_url} />}

      {/* Mark-verified / notify-discrepancy controls — captain/VC for this
          booking, wrangler/admin for any booking, or this match's own
          resolved top performer for this booking alone (match.can_verify —
          see matchTopPerformers.ts). Renders either the flagged info line
          or the action line; never both, and never once verified (covered
          above instead). */}
      {match.can_verify && (match.needs_reconciliation || showsVerifyAction) && (
        <ReconciliationControls
          match={match}
          onPatch={patch => onMatchPatch(match.booking_id, patch)}
        />
      )}

      {/* Wrangler-only convenience — a direct link to the standalone match
          page for whoever topped batting/bowling, pre-filled with a
          congratulatory WhatsApp message asking them to verify. Does not
          grant anything itself — canActOnScorecard() already grants the
          performer verify/flag rights independently of whether anyone
          ever taps this button. */}
      {showsPerformerShare && (
        <PerformerShareButton
          bookingId={match.booking_id}
          performers={match.top_performers}
          gameDate={match.game_date}
          tournamentName={match.tournament_name}
          ballType={ballType}
        />
      )}

      {/* Collapsible squad — once the scorecard is synced AND C/VC/WK are
          all set, this panel is redundant (the scorecard already lists
          who played, and roles never need touching again). Kept visible
          whenever roles are still incomplete so they can be fixed, or the
          scorecard hasn't synced yet so the squad list is the only record
          of selection. Direct Supabase edit remains the escape hatch for
          the rare post-sync correction. */}
      {(!match.stats || !match.roles_complete) && (
        <div>
          <div style={{ height: '1px', background: 'var(--scorecard-divider)' }} />
          <button
            onClick={() => setSquadOpen(v => !v)}
            style={{ width: '100%', display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: 'none', border: 'none', cursor: 'pointer', padding: '6px 0' }}>
            <span style={{ fontSize: '11px', fontWeight: 700, letterSpacing: '0.06em', color: 'var(--fx-accent)' }}>
              SQUAD{detail ? ` · ${detail.squad.length} players` : ''}
            </span>
            <span style={{ fontSize: '14px', color: 'var(--scorecard-text-faint)' }}>{squadOpen ? '▲' : '▼'}</span>
          </button>

          {squadOpen && (
            <Expand><div style={{ paddingTop: '4px', paddingBottom: '2px' }}>
              {detailLoading && <p className="font-rajdhani text-sm" style={{ color: 'var(--scorecard-text-faint)' }}>Loading squad…</p>}
              {detailError && <p className="font-rajdhani text-sm" style={{ color: 'var(--fx-danger-text)' }}>{detailError}</p>}
              {detail && (
                <SquadPanel
                  detail={detail}
                  onDetailChange={setDetail}
                  canEditRoles={canEditRoles}
                  canEditTournament={canEditTournament}
                />
              )}
            </div></Expand>
          )}
        </div>
      )}

      {/* Collapsible full scorecard — only once stats have been synced */}
      {match.stats && (
        <div>
          <div style={{ height: '1px', background: 'var(--scorecard-divider)' }} />
          <button
            onClick={() => setScorecardOpen(v => !v)}
            style={{ width: '100%', display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: 'none', border: 'none', cursor: 'pointer', padding: '6px 0' }}>
            <span style={{ fontSize: '11px', fontWeight: 700, letterSpacing: '0.06em', color: 'var(--fx-accent)' }}>
              SCORECARD
            </span>
            <span style={{ fontSize: '14px', color: 'var(--scorecard-text-faint)' }}>{scorecardOpen ? '▲' : '▼'}</span>
          </button>

          {scorecardOpen && (
            <Expand><div style={{ paddingTop: '4px', paddingBottom: '2px' }}>
              {scorecardLoading && <p className="font-rajdhani text-sm" style={{ color: 'var(--scorecard-text-faint)' }}>Loading scorecard…</p>}
              {scorecardError && <p className="font-rajdhani text-sm" style={{ color: 'var(--fx-danger-text)' }}>{scorecardError}</p>}
              {scorecard && (
                <MatchTabs
                  bookingId={match.booking_id}
                  format={match.format}
                  battedFirst={match.stats ? deriveBattedFirst(match.stats.toss_won, match.stats.toss_decision) : null}
                  batting={scorecard.batting}
                  bowling={scorecard.bowling}
                  fielding={scorecard.fielding}
                  teamList={scorecard.team_list}
                  fallOfWickets={scorecard.fall_of_wickets}
                  opponentFallOfWickets={scorecard.opponent_fall_of_wickets}
                  teamTotal={match.stats?.team_total}
                  teamOvers={match.stats?.team_overs}
                  teamWickets={match.stats?.team_wickets}
                  opponentTotal={match.stats?.opponent_total}
                  opponentOvers={match.stats?.opponent_overs}
                  opponentWickets={match.stats?.opponent_wickets}
                  opponentName={match.opponent_name}
                  squad={detail?.squad}
                />
              )}
            </div></Expand>
          )}
        </div>
      )}
    </div>
  )
}

function SquadPanel({
  detail, onDetailChange, canEditRoles, canEditTournament,
}: {
  detail: MatchDetail
  onDetailChange: (d: MatchDetail) => void
  canEditRoles: boolean
  canEditTournament: boolean
}) {
  const [editedSquad, setEditedSquad] = useState<SquadPlayer[]>(detail.squad)
  const [rolesSaving, setRolesSaving] = useState(false)
  const [rolesError, setRolesError]   = useState('')

  useEffect(() => { setEditedSquad(detail.squad) }, [detail.squad])

  const captainCount = editedSquad.filter(p => p.is_captain).length
  const vcCount      = editedSquad.filter(p => p.is_vc).length
  const showWarning  = canEditRoles && (captainCount !== 1 || vcCount !== 1)

  function toggleRole(playerId: string, role: 'is_captain' | 'is_vc' | 'is_wk') {
    setEditedSquad(prev => prev.map(p => p.player_id === playerId ? { ...p, [role]: !p[role] } : p))
  }

  const rolesDirty = editedSquad.some(p => {
    const orig = detail.squad.find(o => o.player_id === p.player_id)
    return !orig || orig.is_captain !== p.is_captain || orig.is_vc !== p.is_vc || orig.is_wk !== p.is_wk
  })

  async function saveRoles() {
    setRolesSaving(true)
    setRolesError('')
    try {
      const res = await fetch(`/api/matches/history/${detail.booking.booking_id}/roles`, {
        method:  'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(editedSquad.map(p => ({
          player_id:  p.player_id,
          is_captain: p.is_captain,
          is_vc:      p.is_vc,
          is_wk:      p.is_wk,
        }))),
      })
      const data = await res.json()
      if (!res.ok) { setRolesError(data.error ?? 'Failed to save roles'); return }
      onDetailChange({ ...detail, squad: editedSquad })
    } catch {
      setRolesError('Network error')
    } finally {
      setRolesSaving(false)
    }
  }

  return (
    <div className="space-y-3">
      <div className="space-y-1">
        {editedSquad
          .slice()
          .sort((a, b) => a.player_name.localeCompare(b.player_name))
          .map(p => (
            <div key={p.player_id} className="flex items-center justify-between gap-3 py-1">
              <div className="flex items-center gap-2 min-w-0">
                <PlayerNameLink
                  name={p.player_name}
                  playerId={p.player_id}
                  cricHeroesUrl={p.cricheroes_url}
                  className="font-rajdhani text-sm text-[var(--scorecard-text-2)] truncate"
                />
                {!canEditRoles && (
                  <>
                    {p.is_captain && <RoleBadge label="C" />}
                    {p.is_vc      && <RoleBadge label="VC" />}
                    {p.is_wk      && <RoleBadge label="WK" />}
                  </>
                )}
              </div>
              {canEditRoles && (
                <div className="flex items-center gap-1.5 flex-shrink-0">
                  <RoleToggle active={p.is_captain} label="C"  onClick={() => toggleRole(p.player_id, 'is_captain')} />
                  <RoleToggle active={p.is_vc}      label="VC" onClick={() => toggleRole(p.player_id, 'is_vc')} />
                  <RoleToggle active={p.is_wk}      label="WK" onClick={() => toggleRole(p.player_id, 'is_wk')} />
                </div>
              )}
            </div>
          ))}
        {editedSquad.length === 0 && (
          <p className="font-rajdhani text-sm text-[var(--scorecard-text-faint)]">No squad recorded for this match.</p>
        )}
      </div>

      {showWarning && (
        <p className="font-rajdhani text-xs rounded px-3 py-2" style={{ color: 'var(--scorecard-warn-text-2)', background: 'var(--scorecard-warn-bg)', border: '1px solid var(--scorecard-warn-border)' }}>
          ⚠ This squad has {captainCount} captain{captainCount === 1 ? '' : 's'} and {vcCount} vice-captain{vcCount === 1 ? '' : 's'} marked — expected exactly one of each.
        </p>
      )}

      {canEditRoles && (
        <div className="flex items-center gap-3">
          <button
            onClick={saveRoles}
            disabled={!rolesDirty || rolesSaving}
            className="font-rajdhani text-xs font-bold tracking-wide bg-[var(--fx-badge-bg)] border border-[var(--fx-badge-border)] text-[var(--fx-badge-text)] hover:opacity-80 disabled:opacity-40 px-3 py-1.5 rounded transition-opacity">
            {rolesSaving ? 'Saving…' : 'Save Role Changes'}
          </button>
          {rolesError && <p className="font-rajdhani text-xs" style={{ color: 'var(--fx-danger-text)' }}>{rolesError}</p>}
        </div>
      )}

      {canEditTournament && (
        <TournamentReassign
          bookingId={detail.booking.booking_id}
          currentTournamentId={detail.booking.tournament_id}
          currentTournamentName={detail.booking.tournament_name}
          onSaved={(id, name) => onDetailChange({
            ...detail,
            booking: { ...detail.booking, tournament_id: id, tournament_name: name },
          })}
        />
      )}
    </div>
  )
}

function RoleBadge({ label }: { label: string }) {
  return (
    <span className="font-rajdhani text-[9px] font-bold px-1.5 py-0.5 rounded"
      style={{ background: 'var(--fx-badge-bg)', border: '1px solid var(--fx-badge-border)', color: 'var(--fx-badge-text)' }}>
      {label}
    </span>
  )
}

function RoleToggle({ active, label, onClick }: { active: boolean; label: string; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className="font-rajdhani text-[10px] font-bold px-2 py-1 rounded border transition-colors"
      style={active
        ? { background: 'var(--fx-badge-bg)', borderColor: 'var(--fx-badge-border)', color: 'var(--fx-badge-text)' }
        : { background: 'var(--scorecard-table-bg)', borderColor: 'var(--scorecard-table-border)', color: 'var(--scorecard-text-faint)' }
      }>
      {label}
    </button>
  )
}

function TournamentReassign({
  bookingId, currentTournamentId, currentTournamentName, onSaved,
}: {
  bookingId: string
  currentTournamentId: string | null
  currentTournamentName: string | null
  onSaved: (id: string | null, name: string | null) => void
}) {
  const [tournaments, setTournaments] = useState<Tournament[]>([])
  const [selected, setSelected]       = useState(currentTournamentId ?? '')
  const [saving, setSaving]           = useState(false)
  const [error, setError]             = useState('')

  useEffect(() => {
    fetch('/api/tournaments')
      .then(res => res.json())
      .then(data => setTournaments((data.tournaments ?? []).filter((t: Tournament) => t.active)))
      .catch(() => {})
  }, [])

  const dirty = selected !== (currentTournamentId ?? '')

  async function save() {
    setSaving(true)
    setError('')
    try {
      const res = await fetch(`/api/matches/history/${bookingId}/tournament`, {
        method:  'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ tournament_id: selected || null }),
      })
      const data = await res.json()
      if (!res.ok) { setError(data.error ?? 'Failed to reassign tournament'); return }
      const name = tournaments.find(t => t.id === selected)?.name ?? null
      onSaved(selected || null, name)
    } catch {
      setError('Network error')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="pt-3 space-y-2" style={{ borderTop: '1px solid var(--scorecard-table-border)' }}>
      <label className="form-label">Tournament (admin correction)</label>
      <div className="flex items-center gap-2">
        <select value={selected} onChange={e => setSelected(e.target.value)} className="form-input text-xs flex-1">
          <option value="">— Unassigned —</option>
          {tournaments.map(t => (
            <option key={t.id} value={t.id}>{t.name}</option>
          ))}
        </select>
        <button
          onClick={save}
          disabled={!dirty || saving}
          className="font-rajdhani text-xs font-bold tracking-wide bg-crimson hover:bg-crimson-dark disabled:opacity-40 text-white px-3 py-2 rounded transition-colors flex-shrink-0">
          {saving ? 'Saving…' : 'Save'}
        </button>
      </div>
      {error && <p className="font-rajdhani text-xs" style={{ color: 'var(--fx-danger-text)' }}>{error}</p>}
      {!dirty && currentTournamentName && (
        <p className="font-rajdhani text-[10px]" style={{ color: 'var(--scorecard-text-faint)' }}>Currently: {currentTournamentName}</p>
      )}
    </div>
  )
}
