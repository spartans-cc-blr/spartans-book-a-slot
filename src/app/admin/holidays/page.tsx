'use client'
// /admin/holidays — holiday calendar: which wishes go out (push, pop-up) and
// which weekends are holiday weekends for bookings (R9).
// See .claude/rules/features/holidays.md.

import { useCallback, useEffect, useState } from 'react'
import { Dialog } from '@/components/ui/Dialog'
import { HolidayWishesDialog } from '@/components/holidays/HolidayWishesDialog'
import { readJsonSafe } from '@/lib/readJsonSafe'
import {
  HOLIDAY_LOAD_TEXT, adjoiningSaturday, countHolidayGames, countsTowardsHoliday, defaultAffectsWeekend,
  holidayLoad, holidayWeekendLabel, holidayWeekends, type HolidayLoad,
} from '@/lib/holidayWeekends'

interface Holiday {
  id: string; holiday_date: string; name: string; affects_weekend: boolean
  wish_title: string; wish_message: string; send_push: boolean; show_modal: boolean
  push_claimed_at: string | null; push_sent_count: number | null
}
type Draft = Pick<Holiday, 'holiday_date' | 'name' | 'affects_weekend' | 'wish_title' | 'wish_message' | 'send_push' | 'show_modal'> & { id?: string }
type Game = { game_date: string; status: string; reserved_until: string | null }

const EMPTY: Draft = { holiday_date: '', name: '', affects_weekend: false, wish_title: '', wish_message: '', send_push: true, show_modal: true }

const LOAD_STYLE: Record<HolidayLoad, string> = {
  ok:   'border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-400',
  risk: 'border-yellow-300 dark:border-yellow-800 text-yellow-700 dark:text-yellow-400',
  full: 'border-red-300 dark:border-red-800 text-red-700 dark:text-red-400',
  over: 'border-red-300 dark:border-red-800 text-red-700 dark:text-red-400',
}

