// /players/[id]/2026: one player's 2026 as shareable cards. Same access as
// their stats page (any signed-in, non-expelled member), and read-only: it
// shows nothing the stats page and scorecards don't already show.
// See .claude/rules/features/player-year-in-review.md.

import Link from 'next/link'
import { redirect } from 'next/navigation'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { createServiceClient } from '@/lib/supabase'
import { getPlayerYear } from '@/lib/playerYear'
import { PlayerYearDeck } from '@/components/players/PlayerYearDeck'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: '2026 in Cards — Spartans CC' }
export const revalidate = 0

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

export default async function PlayerYearPage({ params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions)
  const user = session?.user as any
  if (!session) redirect(`/login?callbackUrl=${encodeURIComponent(`/players/${params.id}/2026`)}`)
  if (user?.playerStatus === 'expelled') redirect('/')
  if (!UUID.test(params.id)) redirect('/players')

  const { data: player } = await createServiceClient().from('players').select('id, name, photo_url').eq('id', params.id).maybeSingle()
  if (!player) redirect('/players')

  const year = await getPlayerYear(player)
  if (!year) {
    return (
      <main className="fixed inset-0 z-[55] grid place-content-center justify-items-center gap-4 bg-[#8f1212] p-6 text-center font-rajdhani text-white">
        <h1 className="font-cinzel text-2xl font-bold">No 2026 matches for {player.name}</h1>
        <p className="text-lg">There are no scorecards from 2026 with this name on them.</p>
        <Link href="/records/2026" className="press-soft rounded-full bg-[#1b1512] px-5 py-3 font-bold">See the club&apos;s 2026</Link>
      </main>
    )
  }
  // A player's own sign-in picture stands in when the Hub has none saved.
  const isOwn = user?.playerId === player.id
  const photoUrl = player.photo_url ?? (isOwn ? user?.image : null) ?? null
  return <PlayerYearDeck year={year} playerId={player.id} photoUrl={photoUrl} isOwn={isOwn} />
}
