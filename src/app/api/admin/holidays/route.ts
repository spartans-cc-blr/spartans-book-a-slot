// Admin only. GET: the holiday calendar plus upcoming game dates, for the
// Holidays page and the booking forms' notice. POST: add a holiday.
// See features/holidays.md.
import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { createServiceClient } from '@/lib/supabase'
import { RATE_LIMITS, rateLimit } from '@/lib/rateLimit'
import { holidayCreateSchema } from '@/lib/schemas'
import { istDateString } from '@/lib/birthdays'
import { shiftDate } from '@/lib/holidayWeekends'

export const dynamic = 'force-dynamic'

export async function GET() {
  const user = (await getServerSession(authOptions))?.user as any
  if (!user?.isAdmin) return NextResponse.json({ error: 'Unauthorised' }, { status: 403 })

  const supabase = createServiceClient()
  const [holidays, games] = await Promise.all([
    supabase.from('holidays')
      .select('id, holiday_date, name, affects_weekend, wish_title, wish_message, send_push, show_modal, push_claimed_at, push_sent_count')
      .order('holiday_date').order('name'),
    // A week back, so a long weekend under way still counts its earlier games.
    supabase.from('bookings').select('game_date, status, reserved_until')
      .in('status', ['confirmed', 'soft_block']).gte('game_date', shiftDate(istDateString(), -7)),
  ])
  const error = holidays.error ?? games.error
  if (error) {
    console.error('[holidays] list failed:', error.message)
    return NextResponse.json({ error: 'Could not load holidays' }, { status: 500 })
  }
  return NextResponse.json({ holidays: holidays.data, games: games.data, today: istDateString() })
}

export async function POST(req: NextRequest) {
  const user = (await getServerSession(authOptions))?.user as any
  if (!user?.isAdmin) return NextResponse.json({ error: 'Unauthorised' }, { status: 403 })
  const limited = await rateLimit(req, RATE_LIMITS.adminWrite, user.playerId ?? user.email)
  if (limited) return limited

  const parsed = holidayCreateSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid request' }, { status: 400 })

  const { data, error } = await createServiceClient()
    .from('holidays').insert({ ...parsed.data, created_by: user.email ?? null }).select('id').single()
  if (error) {
    if (error.code === '23505') return NextResponse.json({ error: 'That holiday is already on this date' }, { status: 409 })
    console.error('[holidays] create failed:', error.message)
    return NextResponse.json({ error: 'Could not save the holiday' }, { status: 500 })
  }
  return NextResponse.json({ id: data.id }, { status: 201 })
}