function formatDate(d: string) {
  return new Date(`${d}T00:00:00Z`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
}

export default function AdminHolidaysPage() {
  const [holidays, setHolidays] = useState<Holiday[]>([])
  const [games, setGames] = useState<Game[]>([])
  const [today, setToday] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [showPast, setShowPast] = useState(false)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [busy, setBusy] = useState(false)
  const [preview, setPreview] = useState<Holiday | null>(null)

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/holidays')
      const json = await readJsonSafe(res)
      if (!res.ok) throw new Error(json.error ?? 'Could not load holidays')
      setHolidays(json.holidays ?? []); setGames(json.games ?? []); setToday(json.today)
      setError(null)
    } catch (e: any) {
      setError(e.message ?? 'Could not load holidays')
    } finally {
      setLoading(false)
    }
  }, [])
  useEffect(() => { load() }, [load])

  // Returns an error message, or null once saved and reloaded.
  async function send(method: 'POST' | 'PATCH' | 'DELETE', id?: string, body?: object): Promise<string | null> {
    setBusy(true)
    try {
      const res = await fetch(`/api/admin/holidays${id ? `/${id}` : ''}`, {
        method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body),
      })
      if (!res.ok) return (await readJsonSafe(res)).error ?? 'Could not save'
      await load()
      return null
    } catch {
      return 'Could not reach the Hub. Please try again.'
    } finally {
      setBusy(false)
    }
  }

  async function toggle(h: Holiday, key: 'send_push' | 'show_modal' | 'affects_weekend') {
    setError(await send('PATCH', h.id, { [key]: !h[key] }))
  }

  function openForm(d: Draft) {
    // Only the editable fields: the API rejects anything else.
    const { id, holiday_date, name, affects_weekend, wish_title, wish_message, send_push, show_modal } = d
    setDraft({ id, holiday_date, name, affects_weekend, wish_title, wish_message, send_push, show_modal })
    setFormError(null); setConfirmDelete(false)
  }

  async function save() {
    if (!draft) return
    const { id, ...body } = draft
    const err = await send(id ? 'PATCH' : 'POST', id, body)
    if (err) setFormError(err)
    else setDraft(null)
  }

  async function remove() {
    if (!draft?.id) return
    if (!confirmDelete) { setConfirmDelete(true); return }
    const err = await send('DELETE', draft.id)
    if (err) setFormError(err)
    else setDraft(null)
  }

  const weekends = holidayWeekends(holidays).filter(w => w.days[w.days.length - 1] >= today)
  const visible = holidays.filter(h => showPast ? h.holiday_date < today : h.holiday_date >= today)

  const muted = 'text-[#78716C] dark:text-zinc-500'
  const card = 'bg-white dark:bg-ink-3 border border-[#D4C9B0] dark:border-ink-5 rounded'
  const chip = (on: boolean) => `px-3 py-1.5 rounded-full font-rajdhani text-xs font-bold border disabled:opacity-50 ${on
    ? 'bg-amber-700 text-white border-amber-700 dark:bg-gold dark:text-ink dark:border-gold'
    : 'bg-white text-[#57534E] border-[#D4C9B0] dark:bg-ink-3 dark:text-zinc-400 dark:border-ink-5'}`

  return (
    <div className="max-w-3xl font-rajdhani">
      <div className="flex flex-wrap items-start justify-between gap-3 mb-5">
        <div className="max-w-xl">
          <h1 className="font-cinzel text-xl font-bold text-amber-700 dark:text-gold">Holidays</h1>
          <p className={`text-sm mt-1 ${muted}`}>
            Choose which wishes go to the club, and which weekends to go easy on when giving dates to organisers. Add any other date worth a wish too, such as New Year.
          </p>
        </div>
        <button onClick={() => openForm(EMPTY)}
          className="text-sm font-bold bg-crimson hover:bg-crimson-dark text-white px-4 py-2 rounded">
          + Add date
        </button>
      </div>

      {error && <p role="alert" className="text-sm text-red-700 dark:text-red-400 mb-3">{error}</p>}
      {loading && <p className={`text-sm ${muted}`}>Loading…</p>}

      {weekends.length > 0 && (
        <section className="mb-7">
          <h2 className="font-cinzel text-base font-semibold text-[#1C1917] dark:text-parchment mb-2">Holiday weekends</h2>
          <ul className={`${card} divide-y divide-[#E2DACE] dark:divide-ink-5`}>
            {weekends.map(w => {
              const count = countHolidayGames(w, games)
              const reserved = games.filter(g => g.status !== 'confirmed' && countsTowardsHoliday(g) && w.days.includes(g.game_date)).length
              const level = holidayLoad(count)
              return (
                <li key={w.saturday} className="px-4 py-3 flex items-start justify-between gap-4">
                  <div>
                    <p className="text-sm font-bold text-[#1C1917] dark:text-parchment">{holidayWeekendLabel(w)}</p>
                    <p className={`text-xs ${muted}`}>
                      {HOLIDAY_LOAD_TEXT[level]}{reserved > 0 && ` Includes ${reserved} reserved.`}
                    </p>
                  </div>
                  <span className={`text-xs font-bold whitespace-nowrap border rounded-full px-2.5 py-1 ${LOAD_STYLE[level]}`}>
                    {count} of 2 games
                  </span>
                </li>
              )
            })}
          </ul>
        </section>
      )}

      {!loading && (
        <section>
          <div className="flex items-center justify-between mb-2">
            <h2 className="font-cinzel text-base font-semibold text-[#1C1917] dark:text-parchment">{showPast ? 'Past dates' : 'Upcoming dates'}</h2>
            <button onClick={() => setShowPast(v => !v)} className="text-sm underline text-amber-700 dark:text-gold">
              {showPast ? 'Show upcoming' : 'Show past'}
            </button>
          </div>
          <p className={`text-xs mb-3 ${muted}`}>
            The push goes out in the morning, any time from 8 AM, so switch it on before then. The pop-up shows once to each player who opens the Hub that day.
          </p>
          {visible.length === 0 && <p className={`text-sm ${muted}`}>Nothing here yet.</p>}
          <ul className="space-y-3">
            {visible.map(h => (
              <li key={h.id} className={`${card} p-4`}>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-base font-bold text-[#1C1917] dark:text-parchment">{h.name}</p>
                    <p className={`text-sm ${muted}`}>{formatDate(h.holiday_date)}</p>
                  </div>
                  <div className="flex gap-3 text-sm">
                    <button onClick={() => setPreview(h)} className="underline text-amber-700 dark:text-gold">Preview</button>
                    <button onClick={() => openForm(h)} className="underline text-amber-700 dark:text-gold">Edit</button>
                  </div>
                </div>
                <p className="text-sm text-[#44403C] dark:text-zinc-300 mt-2"><b>{h.wish_title}</b> {h.wish_message}</p>
                <div className="flex flex-wrap items-center gap-2 mt-3">
                  <button disabled={busy} aria-pressed={h.send_push} onClick={() => toggle(h, 'send_push')} className={chip(h.send_push)}>🔔 Push {h.send_push ? 'on' : 'off'}</button>
                  <button disabled={busy} aria-pressed={h.show_modal} onClick={() => toggle(h, 'show_modal')} className={chip(h.show_modal)}>💬 Pop-up {h.show_modal ? 'on' : 'off'}</button>
                  {adjoiningSaturday(h.holiday_date) && (
                    <button disabled={busy} aria-pressed={h.affects_weekend} onClick={() => toggle(h, 'affects_weekend')} className={chip(h.affects_weekend)}>
                      🎊 {h.affects_weekend ? 'Holiday weekend' : 'Normal weekend'}
                    </button>
                  )}
                  {h.push_claimed_at && <span className={`text-xs ${muted}`}>Push sent to {h.push_sent_count ?? 0} players</span>}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {preview && <HolidayWishesDialog open wishes={[preview]} onClose={() => setPreview(null)} />}

      {draft && (
        <Dialog open manageFocus closeOnOverlayClick={false} onClose={() => setDraft(null)} title={draft.id ? 'Edit date' : 'Add holiday or special date'}
          actions={<>
            {draft.id && (
              <button disabled={busy} onClick={remove} className="mr-auto text-sm font-bold text-red-700 dark:text-red-400 disabled:opacity-50">
                {confirmDelete ? 'Tap again to delete' : 'Delete'}
              </button>
            )}
            <button onClick={() => setDraft(null)} className={`text-sm font-bold ${muted}`}>Cancel</button>
            <button disabled={busy} onClick={save} className="text-sm font-bold bg-crimson hover:bg-crimson-dark text-white px-4 py-2 rounded disabled:opacity-50">
              {busy ? 'Saving…' : 'Save'}
            </button>
          </>}>
          <div className="space-y-4 text-sm text-[#44403C] dark:text-zinc-300">
            <label className="block font-bold">Date
              <input type="date" value={draft.holiday_date} className="form-input mt-1"
                onChange={e => {
                  const v = e.target.value
                  setDraft({ ...draft, holiday_date: v, affects_weekend: v ? defaultAffectsWeekend(v) : false })
                }} />
            </label>
            <label className="block font-bold">Occasion
              <input value={draft.name} maxLength={60} placeholder="Deepavali" className="form-input mt-1"
                onChange={e => setDraft({ ...draft, name: e.target.value })} />
            </label>
            <label className="block font-bold">Wish title
              <input value={draft.wish_title} maxLength={60} placeholder="🪔 Happy Deepavali!" className="form-input mt-1"
                onChange={e => setDraft({ ...draft, wish_title: e.target.value })} />
            </label>
            <label className="block font-bold">Wish message
              <textarea value={draft.wish_message} maxLength={240} rows={3} className="form-input mt-1 resize-none"
                placeholder="Spartans CC wishes you and your family a bright and safe Deepavali."
                onChange={e => setDraft({ ...draft, wish_message: e.target.value })} />
            </label>
            {([
              ['send_push', 'Send a push notification that morning'],
              ['show_modal', 'Show a pop-up in the Hub that day'],
              ...(draft.holiday_date && adjoiningSaturday(draft.holiday_date)
                ? [['affects_weekend', 'Holiday weekend: limit the club to 2 games. Untick if this is not a day off.']] : []),
            ] as ['send_push' | 'show_modal' | 'affects_weekend', string][]).map(([key, label]) => (
              <label key={key} className="flex items-center gap-2.5">
                <input type="checkbox" checked={draft[key]} onChange={e => setDraft({ ...draft, [key]: e.target.checked })} />
                {label}
              </label>
            ))}
            {formError && <p role="alert" className="text-red-700 dark:text-red-400">{formError}</p>}
          </div>
        </Dialog>
      )}
    </div>
  )
}
