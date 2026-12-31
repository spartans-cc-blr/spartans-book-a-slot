'use client'

// Read-only details of one match, opened from a row of the admin Matches
// list. Only ever issues GET requests: every change still goes through the
// Edit page. See .claude/rules/features/admin-matches-view.md §2.2.

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Dialog } from '@/components/ui/Dialog'
import { buildMatchDetails, formatIst, matchDetailsTitle, type DetailSection } from '@/lib/matchDetails'
import type { DashboardBookingRow } from '@/components/admin/DashboardBookingsTabs'

interface SquadPlayer {
  player_id:  string
  status:     string
  is_captain: boolean
  is_vc:      boolean
  is_wk:      boolean
  match_role: string | null
  players:    { name: string } | null
}

interface PostMatch {
  upload: {
    status: string; uploaded_at: string | null; uploaded_by_name: string | null; error_message: string | null
    fees_applied_at: string | null; fees_reconciled_externally: boolean
  } | null
  stats: {
    match_result: string | null
    team_total: number | null; team_wickets: number | null; team_overs: number | null
    opponent_total: number | null; opponent_wickets: number | null; opponent_overs: number | null
  } | null
  waivers:      { player_id: string; name: string; units: number; reason: string }[]
  feeBreakdown: { player_id: string; name: string; amount: number }[]
}

// `null` = that part failed to load; the rest of the view still shows.
interface Loaded {
  title:     string
  sections:  DetailSection[]
  squad:     SquadPlayer[] | null
  postMatch: PostMatch | null
}

const UPLOAD_LABEL: Record<string, string> = {
  pending_parse: 'Uploaded, not parsed yet', parsed: 'Parsed, not synced yet', synced: 'Synced', fees_applied: 'Synced, fees applied',
}
const SQUAD_STATUS_LABEL: Record<string, string> = {
  draft: 'Draft', pending_approval: 'Pending approval', approved: 'Approved', announced: 'Announced',
}
const MATCH_ROLE_LABEL: Record<string, string> = { bat: 'BAT', bowl: 'BOWL', bat_ar: 'BAT-AR', bowl_ar: 'BOWL-AR' }

const mutedCls = 'font-rajdhani text-sm text-[#78716C] dark:text-zinc-400'
const textCls  = 'font-rajdhani text-sm text-[#1C1917] dark:text-parchment'
const linkCls  = 'text-amber-700 dark:text-gold underline underline-offset-2'
const btnCls   = 'font-rajdhani text-sm font-bold tracking-wide border border-[#D4C9B0] dark:border-ink-5 hover:border-gold-dim text-[#57534E] dark:text-zinc-300 px-4 py-2 rounded transition-colors'

async function getJson(url: string, signal: AbortSignal) {
  const res = await fetch(url, { signal })
  const data = await res.json()
  if (!res.ok || data.error) throw new Error(data.error ?? 'Request failed')
  return data
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="border-t border-[#E2DACE] dark:border-ink-5 pt-4 first:border-t-0 first:pt-0">
      <h3 className="font-rajdhani text-xs font-bold tracking-widest uppercase text-[#78716C] dark:text-zinc-400 mb-2">{title}</h3>
      {children}
    </section>
  )
}

function Items({ section }: { section: DetailSection }) {
  return (
    <dl className="grid grid-cols-[7.5rem_1fr] gap-x-3 gap-y-1.5">
      {section.items.map(i => (
        <div key={i.label} className="contents">
          <dt className={mutedCls}>{i.label}</dt>
          <dd className={`${i.value === 'Not set' ? mutedCls : textCls} min-w-0 break-words whitespace-pre-wrap`}>
            {i.href
              ? <a href={i.href} target="_blank" rel="noopener noreferrer" className={linkCls}>{i.value}</a>
              : i.value}
          </dd>
        </div>
      ))}
    </dl>
  )
}

function SquadSection({ squad }: { squad: SquadPlayer[] | null }) {
  if (!squad) return <Section title="Squad"><p className={mutedCls}>Couldn’t load the squad.</p></Section>
  if (squad.length === 0) return <Section title="Squad"><p className={mutedCls}>No squad picked yet.</p></Section>
  return (
    <Section title={`Squad (${squad.length}) · ${SQUAD_STATUS_LABEL[squad[0].status] ?? squad[0].status}`}>
      <ul className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1">
        {squad.map(p => {
          const tags = [
            p.is_captain && 'C', p.is_vc && 'VC', p.is_wk && 'WK',
            p.match_role && (MATCH_ROLE_LABEL[p.match_role] ?? p.match_role),
          ].filter(Boolean).join(', ')
          return (
            <li key={p.player_id} className={textCls}>
              {p.players?.name ?? 'Unknown'}
              {tags && <span className="text-[#78716C] dark:text-zinc-400"> ({tags})</span>}
            </li>
          )
        })}
      </ul>
    </Section>
  )
}

function score(total: number | null, wickets: number | null, overs: number | null): string {
  return `${total ?? '—'}/${wickets ?? '—'} (${overs ?? '—'} ov)`
}

