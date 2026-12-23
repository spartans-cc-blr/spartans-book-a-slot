import { describe, it, expect } from 'vitest'
import { buildDuesPush, buildDuesWhatsAppUrl, istWeekStart, qualifiesForPush } from './duesRemindersCore'

describe('qualifiesForPush', () => {
  const p = { status: 'active', balance: -100, leftClub: false }
  it('includes active and inactive players owing 100 or more', () => {
    expect(qualifiesForPush(p)).toBe(true)
    expect(qualifiesForPush({ ...p, status: 'inactive' })).toBe(true)
  })
  it('skips small dues, credit, expelled and left the club', () => {
    expect(qualifiesForPush({ ...p, balance: -99 })).toBe(false)
    expect(qualifiesForPush({ ...p, balance: 500 })).toBe(false)
    expect(qualifiesForPush({ ...p, status: 'expelled' })).toBe(false)
    expect(qualifiesForPush({ ...p, leftClub: true })).toBe(false)
  })
})

describe('istWeekStart', () => {
  it('returns the Monday, using IST at the boundary', () => {
    expect(istWeekStart(new Date('2026-12-26T05:23:00Z'))).toBe('2026-12-21') // Sat
    expect(istWeekStart(new Date('2026-12-27T18:29:00Z'))).toBe('2026-12-21') // Sun 23:59 IST
    expect(istWeekStart(new Date('2026-12-27T18:31:00Z'))).toBe('2026-12-28') // Mon 00:01 IST
  })
})

describe('messages', () => {
  const base = { name: 'Asha Rao', whatsapp: '98765 43210', balance: -1250, upiId: 'club@bank' }
  it('adds 91 to a 10-digit number and includes amount and UPI ID', () => {
    const url = buildDuesWhatsAppUrl(base)!
    expect(url.startsWith('https://wa.me/919876543210?text=')).toBe(true)
    const text = decodeURIComponent(url)
    expect(text).toContain('Hi Asha,')
    expect(text).toContain('-₹1,250')
    expect(text).toContain('UPI ID: club@bank')
  })
  it('keeps an existing country code, and omits UPI when unset', () => {
    const url = buildDuesWhatsAppUrl({ ...base, whatsapp: '+91 98765 43210', upiId: null })!
    expect(url).toContain('wa.me/919876543210?')
    expect(decodeURIComponent(url)).not.toContain('UPI')
  })
  it('returns null without a usable number', () => {
    expect(buildDuesWhatsAppUrl({ ...base, whatsapp: null })).toBeNull()
    expect(buildDuesWhatsAppUrl({ ...base, whatsapp: '123' })).toBeNull()
  })
  it('push names the balance and opens the wallet', () => {
    expect(buildDuesPush(-1250).body).toContain('-₹1,250')
    expect(buildDuesPush(-1250).url).toBe('/wallet')
  })
})
