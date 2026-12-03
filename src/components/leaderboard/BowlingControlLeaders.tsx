// Detailed → Bowl only — two top-10 bar charts above the table:
//   1. Dot ball % (dot balls ÷ balls bowled), highest first.
//   2. Boundary % conceded ((fours + sixes) ÷ balls bowled), lowest first.
// Ranked within the 15 bowlers with the most balls bowled (rankControl()). The
// items come from the leaderboard rows (scorecard data) or, when a phase tab is
// selected, from ball-by-ball commentary. Plain server component (no hooks);
// see features/leaderboard.md §6.2.2 and §6.2.3.

import { PlayerNameLink } from '@/lib/playerLink'
import { PHASE_KEYS, PHASE_LABEL, type PhaseKey } from '@/lib/ballByBall'
import { CONTROL_COHORT_SIZE, rankControl, type ControlEntry, type ControlItem } from '@/lib/bowlingPhaseLeaders'

// Segment colours for the stacked "All" view: theme-aware soft fills (see --phase-* in globals.css).
const PHASE_COLOUR: Record<PhaseKey, string> = { pp: 'var(--phase-pp-bg)', mid: 'var(--phase-mid-bg)', death: 'var(--phase-death-bg)' }

function Chart({ title, subtitle, entries, unit, metric, phaseMinBalls }: { title: string; subtitle: string; entries: ControlEntry[]; unit: string; metric: 'dots' | 'boundaries'; phaseMinBalls?: number }) {
  const stacked = entries.some(e => e.item.phases)
  const max = Math.max(...entries.map(e => e.pct), 1)
  return (
    <div className="bg-[var(--stats-card-bg)] dark:bg-ink-3 border border-[var(--stats-card-border)] dark:border-ink-5 rounded p-4 mb-4">
      <h3 className="font-cinzel text-sm text-[var(--stats-accent)] dark:text-gold font-semibold mb-1">{title}</h3>
      <p className="font-rajdhani text-xs text-[var(--stats-text-muted)] dark:text-zinc-500 mb-2">{subtitle}</p>
      {stacked && (
        <div className="flex items-center gap-3 mb-3 font-rajdhani text-[11px] text-[var(--stats-text-muted)] dark:text-zinc-400">
          {PHASE_KEYS.map(k => (
            <span key={k} className="inline-flex items-center gap-1">
              <span className="inline-block w-2.5 h-2.5 rounded-sm border border-black/10 dark:border-white/10" style={{ background: PHASE_COLOUR[k] }} />{PHASE_LABEL[k]}
            </span>
          ))}
          {phaseMinBalls != null && (
            <span className="inline-flex items-center gap-1">
              <span className="inline-block w-2.5 h-2.5 rounded-sm border border-black/10 dark:border-white/10 opacity-40" style={{ background: 'repeating-linear-gradient(45deg, var(--phase-pp-bg) 0 2px, transparent 2px 4px)' }} />Tinted: under {phaseMinBalls} balls in that phase
            </span>
          )}
        </div>
      )}
      <div className="space-y-2">
        {entries.map((e, i) => (
          <div key={e.item.playerId} className="flex items-center gap-2">
            <span className="font-cinzel text-xs text-[var(--stats-text-muted)] dark:text-zinc-500 w-7 flex-shrink-0 text-right">{i + 1}</span>
            {e.item.phases ? (
              // Stacked: name outside the bar so nothing overlaps. On phones the bar drops to its own
              // full-width line under the name/figures; from sm up everything sits on one line.
              <div className="flex-1 min-w-0 flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="order-1 flex-1 min-w-0 sm:flex-none sm:w-44 font-rajdhani text-xs font-semibold text-[var(--stats-text)] dark:text-parchment truncate">
                  <PlayerNameLink name={e.item.playerName} playerId={e.item.playerId} cricHeroesUrl={e.item.cricheroesUrl} />
                </span>
                <span
                  className="order-2 sm:order-3 font-rajdhani text-[10px] leading-none font-semibold text-[var(--stats-text-muted)] dark:text-zinc-400 flex-shrink-0 whitespace-nowrap text-right sm:w-24"
                  title={`${e.count} ${unit} in ${e.balls} balls bowled`}
                >
                  {e.count} / {e.balls} balls
                </span>
                <span className="order-3 sm:order-4 font-rajdhani text-xs font-bold text-[var(--stats-accent)] dark:text-gold flex-shrink-0 w-12 text-right">{e.pct.toFixed(1)}%</span>
                <div className="order-4 basis-full sm:basis-0 sm:order-2 sm:flex-1 min-w-0 h-7 bg-[var(--stats-row-bg)] dark:bg-ink-4 rounded overflow-hidden">
                  <div className="h-full flex animate-bar-grow" style={{ width: `${Math.max((e.pct / max) * 100, 6)}%` }}>
                    {PHASE_KEYS.map(k => {
                      const t = e.item.phases![k]
                      const c = t[metric]
                      if (c === 0 || e.count === 0) return null
                      const own = t.balls > 0 ? (c / t.balls) * 100 : 0
                      const points = (c / e.balls) * 100 // this phase's share of the overall %, so segments sum to it
                      const thin = phaseMinBalls != null && t.balls < phaseMinBalls // too small a sample: tint, don't hide
                      return (
                        <div
                          key={k}
                          className="h-full flex items-center justify-end pr-1.5 overflow-hidden font-rajdhani text-[11px] font-bold border-r border-[var(--stats-card-bg)] dark:border-ink-3 last:border-r-0"
                          style={{ width: `${(c / e.count) * 100}%`, background: PHASE_COLOUR[k], color: 'var(--phase-text)', opacity: thin ? 0.4 : 1 }}
                          title={`${PHASE_LABEL[k]}${thin ? ' (small sample)' : ''}: ${c} ${unit} from ${t.balls} balls in this phase (${own.toFixed(1)}% of them). Adds ${points.toFixed(1)} points to the overall ${e.pct.toFixed(1)}%.`}
                        >
                          {(c / e.count) * (Math.max((e.pct / max) * 100, 6)) >= 9 ? points.toFixed(1) : ''}
                        </div>
                      )
                    })}
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex-1 relative h-7 bg-[var(--stats-row-bg)] dark:bg-ink-4 rounded overflow-hidden">
                <div className="absolute inset-y-0 left-0 bg-gold/40 rounded animate-bar-grow" style={{ width: `${Math.max((e.pct / max) * 100, 6)}%` }} />
                <div className="absolute inset-0 flex items-center gap-2 px-2.5">
                  <span className="font-rajdhani text-xs font-semibold text-[var(--stats-text)] dark:text-parchment truncate flex-1 min-w-0">
                    <PlayerNameLink name={e.item.playerName} playerId={e.item.playerId} cricHeroesUrl={e.item.cricheroesUrl} />
                  </span>
                  <span
                    className="font-rajdhani text-[10px] leading-none font-semibold text-[var(--stats-text-muted)] dark:text-zinc-400 flex-shrink-0 whitespace-nowrap w-24 text-right"
                    title={`${e.count} ${unit} in ${e.balls} balls bowled`}
                  >
                    {e.count} / {e.balls} balls
                  </span>
                  <span className="font-rajdhani text-xs font-bold text-[var(--stats-accent)] dark:text-gold flex-shrink-0 w-12 text-right">{e.pct.toFixed(1)}%</span>
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

export function BowlingControlLeaders({
  items, minBalls, phaseLabel = null, source = null, phaseMinBalls,
}: {
  /** Stacked view only: a bowler's phase segment with fewer balls than this is drawn tinted. */
  phaseMinBalls?: number
  items: ControlItem[]
  /** Smallest sample that can qualify at all (balls bowled overall, or in the selected phase). */
  minBalls: number
  /** e.g. "Powerplay (overs 1–6)" when a phase tab is selected. */
  phaseLabel?: string | null
  /** Caption for the stacked "All" view, e.g. which commentary it is built from. */
  source?: string | null
}) {
  const { dots, boundaries } = rankControl(items, minBalls)
  if (dots.length === 0) return null
  const scope = phaseLabel
    ? `${phaseLabel} only. Among the ${CONTROL_COHORT_SIZE} bowlers with the most balls bowled in it, for the current filter.`
    : source
      ? `Stacked by phase: each segment is that phase's share, in percentage points, of the bowler's overall % (segments add up to the % on the right; hover a segment for the phase's own rate). ${source} Among the ${CONTROL_COHORT_SIZE} bowlers with the most balls bowled, for the current filter.`
      : `Among the ${CONTROL_COHORT_SIZE} bowlers with the most balls bowled, for the current filter.`
  return (
    <>
      <Chart
        title={phaseLabel ? `Dot Ball % — ${phaseLabel.split(' (')[0]}` : 'Dot Ball % — Top 10'}
        subtitle={`Share of balls bowled that were dots. ${scope}`}
        entries={dots}
        unit="dot balls"
        metric="dots"
        phaseMinBalls={phaseMinBalls}
      />
      <Chart
        title={phaseLabel ? `Least Boundaries Conceded % — ${phaseLabel.split(' (')[0]}` : 'Least Boundaries Conceded % — Top 10'}
        subtitle={`Share of balls bowled hit for four or six, lowest first. ${scope}`}
        entries={boundaries}
        unit="boundaries"
        metric="boundaries"
        phaseMinBalls={phaseMinBalls}
      />
    </>
  )
}
