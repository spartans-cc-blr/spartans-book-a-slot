// Pure helpers behind the credit/debit views on /wallet and /admin/wallet —
// see features/wallet-ledger.md §17. Safe to import from client components.

export type WalletKind =
  | 'payment' | 'match_fee' | 'fee_refund' | 'fee_correction'
  | 'membership' | 'sponsorship' | 'adjustment' | 'other'

export const WALLET_KIND_LABELS: Record<WalletKind, string> = {
  payment:        'Payment',
  match_fee:      'Match fee',
  fee_refund:     'Fee refund',
  fee_correction: 'Fee correction',
  membership:     'Membership fee',
  sponsorship:    'Sponsorship',
  adjustment:     'Adjustment',
  other:          'Other debit',
}

export const WALLET_KINDS = Object.keys(WALLET_KIND_LABELS) as WalletKind[]

export type WalletTxLike = {
  type: 'credit' | 'debit'
  amount: number | string
  reason: string
  booking_id: string | null
}

// There is no category column. A match-fee row always carries booking_id;
// membership, sponsorship and fee-correction rows get a fixed reason prefix
// from the code that writes them. Anything else was typed by an admin, and
// an admin-typed credit is money received unless it says it's an adjustment.
export function walletKind(t: WalletTxLike): WalletKind {
  const reason = t.reason.trim()
  if (t.booking_id) {
    if (t.type === 'credit') return 'fee_refund'
    return /^match fee correction/i.test(reason) ? 'fee_correction' : 'match_fee'
  }
  if (/^membership fee/i.test(reason)) return 'membership'
  if (/^(sponsorship for|sponsored by)\b/i.test(reason)) return 'sponsorship'
  if (/reconcil|brought forward|adjust/i.test(reason)) return 'adjustment'
  return t.type === 'credit' ? 'payment' : 'other'
}

// The part of the reason worth showing next to the kind label: the label and
// the amount are already on the row, so the generated boilerplate is dropped.
export function walletDetail(t: WalletTxLike): string {
  const reason = t.reason.trim()
  const feeDebit = reason.match(/^match fee debit\s*—\s*₹[\d,.]+\s*(?:\((.+)\))?$/i)
  if (feeDebit) return feeDebit[1] ?? ''
  const rest = reason.replace(/^(match fee correction|membership fee)\s*—\s*/i, '')
  return rest.charAt(0).toUpperCase() + rest.slice(1)
}

const IST_MS = 5.5 * 60 * 60 * 1000

/** 'YYYY-MM' of a timestamp, in IST. */
export function istMonth(iso: string): string {
  return new Date(new Date(iso).getTime() + IST_MS).toISOString().slice(0, 7)
}

/** UTC bounds [from, to) of an IST calendar month. */
export function istMonthRange(month: string): { from: string; to: string } {
  const [y, m] = month.split('-').map(Number)
  return {
    from: new Date(Date.UTC(y, m - 1, 1) - IST_MS).toISOString(),
    to:   new Date(Date.UTC(y, m, 1) - IST_MS).toISOString(),
  }
}

/** Every month from `last` back to `first`, newest first. */
export function monthsBetween(first: string, last: string): string[] {
  const out: string[] = []
  let [y, m] = last.split('-').map(Number)
  const [fy, fm] = first.split('-').map(Number)
  while (y > fy || (y === fy && m >= fm)) {
    out.push(`${y}-${String(m).padStart(2, '0')}`)
    if (--m === 0) { m = 12; y-- }
  }
  return out
}

export function monthLabel(month: string): string {
  const [y, m] = month.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' })
}

export type WalletTotals = {
  credits: number
  debits: number
  payments: number // the part of `credits` that is money actually received
  credit_count: number
  debit_count: number
}

export function walletTotals(rows: WalletTxLike[]): WalletTotals {
  const t: WalletTotals = { credits: 0, debits: 0, payments: 0, credit_count: 0, debit_count: 0 }
  for (const r of rows) {
    const amount = Number(r.amount)
    if (r.type === 'credit') {
      t.credits += amount
      t.credit_count++
      if (walletKind(r) === 'payment') t.payments += amount
    } else {
      t.debits += amount
      t.debit_count++
    }
  }
  return t
}

export type PeriodBalance = { opening: number; closing: number; current: number }

/**
 * One player's balance either side of a period, worked back from the live
 * balance so opening + credits − debits always equals closing. `ledger` must
 * be the player's whole ledger. With no range, opening is the balance from
 * before the ledger began ("Brought forward") and closing is the live one.
 */
export function periodBalance(
  ledger: (WalletTxLike & { created_at: string })[],
  current: number,
  range?: { from: string; to: string },
): PeriodBalance {
  const net = (rows: WalletTxLike[]) => {
    const t = walletTotals(rows)
    return t.credits - t.debits
  }
  if (!range) return { opening: current - net(ledger), closing: current, current }
  const at = (iso: string) => new Date(iso).getTime()
  return {
    opening: current - net(ledger.filter(t => at(t.created_at) >= at(range.from))),
    closing: current - net(ledger.filter(t => at(t.created_at) >= at(range.to))),
    current,
  }
}

/** Groups newest-first rows by IST month, keeping their order. */
export function groupByMonth<T extends { created_at: string }>(rows: T[]): { month: string; rows: T[] }[] {
  const groups: { month: string; rows: T[] }[] = []
  for (const r of rows) {
    const month = istMonth(r.created_at)
    const last = groups[groups.length - 1]
    if (last?.month === month) last.rows.push(r)
    else groups.push({ month, rows: [r] })
  }
  return groups
}

export function formatWalletDate(iso: string): string {
  // A bare game_date has no time, so pin it to IST midnight.
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00+05:30` : iso)
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' })
}

export function rupees(n: number): string {
  return `₹${Math.abs(n).toLocaleString('en-IN')}`
}

/** '+₹500' / '−₹500'; a waived ₹0 row carries no sign. */
export function signedRupees(n: number): string {
  return n === 0 ? '₹0' : `${n > 0 ? '+' : '−'}${rupees(n)}`
}

/** "vs Opponent · played 13 Dec 2026" for a row tied to a match. */
export function matchLine(opponent: string | null | undefined, gameDate: string | null | undefined): string {
  return [opponent ? `vs ${opponent}` : '', gameDate ? `played ${formatWalletDate(gameDate)}` : '']
    .filter(Boolean).join(' · ')
}
