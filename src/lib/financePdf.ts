// Draws the finance summary PDF: the summary, then a page of charts. jsPDF is heavy, so this module is
// only ever imported dynamically, when an admin taps Export. The built-in PDF
// fonts have no rupee sign, hence the embedded Rajdhani. See
// features/finance-balance-sheet.md §8.2.

import { jsPDF } from 'jspdf'
import { formatRupees } from '@/lib/financeCore'
import type { FinanceCharts } from '@/lib/financeCharts'
import type { FinanceReport, ReportRow } from '@/lib/financeReport'

export interface FinancePdfAssets { regular: string; bold: string; logo: string }   // base64

type Rgb = [number, number, number]
const INK: Rgb = [28, 25, 23]
const MUTED: Rgb = [100, 92, 86]
const GOLD: Rgb = [161, 98, 7]
const GREEN: Rgb = [4, 120, 87]
const RED: Rgb = [185, 28, 28]
const AMBER: Rgb = [210, 142, 5]
const RULE: Rgb = [226, 218, 206]
const GREY: Rgb = [150, 143, 136]
const PANEL: Rgb = [250, 246, 238]

export function longDate(ymd: string): string {
  return new Date(`${ymd}T00:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
  })
}

export function drawFinancePdf(report: FinanceReport, charts: FinanceCharts | null, asOf: string, assets: FinancePdfAssets): jsPDF {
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
  if (!charts) return doc

  // ---- Page 2: charts ----
  doc.addPage()
  y = 20
  text('Charts', L, 20, { bold: true })
  text(`Spartans Cricket Club, as of ${longDate(asOf)}`, R, 11, { color: MUTED, right: true })
  y += 14

  const heading = (title: string, note: string) => {
    text(title, L, 14, { bold: true }); y += 5
    text(note, L, 9.5, { color: MUTED }); y += 7
  }
  // Horizontal bars from zero: name (and optional second line) on the left, value at the tip.
  const bars = (rows: { label: string; sub?: string; value: number; shown: string }[]) => {
    const x0 = L + 62, width = R - x0 - 24
    const max = Math.max(...rows.map(r => r.value), 1)
    for (const r of rows) {
      text(r.label, L, 11, { at: r.sub ? y + 2.6 : y + 4.4 })
      if (r.sub) text(r.sub, L, 8.5, { color: MUTED, at: y + 6.4 })
      const w = (r.value / max) * width
      if (w > 0) doc.setFillColor(...GOLD).rect(x0, y, w, 6, 'F')
      text(r.shown, x0 + w + 2, 11, { bold: true, at: y + 4.4 })
      y += 10
    }
    doc.setDrawColor(...MUTED).setLineWidth(0.2).line(x0, y - rows.length * 10 - 2, x0, y - 2)
  }

  // Match fees by month: this year in gold over last year in grey
  const series = charts.monthlyFees
  const latest = series[series.length - 1]
  const earlier = series.length > 1 ? series[0] : null
  heading('Match fees by month', earlier
    ? `${latest.year} so far, compared with ${earlier.year}`
    : `${latest.year}, by the month each match was played`)
  {
    const top = y + 6, h = 58, x0 = L + 18, w = R - x0 - 6
    const peak = Math.max(...series.flatMap(s => s.values), 1)
    const step = [5000, 10000, 25000, 50000, 100000, 250000].find(s => peak / s <= 5) ?? 500000
    const max = Math.ceil(peak / step) * step
    const px = (m: number) => x0 + 4 + (m * (w - 8)) / 11
    const py = (v: number) => top + h - (Math.max(v, 0) / max) * h
    for (let v = 0; v <= max; v += step) {
      doc.setDrawColor(...(v === 0 ? MUTED : RULE)).setLineWidth(0.2).line(x0, py(v), x0 + w, py(v))
      text(formatRupees(v), x0 - 2, 9, { color: MUTED, right: true, at: py(v) + 1.1 })
    }
    'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ').forEach((m, i) => {
      doc.setFont('Rajdhani', 'normal').setFontSize(9).setTextColor(...MUTED)
      doc.text(m, px(i), top + h + 4.5, { align: 'center' })
    })
    if (earlier) {
      // Legend, right-aligned on the heading line
      const ly = y - 12
      const key = (label: string, color: Rgb, x: number) => {
        doc.setDrawColor(...color).setLineWidth(0.7).line(x - 18, ly - 1.1, x - 12, ly - 1.1)
        text(label, x - 10, 10, { at: ly })
      }
      key(String(earlier.year), GREY, R - 20); key(String(latest.year), GOLD, R)
    }
    for (const s of series) {
      const color = s === latest ? GOLD : GREY
      doc.setDrawColor(...color).setLineWidth(0.7)
      s.values.forEach((v, i) => { if (i > 0) doc.line(px(i - 1), py(s.values[i - 1]), px(i), py(v)) })
      if (s !== latest) continue
      doc.setFillColor(...GOLD).setDrawColor(255, 255, 255).setLineWidth(0.4)
      s.values.forEach((v, i) => doc.circle(px(i), py(v), 1.4, 'FD'))
      // Label only the highest and the latest month
      const hi = s.values.indexOf(Math.max(...s.values))
      for (const i of Array.from(new Set([hi, s.values.length - 1]))) {
        doc.setFont('Rajdhani', 'bold').setFontSize(10).setTextColor(...INK)
        // Below the point when the line falls into it, so the label stays clear of the line
        const falling = i > 0 && s.values[i - 1] > s.values[i]
        doc.text(formatRupees(s.values[i]), px(i), py(s.values[i]) + (falling ? 5.2 : -3), { align: i === 11 ? 'right' : i === 0 ? 'left' : 'center' })
      }
    }
    y = top + h + 18
  }

  if (charts.grounds.rows.length > 0) {
    heading(`Grounds we spent the most on in ${charts.grounds.year}`, 'Match fees, with the number of games played there')
    bars(charts.grounds.rows.map(g => ({
      label: g.name.length > 32 ? `${g.name.slice(0, 31)}…` : g.name,
      sub: `${g.games} ${g.games === 1 ? 'game' : 'games'}`, value: g.amount, shown: formatRupees(g.amount),
    })))
    y += 8
  }

  if (charts.wallets) {
    const w = charts.wallets
    const all = w.owing + w.belowOneMatch + w.oneMatchOrMore
    const short = w.owing + w.belowOneMatch
    const fee = formatRupees(w.averageFee)
    heading(
      short === 0
        ? `All ${all} active players can cover their next match`
        : `${short} of ${all} active players need to top up before their next match`,
      `Each figure is one player. A match costs a player about ${fee}.`)

    // One figure per player, grouped by what they should do. Rows are named
    // and counted, so nothing depends on the colour.
    const groups: { count: number; action: string; range: string; color: Rgb }[] = [
      { count: w.owing, action: 'Clear dues and top up now', range: 'Balance below ₹0', color: RED },
      { count: w.belowOneMatch, action: 'Top up before the next match', color: AMBER,
        range: `₹0 to under ${fee}${w.atZero > 0 ? ` (${w.atZero} at ₹0)` : ''}` },
      { count: w.oneMatchOrMore, action: 'Ready to play', range: `${fee} or more`, color: GREEN },
    ]
    const x0 = L + 68
    const pitch = Math.min(4.6, (R - x0) / Math.max(...groups.map(g => g.count), 1))
    for (const g of groups) {
      text(String(g.count), L + 9, 18, { bold: true, right: true, at: y + 5.4 })
      text(g.action, L + 13, 11, { bold: true, at: y + 2.6 })
      text(g.range, L + 13, 9, { color: MUTED, at: y + 6.6 })
      doc.setFillColor(...g.color)
      const r = pitch * 0.21
      for (let i = 0; i < g.count; i++) {
        const cx = x0 + pitch * (i + 0.5)
        doc.circle(cx, y + r, r, 'F')
        doc.roundedRect(cx - pitch * 0.36, y + r * 2 + 0.4, pitch * 0.72, 4, pitch * 0.3, pitch * 0.3, 'F')
      }
      y += 11
    }

    const why = [`About a month of match fees: a typical active player spends around ${formatRupees(Math.round(w.monthlySpend / 100) * 100)} a month.`]
    if (w.owing > 0) why.push('Players with dues should add what they owe.')
    y += 1
    doc.setFillColor(...PANEL).setDrawColor(...GOLD).setLineWidth(0.4)
      .roundedRect(L, y, R - L, 10 + why.length * 4.5, 1.5, 1.5, 'FD')
    text(`Recommended top-up: ${formatRupees(w.recommendedTopUp)}`, L + 4, 13, { bold: true, at: y + 6 })
    why.forEach((line, i) => text(line, L + 4, 9.5, { color: MUTED, at: y + 11.2 + i * 4.5 }))
  }

  if (series.some(s => s.year === 2026) || charts.grounds.year === 2026) {
    text('2026 match fees here are what players were charged. Shares are rounded up, so they add up to slightly more than the fees paid on page 1.',
      L, 8.5, { color: MUTED, at: 287 })
  }
  return doc
}
