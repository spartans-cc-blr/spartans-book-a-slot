import { NextRequest, NextResponse } from 'next/server'
import { sendHolidayWishes } from '@/lib/holidayCalendar'

export const dynamic = 'force-dynamic'
export const revalidate = 0
export const maxDuration = 60

// Push for holidays dated today (IST) with the push switched on. Triggered only by
// .github/workflows/cron-holiday-wishes.yml (no vercel.json entry), which starts
// trying before dawn because GitHub runs schedules hours late. Runs that arrive
// before 8 AM IST do nothing.
// See features/holidays.md.
const EARLIEST_IST_HOUR = 8
const istHour = () => new Date(Date.now() + 5.5 * 3600_000).getUTCHours()

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET?.trim()
  if (!secret || req.headers.get('authorization')?.trim() !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorised' }, { status: 401 })
  }
  if (istHour() < EARLIEST_IST_HOUR) {
    return NextResponse.json({ skipped: 'before 8 AM IST' })
  }
  try {
    const result = { holidays: await sendHolidayWishes() }
    console.log('[holiday-wishes]', JSON.stringify(result))
    return NextResponse.json(result)
  } catch (err: any) {
    console.error('[holiday-wishes] run failed:', err?.message ?? err)
    return NextResponse.json({ error: 'Holiday wishes run failed' }, { status: 500 })
  }
}
