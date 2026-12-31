import { describe, it, expect } from 'vitest'
import { buildFinanceCharts, SHEET_MONTHLY_FEES } from './financeCharts'

const base = { today: '2026-12-31', payments: [], otherFees: [], 
  activeBalances: [-50, 0, 623, 624, 2000], matchFeeDebits: [],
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
      owing: 1, belowOneMatch: 2, oneMatchOrMore: 2, atZero: 1, averageFee: 624, feeYear: 2026,
    })
    expect(buildFinanceCharts({ ...base, activeBalances: [] }).wallets).toBeNull()
  })

  it('uses this year\'s average fee once there are enough charges, and last year\'s until then', () => {
    const debits = (n: number) => Array.from({ length: n }, (_, i) => ({ matchDate: '2027-02-06', amount: i % 2 ? 600 : 700 }))
      .concat({ matchDate: '2026-12-06', amount: 5000 }, { matchDate: '2027-02-06', amount: 0 })
    const at = (n: number) => buildFinanceCharts({ ...base, today: '2027-02-28', matchFeeDebits: debits(n) }).wallets!
    expect(at(20)).toMatchObject({ averageFee: 624, feeYear: 2026 })
    expect(at(50)).toMatchObject({ averageFee: 650, feeYear: 2027 })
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
