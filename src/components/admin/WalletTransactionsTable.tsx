'use client'
// Club-wide transactions on /admin/wallet — Credit and Debit columns,
// filterable by type, month, kind and player. See features/wallet-ledger.md
// §17. Read-only: a player's name opens their statement above, which is
// where entries are corrected.

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import {
  WALLET_KINDS, WALLET_KIND_LABELS, formatWalletDate, matchLine, monthLabel, monthsBetween,
  rupees, signedRupees, walletDetail, walletKind, type PeriodBalance, type WalletTotals,
} from '@/lib/walletView'
import { WalletTypeTabs, type WalletTab } from '@/components/wallet/WalletTypeTabs'

type Row = {
  id: string
  player_id: string
  player_name: string | null
  type: 'credit' | 'debit'
  amount: number
  reason: string
  notes: string | null
  created_at: string
  booking_id: string | null
  edited_at: string | null
  opponent_name: string | null
  game_date: string | null
}

type Result = {
  transactions: Row[]
  has_more: boolean
  month: string | null
  first_month: string | null
  last_month: string | null
  balance: PeriodBalance | null
  period_totals: WalletTotals
  view_totals: WalletTotals
}

const CREDIT = 'text-emerald-700 dark:text-emerald-400'
const DEBIT = 'text-red-700 dark:text-red-400'
const MUTED = 'text-[#78716C] dark:text-zinc-500'
const PANEL = 'bg-white dark:bg-ink-3 border border-[#D4C9B0] dark:border-ink-5 rounded'

const balanceText = (n: number) => `${n < 0 ? '−' : ''}${rupees(n)}`
const balanceTone = (n: number) => (n < 0 ? DEBIT : CREDIT)

function Details({ row }: { row: Row }) {
  const text = [matchLine(row.opponent_name, row.game_date), walletDetail(row)].filter(Boolean).join(' · ')
  return (
    <>
      <span className="break-words">{text}</span>
      {row.edited_at && (
        <span className="ml-2 text-[10px] font-bold uppercase tracking-wide text-sky-500 border border-sky-300 dark:border-sky-800 rounded px-1.5 py-0.5">edited</span>
      )}
      {row.booking_id && (
        <Link href={`/matches/history/${row.booking_id}`}
          className="ml-2 text-xs whitespace-nowrap text-gold-dim hover:text-amber-700 dark:hover:text-gold transition-colors">
          📊 View Scorecard
        </Link>
      )}
      {row.notes && <span className={`block text-xs break-words ${MUTED}`}>{row.notes}</span>}
    </>
  )
}

function Tile({ label, value, tone, note }: { label: string; value: string; tone: string; note: string }) {
  return (
    <div className={`${PANEL} px-4 py-3`}>
      <p className={`font-rajdhani text-xs font-bold tracking-wide uppercase ${MUTED}`}>{label}</p>
      <p className={`font-rajdhani text-xl font-bold ${tone}`}>{value}</p>
      <p className={`font-rajdhani text-xs ${MUTED}`}>{note}</p>
    </div>
  )
}

