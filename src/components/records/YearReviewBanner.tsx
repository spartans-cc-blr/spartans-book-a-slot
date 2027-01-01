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

// The same for one player's own cards (features/player-year-in-review.md):
// Home in January, and always on a stats page that has 2026 matches.
export function PlayerYearBanner({ playerId, name, className = '' }: { playerId: string; name?: string; className?: string }) {
  return (
    <Link
      href={`/players/${playerId}/2026`}
      className={`press-soft flex items-center gap-4 rounded-xl p-4 bg-[#1d4ed8] text-white transition-colors hover:bg-[#1e40af] ${className}`}
    >
      <span className="w-12 flex-shrink-0 text-center font-cinzel text-2xl font-black leading-none text-[#FDE047]" aria-hidden="true">26</span>
      <span className="min-w-0 flex-1">
        <span className="block font-cinzel text-base font-bold leading-tight">{name ? `${name}'s 2026` : 'Your 2026'}</span>
        <span className="block font-rajdhani text-sm text-[#DBEAFE]">{name ? 'The season in cards.' : 'Your season in cards, ready for Instagram and WhatsApp.'}</span>
      </span>
      <span className="font-rajdhani text-sm font-bold text-[#FDE047] flex-shrink-0">Open →</span>
    </Link>
  )
}
