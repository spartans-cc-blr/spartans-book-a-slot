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
  // Active players by wallet balance, against one average match fee.
  wallets: { owing: number; belowOneMatch: number; oneMatchOrMore: number; averageFee: number } | null
}

export interface FinanceChartsInput {
  today: string                                                            // YYYY-MM-DD, IST
  payments: { date: string; amount: number; ground: string | null }[]      // paid to organisers, from the cut-over
  otherFees: { date: string; amount: number }[]                            // manual Match Fees Paid entries
  activeBalances: number[]
  matchFeeDebits: number[]                                                 // recent per-player match fees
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

  const fees = input.matchFeeDebits.filter(a => a > 0)
  const averageFee = fees.length ? Math.round(fees.reduce((a, b) => a + b, 0) / fees.length) : 0

  return {
    monthlyFees: [year - 1, year].flatMap(y => {
      const values = monthsOf(y)
      return values ? [{ year: y, values }] : []
    }),
    grounds: { year: groundYear, rows: (enough ? thisYear : groundsOf(groundYear)).slice(0, TOP_GROUNDS) },
    wallets: averageFee > 0 && input.activeBalances.length > 0 ? {
      owing: input.activeBalances.filter(b => b < 0).length,
      belowOneMatch: input.activeBalances.filter(b => b >= 0 && b < averageFee).length,
      oneMatchOrMore: input.activeBalances.filter(b => b >= averageFee).length,
      averageFee,
    } : null,
  }
}
