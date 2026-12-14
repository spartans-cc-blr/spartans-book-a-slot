// PostgREST caps an unpaginated response at 1000 rows (this project's
// max-rows) and says nothing when it truncates. Any Hub-DB read that is
// roster-wide rather than scoped to one player can cross that cap as the
// club's history grows — buildPlayerHistories() did, silently dropping ~526
// of 1,526 Y/O/E rows (Dec 2026, see features/availability-nudge.md §6).
//
// Pages with .range() until a short page comes back. `buildQuery` must
// return a FRESH query builder each call (Supabase builders run once) and
// must include a deterministic .order() — .range() pagination can skip or
// repeat rows without one. Throws on any error rather than returning a
// partial result that would look like "no data".
//
// Deliberately free of Supabase imports so it can be unit-tested with a
// plain mock. Same idea as fetchAllRows() in playerStats.ts, which pages the
// analytics DB; kept separate so Hub-side callers don't import that module.
export const PAGE_SIZE = 1000

interface RangeableQuery {
  range(from: number, to: number): PromiseLike<{ data: unknown; error: { message: string } | null }>
}

export async function fetchAllPages<T>(
  buildQuery: () => RangeableQuery,
  label: string,
  pageSize = PAGE_SIZE,
): Promise<T[]> {
  const rows: T[] = []
  let from = 0
  for (;;) {
    const { data: raw, error } = await buildQuery().range(from, from + pageSize - 1)
    if (error) throw new Error(`[${label}] ${error.message}`)
    const data = (raw ?? []) as T[]
    if (data.length === 0) break
    rows.push(...data)
    if (data.length < pageSize) break
    from += pageSize
  }
  return rows
}
