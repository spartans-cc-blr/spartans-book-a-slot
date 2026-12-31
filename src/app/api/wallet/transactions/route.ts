// Player Payment Ledger — see features/wallet-ledger.md.
//
// GET  — bank-statement-style paginated read.
//   • Any signed-in player with a playerId: their own transactions
//     (newest first), unless `player_id` is given and differs — that's
//     admin-only cross-player lookup, same "own by default, admin
//     override via ?player_id=" convention as
//     /api/player/future-availability.
//     Returns the player's whole statement: the client needs every row to
//     total, count and filter by credit/debit while still showing each
//     row's true running balance. `opening_balance` is the "Brought
//     Forward" line — see §"Brought Forward" in the feature doc for why
//     it's computed, not stored, unless an admin has overridden it.
//   • `scope=all` (admin only): the club-wide ledger across every player,
//     for the /admin/wallet transactions table. Filters: `month`
//     (YYYY-MM in IST, `latest`, or omitted for all time), `player_id`,
//     `type`, `kind`. 50 rows per page via `offset`; totals always cover
//     every matching row, not just the page. See §17 of the feature doc.
//
// POST — admin-only wallet adjustment (unchanged from the original S-1
//   route, plus an optional `created_at` for backdating a historic entry
//   the ledger never captured at the time).
//
// PATCH — admin-only correction of an existing transaction. Never a raw
//   UPDATE with no trail: the pre-edit values are preserved in
//   wallet_transaction_edits first, and — since amount/type edits shift
//   the running total regardless of a transaction's position in time —
//   players.wallet_balance is adjusted by exactly the delta the edit
//   introduces (newDelta - oldDelta), keeping every player's live balance
//   mathematically consistent with "opening balance + sum(ledger)" without
//   needing to replay the whole ledger. player_id and booking_id are
//   deliberately never editable — a correction fixes what happened, it
//   never reassigns who or which match it happened to/for.
//
//   amount/type are additionally refused outright on any row that already
//   carries a booking_id — that's one player's share of a match-fee split
//   (see /api/fees/apply), not an independent figure, and editing it here
//   would desync it from the rest of the squad with nothing recomputed.
//   PATCH /api/fees/apply ("Correct Match Fee") is the only path that can
//   change a fee-split amount, since it's the only one that recalculates
//   and re-propagates the whole squad's shares together — see
//   features/post-match-scorecard.md §6.1. reason/notes/created_at on a
//   fee-split row stay editable here, same as any other transaction.
//
// DELETE — admin-only removal of a mistaken row, requiring a reason. Soft
//   delete only (migration 076): the row is stamped deleted_at/deleted_by/
//   delete_reason and its balance effect reversed, but never physically
//   removed — a hard DELETE would also cascade away its own
//   wallet_transaction_edits audit trail via that table's ON DELETE
//   CASCADE. Every read below filters .is('deleted_at', null) so a
//   deleted row disappears from every statement/feed without ever
//   actually being gone. Same booking_id refusal as PATCH's amount/type
//   block — a fee-split share is removable only via a squad-wide
//   recalculation, not a one-row delete.

import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { createServiceClient } from '@/lib/supabase'
import { RATE_LIMITS, rateLimit } from '@/lib/rateLimit'
import { walletTransactionSchema, walletTransactionEditSchema, walletTransactionDeleteSchema, walletLedgerQuerySchema } from '@/lib/schemas'
import { sendPushToPlayer } from '@/lib/webpush'
import { istMonth, istMonthRange, periodBalance, walletKind, walletTotals, type PeriodBalance } from '@/lib/walletView'

const PAGE_SIZE = 50
const LEDGER_COLUMNS =
  'id, type, amount, reason, notes, created_by, created_at, booking_id, edited_at, edited_by, booking:bookings(opponent_name, game_date)'

type LedgerFilter = { playerId?: string | null; from?: string; to?: string }

