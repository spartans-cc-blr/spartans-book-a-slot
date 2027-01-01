// /records/2026 — full-screen, swipeable year in review: one flash card per
// club record set in 2026, then knockouts, runners-up and trophies. Same access
// as /records. No SiteNav: the deck fills the screen and carries its own exit.
// See .claude/rules/features/year-in-review.md.

import { redirect } from 'next/navigation'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { YearReviewDeck } from '@/components/records/YearReviewDeck'
import { REVIEW_2026 } from '@/lib/yearReview'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: '2026 in Records — Spartans CC' }

export default async function YearReviewPage() {
  const session = await getServerSession(authOptions)
  const user = session?.user as any
  if (!session) redirect(`/login?callbackUrl=${encodeURIComponent('/records/2026')}`)
  if (user?.playerStatus === 'expelled') redirect('/')

  return <YearReviewDeck review={REVIEW_2026} />
}
