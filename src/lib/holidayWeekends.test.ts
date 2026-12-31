import { describe, it, expect } from 'vitest'
import { countHolidayGames, defaultAffectsWeekend, findHolidayWeekend, holidayWeekendLabel, holidayWeekends } from './holidayWeekends'
import { validateBooking } from './validation'
import { holidayCreateSchema } from './schemas'

const h = (holiday_date: string, name = 'H', affects_weekend = true) => ({ holiday_date, name, affects_weekend })
const daysOf = (date: string) => holidayWeekends([h(date)])[0]?.days

describe('holidayWeekends', () => {
  it('attaches each weekday to the weekend it adjoins', () => {
    expect(daysOf('2027-03-26')).toEqual(['2027-03-26', '2027-03-27', '2027-03-28']) // Fri
    expect(daysOf('2027-05-17')).toEqual(['2027-05-15', '2027-05-16', '2027-05-17']) // Mon
    expect(daysOf('2027-09-04')).toEqual(['2027-09-04', '2027-09-05']) // Sat
    expect(daysOf('2027-10-10')).toEqual(['2027-10-09', '2027-10-10']) // Sun
    expect(daysOf('2027-10-28')).toEqual(['2027-10-28', '2027-10-29', '2027-10-30', '2027-10-31']) // Thu, bridge Fri
    expect(daysOf('2027-01-26')).toEqual(['2027-01-23', '2027-01-24', '2027-01-25', '2027-01-26']) // Tue, bridge Mon
    expect(daysOf('2027-04-07')).toBeUndefined() // Wed
  })

  it('merges holidays around one weekend, and ignores ones switched off', () => {
    const all = [h('2027-11-01', 'Rajyotsava'), h('2027-10-28', 'Naraka'), h('2027-10-30', 'Deepavali'), h('2027-10-02', 'Gandhi', false)]
    const w = holidayWeekends(all)
    expect(w).toHaveLength(1)
    expect(w[0].days).toHaveLength(5)
    expect(holidayWeekendLabel(w[0])).toBe('Naraka + Deepavali + Rajyotsava weekend (Thu 28 Oct to Mon 1 Nov)')
    expect(findHolidayWeekend('2027-10-02', all)).toBeNull()
  })

  it('counts confirmed games and organiser reservations, holiday included', () => {
    const w = holidayWeekends([h('2027-03-26')])[0]
    expect(countHolidayGames(w, [
      { game_date: '2027-03-26', status: 'confirmed' },
      { game_date: '2027-03-27', status: 'soft_block' },
      { game_date: '2027-03-28', status: 'confirmed' },
      { game_date: '2027-03-28', status: 'soft_block', reserved_until: '2027-03-01T00:00:00Z' },
      { game_date: '2027-03-28', status: 'soft_block', reserved_until: null },
      { game_date: '2027-04-03', status: 'confirmed' },
    ])).toBe(3)
  })

  it('defaults on for Friday to Monday', () => {
    expect(['2027-03-26', '2027-05-17', '2027-04-07', '2027-10-28'].map(defaultAffectsWeekend)).toEqual([true, true, false, false])
  })
})

describe('R9', () => {
  const game = (game_date: string, slot_time = '07:30'): any =>
    ({ id: game_date + slot_time, game_date, slot_time, format: 'T20', tournament_id: 'x', status: 'confirmed' })
  const check = (existing: any[], date = '2027-03-28', overrides = new Set<string>(), holidays = [h('2027-03-26', 'Good Friday')]) =>
    validateBooking({ game_date: date, slot_time: '14:30', format: 'T20', tournament_id: 't' }, existing, 'C', 'T', null, overrides, [], false, holidays)
  const has = (l: { rule: string }[] | undefined) => !!l?.some(e => e.rule === 'R9')

  it('passes the first game, warns on the second, refuses the third', () => {
    const first = check([])
    expect(has(first.errors) || has(first.warnings)).toBe(false)
    const second = check([game('2027-03-27')])
    expect(second.valid).toBe(true)
    expect(has(second.warnings)).toBe(true)
    const third = check([game('2027-03-26'), game('2027-03-27')])
    expect(third.valid).toBe(false)
    expect(has(third.errors)).toBe(true)
  })

  it('can be overridden, and leaves other weekends alone', () => {
    const two = [game('2027-03-26'), game('2027-03-27')]
    const r = check(two, '2027-03-28', new Set(['R9']))
    expect(r.valid).toBe(true)
    expect(has(r.overridden)).toBe(true)
    expect(check([game('2027-04-03'), game('2027-04-04')], '2027-04-04').valid).toBe(true)
    expect(check(two, '2027-03-28', new Set(), []).valid).toBe(true)
  })
})

describe('holidayCreateSchema', () => {
  const ok = { holiday_date: '2027-02-28', name: 'Test', affects_weekend: false, wish_title: 'Hi', wish_message: 'Hello', send_push: true, show_modal: true }
  it('rejects impossible dates and unknown fields', () => {
    expect(holidayCreateSchema.safeParse(ok).success).toBe(true)
    expect(holidayCreateSchema.safeParse({ ...ok, holiday_date: '2027-02-30' }).success).toBe(false)
    expect(holidayCreateSchema.safeParse({ ...ok, push_claimed_at: null }).success).toBe(false)
  })
})
