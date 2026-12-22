'use client'
// The filters on /leaderboard: Format, Innings, Stage, Tournament type,
// Tournament, Ground. One set of controls, two layouts:
//
//   md+     — a labelled bar; every change applies immediately.
//   phones  — a "Filters" button plus one removable chip per active filter,
//             opening a bottom sheet. Changes there are staged and applied
//             together, so four choices cost one page refresh, not four.
//
// Each two-way filter is All / A / B rather than a pair of checkboxes: with
// eight checkboxes, "both ticked = no filter" is hard to read and unticking
// both had to snap back. See features/leaderboard.md §2.1.

import { useEffect, useId, useState } from 'react'
import { usePresence, MOTION_MS } from '@/lib/motion'
import { matchesEvent, type EventFilter, type StageFilter } from '@/lib/leaderboardScope'

export interface LeaderboardFilterValues {
  format:     '' | 'T20' | 'T30'
  innings:    '' | 'defending' | 'chasing'
  stage:      '' | StageFilter
  event:      '' | EventFilter
  tournament: string // id or 'all'
  ground:     string // id or 'all'
}
type ToggleKey = 'format' | 'innings' | 'stage' | 'event'

const EMPTY: LeaderboardFilterValues = { format: '', innings: '', stage: '', event: '', tournament: 'all', ground: 'all' }

const TOGGLES: { key: ToggleKey; label: string; options: { value: string; label: string }[] }[] = [
  { key: 'format',  label: 'Format',          options: [{ value: 'T20', label: 'T20' }, { value: 'T30', label: 'T30' }] },
  { key: 'innings', label: 'Innings',         options: [{ value: 'defending', label: 'Defending' }, { value: 'chasing', label: 'Chasing' }] },
  { key: 'stage',   label: 'Stage',           options: [{ value: 'league', label: 'League' }, { value: 'knockout', label: 'Knockout' }] },
  { key: 'event',   label: 'Tournament type', options: [{ value: 'regular', label: 'Regular' }, { value: 'oneday', label: 'One-Day' }] },
]

interface Props {
  values:      LeaderboardFilterValues
  onChange:    (next: LeaderboardFilterValues) => void
  tournaments: { id: string; name: string; isOneDay: boolean }[]
  grounds:     { id: string; name: string }[]
  showInnings: boolean
  showPlace:   boolean
}

export function LeaderboardFilterBar(props: Props) {
  const { values, onChange, tournaments, grounds, showInnings, showPlace } = props
  const [open, setOpen] = useState(false)

  const chips: { key: keyof LeaderboardFilterValues; label: string }[] = []
  for (const t of TOGGLES) {
    if (t.key === 'innings' && !showInnings) continue
    const o = t.options.find(o => o.value === values[t.key])
    if (o) chips.push({ key: t.key, label: o.label })
  }
  if (showPlace) {
    const t = tournaments.find(t => t.id === values.tournament)
    const g = grounds.find(g => g.id === values.ground)
    if (t) chips.push({ key: 'tournament', label: t.name })
    if (g) chips.push({ key: 'ground', label: g.name })
  }

  return (
    <>
      <div className="hidden md:flex flex-wrap items-end gap-x-5 gap-y-3">
        <Controls {...props} />
        {chips.length > 0 && (
          <button onClick={() => onChange(EMPTY)}
            className="h-10 font-rajdhani text-sm font-semibold text-[var(--stats-text-muted)] hover:text-[var(--stats-text)] underline underline-offset-4">
            Clear filters
          </button>
        )}
      </div>

      <div className="md:hidden flex flex-wrap items-center gap-2">
        <button onClick={() => setOpen(true)} aria-haspopup="dialog"
          className="press inline-flex items-center gap-2 min-h-[44px] px-4 rounded-lg font-rajdhani text-sm font-bold border bg-[var(--stats-card-bg)] border-[var(--stats-card-border)] text-[var(--stats-text)]">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden>
            <path d="M3 5h18M6 12h12M10 19h4" />
          </svg>
          Filters
          {chips.length > 0 && (
            <span className="min-w-[20px] h-5 px-1 inline-flex items-center justify-center rounded-full text-xs bg-[var(--fx-selected-bg)] text-[var(--fx-selected-text)]">{chips.length}</span>
          )}
        </button>
        {chips.map(c => (
          <button key={c.key} onClick={() => onChange({ ...values, [c.key]: EMPTY[c.key] })} aria-label={`Remove filter: ${c.label}`}
            className="press inline-flex items-center gap-2 min-h-[44px] max-w-full px-3 rounded-lg font-rajdhani text-sm font-semibold border bg-[var(--stats-badge-bg)] border-[var(--stats-badge-border)] text-[var(--stats-badge-text)]">
            <span className="truncate">{c.label}</span><span aria-hidden>✕</span>
          </button>
        ))}
      </div>

      <Sheet open={open} onClose={() => setOpen(false)} {...props} />
    </>
  )
}

