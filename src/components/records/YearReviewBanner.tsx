// Link into the year in review: the Home banner (January only, decided by the
// page) and the permanent button on /records. See features/year-in-review.md.

import Link from 'next/link'

export function YearReviewBanner({ className = '' }: { className?: string }) {
  return (
    <Link
      href="/records/2026"
      className={`press-soft flex items-center gap-4 rounded-xl p-4 bg-[#8f1212] text-white transition-colors hover:bg-[#a31515] ${className}`}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/images/logo-128.png" alt="" className="w-12 h-12 flex-shrink-0" />
      <span className="min-w-0 flex-1">
        <span className="block font-cinzel text-base font-bold leading-tight">Our 2026 in records</span>
        <span className="block font-rajdhani text-sm text-[#FDE9E0]">17 club records and 2 trophies. Swipe through the year.</span>
      </span>
      <span className="font-rajdhani text-sm font-bold text-[#FBBF24] flex-shrink-0">Open →</span>
    </Link>
  )
}
