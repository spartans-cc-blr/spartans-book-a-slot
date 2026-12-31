// Chart data for page 2 of the finance summary PDF, from the legacy sheet's
// "Metric Reporting" tab. Pure and client-safe; the fetch is
// getFinanceCharts() in finance.ts. Counts and totals only, never a player's
// own figure. See features/finance-balance-sheet.md §8.3.

import { FINANCE_CUTOVER_YEAR } from '@/lib/financeCore'

// 2026 as read from the "Metric Reporting" tab on 31 Dec 2026. The Hub only
// records organiser payments fully from the cut-over. These are what players
// were charged, so they total ₹439 more than Match Fees Paid on the sheet.
export const SHEET_YEAR = 2026
export const SHEET_MONTHLY_FEES = [57389, 66812, 104334, 61805, 69430, 88255, 78842, 97146, 84659, 70397, 72051, 32404]
export const SHEET_TOP_GROUNDS: GroundSpend[] = [
  { name: 'Cricket Connections', amount: 95147, games: 15 },
  { name: 'Lake View Ground', amount: 80646, games: 11 },
  { name: 'MSB Turf Cricket Ground', amount: 74550, games: 9 },
  { name: 'Mario Turner', amount: 73731, games: 13 },
  { name: 'Blendin Cricket Ground', amount: 59362, games: 10 },
]

const TOP_GROUNDS = 5
// Early in a year a ranking of grounds says nothing, so last year's stays up.
const MIN_GAMES_FOR_GROUNDS = 10

export interface GroundSpend { name: string; amount: number; games: number }

export interface FinanceCharts {
  // Newest year last. A current year stops at the current month.
  monthlyFees: { year: number; values: number[] }[]
  grounds: { year: number; rows: GroundSpend[] }
  // Active players by wallet balance, against one average match fee. A balance
  // of exactly 0 is in belowOneMatch.
  wallets: {
    owing: number; belowOneMatch: number; oneMatchOrMore: number
    atZero: number            // how many of belowOneMatch have nothing left
    averageFee: number
    monthlySpend: number      // median a player who played spends in a month
    recommendedTopUp: number  // monthlySpend to the nearest 500, at least one match fee
  } | null
}

export interface FinanceChartsInput {
  today: string                                                            // YYYY-MM-DD, IST
  payments: { date: string; amount: number; ground: string | null }[]      // paid to organisers, from the cut-over
  otherFees: { date: string; amount: number }[]                            // manual Match Fees Paid entries
  activePlayers: { id: string; balance: number }[]
  matchFeeDebits: { playerId: string; matchDate: string; amount: number }[]  // last 12 months
}

function median(xs: number[]): number {
  if (xs.length === 0) return 0
  const s = [...xs].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}

export function buildFinanceCharts(input: FinanceChartsInput): FinanceCharts {
  const year = Number(input.today.slice(0, 4))
  const month = Number(input.today.slice(5, 7))

  const monthsOf = (y: number): number[] | null => {
    if (y === SHEET_YEAR) return SHEET_MONTHLY_FEES
    if (y < FINANCE_CUTOVER_YEAR) return null
    const values = new Array(y === year ? month : 12).fill(0)
    for (const p of [...input.payments, ...input.otherFees]) {
      const m = Number(p.date.slice(5, 7)) - 1
      if (Number(p.date.slice(0, 4)) === y && m < values.length) values[m] += p.amount
    }
    return values
  }

  const groundsOf = (y: number): GroundSpend[] => {
    if (y === SHEET_YEAR) return SHEET_TOP_GROUNDS
    const by = new Map<string, GroundSpend>()
    for (const p of input.payments) {
      if (Number(p.date.slice(0, 4)) !== y || p.amount === 0) continue
      const name = p.ground ?? 'Ground not recorded'
      const row = by.get(name) ?? { name, amount: 0, games: 0 }
      row.amount += p.amount
      row.games += 1
      by.set(name, row)
    }
    return Array.from(by.values()).sort((a, b) => b.amount - a.amount)
  }

  const thisYear = groundsOf(year)
  const enough = year === SHEET_YEAR || thisYear.reduce((n, g) => n + g.games, 0) >= MIN_GAMES_FOR_GROUNDS
  const groundYear = enough ? year : year - 1

  const fees = input.matchFeeDebits.filter(d => d.amount > 0)
  // To the nearest 50: it is a rule of thumb, and ₹601 reads like a real price.
  const averageFee = fees.length ? Math.round(fees.reduce((a, d) => a + d.amount, 0) / fees.length / 50) * 50 : 0

  // What a typical active player spends in a month they play. The current
  // month is unfinished, so it only counts when there is nothing else.
  const active = new Set(input.activePlayers.map(p => p.id))
  const spendBy = (keep: (month: string) => boolean): number[] => {
    const by = new Map<string, number>()
    for (const d of fees) {
      const m = d.matchDate.slice(0, 7)
      if (!active.has(d.playerId) || !keep(m)) continue
      by.set(`${d.playerId}|${m}`, (by.get(`${d.playerId}|${m}`) ?? 0) + d.amount)
    }
    return Array.from(by.values())
  }
  const thisMonth = input.today.slice(0, 7)
  const finished = spendBy(m => m < thisMonth)
  const monthlySpend = median(finished.length ? finished : spendBy(() => true)) || averageFee
  const balances = input.activePlayers.map(p => p.balance)

  return {
    monthlyFees: [year - 1, year].flatMap(y => {
      const values = monthsOf(y)
      return values ? [{ year: y, values }] : []
    }),
    grounds: { year: groundYear, rows: (enough ? thisYear : groundsOf(groundYear)).slice(0, TOP_GROUNDS) },
    wallets: averageFee > 0 && balances.length > 0 ? {
      owing: balances.filter(b => b < 0).length,
      belowOneMatch: balances.filter(b => b >= 0 && b < averageFee).length,
      oneMatchOrMore: balances.filter(b => b >= averageFee).length,
      atZero: balances.filter(b => b === 0).length,
      averageFee,
      monthlySpend,
      recommendedTopUp: Math.max(Math.round(monthlySpend / 500) * 500, Math.ceil(averageFee / 500) * 500),
    } : null,
  }
}
