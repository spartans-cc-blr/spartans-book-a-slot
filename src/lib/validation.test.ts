import { describe, it, expect } from 'vitest'
import { canTakeOneDayCupGame, validateBooking } from './validation'
import type { CreateBookingRequest } from '@/types'

// Saturday 15 Aug 2026 style one-day cup: two T20s back to back.
const DATE = '2026-08-15'

function booked(slot_time: string, format: string, tournament_id: string): any {
  return { id: `${tournament_id}-${slot_time}`, game_date: DATE, slot_time, format, tournament_id, status: 'confirmed', tournament: null }
}

const candidate = (slot_time: CreateBookingRequest['slot_time'], tournament_id = 'cup'): CreateBookingRequest =>
  ({ game_date: DATE, slot_time, format: 'T20', tournament_id })

const rules = (r: ReturnType<typeof validateBooking>) => r.errors.map(e => e.rule)

describe('R5 and one-day tournaments', () => {
  const existing = [booked('07:30', 'T20', 'cup')]

  it('blocks back-to-back T20s for a regular tournament', () => {
    const r = validateBooking(candidate('10:30'), existing, 'C', 'Cup')
    expect(rules(r)).toContain('R5')
  })

  it('skips R5 between games of the same one-day tournament', () => {
    const r = validateBooking(candidate('10:30'), existing, 'C', 'Cup', null, new Set(), [], true)
    expect(rules(r)).not.toContain('R5')
    expect(r.valid).toBe(true)
  })

  it('still applies R5 against another tournament on the same day', () => {
    const r = validateBooking(candidate('10:30'), [booked('07:30', 'T20', 'other')], 'C', 'Cup', null, new Set(), [], true)
    expect(rules(r)).toContain('R5')
  })

  it('still applies R6 to a one-day tournament', () => {
    const r = validateBooking(candidate('14:30'), [booked('12:30', 'T30', 'cup')], 'C', 'Cup', null, new Set(), [], true)
    expect(rules(r)).toContain('R6')
  })
})

describe('canTakeOneDayCupGame', () => {
  const cup = (slot: string, format = 'T20') => ({ ...booked(slot, format, 'cup'), tournament: { name: 'Cup', is_one_day: true } })
  const other = (slot: string, format = 'T20') => ({ ...booked(slot, format, 'other'), tournament: { name: 'Other', is_one_day: false } })

  it('offers the next slot of a one-day cup', () => {
    expect(canTakeOneDayCupGame(DATE, '10:30', [cup('07:30')])).toBe(true)
  })
  it('is off when the blocking game is a regular tournament', () => {
    expect(canTakeOneDayCupGame(DATE, '10:30', [other('12:30', 'T30')])).toBe(false)
  })
  it('is off when another tournament also blocks the slot', () => {
    expect(canTakeOneDayCupGame(DATE, '10:30', [cup('07:30'), other('14:30')])).toBe(false)
  })
  it('is off when R6 would still refuse the cup game', () => {
    expect(canTakeOneDayCupGame(DATE, '14:30', [cup('12:30', 'T30')])).toBe(false)
  })
  it('ignores a cup on another day', () => {
    expect(canTakeOneDayCupGame('2026-08-16', '10:30', [cup('07:30')])).toBe(false)
  })
})
