import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { createServiceClient } from '@/lib/supabase'
import { duesOverrideColumns } from '@/lib/duesOverride'

// POST { player_id, override: true|false }
export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions)
  const player = session?.user as any
  if (!player?.playerId) {
    return NextResponse.json({ error: 'Unauthorised' }, { status: 401 })
  }

  const { isGC, isAdmin } = player
  if (!isGC && !isAdmin) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const body = await req.json()
  const { player_id, override } = body

  if (!player_id || typeof override !== 'boolean') {
    return NextResponse.json({ error: 'Invalid payload' }, { status: 400 })
  }

  const supabase = createServiceClient()

  const { error } = await supabase
    .from('players')
    .update(duesOverrideColumns(override))
    .eq('id', player_id)

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  return NextResponse.json({ ok: true, player_id, dues_override: override })
}