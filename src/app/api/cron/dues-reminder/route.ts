import { NextRequest, NextResponse } from 'next/server'
import { sendWeeklyDuesReminders } from '@/lib/duesReminders'

export const dynamic = 'force-dynamic'
export const revalidate = 0
export const maxDuration = 60

// Weekly push to players with outstanding wallet dues. Triggered only by
// .github/workflows/cron-dues-reminder.yml (no vercel.json entry).
// See features/dues-reminders.md.
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET?.trim()
  if (!secret || req.headers.get('authorization')?.trim() !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorised' }, { status: 401 })
  }
  try {
    const result = await sendWeeklyDuesReminders()
    console.log('[dues-reminders]', JSON.stringify(result))
    return NextResponse.json(result)
  } catch (err: any) {
    console.error('[dues-reminders] run failed:', err?.message ?? err)
    return NextResponse.json({ error: 'Dues reminder run failed' }, { status: 500 })
  }
}
