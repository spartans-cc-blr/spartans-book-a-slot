'use client'
// Bank-statement-style wallet view — see features/wallet-ledger.md.
//
// Reused in two places:
//   - /wallet (player's own statement, read-only)
//   - /admin/wallet (admin drilling into any one player's statement,
//     `admin` prop enables inline correction + a quick add-entry form)
//
// All / Credits / Debits tabs, month groups with subtotals, and a kind label
// per row (§17). The server returns the whole statement, so the running
// balance is worked out over every row before any tab filter: walking
// newest-first from `current_balance`, each row's "balance after" is the
// previous row's "balance before". A filtered row therefore still shows the
// real balance after that transaction. Any change re-reads the statement.

import { useEffect, useState, useCallback } from 'react'
import Link from 'next/link'
import {
  WALLET_KIND_LABELS, formatWalletDate, groupByMonth, istMonth, matchLine, monthLabel,
  rupees, signedRupees, walletDetail, walletKind, walletTotals,
} from '@/lib/walletView'
import { WalletTypeTabs, type WalletTab } from '@/components/wallet/WalletTypeTabs'

const MONTHS_SHOWN = 3

type Transaction = {
  id: string
  type: 'credit' | 'debit'
  amount: number
  reason: string
  notes: string | null
  created_by: string | null
  created_at: string
  booking_id: string | null
  edited_at: string | null
  edited_by: string | null
  opponent_name: string | null
  game_date: string | null
}

type OpeningBalance = {
  amount: number
  is_override: boolean
  computed_amount: number
  note: string | null
  set_by: string | null
  set_at: string | null
}

interface WalletStatementClientProps {
  playerId?: string
  admin?: boolean
}

function formatSigned(n: number) {
  return `${n < 0 ? '-' : ''}₹${Math.abs(n).toLocaleString('en-IN')}`
}