// Every live ledger row matching the filter, newest first. PostgREST silently
// caps a response at 1000 rows, so page explicitly.
async function fetchLedger(
  supabase: ReturnType<typeof createServiceClient>,
  filter: LedgerFilter,
  withPlayer = false,
): Promise<any[]> {
  const CHUNK = 1000
  const all: any[] = []
  for (let start = 0; ; start += CHUNK) {
    let query = supabase
      .from('wallet_transactions')
      .select((withPlayer ? `${LEDGER_COLUMNS}, player_id, players(name)` : LEDGER_COLUMNS) as any)
      .is('deleted_at', null)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(start, start + CHUNK - 1)
    if (filter.playerId) query = query.eq('player_id', filter.playerId)
    if (filter.from) query = query.gte('created_at', filter.from)
    if (filter.to) query = query.lt('created_at', filter.to)
    const { data, error } = await query
    if (error) throw new Error(error.message)
    all.push(...((data ?? []) as any[]))
    if (!data || data.length < CHUNK) return all
  }
}

function shapeRow({ booking, players, ...t }: any) {
  return {
    ...t,
    ...(players !== undefined ? { player_name: players?.name ?? null } : {}),
    opponent_name: booking?.opponent_name ?? null,
    game_date: booking?.game_date ?? null,
  }
}

export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions)
  const user = session?.user as any
  if (!user?.isAdmin) return NextResponse.json({ error: 'Unauthorised' }, { status: 403 })

  const limited = await rateLimit(req, RATE_LIMITS.adminWrite, user.playerId)
  if (limited) return limited

  const body = await req.json().catch(() => null)
  const parsed = walletTransactionSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? 'Invalid request' },
      { status: 400 }
    )
  }
  const { player_id, type, amount, reason, notes, created_at } = parsed.data

  const supabase = createServiceClient()

  const { data: player, error: playerErr } = await supabase
    .from('players')
    .select('id, wallet_balance')
    .eq('id', player_id)
    .single()

  if (playerErr || !player) {
    return NextResponse.json({ error: 'Player not found' }, { status: 404 })
  }

  const delta = type === 'credit' ? amount : -amount
  const newBalance = Number(player.wallet_balance ?? 0) + delta

  // Ledger row written first — it's the source of truth. If the balance
  // sync below fails, the transaction is still on record and the
  // discrepancy is visible/fixable rather than silently lost.
  const { data: transaction, error: txErr } = await supabase
    .from('wallet_transactions')
    .insert({
      player_id,
      type,
      amount,
      reason,
      notes: notes || null,
      created_by: user.email ?? null,
      ...(created_at ? { created_at } : {}),
    })
    .select()
    .single()

  if (txErr) return NextResponse.json({ error: txErr.message }, { status: 500 })

  const { data: updatedPlayer, error: balErr } = await supabase
    .from('players')
    .update({ wallet_balance: newBalance })
    .eq('id', player_id)
    .select()
    .single()

  if (balErr) {
    return NextResponse.json(
      { error: `Transaction recorded but balance sync failed: ${balErr.message}`, transaction },
      { status: 500 }
    )
  }

  // A backdated entry doesn't reflect something that "just happened" to
  // the player right now — skip the push for those, same reasoning as the
  // PATCH handler below skipping it for cosmetic-only edits.
  if (!created_at) {
    await sendPushToPlayer(player_id, {
      title: type === 'credit' ? '💰 Wallet Credited' : '💰 Wallet Debited',
      body: `${type === 'credit' ? '+' : '-'}₹${amount} — ${reason}. New balance: ₹${newBalance}`,
      url: '/wallet',
    })
  }

  return NextResponse.json({ player: updatedPlayer, transaction })
}

