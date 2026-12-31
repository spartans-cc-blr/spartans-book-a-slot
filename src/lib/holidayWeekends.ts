// Holiday weekends: which Sat/Sun a holiday stretches, and how many games the
// club should take on it. Pure and client-safe. Behind rule R9
// (validation.ts), the admin Holidays page, the calendar and the booking
// forms. See .claude/rules/features/holidays.md.

export interface WeekendHoliday {
  holiday_date: string
  name: string
  affects_weekend: boolean
}

export interface HolidayWeekend {
  names: string[]
  // Every date of the stretch, holiday and any bridge day included.
  days: string[]
  saturday: string
}

// One game is fine, a second is a risk, a third is not allowed.
export const HOLIDAY_WEEKEND_MAX_GAMES = 2

export type HolidayLoad = 'ok' | 'risk' | 'full' | 'over'
export function holidayLoad(games: number): HolidayLoad {
  if (games > HOLIDAY_WEEKEND_MAX_GAMES) return 'over'
  if (games === HOLIDAY_WEEKEND_MAX_GAMES) return 'full'
  return games === 1 ? 'risk' : 'ok'
}

export const HOLIDAY_LOAD_TEXT: Record<HolidayLoad, string> = {
  ok:   'No games yet. One game is fine.',
  risk: '1 game booked or reserved. A second is a risk, as many players may be away.',
  full: '2 games booked or reserved. Do not offer any more slots.',
  over: 'More games than a holiday weekend should have. Watch availability closely.',
}

// Dates are handled as UTC midnights so no server or browser zone shifts them.
export function shiftDate(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

function weekday(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay()
}

// Days from the holiday to the Saturday of the weekend it adjoins. Thursday
// and Tuesday count through a bridge day. A Wednesday adjoins neither side.
const TO_SATURDAY: Record<number, number | undefined> = { 0: -1, 1: -2, 2: -3, 4: 2, 5: 1, 6: 0 }

export function adjoiningSaturday(date: string): string | null {
  const offset = TO_SATURDAY[weekday(date)]
  return offset === undefined ? null : shiftDate(date, offset)
}

// Form default: Fri to Mon makes a long weekend. Tue to Thu is the admin's call.
export function defaultAffectsWeekend(date: string): boolean {
  return [5, 6, 0, 1].includes(weekday(date))
}

export function holidayWeekends(holidays: WeekendHoliday[]): HolidayWeekend[] {
  const bySaturday = new Map<string, WeekendHoliday[]>()
  for (const h of holidays) {
    const sat = h.affects_weekend ? adjoiningSaturday(h.holiday_date) : null
    if (sat) bySaturday.set(sat, [...(bySaturday.get(sat) ?? []), h])
  }
  return Array.from(bySaturday.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([saturday, hs]) => {
      const sorted = [...hs].sort((a, b) => a.holiday_date.localeCompare(b.holiday_date))
      const first = [saturday, sorted[0].holiday_date].sort()[0]
      const last = [shiftDate(saturday, 1), sorted[sorted.length - 1].holiday_date].sort()[1]
      const days: string[] = []
      for (let d = first; d <= last; d = shiftDate(d, 1)) days.push(d)
      return { names: sorted.map(h => h.name), days, saturday }
    })
}

export function findHolidayWeekend(date: string, holidays: WeekendHoliday[]): HolidayWeekend | null {
  return holidayWeekends(holidays).find(w => w.days.includes(date)) ?? null
}

// Every confirmed game in the stretch counts, holiday itself included, and so
// does a slot reserved for an organiser: it is a promised game. Plain soft
// blocks (club events and other internal holds) have no expiry and don't count.
export function countsTowardsHoliday(b: { status: string; reserved_until?: string | null }): boolean {
  return b.status === 'confirmed' || (b.status === 'soft_block' && !!b.reserved_until)
}

export function countHolidayGames(
  weekend: HolidayWeekend,
  bookings: { game_date: string; status: string; reserved_until?: string | null }[]
): number {
  return bookings.filter(b => countsTowardsHoliday(b) && weekend.days.includes(b.game_date)).length
}

function shortDay(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('en-GB', {
    weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC',
  }).replace(',', '')
}

export function holidayWeekendLabel(w: HolidayWeekend): string {
  return `${w.names.join(' + ')} weekend (${shortDay(w.days[0])} to ${shortDay(w.days[w.days.length - 1])})`
}
