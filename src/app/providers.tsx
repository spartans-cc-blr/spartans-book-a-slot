'use client'
import { SessionProvider } from 'next-auth/react'
import { NavHistoryProvider } from '@/components/ui/NavHistoryProvider'
import { PageTransitionsProvider } from '@/components/ui/PageTransitions'

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <SessionProvider>
      <NavHistoryProvider>
        <PageTransitionsProvider>{children}</PageTransitionsProvider>
      </NavHistoryProvider>
    </SessionProvider>
  )
}
