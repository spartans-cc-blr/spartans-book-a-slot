import { getServerSession } from 'next-auth'
import { redirect } from 'next/navigation'
import { authOptions } from '@/lib/auth'
import { SiteNav } from '@/components/ui/SiteNav'
import { WalletStatementClient } from '@/components/wallet/WalletStatementClient'
import { PendingFeesCard } from '@/components/wallet/PendingFeesCard'
import { HowToPayCard } from '@/components/wallet/HowToPayCard'
import { clubUpiId } from '@/lib/duesReminders'
import { getPendingFeesForPlayer } from '@/lib/pendingPlayerFees'
import { createServiceClient } from '@/lib/supabase'

// /wallet — a player's own bank-statement-style view of every wallet
// change: payments they made (credits) and match fees debited, newest
// first, with a running balance and a "Brought Forward" line once history
// is exhausted. See features/wallet-ledger.md.
export default async function WalletPage() {
  const session = await getServerSession(authOptions)
  const player = session?.user as any

  if (!session) redirect('/login')
  if (!player?.playerId) redirect('/')

  // Own pending match fees only — playerId always comes from the session.
  const [pendingFees, { data: balanceRow }] = await Promise.all([
    getPendingFeesForPlayer(player.playerId),
    createServiceClient().from('players').select('wallet_balance').eq('id', player.playerId).single(),
  ])
  const balance = Number(balanceRow?.wallet_balance ?? 0)
  const upiId = clubUpiId()

  return (
    <div className="min-h-screen bg-parchment dark:bg-ink grain">
      <SiteNav activePage="wallet" back={{ fallbackHref: '/', label: 'Home' }} />
      <main className="px-5 md:px-8 lg:px-10 py-8 max-w-2xl">
        <h1 className="font-cinzel text-xl font-bold text-amber-700 dark:text-gold mb-1">My Wallet</h1>
        <p className="font-rajdhani text-[#78716C] dark:text-zinc-500 text-sm mb-6">
          Every payment and match fee, newest first.
        </p>
        {balance < 0 && upiId && <HowToPayCard balance={balance} upiId={upiId} />}
        <PendingFeesCard fees={pendingFees} balance={balance} />
        <WalletStatementClient />
      </main>
    </div>
  )
}
