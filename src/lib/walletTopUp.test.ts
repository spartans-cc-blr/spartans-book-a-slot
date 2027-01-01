import { describe, it, expect } from 'vitest'
import { recommendTopUp, topUpMessage } from './walletTopUp'

const base = { balance: 250, matches: [{ bookingId: 'a', fee: 655 }], pending: [], oneMatchFee: 624 }

describe('recommendTopUp', () => {
  it('covers the match, leaves one match fee and rounds up to ₹100', () => {
    // 250 - 655 = -405, so 1,029 short of 624
    expect(recommendTopUp(base)).toEqual({ bookingId: 'a', topUp: { amount: 1100, matches: 1, pendingFees: 0 } })
  })

  it('says nothing once the wallet keeps one match fee after paying', () => {
    expect(recommendTopUp({ ...base, balance: 655 + 624 })).toBeNull()
    expect(recommendTopUp({ ...base, balance: 655 + 623 })?.topUp.amount).toBe(100)
  })

  it('gives one total on the nearest match when several are announced', () => {
    const r = recommendTopUp({ ...base, matches: [{ bookingId: 'a', fee: 655 }, { bookingId: 'b', fee: 600 }] })
    expect(r).toEqual({ bookingId: 'a', topUp: { amount: 1700, matches: 2, pendingFees: 0 } })
  })

  it('adds fees not yet debited, but never counts a listed match twice', () => {
    const pending = [{ booking_id: 'a', share: 655 }, { booking_id: 'old', share: 500 }]
    expect(recommendTopUp({ ...base, pending })?.topUp).toEqual({ amount: 1600, matches: 1, pendingFees: 500 })
  })

  it('says nothing when no selected match is charged to the player', () => {
    expect(recommendTopUp({ ...base, balance: -500, matches: [] })).toBeNull()
  })
})

describe('topUpMessage', () => {
  it('names what the amount covers', () => {
    expect(topUpMessage({ amount: 1100, matches: 1, pendingFees: 0 }))
      .toEqual({ amount: 'Top up ₹1,100', reason: 'to cover this match and your next one' })
    expect(topUpMessage({ amount: 1700, matches: 2, pendingFees: 500 }).reason)
      .toBe('to cover your 2 selected matches and your next one (includes ₹500 not yet debited for matches played)')
  })
})
