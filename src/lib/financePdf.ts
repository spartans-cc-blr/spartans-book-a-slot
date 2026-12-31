// Draws the one-page finance summary PDF. jsPDF is heavy, so this module is
// only ever imported dynamically, when an admin taps Export. The built-in PDF
// fonts have no rupee sign, hence the embedded Rajdhani. See
// features/finance-balance-sheet.md §8.2.

import { jsPDF } from 'jspdf'
import { formatRupees } from '@/lib/financeCore'
import type { FinanceReport, ReportRow } from '@/lib/financeReport'

export interface FinancePdfAssets { regular: string; bold: string; logo: string }   // base64

type Rgb = [number, number, number]
const INK: Rgb = [28, 25, 23]
const MUTED: Rgb = [100, 92, 86]
const GOLD: Rgb = [161, 98, 7]
const GREEN: Rgb = [4, 120, 87]
const RED: Rgb = [185, 28, 28]
const RULE: Rgb = [226, 218, 206]
const PANEL: Rgb = [250, 246, 238]

export function longDate(ymd: string): string {
  return new Date(`${ymd}T00:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
  })
}

export function drawFinancePdf(report: FinanceReport, asOf: string, assets: FinancePdfAssets): jsPDF {
  const doc = new jsPDF({ unit: 'mm', format: 'a4', compress: true })
  doc.addFileToVFS('r.ttf', assets.regular); doc.addFont('r.ttf', 'Rajdhani', 'normal')
  doc.addFileToVFS('b.ttf', assets.bold); doc.addFont('b.ttf', 'Rajdhani', 'bold')
  doc.setProperties({ title: `Spartans CC finance summary, ${longDate(asOf)}`, author: 'Spartans Cricket Club' })

  const L = 18, R = 192, COL = 30
  let y = 18

  const text = (s: string, x: number, size: number, o: { bold?: boolean; color?: Rgb; right?: boolean; at?: number } = {}) => {
    doc.setFont('Rajdhani', o.bold ? 'bold' : 'normal').setFontSize(size).setTextColor(...(o.color ?? INK))
    doc.text(s, x, o.at ?? y, { align: o.right ? 'right' : 'left' })
  }
  const rule = (color: Rgb, width: number) => {
    doc.setDrawColor(...color).setLineWidth(width).line(L, y, R, y)
  }

  // Header
  doc.addImage(assets.logo, 'PNG', L, y - 5, 16, 16)
  text('Spartans Cricket Club', L + 20, 11, { color: MUTED })
  text('Finance summary', L + 20, 20, { bold: true, at: y + 8 })
  text(`As of ${longDate(asOf)}`, R, 11, { color: MUTED, right: true, at: y + 8 })
  y += 18

  // What the club holds, and whose money it is
  const boxW = (R - L - 8) / 3
  const boxes: [string, number, string][] = [
    ['Total money held', report.totalHeld, "Players' money plus club fund"],
    ["Players' money", report.playersMoney, 'Unused wallet balances, owed to players'],
    ['Club fund', report.clubFund, "What is left for the club's own use"],
  ]
  boxes.forEach(([label, amount, note], i) => {
    const x = L + i * (boxW + 4)
    doc.setFillColor(...PANEL).setDrawColor(...(i === 0 ? GOLD : RULE)).setLineWidth(i === 0 ? 0.5 : 0.2)
    doc.roundedRect(x, y, boxW, 25, 1.5, 1.5, 'FD')
    text(label, x + 4, 11, { bold: true, at: y + 6.5 })
    text(formatRupees(amount), x + 4, 20, { bold: true, color: amount < 0 ? RED : INK, at: y + 15 })
    text(note, x + 4, 8.5, { color: MUTED, at: y + 21 })
  })
  y += 33

  const facts: string[] = []
  if (report.bank) {
    const diff = report.bankDifference ?? 0
    const bank = `Bank balance on ${longDate(report.bank.as_of)}: ${formatRupees(report.bank.amount)}`
    facts.push(Math.abs(diff) < 1
      ? `${bank}, matching the total above.`
      : `${bank}, ${formatRupees(Math.abs(diff))} ${diff > 0 ? 'more' : 'less'} than the total above.`)
  }
  facts.push(`Still to be collected from players: ${formatRupees(report.duesToCollect)}. Not counted in any figure here.`)
  if (Math.abs(report.advancesOut) >= 1) {
    facts.push(`Of the players' money, ${formatRupees(report.advancesOut)} is set aside or already paid ahead for match fees.`)
  }
  for (const f of facts) { text(f, L, 11); y += 5.5 }
  y += 5

  // Year by year
  const cells = (values: number[], size: number, bold: boolean) => values.forEach((v, i) =>
    text(formatRupees(v), R - (values.length - 1 - i) * COL, size, { bold, right: true, color: v < 0 ? RED : INK }))

  text('Year by year', L, 14, { bold: true })
  report.years.forEach((h, i) => text(h, R - (report.years.length - 1 - i) * COL, 11, { bold: true, right: true }))
  y += 2.5; rule(INK, 0.4); y += 6

  const balanceRow = (label: string, values: number[]) => {
    text(label, L, 12, { bold: true }); cells(values, 12, true)
  }
  const section = (title: string, color: Rgb, rows: ReportRow[], totalLabel: string, totals: number[]) => {
    text(title, L, 12, { bold: true, color }); y += 2; rule(color, 0.4); y += 5.5
    for (const r of rows) {
      text(r.label, L, 11); cells(r.values, 11, false)
      if (r.note) { y += 3.9; text(r.note, L, 8.5, { color: MUTED }) }
      y += 2; rule(RULE, 0.2); y += 5
    }
    balanceRow(totalLabel, totals)
    y += 10
  }

  balanceRow('Money held at start of year', report.openingBalance); y += 10
  section('Money in', GREEN, report.moneyIn, 'Total money in', report.totalIn)
  section('Money out', RED, report.moneyOut, 'Total money out', report.totalOut)
  y -= 3; rule(GOLD, 0.6); y += 6
  balanceRow(`Money held at end of year`, report.closingBalance)
  y += 2.5; rule(GOLD, 0.6)

  // Pinned to the foot of the page
  text('Figures up to 2026 come from the club spreadsheet and later years from Spartans Hub. Amounts are rounded to the nearest rupee.',
    L, 8.5, { color: MUTED, at: 283 })
  text('Lines with no amount in the years shown are left out.', L, 8.5, { color: MUTED, at: 287 })
  return doc
}
