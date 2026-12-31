// The leadership version of the balance sheet: same figures as
// buildBalanceSheet(), regrouped and worded for people who don't keep the
// books. Pure and client-safe; financePdf.ts draws it. See
// features/finance-balance-sheet.md §8.2.

import type { BalanceSheet, BalanceSheetRow } from '@/lib/financeCore'

const MAX_YEARS = 3

// Plain names and one-line explanations, used in the PDF only.
const WORDING: Record<string, { label: string; note?: string }> = {
  cash_reserves:               { label: 'Cash reserves' },
  match_fee_advance:           { label: 'Tournament advance payments', note: 'For tournaments that asked for fees upfront; a minus is the later adjustment' },
  accrued_cash_wallet:         { label: 'Wallet top-ups by players', note: 'Net of refunds and other wallet deductions; pays for match fees' },
  pending_dues:                { label: 'Dues recorded in the spreadsheet' },
  membership_fee:              { label: 'Membership fees', note: 'The part that belongs to the club' },
  bank_interest:               { label: 'Bank interest' },
  scheduled_match_fees_unpaid: { label: 'Fees set aside for upcoming matches' },
  match_fees_paid:             { label: 'Match fees paid to organisers' },
  match_fee_advances_paid:     { label: 'Advances paid to tournaments', note: 'Paid upfront, to be adjusted against later match fees' },
  match_fee_adjustments:       { label: 'Tournament advances adjusted', note: 'A minus is match fees covered by advances paid earlier' },
  irrecoverable_match_fees:    { label: 'Match fees written off', note: 'Fees the club could not recover' },
  rewards_recognition:         { label: 'Rewards and recognition' },
  health_fitness:              { label: 'Health and fitness' },
  team_kit:                    { label: 'Team kit' },
  bank_charges:                { label: 'Bank charges' },
}

export interface ReportRow { key: string; label: string; note?: string; values: number[] }

export interface FinanceReport {
  years: string[]            // column headings, oldest first
  openingBalance: number[]   // held at the start of each year
  moneyIn: ReportRow[]
  moneyOut: ReportRow[]
  totalIn: number[]
  totalOut: number[]
  closingBalance: number[]   // the last one equals totalHeld
  totalHeld: number          // Total Balance, dues excluded
  playersMoney: number
  clubFund: number
  advancesOut: number        // players' money currently parked with organisers
  duesToCollect: number
  bank: BalanceSheet['bank']
  bankDifference: number | null
}

export function buildFinanceReport(sheet: BalanceSheet): FinanceReport {
  const last = sheet.columns.length - 1
  // Calendar years only, latest three. Anything earlier is in the opening balance.
  const shown = sheet.columns
    .map((c, i) => ({ c, i }))
    .filter(({ c }) => /^\d{4}$/.test(c.key))
    .slice(-MAX_YEARS)

  // Unpaid dues are not money held, so today's dues come out of the last column.
  const value = (r: BalanceSheetRow, i: number) =>
    r.key === 'pending_dues' && i === last ? r.values[i] - sheet.walletDues : r.values[i]
  const total = (rows: BalanceSheetRow[], i: number) => rows.reduce((a, r) => a + value(r, i), 0)

  const toRows = (rows: BalanceSheetRow[]): ReportRow[] => rows
    .map(r => ({
      key: r.key,
      label: WORDING[r.key]?.label ?? r.label,
      note: WORDING[r.key]?.note,
      values: shown.map(({ i }) => value(r, i)),
    }))
    .filter(r => r.values.some(v => Math.round(v) !== 0))

  const totalIn = shown.map(({ i }) => total(sheet.income, i))
  const totalOut = shown.map(({ i }) => total(sheet.expenses, i))

  let running = 0
  for (let i = 0; i < shown[0].i; i++) running += total(sheet.income, i) - total(sheet.expenses, i)
  const openingBalance: number[] = []
  const closingBalance: number[] = []
  shown.forEach((_, n) => {
    openingBalance.push(running)
    running += totalIn[n] - totalOut[n]
    closingBalance.push(running)
  })

  return {
    years: shown.map(({ c, i }) => (i === last ? `${c.key} to date` : c.key)),
    openingBalance,
    moneyIn: toRows(sheet.income),
    moneyOut: toRows(sheet.expenses),
    totalIn,
    totalOut,
    closingBalance,
    totalHeld: sheet.totalBalanceExcludingDues,
    playersMoney: sheet.playersCashWallet,
    clubFund: sheet.clubFund,
    advancesOut: sheet.playersCashWallet - sheet.walletAfterAdvances,
    duesToCollect: sheet.walletDues,
    bank: sheet.bank,
    bankDifference: sheet.bankDifference,
  }
}
