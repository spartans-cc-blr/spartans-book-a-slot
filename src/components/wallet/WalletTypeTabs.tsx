'use client'
// All | Credits | Debits — shared by the statement and the admin table.

export type WalletTab = 'all' | 'credit' | 'debit'

const TABS: { value: WalletTab; label: string }[] = [
  { value: 'all', label: 'All' }, { value: 'credit', label: 'Credits' }, { value: 'debit', label: 'Debits' },
]

export function WalletTypeTabs({ value, onChange, counts }: {
  value: WalletTab
  onChange: (v: WalletTab) => void
  counts?: { credit: number; debit: number }
}) {
  return (
    <div role="group" aria-label="Show credits or debits"
      className="flex gap-1 p-1 rounded-lg bg-parchment-2 dark:bg-ink-4 border border-[#D4C9B0] dark:border-ink-5">
      {TABS.map(t => (
        <button key={t.value} type="button" aria-pressed={value === t.value} onClick={() => onChange(t.value)}
          className={`flex-1 px-4 py-2 rounded-md font-rajdhani text-sm font-bold whitespace-nowrap transition-colors ${value === t.value
            ? 'bg-amber-700 text-white'
            : 'text-[#57534E] dark:text-zinc-400 hover:text-[#1C1917] dark:hover:text-parchment'}`}>
          {t.label}{counts && t.value !== 'all' ? ` ${counts[t.value]}` : ''}
        </button>
      ))}
    </div>
  )
}
