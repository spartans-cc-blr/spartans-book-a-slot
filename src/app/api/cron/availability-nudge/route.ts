import { NextRequest, NextResponse } from 'next/server'
import { NO_MUTES, isNudgeDayMuted } from '@/lib/notificationPrefs'
import { getMutedKeysForPlayers } from '@/lib/notificationPrefsServer'
import { createServiceClient } from '@/lib/supabase'
import { getLatestAbsenceReasons } from '@/lib/leftClub'
import { sendPushToPlayer, notifyGCs } from '@/lib/webpush'
import { fetchAllPages } from '@/lib/fetchAllPages'
import {
  fetchNextLockWeekendBookings,
  buildPlayerHistories,
  getPriorNudgesThisWeek,
  getWeeklyNudgeHistoryForPlayers,
  pickNudgeCandidate,
  pickRematchReadyCandidate,
  buildNudgeCopy,
  buildDeadlineCopy,
  buildLeaderCopy,
  buildRematchCopy,
  buildRematchReadyCopy,
  type NudgeBooking,
  type NudgeCandidate,
  type DeadlineNudgeCandidate,
  type LeaderboardLeaderCandidate,
  type RematchRecallCandidate,
  type RematchReadyCandidate,
  type WeeklyNudgeHistoryEntry,
} from '@/lib/availabilityNudge'
import { attachGroundTournamentInfo, getBookingLeaders } from '@/lib/nudgeLeaderboard'
import { getRematchRecalls } from '@/lib/nudgeRematch'

export const dynamic = 'force-dynamic'
export const revalidate = 0

// Runs daily Sun–Wed at 15:15 UTC = 20:45 IST.
// vercel.json entry: { "path": "/api/cron/availability-nudge", "schedule": "15 15 * * 0-3" }
//
// Reminds players who haven't yet responded to a confirmed booking in
// `nextLockWeekend` (the Sat/Sun the upcoming Thursday 08:00 IST lock will
// freeze). Personalised entirely from each player's own response history —
// never compares players to each other, never states counts. See
// .claude/rules/features/push-notifications.md and the availability-nudge
// spec for the full trigger table and copy rules.

