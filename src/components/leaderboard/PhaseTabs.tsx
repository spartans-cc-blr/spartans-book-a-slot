'use client'
// Phase-of-play tabs (All / Powerplay / Middle / Death) for Detailed → Bowl's two control charts.
// Only rendered by the page when exactly one format is selected (phases differ per format) and the
// gate in bowlingPhaseLeaders.ts passes (≥50% of the filter's matches have complete commentary, and
// enough bowlers with a real sample in the phase). Affects the charts only, not the table below.
// Same ?param + router.replace pattern as PitchTypeTabs.tsx; LeaderboardFilters' own navigate()
// never carries `phase` forward, so changing format/year/etc. resets it to "All".

import { useRouter, useSearchParams } from 'next/navigation'
import { PHASE_LABEL, phaseRangeLabel, type PhaseKey } from '@/lib/ballByBall'
import { Toggle } from './LeaderboardFilterBar'

export function PhaseTabs({
  active, phases, format, totalOvers, covered, total, mismatched = 0,
}: {
  active: PhaseKey | 'all'
  phases: PhaseKey[]
  format: string
  totalOvers: number
  covered: number
  total: number
  mismatched?: number
}) {
  const router = useRouter()
  const searchParams = useSearchParams()

  function select(key: string) {
    const params = new URLSearchParams(searchParams.toString())
    if (!key) params.delete('phase')
    else params.set('phase', key)
    router.replace(`/leaderboard?${params.toString()}`, { scroll: false })
  }

  return (
    <div className="mb-4">
      <Toggle label="Phase" value={active === 'all' ? '' : active} onSelect={select}
        options={[{ value: '', label: 'All' }, ...phases.map(p => ({ value: p, label: PHASE_LABEL[p], title: phaseRangeLabel(p, totalOvers) }))]} />
      <p className="font-rajdhani text-xs text-[var(--stats-text-muted)] dark:text-zinc-500 mt-1.5">
        Phase views use ball-by-ball commentary: {covered === total ? `all ${total}` : `${covered} of ${total}`} {format} matches in this filter{mismatched > 0 ? ` (${mismatched} more ${mismatched === 1 ? 'has' : 'have'} commentary that doesn't match the scorecard, so ${mismatched === 1 ? 'is' : 'are'} left out)` : ''}. They change the two charts below only, not the table.
      </p>
    </div>
  )
}
