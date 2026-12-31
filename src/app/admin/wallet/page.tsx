'use client'
// /admin/wallet — the single hub for everything money-related that used to
// require bouncing between /admin/players (top-up a wallet) and hunting
// through /admin/bookings/[id] one match at a time (apply fees). See
// features/wallet-ledger.md.
//
// Four sections, most-actionable first:
//   1. Pending Fee Applications — every booking whose scorecard has synced
//      with a fee configured and a squad announced, but no fee applied yet
//      (reuses the same resolver the fee-reminder push/modal already use —
//      see src/lib/feeReminders.ts). Each row still links out to
//      /admin/bookings/[id] to actually apply the fee — that flow has real
//      per-player unit-override complexity that belongs on the booking
//      page, not duplicated here. This section just means an admin no
//      longer has to remember which matches need it or go looking.
//   2. Outstanding Dues — who owes, with a WhatsApp reminder button
//      (features/dues-reminders.md).
//   3. Player Wallet — search any player, see (and correct) their full
//      statement, or record a quick top-up/debit — all via the same
//      WalletStatementClient the player-facing /wallet page uses, just
//      with `admin` turned on.
//   4. Transactions (club-wide) — filterable Credit/Debit table across every
//      player (WalletTransactionsTable). Clicking a name selects that player into section 3 rather than
//      duplicating the edit UI a second time here.

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { WalletStatementClient } from '@/components/wallet/WalletStatementClient'
import { DuesList } from '@/components/admin/DuesList'
import { WalletTransactionsTable } from '@/components/admin/WalletTransactionsTable'
import { WalletExportMenu } from '@/components/admin/WalletExportMenu'

type PlayerOption = { id: string; name: string; wallet_balance: number }

type PendingFeeBooking = {
  booking_id: string
  game_date: string
  slot_time: string
  opponent_name: string | null
  tournament_name: string | null
  fee: number
  squad_count: number
}

function formatDate(dateStr: string) {
  return new Date(dateStr).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })
}

export default function AdminWalletPage() {
  const [players, setPlayers] = useState<PlayerOption[]>([])
  const [search, setSearch] = useState('')
  const [selectedPlayer, setSelectedPlayer] = useState<PlayerOption | null>(null)

  // Bumped when a statement is closed, so a change made there updates the dues list and transactions.
  const [duesRefresh, setDuesRefresh] = useState(0)
  const playerWalletRef = useRef<HTMLElement>(null)

  const [pending, setPending] = useState<PendingFeeBooking[] | null>(null)

  useEffect(() => {
    fetch('/api/players').then(r => r.json()).then(d => setPlayers(
      (d.players ?? []).map((p: any) => ({ id: p.id, name: p.name, wallet_balance: p.wallet_balance }))
    ))
    fetch('/api/admin/fee-reminders').then(r => r.json()).then(d => setPending(d.bookings ?? []))
  }, [])

  function selectPlayer(p: PlayerOption) {
    setSelectedPlayer(p)
    setSearch('')
  }

  function openPlayer(p: PlayerOption) {
    selectPlayer(p)
    playerWalletRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  const filtered = search.trim()
    ? players.filter(p => p.name.toLowerCase().includes(search.trim().toLowerCase())).slice(0, 8)
    : []

  return (
    <div>
      <div className="flex items-start justify-between gap-3 mb-1">
        <h1 className="font-cinzel text-xl font-bold text-amber-700 dark:text-gold">Wallet</h1>
        <WalletExportMenu />
      </div>
      <p className="font-rajdhani text-[#78716C] dark:text-zinc-500 text-sm mb-6">
        Player payments, match fee debits, and corrections — all in one place.
      </p>

      {/* ── Pending Fee Applications ── */}
      <section className="mb-8">
        <h2 className="font-cinzel text-sm text-amber-700 dark:text-gold font-semibold mb-3">
          ⚠ Pending Fee Applications {pending && pending.length > 0 && `(${pending.length})`}
        </h2>
        {pending === null && (
          <p className="font-rajdhani text-sm text-[#78716C] dark:text-zinc-600">Loading...</p>
        )}
        {pending?.length === 0 && (
          <p className="font-rajdhani text-sm text-[#78716C] dark:text-zinc-600">Nothing pending — every synced match's fees are applied or not applicable.</p>
        )}
        {pending && pending.length > 0 && (
          <div className="bg-white dark:bg-ink-3 border border-[#D4C9B0] dark:border-ink-5 rounded overflow-hidden divide-y divide-[#E2DACE] dark:divide-ink-4">
            {pending.map(b => (
              <Link key={b.booking_id} href={`/admin/bookings/${b.booking_id}`}
                className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-parchment-2 dark:hover:bg-ink-4 transition-colors">
                <div className="min-w-0">
                  <p className="font-rajdhani text-sm text-[#1C1917] dark:text-parchment truncate">
                    vs {b.opponent_name ?? 'TBD'} {b.tournament_name ? `· ${b.tournament_name}` : ''}
                  </p>
                  <p className="font-rajdhani text-xs text-[#78716C] dark:text-zinc-500">
                    {formatDate(b.game_date)} · {b.slot_time} · {b.squad_count} in squad
                  </p>
                </div>
                <span className="font-rajdhani text-sm font-bold text-amber-700 dark:text-amber-400 flex-shrink-0">₹{b.fee} →</span>
              </Link>
            ))}
          </div>
        )}
      </section>

      <DuesList refreshKey={duesRefresh} onSelect={openPlayer} />

      {/* ── Player Wallet — search, view/correct statement, quick top-up ── */}
      <section ref={playerWalletRef} className="mb-8">
        <h2 className="font-cinzel text-sm text-amber-700 dark:text-gold font-semibold mb-3">Player Wallet</h2>

        {!selectedPlayer ? (
          <div className="relative max-w-sm">
            <input value={search} onChange={e => setSearch(e.target.value)}
              placeholder="Search a player by name..."
              className="form-input" />
            {filtered.length > 0 && (
              <div className="absolute z-10 top-full left-0 right-0 mt-1 bg-white dark:bg-ink-3 border border-[#D4C9B0] dark:border-ink-5 rounded shadow-xl overflow-hidden">
                {filtered.map(p => (
                  <button key={p.id} onClick={() => selectPlayer(p)}
                    className="w-full text-left px-4 py-2.5 font-rajdhani text-sm text-[#44403C] dark:text-zinc-300 hover:bg-parchment-2 dark:hover:bg-ink-4 hover:text-amber-700 dark:hover:text-gold transition-colors flex items-center justify-between">
                    <span>{p.name}</span>
                    <span className={p.wallet_balance < 0 ? 'text-amber-700 dark:text-amber-400' : 'text-[#78716C] dark:text-zinc-500'}>₹{p.wallet_balance}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div>
            <button onClick={() => { setSelectedPlayer(null); setDuesRefresh(n => n + 1) }}
              className="font-rajdhani text-xs text-gold-dim hover:text-amber-700 dark:hover:text-gold mb-3 transition-colors">
              ← Search a different player
            </button>
            <WalletStatementClient key={selectedPlayer.id} playerId={selectedPlayer.id} admin />
          </div>
        )}
      </section>

      {/* ── Club-wide transactions ── */}
      <WalletTransactionsTable players={players} refreshKey={duesRefresh}
        onSelectPlayer={(id, name) => openPlayer(players.find(p => p.id === id) ?? { id, name, wallet_balance: 0 })} />
    </div>
  )
}
