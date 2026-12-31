// Labels and values for the admin Matches read-only details view
// (MatchDetailsDialog). Pure and client-safe; formats a booking, never
// changes one. See .claude/rules/features/admin-matches-view.md §2.2.
import { effectiveMatchFee } from '@/lib/matchNextStep'

export interface DetailItem {
  label: string
  value: string
  href?: string
}

export interface DetailSection {
  title: string
  items: DetailItem[]
}

/** Links come from admins and organisers, so only plain web links are ever rendered. */
export function safeHttpUrl(url: string | null | undefined): string | undefined {
  const trimmed = url?.trim()
  return trimmed && /^https?:\/\//i.test(trimmed) ? trimmed : undefined
}

/** A timestamp shown in IST, whatever the device's time zone. */
export function formatIst(iso: string | null | undefined): string | null {
  if (!iso) return null
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  return d.toLocaleString('en-IN', {
    day: 'numeric', month: 'short', year: 'numeric',
    hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata',
  })
}

function formatDate(gameDate: string): string {
  const d = new Date(`${gameDate}T00:00:00Z`)
  if (Number.isNaN(d.getTime())) return `Invalid date (${gameDate})`
  return d.toLocaleDateString('en-IN', {
    weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
  })
}

function feeText(b: any): string {
  const fee = effectiveMatchFee(b.match_fee_override, b.tournament?.match_fee)
  if (fee == null) return 'Not set'
  const source = b.match_fee_override != null ? 'set for this match' : 'tournament default'
  return `${fee === 0 ? 'No fee' : `₹${fee}`} (${source})`
}

/**
 * Everything on record for a booking (GET /api/bookings/[id]), grouped for
 * display. A confirmed game shows its core facts even when missing ("Not
 * set"), since a gap is worth seeing; a hold only lists what it has.
 */
export function buildMatchDetails(b: any, overrides: Record<string, string> = {}): DetailSection[] {
  const confirmed = b.status === 'confirmed'
  const item = (label: string, value: string | null | undefined, opts: { href?: string; core?: boolean } = {}): DetailItem[] => {
    const text = value?.toString().trim()
    if (text) return [{ label, value: text, ...(opts.href ? { href: opts.href } : {}) }]
    return opts.core && confirmed ? [{ label, value: 'Not set' }] : []
  }

  const practice = !!b.is_practice || !!b.tournament?.is_practice
  const stage = b.stage_type === 'knockout' ? 'Knockout' : b.stage_type === 'league' ? 'League' : null
  const link = safeHttpUrl(b.cricheroes_url)

  const sections: DetailSection[] = [
    {
      title: 'Match',
      items: [
        ...item('Date', formatDate(b.game_date)),
        ...item('Slot', b.slot_time),
        ...item('Start time', b.match_time),
        ...item('Format', b.format, { core: true }),
        ...item('Opponent', b.opponent_name, { core: true }),
        ...item('Tournament', b.tournament?.name, { core: true }),
        ...item('Stage', [stage, b.match_stage].filter(Boolean).join(' · '), { core: true }),
        ...(practice ? item('Practice game', 'Yes') : []),
        ...item('Captain', b.captain?.name ?? b.tournament?.captains?.name, { core: true }),
        ...item('Ground', b.ground?.name ?? b.venue, { core: true, href: safeHttpUrl(b.ground?.maps_url) }),
        ...(confirmed ? item('Match fee', feeText(b)) : []),
      ],
    },
    {
      title: 'CricHeroes',
      items: [
        ...item('Match ID', b.match_id, { core: true }),
        ...item('Match link', link ? 'View on CricHeroes' : b.cricheroes_url, { core: true, href: link }),
      ],
    },
    {
      title: confirmed ? 'Organiser' : 'Reservation',
      items: [
        ...(confirmed ? [] : item('Reason', b.block_reason)),
        ...(confirmed ? [] : item('Held until', formatIst(b.reserved_until))),
        ...item('Organiser', b.organiser_name),
        ...item('Organiser phone', b.organiser_phone),
      ],
    },
    {
      title: 'Notes and history',
      items: [
        ...item('Notes', b.notes),
        ...Object.entries(overrides).flatMap(([rule, reason]) => item(`${rule} override`, reason)),
        ...item('Added', formatIst(b.created_at)),
        ...item('Last updated', formatIst(b.updated_at)),
      ],
    },
  ]
  return sections.filter(s => s.items.length > 0)
}

/** Heading for the view: who we play, else what the slot is held for. */
export function matchDetailsTitle(b: {
  status: string; opponent_name?: string | null; tournament_name?: string | null; block_reason?: string | null
}): string {
  if (b.opponent_name?.trim()) return `vs ${b.opponent_name.trim()}`
  if (b.status === 'soft_block') return b.block_reason || b.tournament_name || 'Reserved slot'
  return b.tournament_name || 'Match details'
}
