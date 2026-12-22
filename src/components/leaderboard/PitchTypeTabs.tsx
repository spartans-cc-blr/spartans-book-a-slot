'use client'
// Pitch Type tab row for /leaderboard's Detailed → Bat/Bowl tabs — narrows
// LeaderboardTable below it (and, on Bat, sits under BattingPositionLeaders
// rather than filtering it — see src/app/leaderboard/page.tsx) to matches
// played on one surface. Only ever rendered by the page when no Tournament/
// Ground is already selected (a tournament already pins one specific
// pitch_type or none at all — see features/team-stats.md §6), so there's no
// "hidden but still filtering" state to worry about here.
//
// Navigates via a plain ?pitch= query param, same pattern as
// CaptainPicker.tsx — merges into whatever's already in the URL rather than
// rebuilding it from scratch, so Year/Format/etc. selected via
// LeaderboardFilters are preserved. Conversely, LeaderboardFilters' own
// navigate() rebuilds the URL from just its own props and never carries
// `pitch` forward — so any change made there (year, tournament, format,
// switching category, ...) naturally resets the pitch tab back to "All",
// which is the desired behaviour once a Tournament/Ground is picked (the
// tabs disappear) and harmless everywhere else.

import { useRouter, useSearchParams } from 'next/navigation'
import type { PitchType } from '@/types'
import { Toggle } from './LeaderboardFilterBar'

const TABS: { value: PitchType | ''; label: string }[] = [
  { value: '', label: 'All' },
  { value: 'Matted', label: 'Matted' },
  { value: 'Astro', label: 'Astro' },
  { value: 'Turf', label: 'Turf' },
]

export function PitchTypeTabs({ active }: { active: PitchType | 'all' }) {
  const router = useRouter()
  const searchParams = useSearchParams()

  function select(key: string) {
    const params = new URLSearchParams(searchParams.toString())
    if (!key) params.delete('pitch')
    else params.set('pitch', key)
    router.replace(`/leaderboard?${params.toString()}`, { scroll: false })
  }

  return (
    <div className="mb-4">
      <Toggle label="Pitch" value={active === 'all' ? '' : active} options={TABS} onSelect={select} />
    </div>
  )
}
