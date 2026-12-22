// Admin only. GET: every player with a negative wallet balance, for the Dues
// list on /admin/wallet. POST: record that the admin opened the pre-filled
// WhatsApp message for a player. See features/dues-reminders.md.
import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { createServiceClient } from '@/lib/supabase'
import { RATE_LIMITS, rateLimit } from '@/lib/rateLimit'
import { duesWhatsappSchema } from '@/lib/schemas'
import { clubUpiId, getDuesList } from '@/lib/duesReminders'

export const dynamic = 'force-dynamic'

async function getAdmin() {
  const session = await getServerSession(authOptions)
  const user = session?.user as any
  return user?.isAdmin ? user : null
}

export async function GET() {
  if (!(await getAdmin())) return NextResponse.json({ error: 'Unauthorised' }, { status: 403 })
  try {
    return NextResponse.json({ dues: await getDuesList(), upi_set: !!clubUpiId() })
  } catch (err: any) {
    console.error('[dues-reminders] list failed:', err?.message ?? err)
    return NextResponse.json({ error: 'Could not load dues' }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  const user = await getAdmin()
  if (!user) return NextResponse.json({ error: 'Unauthorised' }, { status: 403 })
  const limited = await rateLimit(req, RATE_LIMITS.adminWrite, user.playerId ?? user.email)
  if (limited) return limited

  const parsed = duesWhatsappSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Invalid request' }, { status: 400 })

  const supabase = createServiceClient()
  const { data: player } = await supabase
    .from('players').select('wallet_balance').eq('id', parsed.data.player_id).maybeSingle()
  if (!player) return NextResponse.json({ error: 'Player not found' }, { status: 404 })

  const { data, error } = await supabase
    .from('dues_reminders')
    .insert({
      player_id: parsed.data.player_id, channel: 'whatsapp', status: 'opened',
      balance: player.wallet_balance ?? 0, sent_by: user.email ?? null,
    })
    .select('created_at')
    .single()
  if (error) {
    console.error('[dues-reminders] whatsapp log failed:', error.message)
    return NextResponse.json({ error: 'Could not record the reminder' }, { status: 500 })
  }
  return NextResponse.json({ at: data.created_at })
}