export function WalletTransactionsTable({ players, refreshKey, onSelectPlayer }: {
  players: { id: string; name: string }[]
  refreshKey: number
  onSelectPlayer: (id: string, name: string) => void
}) {
  const [tab, setTab] = useState<WalletTab>('all')
  const [month, setMonth] = useState('latest') // 'latest' | 'YYYY-MM' | '' (all time)
  const [kind, setKind] = useState('')
  const [playerId, setPlayerId] = useState('')

  const [result, setResult] = useState<Result | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  // Only the newest request may write state — filters can change mid-flight.
  const requestRef = useRef(0)

  const load = useCallback(async (offset: number) => {
    const request = ++requestRef.current
    setLoading(true)
    setError('')
    const params = new URLSearchParams({ scope: 'all', offset: String(offset) })
    if (month) params.set('month', month)
    if (tab !== 'all') params.set('type', tab)
    if (kind) params.set('kind', kind)
    if (playerId) params.set('player_id', playerId)
    try {
      const res = await fetch(`/api/wallet/transactions?${params}`)
      const d = await res.json().catch(() => ({}))
      if (request !== requestRef.current) return
      if (!res.ok) throw new Error(d.error ?? 'Failed to load transactions')
      setResult(prev => offset > 0 && prev ? { ...d, transactions: [...prev.transactions, ...d.transactions] } : d)
    } catch (err: any) {
      if (request === requestRef.current) setError(err.message)
    } finally {
      if (request === requestRef.current) setLoading(false)
    }
  }, [tab, month, kind, playerId])

  useEffect(() => { load(0) }, [load, refreshKey])

  const rows = result?.transactions ?? []
  const period = result?.period_totals
  const view = result?.view_totals
  const viewCount = view ? view.credit_count + view.debit_count : 0
  const months = result?.first_month && result.last_month ? monthsBetween(result.first_month, result.last_month) : []

  return (
    <section>
      <h2 className="font-cinzel text-sm text-amber-700 dark:text-gold font-semibold mb-3">Transactions</h2>

      <div className="grid gap-2.5 mb-3 sm:grid-cols-3 xl:grid-cols-[auto_1fr_1fr_1fr]">
        <div className="sm:col-span-3 xl:col-span-1"><WalletTypeTabs value={tab} onChange={setTab} /></div>
        <select aria-label="Month" value={month === 'latest' ? result?.month ?? 'latest' : month}
          onChange={e => setMonth(e.target.value)} className="form-input">
          {months.length === 0 && <option value="latest">Latest month</option>}
          {months.map(m => <option key={m} value={m}>{monthLabel(m)}</option>)}
          <option value="">All time</option>
        </select>
        <select aria-label="Kind" value={kind} onChange={e => setKind(e.target.value)} className="form-input">
          <option value="">All kinds</option>
          {WALLET_KINDS.map(k => <option key={k} value={k}>{WALLET_KIND_LABELS[k]}</option>)}
        </select>
        <select aria-label="Player" value={playerId} onChange={e => setPlayerId(e.target.value)} className="form-input">
          <option value="">All players</option>
          {players.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </div>

      {error && <p className="font-rajdhani text-sm text-red-700 dark:text-red-400 mb-3">{error}</p>}
      {!result && loading && <p className={`font-rajdhani text-sm ${MUTED}`}>Loading...</p>}

      {result && period && view && (
        <div className={loading ? 'opacity-60 transition-opacity' : 'transition-opacity'} aria-busy={loading}>
          {/* Month + player totals; they stay put while tab and kind change. */}
          {result.balance ? (
            // One player: opening + credits − debits = balance.
            <div className="grid grid-cols-2 gap-2.5 mb-3 xl:grid-cols-4">
              <Tile label={result.month ? `Balance at start of ${monthLabel(result.month)}` : 'Brought forward'}
                value={balanceText(result.balance.opening)} tone={balanceTone(result.balance.opening)}
                note={result.month ? '' : 'Balance before the Hub ledger began'} />
              <Tile label="+ Credits" value={rupees(period.credits)} tone={CREDIT} note={`${rupees(period.payments)} paid in`} />
              <Tile label="− Debits" value={rupees(period.debits)} tone={DEBIT} note="Fees, transfers and other debits" />
              {result.month && result.month !== result.last_month ? (
                <Tile label={`= Balance at end of ${monthLabel(result.month)}`} value={balanceText(result.balance.closing)}
                  tone={balanceTone(result.balance.closing)} note={`Current balance ${balanceText(result.balance.current)}`} />
              ) : (
                <Tile label="= Current balance" value={balanceText(result.balance.current)}
                  tone={balanceTone(result.balance.current)} note={result.balance.current < 0 ? 'Owed by the player' : ''} />
              )}
            </div>
          ) : (
          <div className="grid gap-2.5 mb-3 sm:grid-cols-3">
            <Tile label="Payments received" value={signedRupees(period.payments)} tone={CREDIT} note="Top-ups and dues cleared" />
            <Tile label="Other credits" value={signedRupees(period.credits - period.payments)} tone={CREDIT} note="Refunds, transfers, adjustments" />
            <Tile label="Debits" value={signedRupees(-period.debits)} tone={DEBIT} note="Fees, transfers and other debits" />
          </div>
          )}

          {rows.length === 0 ? (
            <p className={`${PANEL} px-4 py-8 text-center font-rajdhani text-sm ${MUTED}`}>No transactions match these filters.</p>
          ) : (
            <div className={`${PANEL} overflow-hidden font-rajdhani text-sm text-[#1C1917] dark:text-parchment`}>
              <table className="hidden md:table w-full">
                <thead className={`bg-parchment-2 dark:bg-ink-4 text-xs uppercase tracking-wide ${MUTED}`}>
                  <tr>
                    {['Date', 'Player', 'Kind', 'Details'].map(h => <th key={h} scope="col" className="px-3 py-2 text-left font-bold">{h}</th>)}
                    <th scope="col" className="px-3 py-2 text-right font-bold">Credit</th>
                    <th scope="col" className="px-3 py-2 text-right font-bold">Debit</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(t => (
                    <tr key={t.id} className="border-t border-[#E2DACE] dark:border-ink-4 align-top">
                      <td className={`px-3 py-2.5 whitespace-nowrap ${MUTED}`}>{formatWalletDate(t.created_at)}</td>
                      <td className="px-3 py-2.5">
                        <button onClick={() => onSelectPlayer(t.player_id, t.player_name ?? 'Unknown')}
                          className="text-left font-semibold hover:text-amber-700 dark:hover:text-gold transition-colors">
                          {t.player_name ?? 'Unknown'}
                        </button>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">{WALLET_KIND_LABELS[walletKind(t)]}</td>
                      <td className="px-3 py-2.5"><Details row={t} /></td>
                      <td className={`px-3 py-2.5 text-right font-bold whitespace-nowrap ${CREDIT}`}>{t.type === 'credit' && rupees(Number(t.amount))}</td>
                      <td className={`px-3 py-2.5 text-right font-bold whitespace-nowrap ${DEBIT}`}>{t.type === 'debit' && rupees(Number(t.amount))}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="bg-parchment-2 dark:bg-ink-4 border-t border-[#D4C9B0] dark:border-ink-5 font-bold">
                  <tr>
                    <td colSpan={4} className="px-3 py-2.5">Total for this view ({viewCount})</td>
                    <td className={`px-3 py-2.5 text-right whitespace-nowrap ${CREDIT}`}>{rupees(view.credits)}</td>
                    <td className={`px-3 py-2.5 text-right whitespace-nowrap ${DEBIT}`}>{rupees(view.debits)}</td>
                  </tr>
                </tfoot>
              </table>

              {/* Six columns don't fit a phone. */}
              <div className="md:hidden divide-y divide-[#E2DACE] dark:divide-ink-4">
                {rows.map(t => (
                  <div key={t.id} className="flex items-start justify-between gap-3 px-4 py-3">
                    <div className="min-w-0">
                      <button onClick={() => onSelectPlayer(t.player_id, t.player_name ?? 'Unknown')} className="text-left font-semibold">
                        {t.player_name ?? 'Unknown'}
                      </button>
                      <p className={`text-xs ${MUTED}`}>{WALLET_KIND_LABELS[walletKind(t)]} · {formatWalletDate(t.created_at)}</p>
                      <p className="text-xs text-[#57534E] dark:text-zinc-400"><Details row={t} /></p>
                    </div>
                    <span className={`font-bold flex-shrink-0 ${t.type === 'credit' ? CREDIT : DEBIT}`}>
                      {signedRupees(t.type === 'credit' ? Number(t.amount) : -Number(t.amount))}
                    </span>
                  </div>
                ))}
                <div className="flex justify-between gap-3 px-4 py-3 bg-parchment-2 dark:bg-ink-4 font-bold">
                  <span>Total ({viewCount})</span>
                  <span className="flex gap-3">
                    {view.credit_count > 0 && <span className={CREDIT}>{signedRupees(view.credits)}</span>}
                    {view.debit_count > 0 && <span className={DEBIT}>{signedRupees(-view.debits)}</span>}
                  </span>
                </div>
              </div>
            </div>
          )}

          {result.has_more && (
            <button onClick={() => load(rows.length)} disabled={loading}
              className="mt-3 w-full font-rajdhani text-xs font-bold tracking-wide border border-[#D4C9B0] dark:border-ink-5 hover:border-gold-dim text-[#57534E] dark:text-zinc-400 hover:text-amber-700 dark:hover:text-gold disabled:opacity-40 px-4 py-2.5 rounded transition-colors">
              {loading ? 'Loading...' : `Load More (${rows.length} of ${viewCount} shown)`}
            </button>
          )}
        </div>
      )}
    </section>
  )
}
