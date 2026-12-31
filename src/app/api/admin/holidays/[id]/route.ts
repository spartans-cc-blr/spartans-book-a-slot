// Admin only. PATCH edits a holiday, DELETE removes it. See features/holidays.md.
import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { z } from 'zod'
import { authOptions } from '@/lib/auth'
import { createServiceClient } from '@/lib/supabase'
import { RATE_LIMITS, rateLimit } from '@/lib/rateLimit'
import { holidayUpdateSchema } from '@/lib/schemas'

async function guard(req: NextRequest, id: string): Promise<NextResponse | null> {
  const user = (await getServerSession(authOptions))?.user as any
  if (!user?.isAdmin) return NextResponse.json({ error: 'Unauthorised' }, { status: 403 })
  if (!z.string().uuid().safeParse(id).success) return NextResponse.json({ error: 'Holiday not found' }, { status: 404 })
  return rateLimit(req, RATE_LIMITS.adminWrite, user.playerId ?? user.email)
}

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const denied = await guard(req, params.id)
  if (denied) return denied
  const parsed = holidayUpdateSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid request' }, { status: 400 })

  const supabase = createServiceClient()
  const { data: current } = await supabase.from('holidays').select('holiday_date').eq('id', params.id).maybeSingle()
  if (!current) return NextResponse.json({ error: 'Holiday not found' }, { status: 404 })

  // Moving the date makes it a new occasion, so its push may go out again.
  const moved = parsed.data.holiday_date && parsed.data.holiday_date !== current.holiday_date
  const { error } = await supabase.from('holidays').update({
    ...parsed.data,
    ...(moved ? { push_claimed_at: null, push_sent_count: null } : {}),
    updated_at: new Date().toISOString(),
  }).eq('id', params.id)
  if (error) {
    if (error.code === '23505') return NextResponse.json({ error: 'That holiday is already on this date' }, { status: 409 })
    console.error('[holidays] update failed:', error.message)
    return NextResponse.json({ error: 'Could not save the holiday' }, { status: 500 })
  }
  return NextResponse.json({ ok: true })
}

export async function DELETE(req: NextRequest, { params }: { params: { id: string } }) {
  const denied = await guard(req, params.id)
  if (denied) return denied
  const { error } = await createServiceClient().from('holidays').delete().eq('id', params.id)
  if (error) {
    console.error('[holidays] delete failed:', error.message)
    return NextResponse.json({ error: 'Could not delete the holiday' }, { status: 500 })
  }
  return NextResponse.json({ ok: true })
}
