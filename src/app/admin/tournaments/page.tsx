'use client'

import { useState, useEffect } from 'react'
import type { PitchType } from '@/types'

const PITCH_TYPES: PitchType[] = ['Matted', 'Astro', 'Turf']

type Ground = { id: string; name: string }
type Captain = { id: string; name: string }
type Tournament = {
  id: string
  name: string
  organiser_name: string | null
  organiser_contact: string | null
  ball_type: 'red' | 'white' | 'pink'
  ground_id: string | null
  active: boolean
  created_at: string
  total_league_games: number | null
  cricheroes_points_table_url: string | null
  match_fee: number | null
  captain_id: string | null
  captains: Captain | null
  organiser_self_service: boolean
  // Declared up front so slot-target/suggestion engines don't have to guess
  // (both T20 and T30) before this tournament's first booking exists — see
  // features/tournament-planner.md §3.1.
  intended_formats: ('T20' | 'T30')[] | null
  // Expected start date — anchors and sizes the suggestion window before
  // this tournament's first booking exists. See features/tournament-planner.md §3.2.
  tentative_start_date: string | null
  // Matted / Astro / Turf — a tournament runs on one surface for its whole
  // duration, unlike a ground, which can be resurfaced over time. See
  // features/team-stats.md §6.
  pitch_type: PitchType | null
  // Every game played on one day (festival / holiday cups). See features/team-stats.md §4.1.
  is_one_day: boolean
}

const BALL_LABELS = { red: '🔴 Red', white: '⚪ White', pink: '🩷 Pink' }

