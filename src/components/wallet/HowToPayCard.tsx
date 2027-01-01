'use client'
// Always shown on /wallet: amber with the dues amount when the balance is
// negative, neutral otherwise. The weekly dues push and the match card's
// top-up line both open this page. See features/dues-reminders.md.
import { useState } from 'react'
import { rupees } from '@/lib/duesRemindersCore'

export function HowToPayCard({ balance, upiId }: { balance: number; upiId: string }) {
  const owes = balance < 0
  const [copied, setCopied] = useState(false)
  async function copy() {
    try {
      await navigator.clipboard.writeText(upiId)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch { /* the ID is selectable text */ }
  }
  return (
    <section className={`mb-6 rounded-xl border p-4 ${owes
      ? 'border-amber-300 bg-amber-50 dark:border-amber-800/60 dark:bg-amber-950/30'
      : 'border-[#E7E0D3] bg-white dark:border-zinc-800 dark:bg-zinc-900'}`}>
      <h2 className="font-cinzel text-sm font-bold text-amber-800 dark:text-amber-300">{owes ? `Dues: ${rupees(balance)}` : 'Top up your wallet'}</h2>
      <p className="font-rajdhani text-sm text-[#44403C] dark:text-zinc-300 mt-1">
        Pay to this UPI ID and send the coordinator a screenshot. Your balance updates once the payment is recorded.
      </p>
      <div className="flex flex-wrap items-center gap-3 mt-3">
        <span className="font-rajdhani text-base font-bold text-[#1C1917] dark:text-parchment select-all break-all">{upiId}</span>
        <button type="button" onClick={copy}
          className="press font-rajdhani text-xs font-bold px-3 py-2.5 rounded border border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300">
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
    </section>
  )
}