export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions)
  const user = session?.user as any
  if (!user) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })

  const isAdmin = !!user.isAdmin
  const scope = req.nextUrl.searchParams.get('scope')

  const limited = await rateLimit(req, RATE_LIMITS.publicRead, user.playerId ?? user.email)
  if (limited) return limited

  const supabase = createServiceClient()

  // ── Club-wide ledger (admin only) ──────────────────────────────────────
  if (scope === 'all') {
    if (!isAdmin) return NextResponse.json({ error: 'Unauthorised' }, { status: 403 })

    const parsed = walletLedgerQuerySchema.safeParse(
      Object.fromEntries(Array.from(req.nextUrl.searchParams.entries()).filter(([k, v]) => k !== 'scope' && v !== ''))
    )
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid request' }, { status: 400 })
    }
    const { type, kind, player_id, offset } = parsed.data

    // First and last month with any entry, for the month picker.
    const edge = (ascending: boolean) => supabase
      .from('wallet_transactions').select('created_at').is('deleted_at', null)
      .order('created_at', { ascending }).limit(1).maybeSingle()
    const [first, last] = await Promise.all([edge(true), edge(false)])
    const edgeErr = first.error ?? last.error
    if (edgeErr) return NextResponse.json({ error: edgeErr.message }, { status: 500 })
    const firstMonth = first.data ? istMonth(first.data.created_at) : null
    const lastMonth = last.data ? istMonth(last.data.created_at) : null
    const month = parsed.data.month === 'latest' ? lastMonth : parsed.data.month ?? null

    let inPeriod: any[]
    let balance: PeriodBalance | null = null
    try {
      const range = month ? istMonthRange(month) : undefined
      if (player_id) {
        // One player: read the whole ledger, so the period's opening and
        // closing balances can be worked back from the live balance.
        const [ledger, playerRes] = await Promise.all([
          fetchLedger(supabase, { playerId: player_id }, true),
          supabase.from('players').select('wallet_balance').eq('id', player_id).single(),
        ])
        if (playerRes.error) throw new Error(playerRes.error.message)
        balance = periodBalance(ledger, Number(playerRes.data.wallet_balance ?? 0), range)
        inPeriod = range
          ? ledger.filter(t => new Date(t.created_at) >= new Date(range.from) && new Date(t.created_at) < new Date(range.to))
          : ledger
      } else {
        inPeriod = await fetchLedger(supabase, range ?? {}, true)
      }
    } catch (err: any) {
      return NextResponse.json({ error: err.message }, { status: 500 })
    }
    const matching = inPeriod.filter(t => (!type || t.type === type) && (!kind || walletKind(t) === kind))

    return NextResponse.json({
      transactions: matching.slice(offset, offset + PAGE_SIZE).map(shapeRow),
      has_more: matching.length > offset + PAGE_SIZE,
      month,
      first_month: firstMonth,
      last_month: lastMonth,
      balance, // only when filtered to one player
      period_totals: walletTotals(inPeriod), // month + player only
      view_totals: walletTotals(matching),   // every filter applied
    })
  }

  // ── Single-player statement — own, or (admin only) another player's ────
  const requestedPlayerId = req.nextUrl.searchParams.get('player_id')
  if (requestedPlayerId && requestedPlayerId !== user.playerId && !isAdmin) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }
  const targetPlayerId = requestedPlayerId || user.playerId
  if (!targetPlayerId) {
    return NextResponse.json({ error: 'player_id is required' }, { status: 400 })
  }

  const { data: playerRow, error: playerErr } = await supabase
    .from('players')
    .select('name, wallet_balance, wallet_opening_balance, wallet_opening_balance_note, wallet_opening_balance_set_by, wallet_opening_balance_set_at')
    .eq('id', targetPlayerId)
    .single()
  if (playerErr || !playerRow) {
    return NextResponse.json({ error: 'Player not found' }, { status: 404 })
  }

  let ledger: any[]
  try {
    ledger = await fetchLedger(supabase, { playerId: targetPlayerId })
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 })
  }

  const currentBalance = Number(playerRow.wallet_balance ?? 0)
  const totals = walletTotals(ledger)
  const computed = currentBalance - (totals.credits - totals.debits)
  const override = playerRow.wallet_opening_balance

  return NextResponse.json({
    transactions: ledger.map(shapeRow),
    current_balance: currentBalance,
    player_name: playerRow.name,
    opening_balance: {
      amount: override != null ? Number(override) : computed,
      is_override: override != null,
      computed_amount: computed,
      note: playerRow.wallet_opening_balance_note ?? null,
      set_by: playerRow.wallet_opening_balance_set_by ?? null,
      set_at: playerRow.wallet_opening_balance_set_at ?? null,
    },
  })
}

