import { describe, it, expect } from 'vitest'
import { recommendTopUp, topUpMessage } from './walletTopUp'

const base = { balance: 250, matches: [{ bookingId: 'a', fee: 655 }], pending: [], oneMatchFee: 624 }

describe('recommendTopUp', () => {
  it('covers the match, leaves one match fee and rounds up to ₹100', () => {
    // 250 - 655 = -405, so 1,029 short of 624
    expect(recommendTopUp(base)).toEqual({ bookingId: 'a', topUp: { amount: 1100, matches: 1, pendingFees: 0, covered: false } })
  })

  it('says nothing once the wallet keeps one match fee after paying', () => {
    expect(recommendTopUp({ ...base, balance: 655 + 624 })).toBeNull()
    expect(recommendTopUp({ ...base, balance: 655 + 623 })?.topUp.amount).toBe(100)
  })

  it('gives one total when several matches are announced', () => {
    const r = recommendTopUp({ ...base, matches: [{ bookingId: 'a', fee: 655 }, { bookingId: 'b', fee: 600 }] })
    expect(r).toEqual({ bookingId: 'a', topUp: { amount: 1700, matches: 2, pendingFees: 0, covered: false } })
  })

  it('sits on the last match when all are covered, else on the one where the wallet runs out', () => {
    // ₹2,443 after ₹655, ₹650 and ₹559 leaves ₹579, short of 624 by ₹45
    const matches = [{ bookingId: 'a', fee: 655 }, { bookingId: 'b', fee: 650 }, { bookingId: 'c', fee: 559 }]
    const at = (balance: number) => recommendTopUp({ ...base, matches, balance })!
    expect(at(2443)).toEqual({ bookingId: 'c', topUp: { amount: 100, matches: 3, pendingFees: 0, covered: true } })
    expect(at(1864).bookingId).toBe('c')
    expect(at(1863)).toMatchObject({ bookingId: 'c', topUp: { covered: false } })
    expect(at(1000).bookingId).toBe('b')
    expect(at(-50).bookingId).toBe('a')
  })

  it('adds fees not yet debited, but never counts a listed match twice', () => {
    const pending = [{ booking_id: 'a', share: 655 }, { booking_id: 'old', share: 500 }]
    expect(recommendTopUp({ ...base, pending })?.topUp).toEqual({ amount: 1600, matches: 1, pendingFees: 500, covered: false })
  })

  it('says nothing when no selected match is charged to the player', () => {
    expect(recommendTopUp({ ...base, balance: -500, matches: [] })).toBeNull()
  })
})

describe('topUpMessage', () => {
  it('asks only for the next match when the wallet already covers the selected ones', () => {
    // ₹1,114 pays the ₹655 fee and leaves ₹459, short of 624 by ₹165
    const one = recommendTopUp({ ...base, balance: 1114 })!.topUp
    expect(one).toEqual({ amount: 200, matches: 1, pendingFees: 0, covered: true })
    expect(topUpMessage(one)).toEqual({ amount: 'Top up ₹200 more', reason: 'to cover your next match' })
    expect(recommendTopUp({ ...base, balance: 655 })!.topUp.covered).toBe(true)
    expect(recommendTopUp({ ...base, balance: 654 })!.topUp.covered).toBe(false)
    expect(topUpMessage({ amount: 300, matches: 2, pendingFees: 500, covered: true }).reason)
      .toBe('to cover your next match (allowing for ₹500 not yet debited for matches played)')
  })

  it('names what the amount covers', () => {
    expect(topUpMessage({ amount: 1100, matches: 1, pendingFees: 0, covered: false }))
      .toEqual({ amount: 'Top up ₹1,100', reason: 'to cover this match and your next one' })
    expect(topUpMessage({ amount: 1700, matches: 2, pendingFees: 500, covered: false }).reason)
      .toBe('to cover your 2 selected matches and your next one (includes ₹500 not yet debited for matches played)')
  })
})
