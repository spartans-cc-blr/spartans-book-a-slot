'use client'

// Festival and holiday wishes, shown once per player on the day itself.
// Mounted in the root layout for the same reason as GlobalBirthdayModal.
// See .claude/rules/features/holidays.md.

import { useEffect, useState } from 'react'
import { useSession } from 'next-auth/react'
import { useModalFeed } from '@/components/ui/ModalFeedProvider'
import { HolidayWishesDialog } from '@/components/holidays/HolidayWishesDialog'

export function GlobalHolidayModal() {
  const { data: session, status } = useSession()
  const feed = useModalFeed()
  const [open, setOpen] = useState(false)
  const wishes = feed?.holidays ?? []

  useEffect(() => { if (feed?.holidays?.length) setOpen(true) }, [feed])

  if (status !== 'authenticated' || (session?.user as any)?.playerStatus === 'expelled') return null

  function dismiss() {
    setOpen(false)
    fetch('/api/holidays/mark-seen', { method: 'POST' }).catch(() => {})
  }
  return <HolidayWishesDialog open={open} wishes={wishes} onClose={dismiss} />
}