export async function PATCH(req: NextRequest) {
  const session = await getServerSession(authOptions)
  const user = session?.user as any
  if (!user?.isAdmin) return NextResponse.json({ error: 'Unauthorised' }, { status: 403 })

  const limited = await rateLimit(req, RATE_LIMITS.adminWrite, user.playerId)
  if (limited) return limited

  const body = await req.json().catch(() => null)
  const parsed = walletTransactionEditSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? 'Invalid request' },
      { status: 400 }
    )
  }
  const { id, edit_reason, ...changes } = parsed.data

  const supabase = createServiceClient()

  const { data: existing, error: fetchErr } = await supabase
    .from('wallet_transactions')
    .select('id, player_id, booking_id, type, amount, reason, notes, created_at, deleted_at')
    .eq('id', id)
    .single()
  if (fetchErr || !existing) {
    return NextResponse.json({ error: 'Transaction not found' }, { status: 404 })
  }
  if (existing.deleted_at) {
    return NextResponse.json({ error: 'This transaction has been deleted and can no longer be edited' }, { status: 400 })
  }

  // A row carrying booking_id is a match-fee entry — the original per-share
  // debit from POST /api/fees/apply, or an adjusting entry from a prior
  // PATCH /api/fees/apply correction (see features/post-match-scorecard.md
  // §6.1). Its amount is one player's *share* of a squad-wide split, not an
  // independent figure — editing it here would silently desync it from
  // what the rest of the squad was actually charged, with no recomputation
  // of anyone else's share. A genuine amount/type change is refused;
  // reason/notes/created_at (cosmetic, never money-moving) stay editable
  // here same as any other transaction. Compared against the *resulting*
  // value, not just whether the field was present in the request — the
  // client always resends the current type/amount alongside a reason-only
  // edit, so "field present" alone would wrongly block a cosmetic fix too.
  const wouldChangeAmount = changes.amount !== undefined && Number(changes.amount) !== Number(existing.amount)
  const wouldChangeType = changes.type !== undefined && changes.type !== existing.type
  if (existing.booking_id && (wouldChangeAmount || wouldChangeType)) {
    return NextResponse.json(
      {
        error: "This is a match fee entry — one player's share of a squad-wide split. "
          + 'Use "Correct Match Fee" on the booking page to change the amount, not this editor.',
      },
      { status: 400 }
    )
  }

  const newType = changes.type ?? existing.type
  const newAmount = changes.amount ?? Number(existing.amount)
  const oldDelta = existing.type === 'credit' ? Number(existing.amount) : -Number(existing.amount)
  const newDelta = newType === 'credit' ? newAmount : -newAmount
  const diff = newDelta - oldDelta

  // Audit row written before the correction itself — captures exactly what
  // this edit is changing away from, regardless of whether the update
  // below succeeds.
  const { error: auditErr } = await supabase.from('wallet_transaction_edits').insert({
    transaction_id: id,
    edited_by: user.email ?? '',
    edit_reason,
    old_type: existing.type,
    old_amount: existing.amount,
    old_reason: existing.reason,
    old_notes: existing.notes,
    old_created_at: existing.created_at,
  })
  if (auditErr) return NextResponse.json({ error: auditErr.message }, { status: 500 })

  const updates: Record<string, unknown> = {
    edited_at: new Date().toISOString(),
    edited_by: user.email ?? null,
  }
  if (changes.type !== undefined) updates.type = changes.type
  if (changes.amount !== undefined) updates.amount = changes.amount
  if (changes.reason !== undefined) updates.reason = changes.reason
  if (changes.notes !== undefined) updates.notes = changes.notes || null
  if (changes.created_at !== undefined) updates.created_at = changes.created_at

  const { data: updatedTx, error: txErr } = await supabase
    .from('wallet_transactions')
    .update(updates)
    .eq('id', id)
    .select()
    .single()
  if (txErr) return NextResponse.json({ error: txErr.message }, { status: 500 })

  let updatedPlayer = null
  if (diff !== 0) {
    const { data: playerRow, error: playerErr } = await supabase
      .from('players')
      .select('id, wallet_balance')
      .eq('id', existing.player_id)
      .single()
    if (playerErr || !playerRow) {
      return NextResponse.json(
        { error: 'Transaction corrected but player lookup failed — balance may be out of sync', transaction: updatedTx },
        { status: 500 }
      )
    }
    const newBalance = Number(playerRow.wallet_balance ?? 0) + diff
    const { data: savedPlayer, error: balErr } = await supabase
      .from('players')
      .update({ wallet_balance: newBalance })
      .eq('id', existing.player_id)
      .select()
      .single()
    if (balErr) {
      return NextResponse.json(
        { error: `Transaction corrected but balance sync failed: ${balErr.message}`, transaction: updatedTx },
        { status: 500 }
      )
    }
    updatedPlayer = savedPlayer

    await sendPushToPlayer(existing.player_id, {
      title: '💰 Wallet Correction',
      body: `A past transaction was corrected — new balance: ₹${newBalance}`,
      url: '/wallet',
    })
  }

  return NextResponse.json({ transaction: updatedTx, player: updatedPlayer })
}

