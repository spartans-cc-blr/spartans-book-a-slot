// League/Knockout and One Day/Regular scoping for /leaderboard. Pure and
// client-safe. Same vocabulary and rules as Team Record (teamStatsCore.ts):
// an unclassified stage_type counts as league, and a booking with no
// tournament counts as regular. See features/leaderboard.md §2.1.
import type { EventFilter, StageFilter } from './teamStatsCore'

export type { EventFilter, StageFilter }

export function parseStage(v: string | undefined): StageFilter | undefined {
  return v === 'league' || v === 'knockout' ? v : undefined
}

export function parseEvent(v: string | undefined): EventFilter | undefined {
  return v === 'oneday' || v === 'regular' ? v : undefined
}

export function matchesStage(stageType: string | null | undefined, stage?: StageFilter): boolean {
  if (!stage) return true
  return (stageType === 'knockout') === (stage === 'knockout')
}

export function matchesEvent(isOneDay: boolean, event?: EventFilter): boolean {
  if (!event) return true
  return isOneDay === (event === 'oneday')
}

/**
 * Knockout-only and one-day-only views cover a handful of games a season, so
 * they get the same relaxed qualification bars as a single tournament/ground.
 */
export function isSmallSampleScope(stage?: StageFilter, event?: EventFilter): boolean {
  return stage === 'knockout' || event === 'oneday'
}

/** " — knockout games, one-day tournaments" style suffix for the glossary; '' when unrestricted. */
export function scopeSuffix(stage?: StageFilter, event?: EventFilter): string {
  const parts = [
    stage === 'knockout' ? 'knockout games' : stage === 'league' ? 'league games' : null,
    event === 'oneday' ? 'one-day tournaments' : event === 'regular' ? 'regular tournaments' : null,
  ].filter(Boolean)
  return parts.length ? ` (${parts.join(', ')} only)` : ''
}
