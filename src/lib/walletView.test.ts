import { describe, it, expect } from 'vitest'
import { groupByMonth, istMonth, istMonthRange, monthsBetween, periodBalance, signedRupees, walletDetail, walletKind, walletTotals } from './walletView'

const tx = (type: 'credit' | 'debit', amount: number, reason: string, booking_id: string | null = null) =>
  ({ type, amount, reason, booking_id })

describe('walletKind', () => {
  it.each([
    [tx('credit', 500, 'Dues clearance'), 'payment'],
    [tx('credit', 500, 'Dues clrarance'), 'payment'],
    [tx('debit', 610, 'Match fee debit — ₹610', 'b'), 'match_fee'],
    [tx('credit', 95, 'Match fee correction — refund ₹95 (revised total ₹515)', 'b'), 'fee_refund'],
    [tx('credit', 584, 'Match fee reversal — ₹584', 'b'), 'fee_refund'],
    [tx('debit', 40, 'Match fee correction — additional ₹40 (revised total ₹650)', 'b'), 'fee_correction'],
    [tx('debit', 250, 'Membership fee — Q4 2026'), 'membership'],
    [tx('credit', 162, 'Sponsored by X — fee share'), 'sponsorship'],
    [tx('debit', 162, 'Sponsorship for X — Match fee share'), 'sponsorship'],
    [tx('credit', 250, 'Reconciliation with Hub sheet (pre-August opening)'), 'adjustment'],
    [tx('credit', 382, 'Adjusting brought forward balance'), 'adjustment'],
    [tx('debit', 1492, 'Wallet refunded'), 'other'],
  ])('%o', (row, kind) => expect(walletKind(row)).toBe(kind))
})

describe('walletDetail', () => {
  it('drops generated boilerplate but keeps what is informative', () => {
    expect(walletDetail(tx('debit', 610, 'Match fee debit — ₹610', 'b'))).toBe('')
    expect(walletDetail(tx('debit', 1220, 'Match fee debit — ₹1220 (2 shares)', 'b'))).toBe('2 shares')
    expect(walletDetail(tx('debit', 250, 'Membership fee — Q4 2026'))).toBe('Q4 2026')
    expect(walletDetail(tx('credit', 95, 'Match fee correction — refund ₹95 (revised total ₹515)', 'b')))
      .toBe('Refund ₹95 (revised total ₹515)')
    expect(walletDetail(tx('credit', 500, 'Dues clearance'))).toBe('Dues clearance')
  })
})

describe('months are IST calendar months', () => {
  it('puts a late-UTC timestamp in the next IST month', () => {
    expect(istMonth('2026-11-30T18:29:59Z')).toBe('2026-11')
    expect(istMonth('2026-11-30T18:30:00Z')).toBe('2026-12')
    expect(istMonthRange('2026-12')).toEqual({ from: '2026-11-30T18:30:00.000Z', to: '2026-12-31T18:30:00.000Z' })
  })
  it('lists months newest first across a year end', () => {
    expect(monthsBetween('2026-11', '2027-01')).toEqual(['2027-01', '2026-12', '2026-11'])
  })
  it('groups newest-first rows', () => {
    const rows = ['2026-12-02T00:00:00Z', '2026-12-01T00:00:00Z', '2026-11-05T00:00:00Z'].map(created_at => ({ created_at }))
    expect(groupByMonth(rows).map(g => [g.month, g.rows.length])).toEqual([['2026-12', 2], ['2026-11', 1]])
  })
})

describe('periodBalance', () => {
  // Owed ₹750 before the ledger began, cleared it, then a fee and its payment.
  const ledger = [
    { ...tx('credit', 250, 'Dues clearance'), created_at: '2026-12-23T16:55:48Z' },
    { ...tx('debit', 250, 'Membership fee — Q2 2026'), created_at: '2026-09-09T03:57:25Z' },
    { ...tx('credit', 750, 'Dues clearance'), created_at: '2026-08-10T02:59:57Z' },
  ]
  it('explains the gap with the balance from before the ledger', () => {
    expect(periodBalance(ledger, 0)).toEqual({ opening: -750, closing: 0, current: 0 })
  })
  it('gives the balance either side of one month', () => {
    expect(periodBalance(ledger, 0, istMonthRange('2026-09'))).toEqual({ opening: 0, closing: -250, current: 0 })
    expect(periodBalance(ledger, 0, istMonthRange('2026-12'))).toEqual({ opening: -250, closing: 0, current: 0 })
  })
})

it('walletTotals keeps payments apart from refunds', () => {
  expect(walletTotals([
    tx('credit', 1500, 'Top-up'), tx('credit', 95, 'Match fee reversal — ₹95', 'b'),
    tx('debit', 610, 'Match fee debit — ₹610', 'b'),
  ])).toEqual({ credits: 1595, debits: 610, payments: 1500, credit_count: 2, debit_count: 1 })
})

it('signedRupees leaves a waived row unsigned', () => {
  expect([signedRupees(500), signedRupees(-1500), signedRupees(0)]).toEqual(['+₹500', '−₹1,500', '₹0'])
})
