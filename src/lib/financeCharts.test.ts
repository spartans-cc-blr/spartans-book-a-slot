import { describe, it, expect } from 'vitest'
import { buildFinanceCharts, SHEET_MONTHLY_FEES } from './financeCharts'

const fee = (playerId: string, matchDate: string, amount: number) => ({ playerId, matchDate, amount })
const base = { today: '2026-12-31', payments: [], otherFees: [], 
  activePlayers: [-50, 0, 599, 600, 2000].map((balance, i) => ({ id: `p${i}`, balance })),
  matchFeeDebits: [fee('p0', '2026-10-04', 500), fee('p1', '2026-10-04', 700), fee('p1', '2026-10-11', 0)],
}
const pay = (date: string, amount: number, ground: string | null) => ({ date, amount, ground })

describe('buildFinanceCharts', () => {
  it('uses the sheet figures for 2026', () => {
    const c = buildFinanceCharts(base)
    expect(c.monthlyFees).toEqual([{ year: 2026, values: SHEET_MONTHLY_FEES }])
    expect(SHEET_MONTHLY_FEES.reduce((a, b) => a + b, 0)).toBe(883524)
    expect(c.grounds.year).toBe(2026)
    expect(c.grounds.rows[0].name).toBe('Cricket Connections')
  })

  it('puts every active player in exactly one wallet group', () => {
    expect(buildFinanceCharts(base).wallets).toEqual({
      owing: 1, belowOneMatch: 2, oneMatchOrMore: 2, atZero: 1, averageFee: 600, monthlySpend: 600, recommendedTopUp: 1000,
    })
    expect(buildFinanceCharts({ ...base, matchFeeDebits: [] }).wallets).toBeNull()
  })

  it('recommends a month of match fees, from finished months and active players only', () => {
    const matchFeeDebits = [
      fee('p1', '2026-10-04', 600), fee('p1', '2026-10-11', 600), fee('p1', '2026-10-18', 600),   // 1,800
      fee('p2', '2026-11-01', 2400),
      fee('p3', '2026-12-05', 100),        // unfinished month
      fee('gone', '2026-10-04', 700),     // not an active player
    ]
    const w = buildFinanceCharts({ ...base, matchFeeDebits }).wallets!
    expect(w.monthlySpend).toBe(2100)
    expect(w.recommendedTopUp).toBe(2000)
  })

  it('compares the current year to date with the year before, from Hub payments', () => {
    const c = buildFinanceCharts({
      ...base, today: '2027-03-10',
      payments: [pay('2027-01-03', 6000, 'A'), pay('2027-03-07', 7000, 'B'), pay('2027-04-01', 9000, 'A')],
      otherFees: [{ date: '2027-01-20', amount: 500 }],
    })
    expect(c.monthlyFees.map(m => m.year)).toEqual([2026, 2027])
    expect(c.monthlyFees[1].values).toEqual([6500, 0, 7000])
    expect(c.grounds.year).toBe(2026)   // too few games to rank 2027 yet
  })

  it('ranks the current year\'s grounds once there are enough games', () => {
    const payments = Array.from({ length: 10 }, (_, i) => pay('2027-02-06', 1000, i < 7 ? 'A' : null)).concat(pay('2027-02-07', 9000, 'B'))
    const g = buildFinanceCharts({ ...base, today: '2027-02-28', payments }).grounds
    expect(g).toEqual({ year: 2027, rows: [
      { name: 'B', amount: 9000, games: 1 }, { name: 'A', amount: 7000, games: 7 }, { name: 'Ground not recorded', amount: 3000, games: 3 },
    ] })
  })
})
