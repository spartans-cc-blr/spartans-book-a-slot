// Server side of outstanding-dues reminders: the admin list and the weekly
// push run. See features/dues-reminders.md.
import { createServiceClient } from '@/lib/supabase'
import { getLatestAbsenceReasons } from '@/lib/leftClub'
import { sendPushToPlayer } from '@/lib/webpush'
import { buildDuesPush, buildDuesWhatsAppUrl, istWeekStart, qualifiesForPush, type DuesRow } from '@/lib/duesRemindersCore'

// Server-only on purpose: the ID contains a phone number and the repo is public.
export const clubUpiId = () => process.env.CLUB_UPI_ID?.trim() || null

async function fetchDebtors(supabase: ReturnType<typeof createServiceClient>) {
  const { data, error } = await supabase
    .from('players')
    .select('id, name, status, whatsapp, wallet_balance')
    .lt('wallet_balance', 0)
    .neq('status', 'expelled')
    .order('wallet_balance', { ascending: true })
  if (error) throw new Error(error.message)
  const players = data ?? []
  const ids = players.map(p => p.id)
  if (!ids.length) return { players, reasons: new Map<string, string>(), withPush: new Set<string>() }

  const [reasons, subs] = await Promise.all([
    getLatestAbsenceReasons(supabase, ids),
    supabase.from('push_subscriptions').select('player_id').in('player_id', ids),
  ])
  if (subs.error) throw new Error(subs.error.message)
  return { players, reasons, withPush: new Set((subs.data ?? []).map(s => s.player_id as string)) }
}

export async function getDuesList(): Promise<DuesRow[]> {
  const supabase = createServiceClient()
  const { players, reasons, withPush } = await fetchDebtors(supabase)
  if (!players.length) return []

  // Newest first, so the first row seen per player is the latest reminder.
  // Best-effort: the list is still useful without it.
  const { data: log, error } = await supabase
    .from('dues_reminders')
    .select('player_id, channel, created_at')
    .in('player_id', players.map(p => p.id))
    .in('status', ['sent', 'opened'])
    .order('created_at', { ascending: false })
  if (error) console.error('[dues-reminders] log read failed:', error.message)
  const last = new Map<string, DuesRow['last_reminder']>()
  for (const r of log ?? []) {
    if (!last.has(r.player_id)) last.set(r.player_id, { channel: r.channel, at: r.created_at })
  }

  const upiId = clubUpiId()
  return players.map(p => ({
    player_id: p.id,
    name: p.name,
    status: p.status,
    owed: Math.abs(Number(p.wallet_balance)),
    has_push: withPush.has(p.id),
    left_club: reasons.get(p.id) === 'left_club',
    whatsapp_url: buildDuesWhatsAppUrl({
      name: p.name, whatsapp: p.whatsapp, balance: Number(p.wallet_balance), upiId,
    }),
    last_reminder: last.get(p.id) ?? null,
  }))
}

export interface DuesRunResult {
  owing: number          // qualify for a reminder
  no_push: number        // of those, nobody to push to (use WhatsApp)
  sent: number
  already_sent: number   // pushed earlier this week
  failed: number
}

// Weekly run. Claims a dues_reminders row before each push, so a retry or a
// second scheduler can never remind the same player twice in one week.
export async function sendWeeklyDuesReminders(now = new Date()): Promise<DuesRunResult> {
  const supabase = createServiceClient()
  const { players, reasons, withPush } = await fetchDebtors(supabase)
  const owing = players.filter(p => qualifiesForPush({
    status: p.status, balance: Number(p.wallet_balance), leftClub: reasons.get(p.id) === 'left_club',
  }))
  const targets = owing.filter(p => withPush.has(p.id))
  const result: DuesRunResult = {
    owing: owing.length, no_push: owing.length - targets.length, sent: 0, already_sent: 0, failed: 0,
  }
  const weekStart = istWeekStart(now)

  await Promise.all(targets.map(async p => {
    const balance = Number(p.wallet_balance)
    const { data: claim, error } = await supabase
      .from('dues_reminders')
      .insert({ player_id: p.id, channel: 'push', week_start: weekStart, balance, status: 'pending' })
      .select('id')
      .single()
    if (error) {
      if (error.code === '23505') { result.already_sent++; return }
      console.error('[dues-reminders] claim failed', p.id, error.message)
      result.failed++
      return
    }

    let failure: string | null = null
    try {
      // One result per device; reaching any device counts as sent.
      const devices = await sendPushToPlayer(p.id, buildDuesPush(balance))
      if (!devices?.some(d => d.status === 'fulfilled')) {
        const rejected = devices?.find(d => d.status === 'rejected') as PromiseRejectedResult | undefined
        failure = rejected ? String(rejected.reason?.message ?? rejected.reason) : 'no push subscription'
      }
    } catch (err: any) {
      failure = String(err?.message ?? err)
    }
    if (failure) result.failed++
    else result.sent++
    const { error: updateError } = await supabase
      .from('dues_reminders')
      .update({ status: failure ? 'failed' : 'sent', error_message: failure })
      .eq('id', claim.id)
    if (updateError) console.error('[dues-reminders] status update failed', p.id, updateError.message)
  }))
  return result
}