export default function AdminTournamentsPage() {
  const [tournaments, setTournaments] = useState<Tournament[]>([])
  const [grounds,     setGrounds]     = useState<Ground[]>([])
  const [captains,    setCaptains]    = useState<Captain[]>([])
  const [loading,     setLoading]     = useState(true)
  const [editingId,   setEditingId]   = useState<string | null>(null)
  const [editForm,    setEditForm]    = useState<Partial<Tournament> & { captain_id?: string }>({})
  const [showAdd,     setShowAdd]     = useState(false)
  const [addForm,     setAddForm]     = useState({
    name: '', organiser_name: '', organiser_contact: '', cricheroes_points_table_url: '',
    ball_type: 'white' as 'red'|'white'|'pink', ground_id: '',
    total_league_games: '' as string, match_fee: '' as string, captain_id: '',
    intended_formats: [] as ('T20' | 'T30')[], tentative_start_date: '',
    pitch_type: '' as PitchType | '', is_one_day: false,
  })
  const [saving,      setSaving]      = useState(false)
  const [error,       setError]       = useState('')

  useEffect(() => {
    Promise.all([
      fetch('/api/tournaments').then(r => r.json()),
      fetch('/api/grounds').then(r => r.json()),
      fetch('/api/captains').then(r => r.json()),
    ]).then(([t, g, c]) => {
      setTournaments(t.tournaments ?? [])
      setGrounds(g.grounds ?? [])
      setCaptains(c.captains ?? [])
      setLoading(false)
    })
  }, [])

  function startEdit(t: Tournament) {
    setEditingId(t.id)
    setEditForm({
      name: t.name, organiser_name: t.organiser_name ?? '',
      organiser_contact: t.organiser_contact ?? '',
      cricheroes_points_table_url: t.cricheroes_points_table_url ?? '',
      ball_type: t.ball_type, ground_id: t.ground_id ?? '',
      active: t.active, total_league_games: t.total_league_games,
      match_fee: t.match_fee, captain_id: t.captain_id ?? '',
      organiser_self_service: t.organiser_self_service,
      intended_formats: t.intended_formats ?? [],
      tentative_start_date: t.tentative_start_date ?? '',
      pitch_type: t.pitch_type,
      is_one_day: t.is_one_day,
    })
    setError('')
  }

  async function saveEdit(id: string) {
    setSaving(true)
    setError('')
    const res = await fetch('/api/tournaments', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id, ...editForm,
        ground_id: editForm.ground_id || null,
        total_league_games: editForm.total_league_games
          ? parseInt(editForm.total_league_games as unknown as string, 10)
          : null,
        match_fee: editForm.match_fee ? parseInt(editForm.match_fee as unknown as string) : null,
        captain_id: editForm.captain_id || null,
        intended_formats: editForm.intended_formats?.length ? editForm.intended_formats : null,
        tentative_start_date: editForm.tentative_start_date || null,
      }),
    })
    if (res.ok) {
      const d = await res.json()
      setTournaments(prev => prev.map(t => t.id === id ? d.tournament : t))
      setEditingId(null)
    } else {
      const d = await res.json().catch(() => ({}))
      setError(d.error ?? 'Failed to save.')
    }
    setSaving(false)
  }

  async function toggleActive(t: Tournament) {
    const res = await fetch('/api/tournaments', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: t.id, active: !t.active }),
    })
    if (res.ok) {
      const d = await res.json()
      setTournaments(prev => prev.map(x => x.id === t.id ? d.tournament : x))
    }
  }

  async function handleAdd() {
    if (!addForm.name.trim()) return
    setSaving(true)
    setError('')
    const res = await fetch('/api/tournaments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...addForm,
        ground_id: addForm.ground_id || null,
        total_league_games: addForm.total_league_games ? parseInt(addForm.total_league_games, 10) : null,
        match_fee: addForm.match_fee ? parseInt(addForm.match_fee) : null,
        captain_id: addForm.captain_id || null,
        intended_formats: addForm.intended_formats.length ? addForm.intended_formats : null,
        tentative_start_date: addForm.tentative_start_date || null,
      }),
    })
    if (res.ok) {
      const d = await res.json()
      setTournaments(prev => [d.tournament, ...prev])
      setShowAdd(false)
      setAddForm({
        name: '', organiser_name: '', organiser_contact: '', ball_type: 'white',
        ground_id: '', total_league_games: '', cricheroes_points_table_url: '',
        match_fee: '', captain_id: '', intended_formats: [], tentative_start_date: '',
        pitch_type: '', is_one_day: false,
      })
    } else {
      const d = await res.json().catch(() => ({}))
      setError(d.error ?? 'Failed to add tournament.')
    }
    setSaving(false)
  }

  const groundName = (id: string | null) => grounds.find(g => g.id === id)?.name ?? '—'

  function toggleFormatIn(current: ('T20' | 'T30')[], f: 'T20' | 'T30'): ('T20' | 'T30')[] {
    return current.includes(f) ? current.filter(x => x !== f) : [...current, f]
  }

  return (
    <div>
      <div className="mb-6 flex items-center justify-between">
        <div>
          <h1 className="font-cinzel text-xl font-bold text-amber-700 dark:text-gold">Tournaments</h1>
          <p className="font-rajdhani text-[#78716C] dark:text-zinc-500 text-sm mt-1">Manage tournaments — ball type, ground, organiser details.</p>
        </div>
        <button onClick={() => { setShowAdd(v => !v); setError('') }}
          className="font-rajdhani text-xs font-bold tracking-wide bg-crimson hover:bg-crimson-dark text-white px-3 py-1.5 rounded transition-colors">
          {showAdd ? '✕ Cancel' : '＋ Add Tournament'}
        </button>
      </div>

      {/* Add form */}
      {showAdd && (
        <div className="bg-white dark:bg-ink-3 border border-[#D4C9B0] dark:border-ink-5 rounded p-5 mb-6 space-y-4">
          <h2 className="font-cinzel text-sm text-amber-700 dark:text-gold font-semibold">New Tournament</h2>
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="form-label">Tournament Name <span className="text-crimson">*</span></label>
              <input value={addForm.name} onChange={e => setAddForm(f => ({ ...f, name: e.target.value }))}
                placeholder="e.g. Lakeview RCG Edition 12" className="form-input" />
            </div>
            <div>
              <label className="form-label">Captain</label>
              <select value={addForm.captain_id} onChange={e => setAddForm(f => ({ ...f, captain_id: e.target.value }))} className="form-input">
                <option value="">Select captain...</option>
                {captains.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
              <p className="font-rajdhani text-xs text-[#78716C] dark:text-zinc-600 mt-1">
                The captain who owns this tournament. Auto-fills on new bookings.
              </p>
            </div>
            <div>
              <label className="form-label">Organiser Name</label>
              <input value={addForm.organiser_name} onChange={e => setAddForm(f => ({ ...f, organiser_name: e.target.value }))}
                placeholder="e.g. Ravi Kumar" className="form-input" />
            </div>
            <div>
              <label className="form-label">Organiser WhatsApp</label>
              <input value={addForm.organiser_contact} onChange={e => setAddForm(f => ({ ...f, organiser_contact: e.target.value }))}
                placeholder="e.g. 919876543210" className="form-input" />
            </div>
            <div>
              <label className="form-label">CricHeroes Points Table URL</label>
              <input
                type="url"
                value={addForm.cricheroes_points_table_url}
                onChange={e => setAddForm(f => ({ ...f, cricheroes_points_table_url: e.target.value }))}
                placeholder="https://cricheroes.in/tournament/..."
                className="form-input"
              />
              <p className="text-xs text-[#78716C] dark:text-zinc-500 mt-1">
                Players will see this as a link on the fixture card tournament name.
              </p>
            </div>
            <div>
              <label className="form-label">Total League Games</label>
              <input
                type="number" min="1" max="30"
                value={addForm.total_league_games}
                onChange={e => setAddForm(f => ({ ...f, total_league_games: e.target.value }))}
                placeholder="e.g. 9"
                className="form-input w-24"
              />
              <p className="font-rajdhani text-xs text-[#78716C] dark:text-zinc-600 mt-1">
                League games only — knockouts added separately if Spartans qualify.
              </p>
            </div>
            <div>
              <label className="form-label">Intended Format</label>
              <div className="flex gap-2">
                {(['T20', 'T30'] as const).map(fmt => (
                  <button key={fmt} type="button"
                    onClick={() => setAddForm(f => ({ ...f, intended_formats: toggleFormatIn(f.intended_formats, fmt) }))}
                    className={`flex-1 py-2 rounded border font-rajdhani text-xs font-bold uppercase tracking-wide transition-colors
                      ${addForm.intended_formats.includes(fmt) ? 'border-gold bg-gold/10 text-amber-700 dark:text-gold' : 'border-[#D4C9B0] dark:border-ink-5 bg-parchment-2 dark:bg-ink-4 text-[#78716C] dark:text-zinc-500 hover:border-gold-dim'}`}>
                    {fmt}
                  </button>
                ))}
              </div>
              <p className="font-rajdhani text-xs text-[#78716C] dark:text-zinc-600 mt-1">
                Optional — declares the format up front so slot targets/suggestions
                don&apos;t fall back to both T20 and T30 before the first game is booked.
                Ignored once a real booking exists (its own format wins then).
              </p>
            </div>
            <div>
              <label className="form-label">Tentative Start Date</label>
              <input
                type="date"
                value={addForm.tentative_start_date}
                onChange={e => setAddForm(f => ({ ...f, tentative_start_date: e.target.value }))}
                className="form-input"
              />
              <p className="font-rajdhani text-xs text-[#78716C] dark:text-zinc-600 mt-1">
                Optional — a future date anchors suggested slots to start from
                there instead of today, and (with Total League Games set) extends
                the suggestion window to roughly games ÷ 2 months out. Ignored
                once a real booking exists.
              </p>
            </div>
            <div>
              <label className="form-label">Pitch Type</label>
              <select value={addForm.pitch_type} onChange={e => setAddForm(f => ({ ...f, pitch_type: e.target.value as PitchType | '' }))} className="form-input">
                <option value="">Not set</option>
                {PITCH_TYPES.map(p => <option key={p} value={p}>{p}</option>)}
              </select>
              <p className="font-rajdhani text-xs text-[#78716C] dark:text-zinc-600 mt-1">
                Optional — this tournament's own playing surface, for the Team
                Record filter/split. Not meaningful for a practice tournament.
              </p>
            </div>
            <div className="flex items-start gap-2 pt-1">
                <input type="checkbox" id="one-day-add" checked={addForm.is_one_day} onChange={e => setAddForm(f => ({ ...f, is_one_day: e.target.checked }))} className="mt-1 accent-gold" />
                <label htmlFor="one-day-add" className="font-rajdhani text-sm text-[#57534E] dark:text-zinc-400">
                  ☀️ One Day Tournament — every game is played on a single day (festival / holiday cups). Feeds Team Record&apos;s One Day / Regular filter and split.
                </label>
              </div>
            <div>
              <label className="form-label">Organiser Fee (₹ total per match)</label>
              <input
                type="number" min="0"
                value={addForm.match_fee}
                onChange={e => setAddForm(f => ({ ...f, match_fee: e.target.value }))}
                placeholder="e.g. 1500"
                className="form-input w-32"
              />
              <p className="font-rajdhani text-xs text-[#78716C] dark:text-zinc-600 mt-1">
                Total fee paid to organiser per match. Divided by non-exempt squad members.
              </p>
            </div>
            <div>
              <label className="form-label">Ground</label>
              <select value={addForm.ground_id} onChange={e => setAddForm(f => ({ ...f, ground_id: e.target.value }))} className="form-input">
                <option value="">None</option>
                {grounds.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
              </select>
            </div>
            <div>
              <label className="form-label">Ball Type</label>
              <div className="flex gap-2">
                {(['red', 'white', 'pink'] as const).map(b => (
                  <button key={b} onClick={() => setAddForm(f => ({ ...f, ball_type: b }))}
                    className={`flex-1 py-2 rounded border font-rajdhani text-xs font-bold uppercase tracking-wide transition-colors
                      ${addForm.ball_type === b ? 'border-gold bg-gold/10 text-amber-700 dark:text-gold' : 'border-[#D4C9B0] dark:border-ink-5 bg-parchment-2 dark:bg-ink-4 text-[#78716C] dark:text-zinc-500 hover:border-gold-dim'}`}>
                    {BALL_LABELS[b]}
                  </button>
                ))}
              </div>
            </div>
          </div>
          {error && <p className="font-rajdhani text-xs text-red-700 dark:text-red-400">{error}</p>}
          <button onClick={handleAdd} disabled={!addForm.name.trim() || saving}
            className="font-rajdhani text-xs font-bold tracking-wide bg-crimson hover:bg-crimson-dark disabled:opacity-40 text-white px-4 py-2 rounded transition-colors">
            {saving ? 'Adding...' : '＋ Add Tournament'}
          </button>
        </div>
      )}

      {/* Table */}
      <div className="bg-white dark:bg-ink-3 border border-[#D4C9B0] dark:border-ink-5 rounded overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="border-b border-[#D4C9B0] dark:border-ink-5 bg-parchment-2 dark:bg-ink-4">
                {['Tournament', 'Captain', 'Organiser', 'Ball', 'Ground', 'Status', ''].map(h => (
                  <th key={h} className="font-rajdhani text-[10px] font-bold tracking-[2px] uppercase text-[#78716C] dark:text-zinc-600 px-4 py-2.5 text-left whitespace-nowrap">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {loading && (
                <tr><td colSpan={7} className="px-4 py-8 text-center font-rajdhani text-[#78716C] dark:text-zinc-600 text-sm">Loading...</td></tr>
              )}
              {!loading && tournaments.length === 0 && (
                <tr><td colSpan={7} className="px-4 py-8 text-center font-rajdhani text-[#78716C] dark:text-zinc-600 text-sm">No tournaments yet.</td></tr>
              )}
              {tournaments.map(t => (
                <tr key={t.id} className="border-b border-[#E2DACE] dark:border-ink-4 hover:bg-parchment-2 dark:hover:bg-ink-4 transition-colors">
                  {editingId === t.id ? (
                    <td colSpan={7} className="px-4 py-4">
                      <div className="grid sm:grid-cols-2 gap-3">
                        <div>
                          <label className="form-label">Name</label>
                          <input value={editForm.name ?? ''} onChange={e => setEditForm(f => ({ ...f, name: e.target.value }))} className="form-input" />
                        </div>
                        <div>
                          <label className="form-label">Captain</label>
                          <select
                            value={editForm.captain_id ?? ''}
                            onChange={e => setEditForm(f => ({ ...f, captain_id: e.target.value }))}
                            className="form-input"
                          >
                            <option value="">None</option>
                            {captains.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                          </select>
                        </div>
                        <div>
                          <label className="form-label">Organiser Name</label>
                          <input value={editForm.organiser_name ?? ''} onChange={e => setEditForm(f => ({ ...f, organiser_name: e.target.value }))} className="form-input" />
                        </div>
                        <div>
                          <label className="form-label">Organiser WhatsApp</label>
                          <input value={editForm.organiser_contact ?? ''} onChange={e => setEditForm(f => ({ ...f, organiser_contact: e.target.value }))} className="form-input" />
                        </div>
                        <div>
                         <label className="form-label">CricHeroes Points Table URL</label>
                           <input
                            type="url"
                            value={editForm.cricheroes_points_table_url ?? ''}
                            onChange={e => setEditForm(f => ({ ...f, cricheroes_points_table_url: e.target.value }))}
                            placeholder="https://cricheroes.in/tournament/..."
                            className="form-input"
                          />
                        </div>
                        <div className="flex items-center gap-2 pt-1">
                          <input
                            type="checkbox"
                            id={`self-service-${t.id}`}
                            checked={editForm.organiser_self_service ?? false}
                            onChange={e => setEditForm(f => ({ ...f, organiser_self_service: e.target.checked }))}
                          />
                          <label htmlFor={`self-service-${t.id}`} className="font-rajdhani text-sm text-[#57534E] dark:text-zinc-400">
                            Allow organiser self-service reservations on the public share page
                          </label>
                        </div>
                        <div>
                          <label className="form-label">Total League Games</label>
                          <input
                            type="number" min="1" max="30"
                            value={editForm.total_league_games ?? ''}
                            onChange={e => setEditForm(f => ({ ...f, total_league_games: e.target.value ? parseInt(e.target.value, 10) : null }))}
                             placeholder="e.g. 9"
                             className="form-input w-24"
                           />
                         </div>
                        <div>
                          <label className="form-label">Intended Format</label>
                          <div className="flex gap-2">
                            {(['T20', 'T30'] as const).map(fmt => (
                              <button key={fmt} type="button"
                                onClick={() => setEditForm(f => ({ ...f, intended_formats: toggleFormatIn(f.intended_formats ?? [], fmt) }))}
                                className={`flex-1 py-2 rounded border font-rajdhani text-xs font-bold uppercase tracking-wide transition-colors
                                  ${(editForm.intended_formats ?? []).includes(fmt) ? 'border-gold bg-gold/10 text-amber-700 dark:text-gold' : 'border-[#D4C9B0] dark:border-ink-5 bg-parchment-2 dark:bg-ink-4 text-[#78716C] dark:text-zinc-500 hover:border-gold-dim'}`}>
                                {fmt}
                              </button>
                            ))}
                          </div>
                          <p className="font-rajdhani text-xs text-[#78716C] dark:text-zinc-600 mt-1">
                            Only matters while this tournament has zero confirmed bookings.
                          </p>
                        </div>
                        <div>
                          <label className="form-label">Tentative Start Date</label>
                          <input
                            type="date"
                            value={editForm.tentative_start_date ?? ''}
                            onChange={e => setEditForm(f => ({ ...f, tentative_start_date: e.target.value }))}
                            className="form-input"
                          />
                          <p className="font-rajdhani text-xs text-[#78716C] dark:text-zinc-600 mt-1">
                            Only matters while this tournament has zero confirmed bookings.
                          </p>
                        </div>
                        <div>
                          <label className="form-label">Pitch Type</label>
                          <select value={editForm.pitch_type ?? ''} onChange={e => setEditForm(f => ({ ...f, pitch_type: (e.target.value || null) as PitchType | null }))} className="form-input">
                            <option value="">Not set</option>
                            {PITCH_TYPES.map(p => <option key={p} value={p}>{p}</option>)}
                          </select>
                          <p className="font-rajdhani text-xs text-[#78716C] dark:text-zinc-600 mt-1">
                            This tournament's own playing surface, for the Team Record filter/split.
                          </p>
                        </div>
                        <div className="flex items-start gap-2 pt-1">
                <input type="checkbox" id={`one-day-${t.id}`} checked={editForm.is_one_day ?? false} onChange={e => setEditForm(f => ({ ...f, is_one_day: e.target.checked }))} className="mt-1 accent-gold" />
                <label htmlFor={`one-day-${t.id}`} className="font-rajdhani text-sm text-[#57534E] dark:text-zinc-400">
                  ☀️ One Day Tournament — every game is played on a single day (festival / holiday cups). Feeds Team Record&apos;s One Day / Regular filter and split.
                </label>
              </div>
                        <div>
                          <label className="form-label">Organiser Fee (₹ total per match)</label>
                          <input
                            type="number" min="0"
                            value={editForm.match_fee ?? ''}
                            onChange={e => setEditForm(f => ({ ...f, match_fee: e.target.value ? parseInt(e.target.value) : null }))}
                            placeholder="e.g. 1500"
                            className="form-input w-32"
                          />
                          <p className="font-rajdhani text-xs text-[#78716C] dark:text-zinc-600 mt-1">
                            Total fee paid to organiser per match. Divided by non-exempt squad members.
                          </p>
                        </div>
                        <div>
                          <label className="form-label">Ground</label>
                          <select value={editForm.ground_id ?? ''} onChange={e => setEditForm(f => ({ ...f, ground_id: e.target.value }))} className="form-input">
                            <option value="">None</option>
                            {grounds.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
                          </select>
                        </div>
                        <div>
                          <label className="form-label">Ball Type</label>
                          <div className="flex gap-2">
                            {(['red', 'white', 'pink'] as const).map(b => (
                              <button key={b} onClick={() => setEditForm(f => ({ ...f, ball_type: b }))}
                                className={`flex-1 py-2 rounded border font-rajdhani text-xs font-bold uppercase tracking-wide transition-colors
                                  ${editForm.ball_type === b ? 'border-gold bg-gold/10 text-amber-700 dark:text-gold' : 'border-[#D4C9B0] dark:border-ink-5 bg-parchment-2 dark:bg-ink-4 text-[#78716C] dark:text-zinc-500 hover:border-gold-dim'}`}>
                                {BALL_LABELS[b]}
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>
                      {error && <p className="font-rajdhani text-xs text-red-700 dark:text-red-400 mt-2">{error}</p>}
                      <div className="flex gap-2 mt-3">
                        <button onClick={() => saveEdit(t.id)} disabled={saving}
                          className="font-rajdhani text-xs font-bold tracking-wide bg-crimson hover:bg-crimson-dark disabled:opacity-40 text-white px-4 py-1.5 rounded transition-colors">
                          {saving ? 'Saving...' : '✓ Save'}
                        </button>
                        <button onClick={() => setEditingId(null)}
                          className="font-rajdhani text-xs text-[#78716C] dark:text-zinc-500 hover:text-[#44403C] dark:hover:text-zinc-300 border border-[#D4C9B0] dark:border-ink-5 px-4 py-1.5 rounded transition-colors">
                          Cancel
                        </button>
                      </div>
                    </td>
                  ) : (
                    <>
                      <td className="px-4 py-3 font-rajdhani font-semibold text-sm text-[#1C1917] dark:text-parchment max-w-[180px] truncate">{t.name}{t.is_one_day && <span className="ml-1.5 text-[10px] font-bold tracking-wide uppercase text-amber-700 dark:text-gold">1-day</span>}</td>
                      <td className="px-4 py-3 font-rajdhani text-sm text-[#57534E] dark:text-zinc-400">
                        {t.captains?.name ?? <span className="text-[#78716C] dark:text-zinc-600">—</span>}
                      </td>
                      <td className="px-4 py-3 font-rajdhani text-sm text-[#57534E] dark:text-zinc-400">{t.organiser_name ?? '—'}</td>
                      <td className="px-4 py-3 font-rajdhani text-sm text-[#57534E] dark:text-zinc-400">{BALL_LABELS[t.ball_type as 'red' | 'white' | 'pink'] ?? '—'}</td>
                      <td className="px-4 py-3 font-rajdhani text-sm text-[#57534E] dark:text-zinc-400">{groundName(t.ground_id)}</td>
                      <td className="px-4 py-3">
                        <span className={`font-rajdhani text-[10px] font-bold tracking-wide uppercase px-2 py-0.5 rounded-sm border
                          ${t.active ? 'bg-emerald-50 dark:bg-emerald-950 border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-400' : 'bg-white dark:bg-zinc-900 border-[#D4C9B0] dark:border-zinc-700 text-[#78716C] dark:text-zinc-500'}`}>
                          {t.active ? 'Active' : 'Inactive'}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex gap-1">
                          <button onClick={() => startEdit(t)}
                            className="font-rajdhani text-xs text-[#78716C] dark:text-zinc-600 hover:text-amber-700 dark:hover:text-gold border border-[#D4C9B0] dark:border-ink-5 hover:border-gold-dim px-2 py-1 rounded transition-colors">
                            Edit
                          </button>
                          <button onClick={() => toggleActive(t)}
                            className="font-rajdhani text-xs text-[#78716C] dark:text-zinc-600 hover:text-[#44403C] dark:hover:text-zinc-300 border border-[#D4C9B0] dark:border-ink-5 px-2 py-1 rounded transition-colors">
                            {t.active ? 'Deactivate' : 'Activate'}
                          </button>
                        </div>
                      </td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
