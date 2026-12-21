import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { createServiceClient } from '@/lib/supabase'
import type { PitchType } from '@/types'

const PITCH_TYPES: PitchType[] = ['Matted', 'Astro', 'Turf']

// Absent/null/'' means "not set" (a tournament doesn't have to be
// classified up front); anything else must be one of PITCH_TYPES — never
// trusts the client further than that, so an invalid value 400s here
// rather than hitting the DB's own CHECK constraint and surfacing a raw
// 500. See features/team-stats.md §6.
function isValidPitchType(v: unknown): v is PitchType | null | '' | undefined {
  return v === undefined || v === null || v === '' || (typeof v === 'string' && (PITCH_TYPES as string[]).includes(v))
}

async function requireAdmin() {
  const session = await getServerSession(authOptions)
  const user = session?.user as any
  if (!user?.isAdmin) return NextResponse.json({ error: 'Unauthorised' }, { status: 403 })
  return null
}

export async function GET() {
  // Public — needed by booking form, fixtures page, and /schedule
  const supabase = createServiceClient()
  const { data, error } = await supabase
    .from('tournaments')
    .select('*, captains!tournaments_captain_id_fkey(id, name, players(cricheroes_url, whatsapp))')
    .order('name', { ascending: true })
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ tournaments: data ?? [] })
}

export async function POST(request: Request) {
  const deny = await requireAdmin()
  if (deny) return deny
  const supabase = createServiceClient()
  const body = await request.json()
  // vibe-security: explicitly exclude vc_captain_id — deprecated, never written
  const { vc_captain_id: _dropped, ...safeBody } = body
  const {
    name, organiser_name, organiser_contact, ball_type = 'red', ground_id,
    total_league_games, cricheroes_points_table_url, match_fee, captain_id,
    intended_formats, tentative_start_date, pitch_type, is_one_day,
  } = safeBody
  if (!name?.trim()) return NextResponse.json({ error: 'name is required' }, { status: 400 })
  if (!isValidPitchType(pitch_type)) {
    return NextResponse.json({ error: 'pitch_type must be Matted, Astro or Turf' }, { status: 400 })
  }
  if (is_one_day != null && typeof is_one_day !== 'boolean') {
    return NextResponse.json({ error: 'is_one_day must be a boolean' }, { status: 400 })
  }

  // vibe-security: verify captain exists and is active if provided
  if (captain_id) {
    const { data: cap } = await supabase
      .from('captains')
      .select('id, active')
      .eq('id', captain_id)
      .single()
    if (!cap) return NextResponse.json({ error: 'Captain not found' }, { status: 400 })
    if (!cap.active) return NextResponse.json({ error: 'Captain is not active' }, { status: 400 })
  }

  const { data, error } = await supabase
    .from('tournaments')
    .insert({
      name: name.trim(),
      organiser_name: organiser_name || null,
      organiser_contact: organiser_contact || null,
      ball_type,
      ground_id: ground_id || null,
      active: true,
      total_league_games: total_league_games ?? null,
      cricheroes_points_table_url: cricheroes_points_table_url || null,
      match_fee: match_fee ?? null,
      captain_id: captain_id || null,
      intended_formats: Array.isArray(intended_formats) && intended_formats.length ? intended_formats : null,
      tentative_start_date: tentative_start_date || null,
      pitch_type: pitch_type || null,
      is_one_day: is_one_day ?? false,
    })
    .select('*, captains!tournaments_captain_id_fkey(id, name, players(cricheroes_url, whatsapp))')
    .single()
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ tournament: data })
}

export async function PATCH(request: Request) {
  const deny = await requireAdmin()
  if (deny) return deny
  const supabase = createServiceClient()
  const body = await request.json()
  // vibe-security: strip vc_captain_id — deprecated, never written
  const { id, vc_captain_id: _dropped, ...updates } = body
  if (!id) return NextResponse.json({ error: 'id is required' }, { status: 400 })
  if ('pitch_type' in updates) {
    if (!isValidPitchType(updates.pitch_type)) {
      return NextResponse.json({ error: 'pitch_type must be Matted, Astro or Turf' }, { status: 400 })
    }
    updates.pitch_type = updates.pitch_type || null
  }
  if ('is_one_day' in updates && typeof updates.is_one_day !== 'boolean') {
    return NextResponse.json({ error: 'is_one_day must be a boolean' }, { status: 400 })
  }

  if ('awaiting_next_stage_since' in updates) {
    const v = updates.awaiting_next_stage_since
    if (v === null || v === '' || v === undefined) updates.awaiting_next_stage_since = null
    else if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v) || isNaN(Date.parse(v))) {
      return NextResponse.json({ error: 'awaiting_next_stage_since must be a YYYY-MM-DD date or null' }, { status: 400 })
    }
  }

  // completed_at is an explicit admin decision (never automatic): a
  // YYYY-MM-DD date, or null/'' to reopen. See features/tournament-planner.md §12.
  if ('completed_at' in updates) {
    const v = updates.completed_at
    if (v === null || v === '' || v === undefined) updates.completed_at = null
    else if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v) || isNaN(Date.parse(v))) {
      return NextResponse.json({ error: 'completed_at must be a YYYY-MM-DD date or null' }, { status: 400 })
    }
  }

  // vibe-security: validate captain if being changed
  if (updates.captain_id) {
    const { data: cap } = await supabase
      .from('captains')
      .select('id, active')
      .eq('id', updates.captain_id)
      .single()
    if (!cap) return NextResponse.json({ error: 'Captain not found' }, { status: 400 })
    if (!cap.active) return NextResponse.json({ error: 'Captain is not active' }, { status: 400 })
  }
  // Allow explicitly setting captain_id to null (removing captain from tournament)

  const { data, error } = await supabase
    .from('tournaments')
    .update(updates)
    .eq('id', id)
    .select('*, captains!tournaments_captain_id_fkey(id, name, players(cricheroes_url, whatsapp))')
    .single()
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ tournament: data })
}
