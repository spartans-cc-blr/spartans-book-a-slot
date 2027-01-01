// "Allow self-update": lets a player in dues mark availability, until the end
// of the IST calendar month it was switched on in. Expiry is worked out on
// read, so it needs no cron. See features/dues-override.md.
import { istMonth } from '@/lib/walletView'

type OverrideRow = { dues_override?: boolean | null; dues_override_at?: string | null }

export function isDuesOverrideActive(row: OverrideRow | null | undefined, now = new Date()): boolean {
  if (!row?.dues_override || !row.dues_override_at) return false
  return istMonth(row.dues_override_at) === istMonth(now.toISOString())
}

/** True when dues stop this player marking their own availability. */
export function isBlockedByDues(
  row: (OverrideRow & { wallet_balance?: number | null }) | null | undefined,
  now = new Date(),
): boolean {
  return (row?.wallet_balance ?? 0) < 0 && !isDuesOverrideActive(row, now)
}

/** Columns to write when switching the override. Always write both together. */
export function duesOverrideColumns(on: boolean, now = new Date()) {
  return { dues_override: on, dues_override_at: on ? now.toISOString() : null }
}

/** Last day of the current IST month, e.g. "31 Jan". */
export function duesOverrideLastDay(now = new Date()): string {
  const [y, m] = istMonth(now.toISOString()).split('-').map(Number)
  return new Date(Date.UTC(y, m, 0)).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
}
