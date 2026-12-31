import { describe, it, expect } from 'vitest'
import { fetchAllPages } from '@/lib/fetchAllPages'
import { buildPlayerHistories } from '@/lib/availabilityNudge'

// Minimal stand-in for a Supabase query builder: every chained filter
// returns itself, and .range() serves one slice of `rows`, exactly as
// PostgREST does under its 1000-row cap. Records each range() call.
function mockClient(rows: unknown[], opts: { errorOnPage?: number } = {}) {
  const calls: Array<[number, number]> = []
  const builder: any = {
    select: () => builder,
    in: () => builder,
    eq: () => builder,
    gte: () => builder,
    lt: () => builder,
    order: () => builder,
    range: (from: number, to: number) => {
      calls.push([from, to])
      if (opts.errorOnPage === calls.length) {
        return Promise.resolve({ data: null, error: { message: 'boom' } })
      }
      return Promise.resolve({ data: rows.slice(from, to + 1), error: null })
    },
  }
  return { client: { from: () => builder } as any, calls }
}

const MSG4 = '4092047f-5db3-4a82-aa80-9535a7dece9c'
const DHARMA = '89f1755d-46c0-48a5-beab-949df849a924'

function row(player_id: string, tournament_id: string, i: number) {
  return {
    player_id,
    response: 'Y',
    bookings: { slot_time: '07:30', format: 'T20', game_date: `2026-0${(i % 9) + 1}-0${(i % 7) + 1}`, tournament_id },
  }
}

describe('fetchAllPages', () => {
  it('reads every page until a short page comes back', async () => {
    const rows = Array.from({ length: 2526 }, (_, i) => i)
    const { client, calls } = mockClient(rows)
    const out = await fetchAllPages<number>(() => client.from('x').select('*').order('id'), 't')
    expect(out).toHaveLength(2526)
    expect(calls).toEqual([[0, 999], [1000, 1999], [2000, 2999]])
  })

  it('stops after an exactly-full last page with one empty probe', async () => {
    const { client, calls } = mockClient(Array.from({ length: 2000 }, (_, i) => i))
    expect(await fetchAllPages(() => client.from('x'), 't')).toHaveLength(2000)
    expect(calls).toHaveLength(3)
  })

  it('throws instead of returning a partial result', async () => {
    const { client } = mockClient(Array.from({ length: 1500 }, (_, i) => i), { errorOnPage: 2 })
    await expect(fetchAllPages(() => client.from('x'), 'label')).rejects.toThrow('[label] boom')
  })
})

describe('buildPlayerHistories pagination', () => {
  it('counts rows beyond row 1000, including a tournament only seen there', async () => {
    // 1,200 rows for other players fill the first page; the target player's
    // 6 rows (one of them MSG 4.0) only appear after row 1000.
    const rows = [
      ...Array.from({ length: 1200 }, (_, i) => row(`p${i % 100}`, 'other-tournament', i)),
      ...Array.from({ length: 5 }, (_, i) => row(DHARMA, 'other-tournament', i)),
      row(DHARMA, MSG4, 99),
    ]
    const { client, calls } = mockClient(rows)
    const histories = await buildPlayerHistories(client, [DHARMA, 'p0'])
    const h = histories.get(DHARMA)!
    expect(calls.length).toBe(2)
    expect(h.tournamentIdsWithResponse.has(MSG4)).toBe(true)
    expect(h.hasEnoughSample).toBe(true) // 6 rows, all past the cap
    expect(histories.get('p0')!.hasEnoughSample).toBe(true) // 12 rows
  })

  it('propagates a query error rather than treating it as no history', async () => {
    const { client } = mockClient([], { errorOnPage: 1 })
    await expect(buildPlayerHistories(client, [DHARMA])).rejects.toThrow('buildPlayerHistories')
  })
})
