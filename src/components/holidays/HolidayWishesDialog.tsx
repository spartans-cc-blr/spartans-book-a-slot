'use client'

import { Dialog } from '@/components/ui/Dialog'

export interface HolidayWish { id: string; wish_title: string; wish_message: string }

// Shared by the club-wide pop-up and the admin's preview, so what the admin
// previews is exactly what players get.
export function HolidayWishesDialog({ open, wishes, onClose }: {
  open: boolean; wishes: HolidayWish[]; onClose: () => void
}) {
  if (wishes.length === 0) return null
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={wishes.length === 1 ? wishes[0].wish_title : 'Wishes from Spartans CC'}
      actions={
        <button onClick={onClose}
          className="font-rajdhani text-xs font-bold uppercase tracking-wide bg-gold text-ink px-4 py-2 rounded hover:bg-gold-light transition-colors">
          Thank you
        </button>
      }
    >
      <div className="flex flex-col items-center gap-4 text-center">
        <img src="/images/logo-64.png" alt="" className="w-14 h-14 object-contain" />
        {wishes.map(w => (
          <div key={w.id}>
            {wishes.length > 1 && (
              <p className="font-cinzel text-sm font-semibold text-amber-700 dark:text-gold mb-1">{w.wish_title}</p>
            )}
            <p className="font-rajdhani text-base text-[#1C1917] dark:text-parchment leading-snug whitespace-pre-line">{w.wish_message}</p>
          </div>
        ))}
      </div>
    </Dialog>
  )
}
