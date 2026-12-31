'use client'

import { useEffect, useState } from 'react'
import {
  HOLIDAY_LOAD_TEXT, countHolidayGames, findHolidayWeekend, holidayLoad, holidayWeekendLabel,
  type WeekendHoliday,
} from '@/lib/holidayWeekends'

type Data = { holidays: WeekendHoliday[]; games: { game_date: string; status: string; reserved_until: string | null }[] }

// Tells the admin the chosen date sits in a holiday weekend, including for
// reservations and soft blocks, which skip the rule checks. Advisory: if the
// lookup fails nothing is shown, and R9 still guards confirmed games.
export function HolidayWeekendNotice({ date }: { date: string }) {
  const [data, setData] = useState<Data | null>(null)
  useEffect(() => {
    fetch('/api/admin/holidays')
      .then(r => (r.ok ? r.json() : null))
      .then(setData)
      .catch(() => {})
  }, [])

  const weekend = data && date ? findHolidayWeekend(date, data.holidays) : null
  if (!data || !weekend) return null
  return (
    <div role="status" className="bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 text-amber-700 dark:text-amber-300 font-rajdhani text-sm px-4 py-3 rounded">
      <p className="font-bold">🎊 {holidayWeekendLabel(weekend)}</p>
      <p>{HOLIDAY_LOAD_TEXT[holidayLoad(countHolidayGames(weekend, data.games))]}</p>
    </div>
  )
}
