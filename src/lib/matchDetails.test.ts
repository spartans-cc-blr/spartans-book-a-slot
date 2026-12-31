import { describe, expect, it } from 'vitest'
import { buildMatchDetails, formatIst, matchDetailsTitle, safeHttpUrl } from './matchDetails'

const base = { status: 'confirmed', game_date: '2026-12-27', slot_time: '07:30', format: 'T20' }
const find = (b: any, label: string, overrides = {}) =>
  buildMatchDetails(b, overrides).flatMap(s => s.items).find(i => i.label === label)

describe('buildMatchDetails', () => {
  it('shows missing core facts on a confirmed game as Not set', () => {
    expect(find(base, 'Opponent')?.value).toBe('Not set')
    expect(find(base, 'Match ID')?.value).toBe('Not set')
    expect(find(base, 'Match fee')?.value).toBe('Not set')
  })

  it('lists only what a soft block has', () => {
    const b = { ...base, status: 'soft_block', format: null, block_reason: 'Ground maintenance', reserved_until: '2026-12-26T18:30:00Z' }
    expect(find(b, 'Opponent')).toBeUndefined()
    expect(find(b, 'Match fee')).toBeUndefined()
    expect(find(b, 'Reason')?.value).toBe('Ground maintenance')
    expect(find(b, 'Held until')?.value).toContain('27 Dec 2026')
    expect(buildMatchDetails(b).some(s => s.title === 'CricHeroes')).toBe(false)
  })

  it("prefers the booking's own captain and ground over the tournament's", () => {
    const tournament = { name: 'Cup', captains: { name: 'Tournament captain' }, match_fee: 300 }
    expect(find({ ...base, tournament }, 'Captain')?.value).toBe('Tournament captain')
    expect(find({ ...base, tournament, captain: { name: 'Match captain' } }, 'Captain')?.value).toBe('Match captain')
  })

  it('uses the fee override first, and treats 0 as no fee', () => {
    const tournament = { match_fee: 300 }
    expect(find({ ...base, tournament }, 'Match fee')?.value).toBe('₹300 (tournament default)')
    expect(find({ ...base, tournament, match_fee_override: 0 }, 'Match fee')?.value).toBe('No fee (set for this match)')
  })

  it('never links a non-web URL', () => {
    expect(find({ ...base, cricheroes_url: 'javascript:alert(1)' }, 'Match link')?.href).toBeUndefined()
    expect(find({ ...base, cricheroes_url: 'https://cricheroes.in/m/1' }, 'Match link')?.href).toBe('https://cricheroes.in/m/1')
  })

  it('includes rule override reasons', () => {
    expect(find(base, 'R1 override', { R1: 'Final moved' })?.value).toBe('Final moved')
  })
})

describe('helpers', () => {
  it('safeHttpUrl accepts only http and https', () => {
    expect(safeHttpUrl(' https://a.b ')).toBe('https://a.b')
    expect(safeHttpUrl('data:text/html,x')).toBeUndefined()
    expect(safeHttpUrl(null)).toBeUndefined()
  })

  it('formatIst converts to IST and tolerates bad input', () => {
    expect(formatIst('2026-12-26T20:00:00Z')).toMatch(/27 Dec 2026.*1:30/)
    expect(formatIst('nope')).toBeNull()
  })

  it('matchDetailsTitle falls back sensibly', () => {
    expect(matchDetailsTitle({ status: 'confirmed', opponent_name: 'Rovers' })).toBe('vs Rovers')
    expect(matchDetailsTitle({ status: 'soft_block', block_reason: 'Rain day', tournament_name: 'Cup' })).toBe('Rain day')
    expect(matchDetailsTitle({ status: 'confirmed' })).toBe('Match details')
  })
})
