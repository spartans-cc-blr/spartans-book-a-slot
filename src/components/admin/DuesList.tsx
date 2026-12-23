'use client'
// "Outstanding Dues" on /admin/wallet — who owes, whether the weekly push can
// reach them, and a pre-filled WhatsApp message. See features/dues-reminders.md.
import { useEffect, useState } from 'react'
import { MIN_DUES_FOR_PUSH, rupees, type DuesRow } from '@/lib/duesRemindersCore'

type Filter = 'all' | 'active' | 'inactive' | 'no_push'
const FILTERS: { key: Filter; label: string; test: (d: DuesRow) => boolean }[] = [
  { key: 'all', label: 'All', test: () => true },
  { key: 'active', label: 'Active', test: d => d.status === 'active' },
  { key: 'inactive', label: 'Inactive', test: d => d.status === 'inactive' },
  { key: 'no_push', label: 'Push off', test: d => !d.has_push },
]

const day = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })

export function DuesList({ onSelect, refreshKey }: {
  onSelect: (p: { id: string; name: string; wallet_balance: number }) => void
  refreshKey: number
}) {
  const [dues, setDues] = useState<DuesRow[] | null>(null)
  const [upiSet, setUpiSet] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState<Filter>('all')

  useEffect(() => {
    fetch('/api/admin/dues')
      .then(async r => {
        if (!r.ok) throw new Error()
        const d = await r.json()
        setDues(d.dues ?? [])
        setUpiSet(!!d.upi_set)
        setError(null)
      })
      .catch(() => setError('Could not load dues. Please reload the page.'))
  }, [refreshKey])

  // The link itself opens WhatsApp; this only records the reminder.
  async function logWhatsApp(id: string) {
    setError(null)
    try {
      const r = await fetch('/api/admin/dues', {
        method: 'POST', keepalive: true,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ player_id: id }),
      })
      if (!r.ok) throw new Error()
      const { at } = await r.json()
      setDues(prev => prev?.map(d => d.player_id === id
        ? { ...d, last_reminder: { channel: 'whatsapp', at } } : d) ?? null)
    } catch {
      setError('WhatsApp opened, but the reminder date was not saved.')
    }
  }

  const shown = (dues ?? []).filter(FILTERS.find(f => f.key === filter)!.test)
  const total = shown.reduce((s, d) => s + d.owed, 0)

  return (
    <section className="mb-8">
      <h2 className="font-cinzel text-sm text-amber-700 dark:text-gold font-semibold mb-1">
        Outstanding Dues {dues && dues.length > 0 && `(${dues.length})`}
      </h2>
      <p className="font-rajdhani text-xs text-[#78716C] dark:text-zinc-500 mb-3">
        Players with push on and ₹{MIN_DUES_FOR_PUSH} or more due get an automatic reminder every Saturday. Use WhatsApp for the rest.
      </p>
      {!upiSet && (
        <p className="font-rajdhani text-xs text-amber-700 dark:text-amber-400 mb-3">
          The club UPI ID isn&apos;t set (CLUB_UPI_ID in Vercel), so messages won&apos;t say how to pay.
        </p>
      )}
      {error && <p role="alert" className="font-rajdhani text-sm text-red-700 dark:text-red-400 mb-3">{error}</p>}
      {dues === null && !error && <p className="font-rajdhani text-sm text-[#78716C] dark:text-zinc-500">Loading...</p>}
      {dues?.length === 0 && <p className="font-rajdhani text-sm text-[#78716C] dark:text-zinc-500">Nobody owes anything right now.</p>}

      {dues && dues.length > 0 && (
        <>
          <div className="flex flex-wrap items-center gap-2 mb-3">
            {FILTERS.map(f => (
              <button key={f.key} type="button" aria-pressed={filter === f.key} onClick={() => setFilter(f.key)}
                className={`press font-rajdhani text-xs font-bold px-3 py-2 rounded-full border transition-colors ${filter === f.key
                  ? 'bg-[var(--fx-selected-bg)] text-[var(--fx-selected-text)] border-transparent'
                  : 'border-[#D4C9B0] dark:border-ink-5 text-[#57534E] dark:text-zinc-400'}`}>
                {f.label} {dues.filter(f.test).length}
              </button>
            ))}
            <span className="ml-auto font-rajdhani text-sm font-bold text-[#1C1917] dark:text-parchment">Total {rupees(total)}</span>
          </div>
          <div className="bg-white dark:bg-ink-3 border border-[#D4C9B0] dark:border-ink-5 rounded overflow-hidden divide-y divide-[#E2DACE] dark:divide-ink-4">
            {shown.length === 0 && <p className="px-4 py-3 font-rajdhani text-sm text-[#78716C] dark:text-zinc-500">No players here.</p>}
            {shown.map(d => (
              <div key={d.player_id} className="flex items-center gap-3 px-4 py-3">
                <button type="button" title="Open wallet statement"
                  onClick={() => onSelect({ id: d.player_id, name: d.name, wallet_balance: -d.owed })}
                  className="min-w-0 flex-1 text-left">
                  <span className="block font-rajdhani text-sm font-semibold text-[#1C1917] dark:text-parchment truncate">{d.name}</span>
                  <span className="block font-rajdhani text-xs text-[#78716C] dark:text-zinc-500">
                    {[
                      d.left_club ? 'Left the club' : d.status === 'active' ? 'Active' : 'Inactive',
                      d.has_push ? 'Push on' : 'Push off',
                      d.last_reminder
                        ? `${d.last_reminder.channel === 'push' ? 'Push' : 'WhatsApp'} ${day(d.last_reminder.at)}`
                        : 'Not reminded yet',
                    ].join(' · ')}
                  </span>
                </button>
                <span className="font-rajdhani text-sm font-bold text-amber-700 dark:text-amber-400 flex-shrink-0">{rupees(d.owed)}</span>
                {d.whatsapp_url ? (
                  <a href={d.whatsapp_url} target="_blank" rel="noopener noreferrer" onClick={() => logWhatsApp(d.player_id)}
                    aria-label={`WhatsApp ${d.name} about dues`}
                    className="press flex-shrink-0 font-rajdhani text-xs font-bold px-3 py-2.5 rounded border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400">
                    WhatsApp
                  </a>
                ) : (
                  <span className="flex-shrink-0 font-rajdhani text-xs text-[#78716C] dark:text-zinc-500">No number</span>
                )}
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  )
}