export function WalletStatementClient({ playerId, admin }: WalletStatementClientProps) {
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [transactions, setTransactions] = useState<Transaction[]>([])
  const [currentBalance, setCurrentBalance] = useState<number | null>(null)
  const [playerName, setPlayerName] = useState<string | null>(null)
  const [tab, setTab] = useState<WalletTab>('all')
  const [monthsShown, setMonthsShown] = useState(MONTHS_SHOWN)
  const [openingBalance, setOpeningBalance] = useState<OpeningBalance | null>(null)

  const [editingId, setEditingId] = useState<string | null>(null)
  const [editForm, setEditForm] = useState<{ type: 'credit' | 'debit'; amount: string; reason: string; notes: string; created_at: string; edit_reason: string }>({
    type: 'credit', amount: '', reason: '', notes: '', created_at: '', edit_reason: '',
  })
  const [editSaving, setEditSaving] = useState(false)
  const [editError, setEditError] = useState('')

  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [deleteReason, setDeleteReason] = useState('')
  const [deleteSaving, setDeleteSaving] = useState(false)
  const [deleteError, setDeleteError] = useState('')

  const [showAdd, setShowAdd] = useState(false)
  const [addForm, setAddForm] = useState({ type: 'credit' as 'credit' | 'debit', amount: '', reason: '' })
  const [addSaving, setAddSaving] = useState(false)
  const [addError, setAddError] = useState('')

  const [openingEditing, setOpeningEditing] = useState(false)
  const [openingForm, setOpeningForm] = useState({ amount: '', note: '' })
  const [openingSaving, setOpeningSaving] = useState(false)
  const [openingError, setOpeningError] = useState('')

  const [showSponsor, setShowSponsor] = useState(false)
  const [sponsorCandidates, setSponsorCandidates] = useState<{ id: string; name: string }[]>([])
  const [sponsorSearch, setSponsorSearch] = useState('')
  const [sponsorBeneficiary, setSponsorBeneficiary] = useState<{ id: string; name: string } | null>(null)
  const [sponsorForm, setSponsorForm] = useState({ amount: '', reason: '' })
  const [sponsorSaving, setSponsorSaving] = useState(false)
  const [sponsorError, setSponsorError] = useState('')

  const load = useCallback(async () => {
    const res = await fetch(`/api/wallet/transactions${playerId ? `?player_id=${playerId}` : ''}`)
    const d = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(d.error ?? 'Failed to load statement')
    setTransactions(d.transactions ?? [])
    setCurrentBalance(d.current_balance ?? 0)
    setPlayerName(d.player_name ?? null)
    setOpeningBalance(d.opening_balance ?? null)
    setError('')
  }, [playerId])

  useEffect(() => {
    load().catch(err => setError(err.message)).finally(() => setLoading(false))
  }, [load])

  // The change itself has already saved by the time this runs, so a failed
  // re-read must not look like a failed save.
  async function refresh() {
    await load().catch(() => setError('Saved, but the statement could not be refreshed. Reload the page to see it.'))
  }

  function startEdit(t: Transaction) {
    setEditingId(t.id)
    setEditError('')
    setEditForm({
      type: t.type,
      amount: String(t.amount),
      reason: t.reason,
      notes: t.notes ?? '',
      created_at: t.created_at.slice(0, 10),
      edit_reason: '',
    })
  }

  async function saveEdit(id: string) {
    const amount = parseFloat(editForm.amount)
    // 0 is a legitimate corrected amount (reversing a mistaken charge down
    // to nothing while keeping the row visible with an explanation — see
    // features/wallet-ledger.md §3.1) — `!amount` alone would wrongly
    // reject it, since 0 is falsy in JS. Only actually-invalid input
    // (blank, negative, non-numeric) is rejected here.
    if (isNaN(amount) || amount < 0 || !editForm.reason.trim() || !editForm.edit_reason.trim()) {
      setEditError('A valid amount (0 or more), a reason, and a reason for the edit are all required.')
      return
    }
    setEditSaving(true)
    setEditError('')
    try {
      const res = await fetch('/api/wallet/transactions', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id,
          type: editForm.type,
          amount,
          reason: editForm.reason.trim(),
          notes: editForm.notes.trim() || null,
          // Anchored at local midnight, not noon — a noon anchor meant
          // "today" could construct a timestamp still ahead of the actual
          // current instant (e.g. any time before noon IST), tripping the
          // server's "not in the future" check and forcing an admin to
          // pick an earlier date just to get today's own correction to
          // save. Midnight-of-today is always <= now, so this can't
          // happen — same convention every other date-string-to-Date
          // conversion in this app already uses (e.g. CaptainsCornerGrid,
          // dateChipGroups).
          created_at: new Date(editForm.created_at + 'T00:00:00').toISOString(),
          edit_reason: editForm.edit_reason.trim(),
        }),
      })
      const d = await res.json()
      if (!res.ok) {
        setEditError(d.error ?? 'Failed to save correction.')
        return
      }
      await refresh()
      setEditingId(null)
    } finally {
      setEditSaving(false)
    }
  }

  async function deleteTransaction(id: string) {
    if (!deleteReason.trim()) {
      setDeleteError('A reason is required to delete this transaction.')
      return
    }
    setDeleteSaving(true)
    setDeleteError('')
    try {
      const res = await fetch('/api/wallet/transactions', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, delete_reason: deleteReason.trim() }),
      })
      const d = await res.json()
      if (!res.ok) {
        setDeleteError(d.error ?? 'Failed to delete transaction.')
        return
      }
      await refresh()
      setDeletingId(null)
      setDeleteReason('')
    } finally {
      setDeleteSaving(false)
    }
  }

  async function submitAdd() {
    const amount = parseFloat(addForm.amount)
    if (!amount || amount <= 0 || !addForm.reason.trim()) {
      setAddError('Amount and reason are required.')
      return
    }
    setAddSaving(true)
    setAddError('')
    try {
      const res = await fetch('/api/wallet/transactions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          player_id: playerId,
          type: addForm.type,
          amount,
          reason: addForm.reason.trim(),
        }),
      })
      const d = await res.json()
      if (!res.ok) {
        setAddError(d.error ?? 'Failed to record transaction.')
        return
      }
      await refresh()
      setAddForm({ type: 'credit', amount: '', reason: '' })
      setShowAdd(false)
    } finally {
      setAddSaving(false)
    }
  }

  async function toggleSponsor() {
    const next = !showSponsor
    setShowSponsor(next)
    setSponsorError('')
    if (next && sponsorCandidates.length === 0) {
      const res = await fetch('/api/players')
      if (res.ok) {
        const d = await res.json()
        setSponsorCandidates(
          (d.players ?? [])
            .filter((p: any) => p.id !== playerId)
            .map((p: any) => ({ id: p.id, name: p.name }))
        )
      }
    }
  }

  async function submitSponsor() {
    const amount = parseFloat(sponsorForm.amount)
    if (!sponsorBeneficiary || !amount || amount <= 0 || !sponsorForm.reason.trim()) {
      setSponsorError('Pick a beneficiary, an amount, and a reason.')
      return
    }
    setSponsorSaving(true)
    setSponsorError('')
    try {
      const res = await fetch('/api/wallet/transfers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sponsor_player_id: playerId,
          beneficiary_player_id: sponsorBeneficiary.id,
          amount,
          reason: sponsorForm.reason.trim(),
        }),
      })
      const d = await res.json()
      if (!res.ok) {
        setSponsorError(d.error ?? 'Failed to record sponsorship.')
        return
      }
      await refresh()
      setSponsorForm({ amount: '', reason: '' })
      setSponsorBeneficiary(null)
      setSponsorSearch('')
      setShowSponsor(false)
    } finally {
      setSponsorSaving(false)
    }
  }

  function startOpeningEdit() {
    setOpeningEditing(true)
    setOpeningError('')
    setOpeningForm({
      amount: openingBalance?.is_override ? String(openingBalance.amount) : '',
      note: openingBalance?.note ?? '',
    })
  }

  async function saveOpeningBalance() {
    if (!playerId) return
    const trimmed = openingForm.amount.trim()
    const amount = trimmed === '' ? null : parseFloat(trimmed)
    if (trimmed !== '' && (amount === null || isNaN(amount))) {
      setOpeningError('Enter a valid amount, or leave blank to reset to the computed default.')
      return
    }
    setOpeningSaving(true)
    setOpeningError('')
    try {
      const res = await fetch('/api/wallet/opening-balance', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ player_id: playerId, amount, note: openingForm.note.trim() || undefined }),
      })
      const d = await res.json()
      if (!res.ok) {
        setOpeningError(d.error ?? 'Failed to update opening balance.')
        return
      }
      setOpeningBalance(prev => prev ? {
        ...prev,
        amount: amount != null ? amount : prev.computed_amount,
        is_override: amount != null,
        note: amount != null ? (openingForm.note.trim() || null) : null,
      } : prev)
      setOpeningEditing(false)
    } finally {
      setOpeningSaving(false)
    }
  }

  if (loading) {
    return (
      <div className="space-y-2 animate-pulse">
        {[0, 1, 2, 3].map(i => <div key={i} className="h-14 bg-white dark:bg-ink-3 rounded border border-[#D4C9B0] dark:border-ink-5" />)}
      </div>
    )
  }

  if (error && transactions.length === 0) {
    return <p className="font-rajdhani text-sm text-red-700 dark:text-red-400">{error}</p>
  }

  // Walk the whole list newest-first, deriving each row's post-
  // transaction balance from the account's current live balance.
  let carry = currentBalance ?? 0
  const rows = transactions.map(t => {
    const balanceAfter = carry
    const delta = t.type === 'credit' ? Number(t.amount) : -Number(t.amount)
    carry = balanceAfter - delta
    return { ...t, balanceAfter }
  })

  const totals = walletTotals(transactions)
  const since = transactions.length > 0 ? monthLabel(istMonth(transactions[transactions.length - 1].created_at)) : null
  const months = groupByMonth(tab === 'all' ? rows : rows.filter(t => t.type === tab))
  const visibleMonths = months.slice(0, monthsShown)
  const hasOlder = months.length > visibleMonths.length

  function changeTab(next: WalletTab) {
    setTab(next)
    setMonthsShown(MONTHS_SHOWN)
    setEditingId(null)
    setDeletingId(null)
  }

  const balanceTone = (currentBalance ?? 0) >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'

  return (
    <div>
      {/* Header — current balance */}
      <div className="bg-white dark:bg-ink-3 border border-[#D4C9B0] dark:border-ink-5 rounded p-5 mb-4">
        <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          {playerName && admin && (
            <p className="font-rajdhani text-xs text-[#78716C] dark:text-zinc-500 mb-1">{playerName}</p>
          )}
          <p className="font-rajdhani text-xs font-bold tracking-wide uppercase text-[#78716C] dark:text-zinc-500">Current Balance</p>
          <p className={`font-cinzel text-2xl font-bold ${balanceTone}`}>{formatSigned(currentBalance ?? 0)}</p>
        </div>
        {admin && playerId && (
          <div className="flex gap-2">
            <button onClick={() => { setShowAdd(v => !v); setAddError('') }}
              className="font-rajdhani text-xs font-bold tracking-wide bg-amber-700 hover:bg-amber-600 text-white px-3 py-1.5 rounded transition-colors">
              {showAdd ? '✕ Cancel' : '＋ Add Entry'}
            </button>
            <button onClick={toggleSponsor}
              className="font-rajdhani text-xs font-bold tracking-wide border border-gold-dim text-amber-700 dark:text-gold hover:bg-gold/10 px-3 py-1.5 rounded transition-colors">
              {showSponsor ? '✕ Cancel' : '🎁 Sponsor'}
            </button>
          </div>
        )}
        </div>
        {since && (
          <>
            {/* The pre-ledger balance, so the figures visibly add up. */}
            {openingBalance && (
              <p className="font-rajdhani text-sm text-[#57534E] dark:text-zinc-400 mt-4 flex justify-between gap-3">
                <span>Brought forward from before {since}</span>
                <span className="font-bold">{formatSigned(openingBalance.amount)}</span>
              </p>
            )}
            <div className="grid grid-cols-2 gap-2.5 mt-2">
              <div className="rounded px-3 py-2.5 bg-emerald-50 dark:bg-emerald-950/40">
                <p className="font-rajdhani text-xs font-bold tracking-wide uppercase text-[#78716C] dark:text-zinc-400">Credits since {since}</p>
                <p className="font-rajdhani text-lg font-bold text-emerald-700 dark:text-emerald-400">{signedRupees(totals.credits)}</p>
                {totals.payments !== totals.credits && (
                  <p className="font-rajdhani text-xs text-[#78716C] dark:text-zinc-400">{rupees(totals.payments)} paid in, rest refunds or transfers</p>
                )}
              </div>
              <div className="rounded px-3 py-2.5 bg-red-50 dark:bg-red-950/40">
                <p className="font-rajdhani text-xs font-bold tracking-wide uppercase text-[#78716C] dark:text-zinc-400">Debits since {since}</p>
                <p className="font-rajdhani text-lg font-bold text-red-700 dark:text-red-400">{signedRupees(-totals.debits)}</p>
              </div>
            </div>
            <p className="font-rajdhani text-xs text-[#78716C] dark:text-zinc-500 mt-2">Brought forward + credits − debits = current balance</p>
            {admin && openingBalance?.is_override && openingBalance.amount !== openingBalance.computed_amount && (
              <p className="font-rajdhani text-xs text-red-700 dark:text-red-400 mt-1">
                The manual Brought Forward figure doesn’t match this ledger. {formatSigned(openingBalance.computed_amount)} would add up.
              </p>
            )}
          </>
        )}
      </div>

      {admin && showSponsor && (
        <div className="bg-white dark:bg-ink-3 border border-[#D4C9B0] dark:border-ink-5 rounded p-4 mb-4">
          <p className="font-rajdhani text-xs text-[#78716C] dark:text-zinc-500 mb-3">
            Debits {playerName ?? 'this player'}'s wallet and credits the beneficiary's by the same amount.
          </p>
          {!sponsorBeneficiary ? (
            <div className="relative">
              <label className="form-label">Beneficiary</label>
              <input value={sponsorSearch} onChange={e => setSponsorSearch(e.target.value)}
                placeholder="Search a player to sponsor..." className="form-input" />
              {sponsorSearch.trim() && (
                <div className="absolute z-10 top-full left-0 right-0 mt-1 bg-parchment-2 dark:bg-ink-4 border border-[#D4C9B0] dark:border-ink-5 rounded shadow-xl max-h-48 overflow-y-auto">
                  {sponsorCandidates
                    .filter(p => p.name.toLowerCase().includes(sponsorSearch.trim().toLowerCase()))
                    .slice(0, 8)
                    .map(p => (
                      <button key={p.id} onClick={() => { setSponsorBeneficiary(p); setSponsorSearch('') }}
                        className="w-full text-left px-3 py-2 font-rajdhani text-sm text-[#44403C] dark:text-zinc-300 hover:bg-white dark:hover:bg-ink-3 hover:text-amber-700 dark:hover:text-gold transition-colors">
                        {p.name}
                      </button>
                    ))}
                </div>
              )}
            </div>
          ) : (
            <div className="flex items-center justify-between mb-3">
              <p className="font-rajdhani text-sm text-[#1C1917] dark:text-parchment">
                Sponsoring <span className="text-amber-700 dark:text-gold font-bold">{sponsorBeneficiary.name}</span>
              </p>
              <button onClick={() => setSponsorBeneficiary(null)}
                className="font-rajdhani text-xs text-[#78716C] dark:text-zinc-500 hover:text-[#44403C] dark:hover:text-zinc-300 transition-colors">
                Change
              </button>
            </div>
          )}
          <div className="grid sm:grid-cols-2 gap-3 mt-3">
            <div>
              <label className="form-label">Amount (₹)</label>
              <input type="number" min="0" step="1" value={sponsorForm.amount}
                onChange={e => setSponsorForm(f => ({ ...f, amount: e.target.value }))} className="form-input" />
            </div>
            <div>
              <label className="form-label">Reason</label>
              <input type="text" value={sponsorForm.reason} placeholder="e.g. Q3 membership fee"
                onChange={e => setSponsorForm(f => ({ ...f, reason: e.target.value }))} className="form-input" />
            </div>
          </div>
          {sponsorError && <p className="font-rajdhani text-xs text-red-700 dark:text-red-400 mt-2">{sponsorError}</p>}
          <button onClick={submitSponsor} disabled={sponsorSaving}
            className="mt-3 font-rajdhani text-xs font-bold bg-gold-dim hover:bg-gold disabled:opacity-40 text-ink-2 px-4 py-2 rounded transition-colors">
            {sponsorSaving ? 'Saving...' : '✓ Record Sponsorship & Notify Both'}
          </button>
        </div>
      )}

      {admin && showAdd && (
        <div className="bg-white dark:bg-ink-3 border border-[#D4C9B0] dark:border-ink-5 rounded p-4 mb-4">
          <div className="grid sm:grid-cols-3 gap-3">
            <div>
              <label className="form-label">Type</label>
              <select value={addForm.type} onChange={e => setAddForm(f => ({ ...f, type: e.target.value as 'credit' | 'debit' }))} className="form-input">
                <option value="credit">Credit (add)</option>
                <option value="debit">Debit (deduct)</option>
              </select>
            </div>
            <div>
              <label className="form-label">Amount (₹)</label>
              <input type="number" min="0" step="1" value={addForm.amount}
                onChange={e => setAddForm(f => ({ ...f, amount: e.target.value }))} className="form-input" />
            </div>
            <div>
              <label className="form-label">Reason</label>
              <input type="text" value={addForm.reason} placeholder="e.g. Top-up via UPI"
                onChange={e => setAddForm(f => ({ ...f, reason: e.target.value }))} className="form-input" />
            </div>
          </div>
          {addError && <p className="font-rajdhani text-xs text-red-700 dark:text-red-400 mt-2">{addError}</p>}
          <button onClick={submitAdd} disabled={addSaving}
            className="mt-3 font-rajdhani text-xs font-bold bg-amber-700 hover:bg-amber-600 disabled:opacity-40 text-white px-4 py-2 rounded transition-colors">
            {addSaving ? 'Saving...' : '✓ Apply & Notify Player'}
          </button>
        </div>
      )}

      {transactions.length > 0 && (
        <div className="mb-4">
          <WalletTypeTabs value={tab} onChange={changeTab} counts={{ credit: totals.credit_count, debit: totals.debit_count }} />
        </div>
      )}

      {/* Statement rows */}
      <div className="bg-white dark:bg-ink-3 border border-[#D4C9B0] dark:border-ink-5 rounded overflow-hidden">
        {months.length === 0 && (tab !== 'all' || !openingBalance) && (
          <p className="px-4 py-8 text-center font-rajdhani text-[#78716C] dark:text-zinc-600 text-sm">{tab === 'credit' ? 'No credits yet.' : tab === 'debit' ? 'No debits yet.' : 'No transactions yet.'}</p>
        )}

        {visibleMonths.map(g => {
          const sub = walletTotals(g.rows)
          return (
          <section key={g.month} aria-label={monthLabel(g.month)}>
          <div className="flex items-center justify-between gap-3 px-4 py-2 bg-parchment-2 dark:bg-ink-4 border-b border-[#E2DACE] dark:border-ink-5 font-rajdhani text-sm font-bold">
            <h3 className="text-[#1C1917] dark:text-parchment">{monthLabel(g.month)}</h3>
            <p className="flex gap-3">
              {sub.credit_count > 0 && <span className="text-emerald-700 dark:text-emerald-400">{signedRupees(sub.credits)}</span>}
              {sub.debit_count > 0 && <span className="text-red-700 dark:text-red-400">{signedRupees(-sub.debits)}</span>}
            </p>
          </div>
        {g.rows.map(t => {
          const detail = [matchLine(t.opponent_name, t.game_date), walletDetail(t)].filter(Boolean).join(' · ')
          return (
          <div key={t.id} className="border-b border-[#E2DACE] dark:border-ink-4 last:border-b-0">
            {/* flex-1 on the label block (not justify-between across all
                three children) is what keeps the amount/Bal column and the
                Edit button pinned to a consistent position row to row —
                justify-between across 3 items only anchors the first/last,
                leaving the middle one to float based on how much reason
                text is in that row. The amount block also gets a fixed
                min-width so ₹38 and ₹1,748 both right-align to the same
                column instead of the text itself shifting Edit around. */}
            <div className="px-4 py-3 flex items-center gap-3">
              <span aria-hidden className={`w-7 h-7 rounded-full grid place-items-center flex-shrink-0 font-bold text-sm ${t.type === 'credit'
                ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400'
                : 'bg-red-50 dark:bg-red-950/60 text-red-700 dark:text-red-400'}`}>
                {t.type === 'credit' ? '↓' : '↑'}
              </span>
              <div className="min-w-0 flex-1">
                <p className="font-rajdhani text-sm font-semibold text-[#1C1917] dark:text-parchment">
                  {WALLET_KIND_LABELS[walletKind(t)]}
                  {t.edited_at && (
                    <span className="ml-2 font-rajdhani text-[10px] font-bold uppercase tracking-wide text-sky-500 border border-sky-300 dark:border-sky-800 rounded px-1.5 py-0.5">
                      edited
                    </span>
                  )}
                </p>
                {detail && <p className="font-rajdhani text-xs text-[#57534E] dark:text-zinc-400 break-words">{detail}</p>}
                {t.notes && <p className="font-rajdhani text-xs text-[#78716C] dark:text-zinc-500 break-words">{t.notes}</p>}
                <p className="font-rajdhani text-xs text-[#78716C] dark:text-zinc-500 mt-0.5">
                  {formatWalletDate(t.created_at)}
                  {t.booking_id && (
                    <>
                      {' · '}
                      <Link href={`/matches/history/${t.booking_id}`}
                        className="whitespace-nowrap text-gold-dim hover:text-amber-700 dark:hover:text-gold transition-colors">
                        📊 View Scorecard
                      </Link>
                    </>
                  )}
                </p>
              </div>
              <div className="flex items-center gap-3 flex-shrink-0">
                <div className="text-right min-w-[92px]">
                  <p className={`font-rajdhani text-sm font-bold ${t.type === 'credit' ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'}`}>
                    {signedRupees(t.type === 'credit' ? Number(t.amount) : -Number(t.amount))}
                  </p>
                  <p className="font-rajdhani text-xs text-[#78716C] dark:text-zinc-500">Bal {formatSigned(t.balanceAfter)}</p>
                </div>
                {admin && (
                  <button onClick={() => {
                      if (editingId === t.id) { setEditingId(null); return }
                      setDeletingId(null)
                      startEdit(t)
                    }}
                    className="font-rajdhani text-xs text-gold-dim hover:text-amber-700 dark:hover:text-gold transition-colors w-8 text-right flex-shrink-0">
                    {editingId === t.id ? '✕' : 'Edit'}
                  </button>
                )}
                {admin && (
                  t.booking_id ? (
                    <span title={'A match-fee entry can’t be deleted here — use "Correct Match Fee" on the booking page.'}
                      className="font-rajdhani text-xs text-[#78716C] dark:text-zinc-700 w-12 text-right flex-shrink-0 cursor-not-allowed">
                      Delete
                    </span>
                  ) : (
                    <button onClick={() => {
                        if (deletingId === t.id) { setDeletingId(null); setDeleteReason(''); setDeleteError(''); return }
                        setEditingId(null)
                        setDeletingId(t.id)
                        setDeleteReason('')
                        setDeleteError('')
                      }}
                      className="font-rajdhani text-xs text-red-700 dark:text-red-400 hover:text-red-700 dark:hover:text-red-300 transition-colors w-12 text-right flex-shrink-0">
                      {deletingId === t.id ? '✕' : 'Delete'}
                    </button>
                  )
                )}
              </div>
            </div>

            {admin && editingId === t.id && (
              <div className="bg-parchment-2 dark:bg-ink-4 mx-4 mb-3 p-3 rounded border border-[#D4C9B0] dark:border-ink-5">
                {/* A row carrying booking_id is one player's share of a
                    match-fee split, applied via /api/fees/apply — the
                    server refuses a real amount/type change on it here
                    regardless of what this form sends, so the fields are
                    disabled rather than letting an admin fill them in and
                    hit an error. See features/post-match-scorecard.md
                    §6.1 — "Correct Match Fee" on the booking page is the
                    only place that can change a fee-split amount, since
                    it's the only one that recalculates the whole squad's
                    shares together. */}
                {t.booking_id && (
                  <p className="font-rajdhani text-xs text-amber-700 dark:text-amber-400 mb-2">
                    ⓘ This is a match fee entry — to change the amount, use{' '}
                    <Link href={`/admin/bookings/${t.booking_id}`} className="underline hover:text-amber-700 dark:hover:text-amber-300">
                      Correct Match Fee
                    </Link>{' '}on the booking page. Reason, notes, and date can still be fixed here.
                  </p>
                )}
                <div className="grid sm:grid-cols-2 gap-3">
                  <div>
                    <label className="form-label">Type</label>
                    <select value={editForm.type} disabled={!!t.booking_id}
                      onChange={e => setEditForm(f => ({ ...f, type: e.target.value as 'credit' | 'debit' }))}
                      className="form-input disabled:opacity-50">
                      <option value="credit">Credit</option>
                      <option value="debit">Debit</option>
                    </select>
                  </div>
                  <div>
                    <label className="form-label">Amount (₹)</label>
                    <input type="number" min="0" step="1" value={editForm.amount} disabled={!!t.booking_id}
                      onChange={e => setEditForm(f => ({ ...f, amount: e.target.value }))} className="form-input disabled:opacity-50" />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="form-label">Reason</label>
                    <input type="text" value={editForm.reason}
                      onChange={e => setEditForm(f => ({ ...f, reason: e.target.value }))} className="form-input" />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="form-label">Notes</label>
                    <input type="text" value={editForm.notes}
                      onChange={e => setEditForm(f => ({ ...f, notes: e.target.value }))} className="form-input" />
                  </div>
                  <div>
                    <label className="form-label">Date</label>
                    <input type="date" value={editForm.created_at}
                      onChange={e => setEditForm(f => ({ ...f, created_at: e.target.value }))} className="form-input" />
                  </div>
                </div>
                <div className="mt-2">
                  <label className="form-label">Why are you correcting this? *</label>
                  <input type="text" value={editForm.edit_reason} placeholder="e.g. Fixed wrong amount — was 500, should be 250"
                    onChange={e => setEditForm(f => ({ ...f, edit_reason: e.target.value }))} className="form-input" />
                </div>
                {editError && <p className="font-rajdhani text-xs text-red-700 dark:text-red-400 mt-2">{editError}</p>}
                <button onClick={() => saveEdit(t.id)} disabled={editSaving}
                  className="mt-3 font-rajdhani text-xs font-bold bg-crimson hover:bg-crimson-dark disabled:opacity-40 text-white px-4 py-1.5 rounded transition-colors">
                  {editSaving ? 'Saving...' : '✓ Save Correction'}
                </button>
              </div>
            )}

            {admin && deletingId === t.id && (
              <div className="bg-parchment-2 dark:bg-ink-4 mx-4 mb-3 p-3 rounded border border-red-300/50 dark:border-red-900/50">
                <p className="font-rajdhani text-xs text-[#57534E] dark:text-zinc-400 mb-2">
                  This removes the entry from {playerName ?? 'this player'}'s statement and reverses its
                  {' '}₹{Number(t.amount).toLocaleString('en-IN')} effect on their balance. The row itself
                  is never actually erased (it stays inspectable directly if ever needed) — it just
                  disappears from every statement and feed. This can't be undone from here.
                </p>
                <label className="form-label">Why are you deleting this? *</label>
                <input type="text" value={deleteReason} placeholder="e.g. Duplicate entry — same top-up recorded twice"
                  onChange={e => setDeleteReason(e.target.value)} className="form-input" />
                {deleteError && <p className="font-rajdhani text-xs text-red-700 dark:text-red-400 mt-2">{deleteError}</p>}
                <button onClick={() => deleteTransaction(t.id)} disabled={deleteSaving}
                  className="mt-3 font-rajdhani text-xs font-bold bg-crimson hover:bg-crimson-dark disabled:opacity-40 text-white px-4 py-1.5 rounded transition-colors">
                  {deleteSaving ? 'Deleting...' : '🗑 Delete Entry'}
                </button>
              </div>
            )}
          </div>
          )
        })}
          </section>
          )
        })}

        {tab === 'all' && !hasOlder && openingBalance && (
          <div className="bg-parchment-2/60 dark:bg-ink-4/60">
            <div className="px-4 py-3 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="font-rajdhani text-sm font-bold text-[#57534E] dark:text-zinc-400">
                  Brought Forward
                  {openingBalance.is_override && (
                    <span className="ml-2 font-rajdhani text-[10px] font-bold uppercase tracking-wide text-sky-500 border border-sky-300 dark:border-sky-800 rounded px-1.5 py-0.5">
                      adjusted
                    </span>
                  )}
                </p>
                <p className="font-rajdhani text-xs text-[#78716C] dark:text-zinc-600">
                  {openingBalance.is_override
                    ? (openingBalance.note || 'Manually set by an admin')
                    : 'Balance carried over from before this statement began'}
                </p>
              </div>
              <div className="text-right flex-shrink-0 flex items-center gap-3">
                <p className="font-rajdhani text-sm font-bold text-[#57534E] dark:text-zinc-400">
                  {formatSigned(openingBalance.amount)}
                </p>
                {admin && playerId && (
                  <button onClick={() => openingEditing ? setOpeningEditing(false) : startOpeningEdit()}
                    className="font-rajdhani text-xs text-gold-dim hover:text-amber-700 dark:hover:text-gold transition-colors">
                    {openingEditing ? '✕' : 'Adjust'}
                  </button>
                )}
              </div>
            </div>

            {admin && openingEditing && (
              <div className="bg-parchment-2 dark:bg-ink-4 mx-4 mb-3 p-3 rounded border border-[#D4C9B0] dark:border-ink-5">
                <p className="font-rajdhani text-xs text-[#78716C] dark:text-zinc-500 mb-2">
                  Computed default: {formatSigned(openingBalance.computed_amount)}. Leave amount blank to reset to this.
                </p>
                <div className="grid sm:grid-cols-2 gap-3">
                  <div>
                    <label className="form-label">Amount (₹)</label>
                    <input type="number" step="1" value={openingForm.amount}
                      placeholder={String(openingBalance.computed_amount)}
                      onChange={e => setOpeningForm(f => ({ ...f, amount: e.target.value }))} className="form-input" />
                  </div>
                  <div>
                    <label className="form-label">Note</label>
                    <input type="text" value={openingForm.note} placeholder="e.g. Carried over from legacy tracking"
                      onChange={e => setOpeningForm(f => ({ ...f, note: e.target.value }))} className="form-input" />
                  </div>
                </div>
                {openingError && <p className="font-rajdhani text-xs text-red-700 dark:text-red-400 mt-2">{openingError}</p>}
                <button onClick={saveOpeningBalance} disabled={openingSaving}
                  className="mt-3 font-rajdhani text-xs font-bold bg-amber-700 hover:bg-amber-600 disabled:opacity-40 text-white px-4 py-1.5 rounded transition-colors">
                  {openingSaving ? 'Saving...' : '✓ Save'}
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {error && transactions.length > 0 && (
        <p className="font-rajdhani text-xs text-red-700 dark:text-red-400 mt-2">{error}</p>
      )}

      {hasOlder && (
        <button onClick={() => setMonthsShown(n => n + MONTHS_SHOWN)}
          className="mt-4 w-full font-rajdhani text-xs font-bold tracking-wide border border-[#D4C9B0] dark:border-ink-5 hover:border-gold-dim text-[#57534E] dark:text-zinc-400 hover:text-amber-700 dark:hover:text-gold px-4 py-2.5 rounded transition-colors">
          Show Older Months
        </button>
      )}
    </div>
  )
}