function PostMatchSections({ postMatch, bookingId }: { postMatch: PostMatch | null; bookingId: string }) {
  if (!postMatch) return <Section title="Scorecard and fees"><p className={mutedCls}>Couldn’t load the scorecard and fees.</p></Section>
  const { upload, stats, waivers, feeBreakdown } = postMatch
  const uploaded = formatIst(upload?.uploaded_at)
  const applied = formatIst(upload?.fees_applied_at)
  return (
    <>
      <Section title="Scorecard">
        <p className={upload ? textCls : mutedCls}>
          {upload ? (UPLOAD_LABEL[upload.status] ?? upload.status) : 'No scorecard uploaded yet.'}
        </p>
        {upload && (upload.uploaded_by_name || uploaded) && (
          <p className={mutedCls}>
            Uploaded{upload.uploaded_by_name ? ` by ${upload.uploaded_by_name}` : ''}{uploaded ? `, ${uploaded}` : ''}
          </p>
        )}
        {upload?.error_message && <p className="font-rajdhani text-sm text-red-700 dark:text-red-400">⚠ {upload.error_message}</p>}
        {stats && (
          <div className="mt-2">
            <p className={`${textCls} font-semibold`}>{stats.match_result ?? 'Result pending'}</p>
            <p className={textCls}>Spartans {score(stats.team_total, stats.team_wickets, stats.team_overs)}</p>
            <p className={textCls}>Opponent {score(stats.opponent_total, stats.opponent_wickets, stats.opponent_overs)}</p>
            <Link href={`/matches/history/${bookingId}`} className={`font-rajdhani text-sm ${linkCls}`}>View full scorecard</Link>
          </div>
        )}
      </Section>
      {(upload?.status === 'fees_applied' || upload?.fees_reconciled_externally || waivers.length > 0) && (
        <Section title="Match fees">
          {upload?.fees_reconciled_externally && <p className={textCls}>Collected outside the Hub</p>}
          {upload?.status === 'fees_applied' && (
            <p className={textCls}>
              Applied{applied ? ` ${applied}` : ''}
              {feeBreakdown.length > 0 && `: ₹${feeBreakdown.reduce((sum, r) => sum + r.amount, 0)} from ${feeBreakdown.length} players`}
            </p>
          )}
          {feeBreakdown.length > 0 && (
            <ul className="mt-1.5 space-y-0.5">
              {feeBreakdown.map(r => (
                <li key={r.player_id} className={`${textCls} flex justify-between gap-3`}><span>{r.name}</span><span>₹{r.amount}</span></li>
              ))}
            </ul>
          )}
          {waivers.map(w => (
            <p key={w.player_id} className={`${mutedCls} mt-1`}>{w.name}: {w.units} share{w.units === 1 ? '' : 's'}, {w.reason}</p>
          ))}
        </Section>
      )}
    </>
  )
}

export function MatchDetailsDialog({ row, open, onClose }: {
  // Stays set while the dialog plays its exit animation.
  row: DashboardBookingRow | null
  open: boolean
  onClose: () => void
}) {
  const [loaded, setLoaded]   = useState<Loaded | null>(null)
  const [error, setError]     = useState('')
  const [attempt, setAttempt] = useState(0)
  const id = row?.id
  const confirmed = row?.status === 'confirmed'

  // Refetched on every open, so the view is never staler than the click.
  useEffect(() => {
    if (!open || !id) return
    const ctrl = new AbortController()
    setLoaded(null)
    setError('')
    Promise.all([
      getJson(`/api/bookings/${id}`, ctrl.signal),
      // A hold has no squad, scorecard or fees to show.
      confirmed ? getJson(`/api/squad?booking_id=${id}`, ctrl.signal).then(d => d.squad ?? []).catch(() => null) : [],
      confirmed ? getJson(`/api/admin/matches/${id}/post-match`, ctrl.signal).catch(() => null) : null,
    ])
      .then(([detail, squad, postMatch]) => {
        if (ctrl.signal.aborted) return
        const b = detail.booking
        setLoaded({
          title: matchDetailsTitle({ ...b, tournament_name: b.tournament?.name }),
          sections: buildMatchDetails(b, detail.overrides),
          squad, postMatch,
        })
      })
      .catch(() => { if (!ctrl.signal.aborted) setError('Couldn’t load this match.') })
    return () => ctrl.abort()
  }, [open, id, confirmed, attempt])

  if (!row) return null

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="lg"
      manageFocus
      title={loaded?.title ?? matchDetailsTitle(row)}
      actions={
        <>
          <button type="button" onClick={onClose} className={btnCls}>Close</button>
          <Link href={`/admin/bookings/${row.id}`} className={btnCls}>Edit</Link>
        </>
      }
    >
      {error ? (
        <div role="alert">
          <p className="font-rajdhani text-sm text-red-700 dark:text-red-400 mb-3">{error}</p>
          <button type="button" onClick={() => setAttempt(n => n + 1)} className={btnCls}>Try again</button>
        </div>
      ) : !loaded ? (
        <p role="status" className={`${mutedCls} text-center py-8`}>Loading…</p>
      ) : (
        <div className="space-y-4">
          <p className={textCls}>
            <strong>{confirmed ? 'Confirmed' : row.status === 'soft_block' ? 'Reserved, not confirmed' : row.status}</strong>
            {row.next_step && <span className="text-[#78716C] dark:text-zinc-400"> · Next: {row.next_step.label}</span>}
          </p>
          {loaded.sections.map(s => <Section key={s.title} title={s.title}><Items section={s} /></Section>)}
          {confirmed && <SquadSection squad={loaded.squad} />}
          {confirmed && <PostMatchSections postMatch={loaded.postMatch} bookingId={row.id} />}
        </div>
      )}
    </Dialog>
  )
}
