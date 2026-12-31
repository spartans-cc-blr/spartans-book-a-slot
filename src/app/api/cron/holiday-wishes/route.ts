import { NextRequest, NextResponse } from 'next/server'
import { sendHolidayWishes } from '@/lib/holidayCalendar'

export const dynamic = 'force-dynamic'
export const revalidate = 0
export const maxDuration = 60

// Push for holidays dated today (IST) with the push switched on. Triggered only by
// .github/workflows/cron-holiday-wishes.yml (no vercel.json entry).
// See features/holidays.md.
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET?.trim()
  if (!secret || req.headers.get('authorization')?.trim() !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorised' }, { status: 401 })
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