function Controls({ values, onChange, tournaments, grounds, showInnings, showPlace }: Props) {
  const eventTournaments = tournaments.filter(t => matchesEvent(t.isOneDay, values.event || undefined))

  function setToggle(key: ToggleKey, value: string) {
    const next = { ...values, [key]: value } as LeaderboardFilterValues
    // Drop a tournament that isn't of the newly chosen type.
    if (key === 'event') {
      const t = tournaments.find(t => t.id === next.tournament)
      if (t && !matchesEvent(t.isOneDay, next.event || undefined)) next.tournament = 'all'
    }
    onChange(next)
  }

  return (
    <>
      {TOGGLES.filter(t => t.key !== 'innings' || showInnings).map(t => (
        <Toggle key={t.key} label={t.label} value={values[t.key]} onSelect={v => setToggle(t.key, v)}
          options={[{ value: '', label: 'All' }, ...t.options]} />
      ))}
      {showPlace && (
        <div className="flex flex-col gap-4 md:flex-row md:gap-5">
          <Select label="Tournament" value={values.tournament} allLabel="All tournaments" options={eventTournaments}
            onSelect={v => onChange({ ...values, tournament: v })} />
          <Select label="Ground" value={values.ground} allLabel="All grounds" options={grounds}
            onSelect={v => onChange({ ...values, ground: v })} />
        </div>
      )}
    </>
  )
}

const LABEL = 'block mb-1.5 font-rajdhani text-xs font-semibold text-[var(--stats-text-muted)]'

// Also used by PitchTypeTabs and PhaseTabs, so every switch on the page matches.
export function Toggle({ label, value, options, onSelect }: {
  label: string; value: string; options: { value: string; label: string; title?: string }[]; onSelect: (v: string) => void
}) {
  const id = useId()
  return (
    <div role="group" aria-labelledby={id}>
      <span id={id} className={LABEL}>{label}</span>
      <div className="flex md:w-fit gap-1 p-1 rounded-lg bg-[var(--stats-row-bg)] border border-[var(--stats-card-border)]">
        {options.map(o => (
          <button key={o.value} onClick={() => onSelect(o.value)} aria-pressed={value === o.value} title={o.title}
            className={`press flex-1 md:flex-none px-2 md:px-3 min-h-[40px] md:min-h-[30px] rounded-md font-rajdhani text-sm font-semibold whitespace-nowrap transition-colors
              ${value !== o.value ? 'text-[var(--stats-text-muted)] hover:text-[var(--stats-text)]'
                : o.value === '' ? 'bg-[var(--stats-card-border)] text-[var(--stats-text)]'
                : 'bg-[var(--fx-selected-bg)] text-[var(--fx-selected-text)]'}`}>
            {o.label}
          </button>
        ))}
      </div>
    </div>
  )
}

function Select({ label, value, allLabel, options, onSelect }: {
  label: string; value: string; allLabel: string; options: { id: string; name: string }[]; onSelect: (v: string) => void
}) {
  return (
    <label className="block min-w-0 md:w-52">
      <span className={LABEL}>{label}</span>
      {/* 16px on phones — anything smaller makes iOS zoom the page on focus. */}
      <select value={value} onChange={e => onSelect(e.target.value)}
        className="form-input truncate !text-base md:!text-sm !py-0 h-12 md:h-10 !rounded-lg">
        <option value="all">{allLabel}</option>
        {options.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
      </select>
    </label>
  )
}

function Sheet({ open, onClose, ...props }: Props & { open: boolean; onClose: () => void }) {
  const { mounted, closing } = usePresence(open, MOTION_MS.base)
  return mounted ? <SheetBody closing={closing} onClose={onClose} {...props} /> : null
}

function SheetBody({ closing, onClose, ...props }: Props & { closing: boolean; onClose: () => void }) {
  const [draft, setDraft] = useState(props.values)

  useEffect(() => {
    if (closing) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = prev }
  }, [closing, onClose])

  return (
    <>
      <div onClick={onClose} className={`md:hidden fixed inset-0 z-[55] bg-black/50 ${closing ? 'animate-fade-out pointer-events-none' : 'animate-fade-in'}`} />
      <div role="dialog" aria-modal="true" aria-label="Filters"
        className={`md:hidden fixed inset-x-0 bottom-0 z-[60] max-h-[88vh] flex flex-col rounded-t-2xl shadow-2xl border-t border-[var(--stats-card-border)] bg-[var(--stats-card-bg)] pb-[env(safe-area-inset-bottom)] ${closing ? 'animate-sheet-down pointer-events-none' : 'animate-sheet-up'}`}>
        <div className="flex items-center justify-between pl-5 pr-2 pt-2">
          <h2 className="font-rajdhani text-lg font-bold text-[var(--stats-text)]">Filters</h2>
          <button autoFocus onClick={onClose} aria-label="Close filters" className="w-11 h-11 text-lg text-[var(--stats-text-muted)]">✕</button>
        </div>
        <div className="overflow-y-auto px-5 pt-1 pb-4 flex flex-col gap-4">
          <Controls {...props} values={draft} onChange={setDraft} />
        </div>
        <div className="flex gap-3 px-5 py-3 border-t border-[var(--stats-card-border)]">
          <button onClick={() => setDraft(EMPTY)} className="press flex-1 min-h-[48px] rounded-lg font-rajdhani text-base font-bold border border-[var(--stats-card-border)] text-[var(--stats-text)]">Clear</button>
          <button onClick={() => { onClose(); if (JSON.stringify(draft) !== JSON.stringify(props.values)) props.onChange(draft) }}
            className="press flex-[2] min-h-[48px] rounded-lg font-rajdhani text-base font-bold bg-[var(--fx-selected-bg)] text-[var(--fx-selected-text)]">Apply filters</button>
        </div>
      </div>
    </>
  )
}
