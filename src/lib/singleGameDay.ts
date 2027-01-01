// "E" (either game today) only means something when the day has at least two
// games, so players can't pick it on a single-game day. Shared by the API
// guard, both fixtures pages and the client button row, so no server-only
// imports here. See features/player-availability.md §4.

import type { SupabaseClient } from '@supabase/supabase-js'

export const SINGLE_GAME_DAY_MESSAGE =
  'Only one game on this day, so E does not apply. Mark Y, or O if you want just one game this weekend'

/**
 * Dates with exactly one confirmed game. Pass every confirmed booking for the
 * dates, including games already finished that day.
 */
export function singleGameDates(bookings: { game_date: string }[]): Set<string> {
  const counts = new Map<string, number>()
  for (const b of bookings) counts.set(b.game_date, (counts.get(b.game_date) ?? 0) + 1)
  return new Set(Array.from(counts).filter(([, n]) => n === 1).map(([date]) => date))
}

/** Same rule for one date, read from the DB. A failed read never blocks a player. */
export async function isSingleGameDay(supabase: SupabaseClient, gameDate: string): Promise<boolean> {
  const { data, error } = await supabase
    .from('bookings')
    .select('game_date')
    .eq('status', 'confirmed')
    .eq('game_date', gameDate)
  if (error) return false
  return singleGameDates(data ?? []).has(gameDate)
}
