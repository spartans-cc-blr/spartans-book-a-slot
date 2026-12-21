'use client'
// Per-booking "One Day Tournament" flag — writes bookings.is_one_day
// (migration 092). Independent of League/Knockout (a one-day event can have
// both) and of Practice. Feeds Team Record's One Day / Regular filter and
// split. See features/team-stats.md §4.1.

export function OneDayToggle({ checked, onChange, disabled }: {
  checked: boolean
  onChange: (v: boolean) => void
  disabled?: boolean
}) {
  return (
    <div>
      <label className={`flex items-center gap-2 select-none ${disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'}`}>
        <input
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={e => onChange(e.target.checked)}
          className="w-4 h-4 accent-gold"
        />
        <span className="font-rajdhani text-xs font-bold tracking-widest uppercase text-[#57534E] dark:text-zinc-400">
          ☀️ One Day Tournament
        </span>
      </label>
      <p className="font-rajdhani text-xs text-[#78716C] dark:text-zinc-600 mt-1">
        Tick for a tournament played start to finish on one day (festival or holiday cups).
        Team Record can filter and split by One Day vs regular tournaments.
      </p>
    </div>
  )
}
