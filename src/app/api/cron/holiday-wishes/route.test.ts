import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const send = vi.hoisted(() => vi.fn(async () => []))
vi.mock('@/lib/holidayCalendar', () => ({ sendHolidayWishes: send }))
import { GET } from './route'

const call = (secret = 's') =>
  GET(new NextRequest('http://x/api/cron/holiday-wishes', { headers: { authorization: `Bearer ${secret}` } }))

describe('holiday-wishes cron', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.stubEnv('CRON_SECRET', 's'); send.mockClear() })
  afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs() })

  it('sends nothing before 8 AM IST', async () => {
    for (const t of ['2026-12-31T20:37:00Z', '2027-01-01T02:29:59Z']) { // 02:07, 07:59:59 IST
      vi.setSystemTime(new Date(t))
      expect((await call()).status).toBe(200)
    }
    expect(send).not.toHaveBeenCalled()
  })

  it('sends from 8 AM IST', async () => {
    vi.setSystemTime(new Date('2027-01-01T02:30:00Z'))
    await call()
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('refuses a wrong secret', async () => {
    vi.setSystemTime(new Date('2027-01-01T06:00:00Z'))
    expect((await call('wrong')).status).toBe(401)
    expect(send).not.toHaveBeenCalled()
  })
})
