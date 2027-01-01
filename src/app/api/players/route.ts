import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { createServiceClient } from '@/lib/supabase'
import { duesOverrideColumns, isDuesOverrideActive } from '@/lib/duesOverride'
import { withCricheroesPlayerId } from '@/lib/cricheroesId'
import { cricheroesUrlSchema } from '@/lib/schemas'
import { notifyAllSubscribed } from '@/lib/webpush'

function validateCricheroesUrl(url: unknown): NextResponse | null {
  if (!url) return null
  const parsed = cricheroesUrlSchema.safeParse(url)
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? 'Invalid CricHeroes URL — paste just the link, not the whole share message' },
      { status: 400 }
    )
  }
  return null
}

async function requireAdmin() {
  const session = await getServerSession(authOptions)
  const user = session?.user as any
  if (!user?.isAdmin) return NextResponse.json({ error: 'Unauthorised' }, { status: 403 })
  return null
}

// Clients see whether the override works now, not the stored flag, which stays
// true after its month ends.
function withCurrentOverride<T extends { dues_override?: boolean | null; dues_override_at?: string | null }>(p: T) {
  return { ...p, dues_override: isDuesOverrideActive(p) }
}

export async function GET() {
  // Admin only — full player list with wallet balances
  const deny = await requireAdmin()
  if (deny) return deny
  const supabase = createServiceClient()
  const { data, error } = await supabase
    .from('players')
    .select(`*, fee_exemptions(id, reason, start_date, end_date, notes)`)
    .order('name', { ascending: true })
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ players: (data ?? []).map(withCurrentOverride) })
}

export async function POST(request: Request) {
  const deny = await requireAdmin()
  if (deny) return deny
  const supabase = createServiceClient()
  const body = await request.json()
  const { name, gmail_id, whatsapp, dob, jersey_name, jersey_number,
    blood_group, primary_skill, secondary_skill, referred_by,
    inducted_on, wallet_balance, cricheroes_url } = body
  if (!name) return NextResponse.json({ error: 'name is required' }, { status: 400 })
  const urlErr = validateCricheroesUrl(cricheroes_url)
  if (urlErr) return urlErr
  const insert = await withCricheroesPlayerId({
    name,
    gmail_id: gmail_id || null,
    whatsapp: whatsapp || null,
    dob: dob || null,
    jersey_name: jersey_name || null,
    jersey_number: jersey_number || null,
    blood_group: blood_group || null,
    primary_skill: primary_skill || null,
    secondary_skill: secondary_skill || null,
    referred_by: referred_by || null,
    inducted_on: inducted_on || null,
    wallet_balance: wallet_balance ?? 0,
    cricheroes_url: cricheroes_url || null,
    is_captain: false,
  })
  const { data, error } = await supabase
    .from('players')
    .insert(insert)
    .select()
    .single()
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  // Welcome push to every subscribed player — best-effort, never fails the add.
  try {
    await notifyAllSubscribed(
      '🎉 Welcome to the Club!',
      `${data.name} just joined Spartans CC — give them a warm welcome!`,
      '/',
      data.id,
      'news_welcome'
    )
  } catch (err: any) {
    console.error('[players] welcome push error:', err?.message ?? err)
  }

  return NextResponse.json({ player: data })
}

// new
const PLAYER_COLUMNS = new Set([
  'name', 'gmail_id', 'whatsapp', 'dob', 'jersey_name', 'jersey_number',
  'blood_group', 'primary_skill', 'secondary_skill', 'cricheroes_url',
  'photo_url', 'inducted_on', 'referred_by',
  'is_captain', 'is_gc', 'is_wrangler', 'dues_override',
  // 'status' intentionally excluded — cron-managed; admin uses expel action only
  // 'wallet_balance' intentionally excluded — see security.md §10 (S-1).
  // Balance changes now only go through POST /api/wallet/transactions,
  // which writes an immutable ledger row and pushes the player a
  // notification. This route would otherwise silently drop a client-sent
  // wallet_balance anyway (not in this Set), but excluding it explicitly
  // documents that the omission is deliberate, not an oversight.
])

export async function PATCH(request: Request) {
  const deny = await requireAdmin()
  if (deny) return deny
  const supabase = createServiceClient()
  const body = await request.json()
  const { id, ...rest } = body
  if (!id) return NextResponse.json({ error: 'id is required' }, { status: 400 })

  // Strip join data (fee_exemptions etc.) — only real columns pass through
  const updates: Record<string, any> = {}
  for (const [key, value] of Object.entries(rest)) {
    if (PLAYER_COLUMNS.has(key) && value !== undefined) {
      updates[key] = value
    }
  }

  // The date decides when the override ends, so it is always set here.
  if ('dues_override' in updates) {
    if (typeof updates.dues_override !== 'boolean') {
      return NextResponse.json({ error: 'dues_override must be true or false' }, { status: 400 })
    }
    Object.assign(updates, duesOverrideColumns(updates.dues_override))
  }

  if (Object.keys(updates).length === 0) {
    return NextResponse.json({ error: 'No valid fields to update' }, { status: 400 })
  }

  const urlErr = validateCricheroesUrl(updates.cricheroes_url)
  if (urlErr) return urlErr

  const withDerivedId = await withCricheroesPlayerId(updates)

  const { data, error } = await supabase
    .from('players')
    .update(withDerivedId)
    .eq('id', id)
    .select()
    .single()
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ player: withCurrentOverride(data) })
}
