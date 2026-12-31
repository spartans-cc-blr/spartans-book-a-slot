import { describe, it, expect } from 'vitest'
import { buildBalanceSheet } from './financeCore'
import { buildFinanceReport } from './financeReport'

// Club spreadsheet figures as of 31 Dec 2026.
const opening = {
  till_2024: {
    cash_reserves: 6065, match_fee_advance: 8750, accrued_cash_wallet: 1263085, pending_dues: 780,
    membership_fee: 91300, match_fees_paid: 1203133.095, match_fee_advances_paid: 52000,
    match_fee_adjustments: -13196.11111, irrecoverable_match_fees: 2400, rewards_recognition: 30420,
    health_fitness: 9479, team_kit: 4500,
  },
  '2025': {
    match_fee_advance: -5326.111111, accrued_cash_wallet: 971109, membership_fee: 49000,
    match_fees_paid: 980373.7778, match_fee_adjustments: -38803.88889, rewards_recognition: 56940,
    health_fitness: 6089, team_kit: 4320,
  },
  '2026': {
    accrued_cash_wallet: 879331, membership_fee: 46500, match_fees_paid: 883085,
    rewards_recognition: 30000, health_fitness: 690,
  },
}
const base = {
  opening, live: {}, walletPositive: 52310, walletDues: 7199, currentYear: 2026,
  bank: { amount: 99164, as_of: '2026-12-31', note: null },
}

describe('buildFinanceReport', () => {
  it('carries earlier years forward so the years add up to the money held', () => {
    const r = buildFinanceReport(buildBalanceSheet(base))
    expect(r.years).toEqual(['2025', '2026 to date'])
    expect(r.openingBalance.map(Math.round)).toEqual([81244, 87108])
    expect(r.totalIn.map(Math.round)).toEqual([1014783, 925831])   // dues left out
    expect(r.totalOut.map(Math.round)).toEqual([1008919, 913775])
    expect(r.closingBalance.map(Math.round)).toEqual([87108, 99164])
    expect(r.closingBalance[1]).toBeCloseTo(r.totalHeld)
    expect(r.playersMoney + r.clubFund).toBeCloseTo(r.totalHeld)
    expect(Math.round(r.advancesOut)).toBe(0)
  })

  it('leaves out lines that are zero in every year shown', () => {
    const r = buildFinanceReport(buildBalanceSheet(base))
    expect(r.moneyIn.map(x => x.key)).toEqual(['match_fee_advance', 'accrued_cash_wallet', 'membership_fee'])
    expect(r.moneyOut.map(x => x.key)).toEqual(
      ['match_fees_paid', 'match_fee_adjustments', 'rewards_recognition', 'health_fitness', 'team_kit'])
  })

  it('shows at most three years and still ends at the money held', () => {
    const live = { '2027': { accrued_cash_wallet: 5000, bank_interest: 400 }, '2028': { bank_charges: 50 } }
    const at2027 = buildFinanceReport(buildBalanceSheet({ ...base, live, currentYear: 2027 }))
    expect(at2027.years).toEqual(['2025', '2026', '2027 to date'])
    const at2028 = buildFinanceReport(buildBalanceSheet({ ...base, live, currentYear: 2028 }))
    expect(at2028.years).toEqual(['2026', '2027', '2028 to date'])
    expect(Math.round(at2028.openingBalance[0])).toBe(87108)
    expect(at2028.closingBalance[2]).toBeCloseTo(at2028.totalHeld)
    expect(at2028.moneyIn.find(x => x.key === 'bank_interest')!.values).toEqual([0, 400, 0])
  })
})