export async function GET(req: NextRequest) {
  const authHeader = req.headers.get('authorization')
  if (authHeader?.trim() !== `Bearer ${process.env.CRON_SECRET?.trim()}`) {
    return NextResponse.json({ error: 'Unauthorised' }, { status: 401 })
  }

  try {
    const supabase = createServiceClient()
    const now = new Date()
    const dow = now.getDay()

    // Cadence is Sun(0)–Wed(3) only. A stray/manual trigger outside that
    // window is a no-op rather than an error.
    if (dow > 3) {
      return NextResponse.json({ sent: 0, skipped: 'outside Sun-Wed nudge window' })
    }

    let bookingList = await fetchNextLockWeekendBookings(supabase, now)
    if (!bookingList.length) {
      return NextResponse.json({ sent: 0, reason: 'no qualifying bookings for nextLockWeekend' })
    }
    // Enriches each booking with ground_id/ground_name/tournament_is_practice
    // — one query for the whole weekend, not one per player — so the
    // 'leaderboard_leader' theme (see nudgeLeaderboard.ts) has what it needs.
    bookingList = await attachGroundTournamentInfo(supabase, bookingList)
    const bookingIds = bookingList.map(b => b.id)
    const bookingSlotMap = new Map(bookingList.map(b => [b.id, b.slot_time]))

    const { data: candidatePlayers } = await supabase
      .from('players')
      .select('id, status')
      .in('status', ['active', 'inactive'])

    // Skip players a captain/GC/admin has recorded a reason for being away
    // (player_absences, see features/player-directory.md §8): anyone marked
    // "Left the club" regardless of status, and any inactive player with a
    // reason set (injured, family, abroad, unknown/no reply). Nightly
    // reminders to people who aren't coming were the bulk of the ignored
    // pushes that got the Hub flagged as spam by Chrome. An active player
    // with a stale reason still gets nudged — they're back.
    const absenceReasons = await getLatestAbsenceReasons(
      supabase, (candidatePlayers ?? []).map(p => p.id),
    )
    const players = (candidatePlayers ?? []).filter(p => {
      const reason = absenceReasons.get(p.id)
      if (!reason) return true
      if (reason === 'left_club') return false
      return p.status !== 'inactive'
    })

    if (!players.length) {
      return NextResponse.json({ sent: 0, reason: 'no eligible players' })
    }
    const playerIds = players.map(p => p.id)

    // Any existing response (Y/O/E/L) counts as a complete answer.
    // Paged (up to bookings × roster rows) and throws on error: a failed
    // read here would otherwise look like "nobody has answered" and nudge
    // the whole roster. See fetchAllPages.ts.
    const existingResponses = await fetchAllPages<{ player_id: string; booking_id: string; response: string }>(() => supabase
      .from('availability')
      .select('player_id, booking_id, response')
      .in('booking_id', bookingIds)
      .in('player_id', playerIds)
      .order('id', { ascending: true }),
      'availability-nudge.existingResponses')

    const answeredKey = new Set(existingResponses.map(r => `${r.player_id}|${r.booking_id}`))

    // Players who've already marked themselves available (Y/O/E — never L)
    // for a nextLockWeekend booking, keyed by player — feeds the
    // rematch_ready fallback below: a rematch-recall performer who's
    // already answered gets a "get ready to repeat it" hype ping instead
    // of (never in addition to) an availability ask.
    const bookingById = new Map(bookingList.map(b => [b.id, b]))
    const positiveBookingsByPlayer = new Map<string, NudgeBooking[]>()
    for (const r of existingResponses) {
      if (!['Y', 'O', 'E'].includes(r.response)) continue
      const booking = bookingById.get(r.booking_id)
      if (!booking) continue
      const list = positiveBookingsByPlayer.get(r.player_id) ?? []
      list.push(booking)
      positiveBookingsByPlayer.set(r.player_id, list)
    }

    const histories = await buildPlayerHistories(supabase, playerIds)

    // One batched round-trip for the whole roster's prior-nudge lookups,
    // instead of a query per player inside the loop below.
    const priorNudges = await getPriorNudgesThisWeek(supabase, playerIds, bookingSlotMap, now)

    // Fix 7: one batched round-trip for the whole roster's used-themes and
    // referenced-bookings history, powering the priority list's skip-
    // already-used rule and the soft unreferenced-booking preference.
    const weeklyHistory = await getWeeklyNudgeHistoryForPlayers(supabase, playerIds, now)
    const emptyWeeklyHistory: WeeklyNudgeHistoryEntry = { usedThemes: new Set(), referencedBookingIds: new Set() }

    // Ground/tournament leaders for this weekend's bookings — one call for
    // the whole run, scaling with distinct grounds/tournaments this
    // weekend, not with roster size. See nudgeLeaderboard.ts.
    const bookingLeaders = await getBookingLeaders(bookingList)

    // Rematch recall — a player's own best past performance against this
    // weekend's opponent(s) — one call for the whole run, scaling with
    // distinct opponents this weekend, not with roster size. See
    // nudgeRematch.ts.
    const rematchRecalls = await getRematchRecalls(supabase, bookingList)

    // My Notifications: one batched read for the whole roster. A muted reminder
    // day skips the player entirely; muted kinds are skipped by the pickers.
    const mutedByPlayer = await getMutedKeysForPlayers(supabase, playerIds)

    const candidates: (NudgeCandidate | DeadlineNudgeCandidate | LeaderboardLeaderCandidate | RematchRecallCandidate | RematchReadyCandidate)[] = []
    for (const player of players) {
      const muted = mutedByPlayer.get(player.id) ?? NO_MUTES
      if (isNudgeDayMuted(dow, muted)) continue
      const gapBookings = bookingList.filter(b => !answeredKey.has(`${player.id}|${b.id}`))

      const history = histories.get(player.id)
      if (!history) continue

      const prior = priorNudges.get(player.id) ?? null
      const { usedThemes, referencedBookingIds } = weeklyHistory.get(player.id) ?? emptyWeeklyHistory
      const status: 'active' | 'inactive' = player.status === 'inactive' ? 'inactive' : 'active'

      const candidate = gapBookings.length
        ? pickNudgeCandidate(
            dow, player.id, status, gapBookings, history, prior, usedThemes, referencedBookingIds, bookingLeaders, rematchRecalls, muted
          )
        : null

      if (candidate) {
        candidates.push(candidate)
        continue
      }

      // No gap-driven nudge for this player today (either nothing left to
      // answer, or every applicable theme this week is already used) — a
      // rematch-recall performer who's already marked themselves available
      // for one of this weekend's bookings gets a "get ready to repeat it"
      // ping instead of going quiet. See pickRematchReadyCandidate().
      const positiveBookings = positiveBookingsByPlayer.get(player.id) ?? []
      if (positiveBookings.length) {
        const readyCandidate = pickRematchReadyCandidate(player.id, positiveBookings, rematchRecalls, usedThemes, referencedBookingIds, muted)
        if (readyCandidate) candidates.push(readyCandidate)
      }
    }

    if (!candidates.length) {
      return NextResponse.json({ sent: 0, reason: 'no players had a qualifying gap today' })
    }

    const today = now.toISOString().split('T')[0]

    const results = await Promise.allSettled(
      candidates.map(async (candidate) => {
        // Wednesday's 'deadline' theme covers every remaining gap booking, so
        // it carries a representativeBooking purely for the log row's
        // booking_id (the daily idempotency guard) and the push deep-link —
        // the copy itself is built from the full gapBookings list.
        const logBookingId = candidate.theme === 'deadline'
          ? candidate.representativeBooking.id
          : candidate.booking.id

        // Insert the log row first with status 'pending' — the
        // UNIQUE(player_id, nudge_date) constraint is the idempotency guard.
        // If this fails (already nudged today, e.g. a retried invocation),
        // skip the push entirely rather than double-send.
        const { data: logRow, error: logError } = await supabase
          .from('availability_nudge_log')
          .insert({
            player_id:  candidate.playerId,
            booking_id: logBookingId,
            theme:      candidate.theme,
            nudge_date: today,
            status:     'pending',
          })
          .select('id')
          .single()

        if (logError || !logRow) {
          // 23505 = unique_violation — the expected, benign idempotency hit
          // (already nudged this player today, e.g. a retried invocation).
          // Anything else (missing column, connection error, etc.) is a
          // real problem that would otherwise silently look identical to
          // "nobody needed nudging" in the response body.
          const isDuplicate = logError?.code === '23505'
          return {
            outcome: isDuplicate ? 'already_nudged' as const : 'skipped' as const,
            logErrorMessage: logError?.message,
          }
        }

        // Delivery status is tracked separately from the attempt — a push
        // failure must not leave the log row claiming success.
        try {
          const { title, body } = candidate.theme === 'deadline'
            ? buildDeadlineCopy(candidate.gapBookings)
            : candidate.theme === 'leaderboard_leader'
              ? buildLeaderCopy(candidate.booking, candidate.leaderInfo)
              : candidate.theme === 'rematch_recall'
                ? buildRematchCopy(candidate.booking, candidate.info)
                : candidate.theme === 'rematch_ready'
                  ? buildRematchReadyCopy(candidate.booking, candidate.info)
                  : buildNudgeCopy(candidate.theme, candidate.booking)
          const pushResults = await sendPushToPlayer(candidate.playerId, {
            title,
            body,
            url: `/fixtures/${logBookingId}`,
          })

          // sendPushToPlayer settles per-subscription via Promise.allSettled
          // and never rethrows individual delivery errors to its caller, so a
          // bare try/catch around it would rarely fire. Inspect the settled
          // results instead: zero subscriptions is a normal opt-in absence
          // (see push-notifications.md — not a failure), but subscriptions
          // that all rejected is a genuine delivery failure.
          if (pushResults?.length && pushResults.every(r => r.status === 'rejected')) {
            const reason = pushResults
              .map(r => (r as PromiseRejectedResult).reason)
              .map(e => (e instanceof Error ? e.message : String(e)))
              .join('; ')
            throw new Error(reason)
          }

          await supabase
            .from('availability_nudge_log')
            .update({ status: 'sent' })
            .eq('id', logRow.id)
          return { outcome: 'sent' as const }
        } catch (pushErr) {
          const errMsg = pushErr instanceof Error ? pushErr.message : String(pushErr)
          await supabase
            .from('availability_nudge_log')
            .update({ status: 'failed', error_message: errMsg })
            .eq('id', logRow.id)
          return { outcome: 'failed' as const }
        }
      })
    )

    const outcomes = results.map(r => (r.status === 'fulfilled' ? r.value.outcome : 'failed'))
    const sentCount          = outcomes.filter(o => o === 'sent').length
    const failedCount        = outcomes.filter(o => o === 'failed').length
    const alreadyNudgedCount = outcomes.filter(o => o === 'already_nudged').length
    const skippedCount       = outcomes.filter(o => o === 'skipped').length

    // skippedCount is the "silent false-success" case this route has already
    // been bitten by once — the log insert itself failing (e.g. a schema
    // mismatch between the code and the live DB) leaves sent/failed both at
    // 0, which reads exactly like "nobody needed nudging today." Nobody
    // actively watches the JSON response of a cron job, so surfacing it in
    // the body alone isn't enough — alert GCs the same way lock-availability
    // alerts on an unexpected zero-locked run. already_nudged is excluded:
    // that's the expected, benign idempotency hit on a retried invocation.
    if (skippedCount > 0) {
      await notifyGCs(
        '⚠️ Availability Nudge — Skipped',
        `${skippedCount} of ${candidates.length} nudge${candidates.length === 1 ? '' : 's'} skipped today — the log write failed for a reason other than the daily idempotency guard. Check availability_nudge_log schema/migrations.`
      )
    }

    return NextResponse.json({
      candidates: candidates.length,
      sent: sentCount,
      failed: failedCount,
      alreadyNudged: alreadyNudgedCount,
      skipped: skippedCount,
      dow,
      weekend: { saturday: bookingList[0]?.game_date, dates: Array.from(new Set(bookingList.map(b => b.game_date))) },
    })
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err)
    await notifyGCs(
      '⚠️ Availability Nudge Failed',
      `Cron error: ${errMsg}`
    )
    return NextResponse.json({ error: errMsg }, { status: 500 })
  }
}
