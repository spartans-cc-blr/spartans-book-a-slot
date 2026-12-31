// Server-side holiday readers and the daily wishes push. Service role only.
// See .claude/rules/features/holidays.md.

import { createServiceClient } from '@/lib/supabase'
import { istDateString } from '@/lib/birthdays'
import { sendPushToPlayer } from '@/lib/webpush'
import { getMutedKeys, getMutedKeysForPlayers } from '@/lib/notificationPrefsServer'
import type { WeekendHoliday } from '@/lib/holidayWeekends'

type Supabase = ReturnType<typeof createServiceClient>

// Holidays that stretch a weekend, for rule R9 and the calendar. Reads fail
// open: without the table, bookings behave as they did before R9.
export async function getWeekendHolidays(supabase: Supabase): Promise<WeekendHoliday[]> {
  const { data, error } = await supabase
    .from('holidays')
    .select('holiday_date, name, affects_weekend')
    .eq('affects_weekend', true)
  if (error) { console.error('[holidays] read failed:', error.message); return [] }
  return (data ?? []) as WeekendHoliday[]
}

// R9 is about planning ahead, so a past date (a backfilled match) skips it.
export async function getWeekendHolidaysFor(supabase: Supabase, gameDate: string): Promise<WeekendHoliday[]> {
  return gameDate < istDateString() ? [] : getWeekendHolidays(supabase)
}

export async function getUnseenHolidayWishes(supabase: Supabase, playerId: string) {
  const today = istDateString()
  const { data, error } = await supabase
    .from('holidays')
    .select('id, wish_title, wish_message')
    .eq('holiday_date', today)
    .eq('show_modal', true)
    .order('name')
  if (error) throw new Error(error.message)
  if (!data?.length) return []

  const { data: me, error: meErr } = await supabase
    .from('players').select('holiday_wishes_seen_date').eq('id', playerId).single()
  if (meErr) throw new Error(meErr.message)
  if (me?.holiday_wishes_seen_date === today) return []
  if ((await getMutedKeys(supabase, playerId)).has('news_holiday')) return []
  return data
}

export interface HolidayPushResult { name: string; players: number; sent: number; failed: number }

// Sends today's wishes to everyone with push on, minus expelled players and
// anyone who muted them. Each holiday is claimed first, so a second run on the
// same day finds nothing to send.
export async function sendHolidayWishes(): Promise<HolidayPushResult[]> {
  const supabase = createServiceClient()
  const { data: due, error } = await supabase
    .from('holidays')
    .update({ push_claimed_at: new Date().toISOString() })
    .eq('holiday_date', istDateString())
    .eq('send_push', true)
    .is('push_claimed_at', null)
    .select('id, name, wish_title, wish_message')
  if (error) throw new Error(error.message)
  if (!due?.length) return []

  // From here a failure must release the claim, or the later run could not retry.
  let recipients: string[]
  try {
    const { data: subs, error: subErr } = await supabase.from('push_subscriptions').select('player_id')
    if (subErr) throw new Error(subErr.message)
    const ids = Array.from(new Set((subs ?? []).map(s => s.player_id as string)))
    const { data: members, error: memErr } = await supabase
      .from('players').select('id').in('id', ids).neq('status', 'expelled')
    if (memErr) throw new Error(memErr.message)
    const muted = await getMutedKeysForPlayers(supabase, ids)
    recipients = (members ?? []).map(p => p.id as string).filter(id => !muted.get(id)?.has('news_holiday'))
  } catch (err) {
    await supabase.from('holidays').update({ push_claimed_at: null }).in('id', due.map(h => h.id))
    throw err
  }

  const results: HolidayPushResult[] = []
  for (const h of due) {
    // The tag keeps two holidays on one day from replacing each other.
    const payload = { title: h.wish_title, body: h.wish_message, url: '/', tag: `holiday-${h.id}` }
    const outcomes = await Promise.allSettled(recipients.map(id => sendPushToPlayer(id, payload)))
    let players = 0, sent = 0, failed = 0
    for (const o of outcomes) {
      if (o.status === 'rejected') { failed++; continue }
      const ok = (o.value ?? []).filter(r => r.status === 'fulfilled').length
      sent += ok
      failed += (o.value ?? []).length - ok
      if (ok) players++
    }
    await supabase.from('holidays').update({ push_sent_count: players }).eq('id', h.id)
    results.push({ name: h.name, players, sent, failed })
  }
  return results
}
