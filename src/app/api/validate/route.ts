import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { createServiceClient } from '@/lib/supabase'
import { validateBooking } from '@/lib/validation'
import { getWeekendHolidaysFor } from '@/lib/holidayCalendar'
import type { CreateBookingRequest } from '@/types'

/**
 * POST /api/validate
 * Dry-run all 5 rules without saving anything.
 * Called by the booking form on every field change for live feedback.
 */
export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions)
const user = session?.user as any
if (!user?.isAdmin) return NextResponse.json({ error: 'Unauthorised' }, { status: 403 })

  const body = await req.json()
  const { game_date, slot_time, format, tournament_id, exclude_id } = body

  if (!game_date || !slot_time || !format || !tournament_id) {
    return NextResponse.json({ valid: false, errors: [], incomplete: true })
  }

  const supabase = createServiceClient()

  const [{ data: existingRaw }, { data: tournament }] = await Promise.all([
    exclude_id
      ? supabase
          .from('bookings')
          .select('*, tournament:tournaments!bookings_tournament_id_fkey(id, name, captain_id)')
          .neq('status', 'cancelled')
          .neq('id', exclude_id)
      : supabase
          .from('bookings')
          .select('*, tournament:tournaments!bookings_tournament_id_fkey(id, name, captain_id)')
          .neq('status', 'cancelled'),
    supabase
      .from('tournaments')
      .select('id, name, captain_id, is_one_day, captains!tournaments_captain_id_fkey(id, name, player_id)')
      .eq('id', tournament_id)
      .single(),
  ])

  if (!tournament) {
    return NextResponse.json({ valid: false, errors: [], incomplete: true })
  }

  const thisTournamentCaptainId = tournament.captain_id ?? null
  const thisTournamentCaptainPlayerId = (tournament.captains as any)?.player_id ?? null
  const captainName = (tournament.captains as any)?.name ?? 'This captain'
  const tournamentName = tournament.name

  // Normalise array-wrapped FK joins from Supabase
  const existing = (existingRaw ?? []).map((b: any) => ({
    ...b,
    tournament: Array.isArray(b.tournament) ? b.tournament[0] ?? null : b.tournament,
  }))

  // R8 input — this exact game_date's future-availability rows for the
  // tournament's own leading captain only (see validateBooking in
  // src/lib/validation.ts).
  const { data: captainFutureAvailability } = thisTournamentCaptainPlayerId && game_date
    ? await supabase
        .from('player_future_availability')
        .select('game_date, slot_time, response')
        .eq('player_id', thisTournamentCaptainPlayerId)
        .eq('game_date', game_date)
    : { data: [] as { game_date: string; slot_time: string; response: string }[] }

  const result = validateBooking(
    body as CreateBookingRequest,
    existing,
    captainName,
    tournamentName,
    thisTournamentCaptainId,
    new Set(),
    captainFutureAvailability ?? [],
    !!(tournament as any)?.is_one_day,
    await getWeekendHolidaysFor(supabase, game_date)
  )

  // Editing a game that is already confirmed on this date adds nothing to the
  // holiday weekend, so R9 informs rather than asking for an override.
  if (exclude_id && result.errors.some(e => e.rule === 'R9')) {
    const { data: current } = await supabase
      .from('bookings').select('status, game_date').eq('id', exclude_id).maybeSingle()
    if (current?.status === 'confirmed' && current.game_date === game_date) {
      result.warnings.push(...result.errors.filter(e => e.rule === 'R9'))
      result.errors = result.errors.filter(e => e.rule !== 'R9')
      result.valid = result.errors.length === 0
    }
  }

  return NextResponse.json(result)
}
