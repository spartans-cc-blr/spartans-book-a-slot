import { describe, expect, it } from 'vitest'
import { duesOverrideColumns, duesOverrideLastDay, isBlockedByDues, isDuesOverrideActive } from './duesOverride'

const on = { dues_override: true, dues_override_at: '2026-12-10T06:00:00Z' }
const lastMoment = new Date('2026-12-31T18:29:59Z') // 23:59:59 IST, 31 Dec
const firstMoment = new Date('2026-12-31T18:30:00Z') // 00:00 IST, 1 Jan

describe('dues override', () => {
  it('ends at midnight IST on the 1st', () => {
    expect(isDuesOverrideActive(on, lastMoment)).toBe(true)
    expect(isDuesOverrideActive(on, firstMoment)).toBe(false)
  })
  it('lasts the new month when switched on again on the 1st', () => {
    const again = duesOverrideColumns(true, firstMoment)
    expect(isDuesOverrideActive(again, new Date('2027-01-31T18:29:59Z'))).toBe(true)
    expect(isDuesOverrideActive(again, new Date('2027-01-31T18:30:00Z'))).toBe(false)
  })
  it('treats the same month of another year, undated and off as inactive', () => {
    expect(isDuesOverrideActive(on, new Date('2027-12-10T06:00:00Z'))).toBe(false)
    expect(isDuesOverrideActive({ dues_override: true, dues_override_at: null }, lastMoment)).toBe(false)
    expect(isDuesOverrideActive(duesOverrideColumns(false, lastMoment), lastMoment)).toBe(false)
  })
  it('blocks only players in dues without a current override', () => {
    expect(isBlockedByDues({ ...on, wallet_balance: -1 }, lastMoment)).toBe(false)
    expect(isBlockedByDues({ ...on, wallet_balance: -1 }, firstMoment)).toBe(true)
    expect(isBlockedByDues({ ...on, wallet_balance: 0 }, firstMoment)).toBe(false)
    expect(isBlockedByDues(null, firstMoment)).toBe(false)
  })
  it('names the last day of the IST month', () => {
    expect(duesOverrideLastDay(lastMoment)).toBe('31 Dec')
    expect(duesOverrideLastDay(new Date('2027-02-03T00:00:00Z'))).toBe('28 Feb')
  })
})