export async function DELETE(req: NextRequest) {
  const session = await getServerSession(authOptions)
  const user = session?.user as any
  if (!user?.isAdmin) return NextResponse.json({ error: 'Unauthorised' }, { status: 403 })

  const limited = await rateLimit(req, RATE_LIMITS.adminWrite, user.playerId)
  if (limited) return limited

  const body = await req.json().catch(() => null)
  const parsed = walletTransactionDeleteSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? 'Invalid request' },
      { status: 400 }
    )
  }
  const { id, delete_reason } = parsed.data

  const supabase = createServiceClient()

  const { data: existing, error: fetchErr } = await supabase
    .from('wallet_transactions')
    .select('id, player_id, booking_id, type, amount, deleted_at')
    .eq('id', id)
    .single()
  if (fetchErr || !existing) {
    return NextResponse.json({ error: 'Transaction not found' }, { status: 404 })
  }
  if (existing.deleted_at) {
    return NextResponse.json({ error: 'This transaction has already been deleted' }, { status: 400 })
  }

  // Same reasoning as PATCH's amount/type block above — a row carrying
  // booking_id is one player's share of a squad-wide match-fee split.
  // Removing it here would silently change what that player owes for the
  // match with nothing recomputed for the rest of the squad. "Correct
  // Match Fee" on the booking page is the only path that can touch a
  // fee-split row, by recalculating and re-propagating the whole split.
  if (existing.booking_id) {
    return NextResponse.json(
      {
        error: "This is a match fee entry — one player's share of a squad-wide split. "
          + 'Use "Correct Match Fee" on the booking page instead of deleting it here.',
      },
      { status: 400 }
    )
  }

  // Reverses the row's own balance effect — mathematically identical to a
  // PATCH correction that zeroes the amount (diff = 0 - oldDelta), just
  // expressed as a deletion instead of a visible ₹0 row.
  const oldDelta = existing.type === 'credit' ? Number(existing.amount) : -Number(existing.amount)

  const { data: playerRow, error: playerErr } = await supabase
    .from('players')
    .select('id, wallet_balance')
    .eq('id', existing.player_id)
    .single()
  if (playerErr || !playerRow) {
    return NextResponse.json({ error: 'Player not found' }, { status: 404 })
  }
  const newBalance = Number(playerRow.wallet_balance ?? 0) - oldDelta

  // Soft-delete stamped first — the row (and everything it said) survives;
  // only the balance-effect reversal below is a second write. If that
  // second write fails, the transaction is still visibly flagged deleted
  // and inspectable, not silently half-gone.
  const { data: deletedTx, error: delErr } = await supabase
    .from('wallet_transactions')
    .update({ deleted_at: new Date().toISOString(), deleted_by: user.email ?? null, delete_reason })
    .eq('id', id)
    .select()
    .single()
  if (delErr) return NextResponse.json({ error: delErr.message }, { status: 500 })

  const { data: updatedPlayer, error: balErr } = await supabase
    .from('players')
    .update({ wallet_balance: newBalance })
    .eq('id', existing.player_id)
    .select()
    .single()
  if (balErr) {
    return NextResponse.json(
      { error: `Transaction deleted but balance sync failed: ${balErr.message}`, transaction: deletedTx },
      { status: 500 }
    )
  }

  await sendPushToPlayer(existing.player_id, {
    title: '💰 Wallet Entry Removed',
    body: `A transaction was removed from your wallet — new balance: ₹${newBalance}`,
    url: '/wallet',
  })

  return NextResponse.json({ transaction: deletedTx, player: updatedPlayer })
}
