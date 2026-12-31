'use client'
// Export / share the finance summary (admin page only). The PDF is
// built in the browser from the balance sheet already on the page, so it adds
// no read API. See features/finance-balance-sheet.md §8.2.

import { useEffect, useState } from 'react'
import type { BalanceSheet } from '@/lib/financeCore'
import type { FinanceCharts } from '@/lib/financeCharts'
import { buildFinanceReport } from '@/lib/financeReport'

const btn = 'font-rajdhani text-xs font-bold tracking-wide uppercase border border-amber-600 dark:border-gold-dim text-amber-700 dark:text-gold hover:bg-amber-50 dark:hover:bg-gold/10 disabled:opacity-40 px-4 py-2 rounded transition-colors'

async function base64(url: string): Promise<string> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`${url}: ${res.status}`)
  const blob = await res.blob()
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',')[1])
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

async function makeFile(sheet: BalanceSheet, charts: FinanceCharts | null, asOf: string): Promise<File> {
  const [{ drawFinancePdf }, regular, bold, logo] = await Promise.all([
    import('@/lib/financePdf'),
    base64('/fonts/rajdhani-500.ttf'),
    base64('/fonts/rajdhani-700.ttf'),
    base64('/images/logo-128.png'),
  ])
  const doc = drawFinancePdf(buildFinanceReport(sheet), charts, asOf, { regular, bold, logo })
  return new File([doc.output('blob')], `spartans-finance-${asOf}.pdf`, { type: 'application/pdf' })
}

function download(file: File) {
  const url = URL.createObjectURL(file)
  const a = document.createElement('a')
  a.href = url
  a.download = file.name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

export function FinancePdfButtons({ sheet, charts, asOf }: { sheet: BalanceSheet; charts: FinanceCharts | null; asOf: string }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const [canShare, setCanShare] = useState(false)

  useEffect(() => {
    try {
      setCanShare(!!navigator.canShare?.({ files: [new File([''], 'x.pdf', { type: 'application/pdf' })] }))
    } catch { /* no file sharing on this browser */ }
  }, [])

  async function run(share: boolean) {
    setBusy(true)
    setError(false)
    try {
      const file = await makeFile(sheet, charts, asOf)
      if (!share) return download(file)
      try {
        await navigator.share({ files: [file], title: 'Spartans CC finance summary' })
      } catch (err: any) {
        // Closing the share sheet is not a failure; anything else falls back to a download.
        if (err?.name !== 'AbortError') download(file)
      }
    } catch (err) {
      console.error('[finance] PDF export failed:', err)
      setError(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2 mb-6">
      <button type="button" className={btn} disabled={busy} onClick={() => run(false)}>
        {busy ? 'Preparing…' : 'Export PDF'}
      </button>
      {canShare && (
        <button type="button" className={btn} disabled={busy} onClick={() => run(true)}>Share PDF</button>
      )}
      {!charts && (
        <span className="font-rajdhani text-sm text-[#78716C] dark:text-zinc-500">
          The charts could not be loaded, so the PDF will have the summary page only.
        </span>
      )}
      {error && (
        <span role="alert" className="font-rajdhani text-sm text-red-700 dark:text-red-400">
          The PDF could not be created. Please try again.
        </span>
      )}
    </div>
  )
}
