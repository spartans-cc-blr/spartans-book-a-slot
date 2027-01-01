import { redirect } from 'next/navigation'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { createServiceClient } from '@/lib/supabase'
import { FixturesWeekendGroup } from '@/components/fixtures/FixturesWeekend'
import { BackButton } from '@/components/ui/BackButton'
import { isEligibleForKnockoutTournament } from '@/lib/knockoutEligibility'
import { isSingleGameDay } from '@/lib/singleGameDay'
import { splitOrganiserContact } from '@/lib/organiserContact'
import { isBlockedByDues } from '@/lib/duesOverride'

export const revalidate = 60

export default async function MatchCardPage({ params }: { params: { id: string } }) {
  const supabase = createServiceClient()
  const session  = await getServerSession(authOptions)
  const user     = session?.user as any
  const isPlayer  = !!user?.playerId
  const isCaptain = !!user?.isCaptain || !!user?.isAdmin
  const isGC      = !!user?.isGC
  const isAdmin   = !!user?.isAdmin

  // Fetch the single booking
  const { data: booking, error } = await supabase
    .from('bookings')
    .select(`
      id, game_date, slot_time, format, opponent_name, cricheroes_url, match_stage, match_time, availability_locked,
      tournament_id, stage_type, organiser_name, organiser_phone,
      tournament:tournaments(name, ball_type, cricheroes_points_table_url, organiser_name, organiser_contact, ground:grounds(name, maps_url, hospital_url)),
      ground:grounds(name, maps_url, hospital_url)
    `)
    .eq('id', params.id)
    .eq('status', 'confirmed')
    .single()

  if (error || !booking) redirect('/fixtures')

  // Check match hasn't expired
  function isExpired(gameDate: string, slotTime: string, format: string): boolean {
    const end = new Date(`${gameDate}T${slotTime}:00+05:30`)
    end.setTime(end.getTime() + (format === 'T30' ? 5.5 : 3.5) * 60 * 60 * 1000)
    return new Date() >= end
  }
  if (isExpired(booking.game_date, booking.slot_time, booking.format)) redirect('/fixtures')

  // Match status
  function getMatchStatus(gameDate: string, slotTime: string, format: string): 'upcoming' | 'in_progress' {
    const start = new Date(`${gameDate}T${slotTime}:00+05:30`)
    const end   = new Date(start.getTime() + (format === 'T30' ? 5.5 : 3.5) * 60 * 60 * 1000)
    const now   = new Date()
    return now >= start && now < end ? 'in_progress' : 'upcoming'
  }

  // Fetch announced squad players for display
  const { data: squadRows } = await supabase
    .from('squad')
    .select('is_captain, is_vc, is_wk, player:players(id, name, jersey_name, jersey_number, primary_skill, cricheroes_url)')
    .eq('booking_id', booking.id)
    .eq('status', 'announced')



  const squad = (squadRows ?? [])
    .filter(r => r.player)
    .map(r => ({
      ...r.player,
      is_match_captain: r.is_captain,
      is_vc:            r.is_vc,
      is_wk:            r.is_wk,
    })) as any[]  

  // Fetch player's existing response if logged in
  let initialResponse: string | null = null
  if (isPlayer && user?.playerId) {
    const { data: av } = await supabase
      .from('availability')
      .select('response')
      .eq('booking_id', booking.id)
      .eq('player_id', user.playerId)
      .single()
    initialResponse = av?.response ?? null
  }

  // Fetch player dues state
  let hasDues = false
  if (isPlayer && user?.playerId) {
    const { data: playerRow } = await supabase
      .from('players')
      .select('wallet_balance, dues_override, dues_override_at')
      .eq('id', user.playerId)
      .single()
    hasDues = isBlockedByDues(playerRow)
  }

  // Knockout-only availability eligibility — mirrors /fixtures' own check.
  // Captains/GC/admins bypass, same as the freeze guard elsewhere on this page.
  // See src/lib/knockoutEligibility.ts and features/knockout-day-protection.md §6.
  let knockoutIneligible = false
  const bypassesKnockoutRestriction = isCaptain || isGC || isAdmin
  if (
    isPlayer && user?.playerId && !bypassesKnockoutRestriction &&
    (booking as any).stage_type === 'knockout' && (booking as any).tournament_id
  ) {
    const eligible = await isEligibleForKnockoutTournament(supabase, (booking as any).tournament_id, user.playerId)
    knockoutIneligible = !eligible
  }

  // This page only loads one booking, so the day's other games are counted here.
  const singleGameDay = isPlayer ? await isSingleGameDay(supabase, booking.game_date) : false

  // Organiser contact: only this match's captain/VC (announced squad) or GC/admin;
  // not for suspended accounts. Raw organiser fields are stripped for everyone else.
  const notExpelled = user?.playerStatus !== 'expelled'
  const isMatchCaptainOrVc = isPlayer && notExpelled && (squadRows ?? []).some(
    (r: any) => r.player?.id === user.playerId && (r.is_captain || r.is_vc)
  )
  const { booking: safeBooking, organiserContact } = splitOrganiserContact(
    booking as any,
    notExpelled && (isMatchCaptainOrVc || isGC || isAdmin),
  )

  const entry = {
    id:              booking.id,
    game_date:       booking.game_date,
    slot_time:       booking.slot_time,
    initialResponse,
    matchStatus:     getMatchStatus(booking.game_date, booking.slot_time, booking.format) as 'upcoming' | 'in_progress',
    squad,
    cardData:        { ...safeBooking, organiserContact, squad, matchStatus: getMatchStatus(booking.game_date, booking.slot_time, booking.format) },
    hasDues,
    slotLocked:      (booking as any).availability_locked ?? false,
    squadAnnounced:  (squad ?? []).length > 0,
    knockoutIneligible,
    singleGameDay,
  }

  return (
    <main style={{
      minHeight: '100dvh',
      background: 'var(--fx-shell-bg)',
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      padding: '24px 16px 48px',
      fontFamily: "'DM Sans', 'Segoe UI', sans-serif",
    }}>
      {/* Header */}
      <div style={{ width: '100%', maxWidth: '480px', marginBottom: '16px' }}>
        <BackButton fallbackHref="/fixtures" fallbackLabel="All fixtures" className="!text-[var(--fx-text-muted)] hover:!text-[var(--fx-text)]" />
      </div>

      {/* Card + availability — reuses the exact same components */}
      <div style={{ width: '100%', maxWidth: '480px' }}>
        <FixturesWeekendGroup
          isPlayer={isPlayer}
          isCaptain={isCaptain}
          isGC={isGC}
          isAdmin={isAdmin}
          bookings={[entry]}
          initialWeekendResponses={
            initialResponse ? { [booking.id]: initialResponse } : {}
          }
        />
      </div>

    </main>
  )
}
