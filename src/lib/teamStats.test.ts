import { describe, it, expect } from 'vitest'
import {
  summarize, recentForm, currentStreak, splitBy, splitByNested, computeRecords, winMargin,
  applyFilters, opponentKey, captainKey, filterOptions, normaliseResult, splitTournamentRowsByStatus,
  splitOpponentRowsByMarquee, type TeamMatch,
} from './teamStatsCore'

function m(over: Partial<TeamMatch> & { gameDate: string }): TeamMatch {
  return {
    bookingId: `b-${over.gameDate}-${over.slotTime ?? '07:30'}`,
    matchId: `m-${over.gameDate}`,
    slotTime: '07:30', format: 'T20', result: 'won',
    teamTotal: 150, teamWickets: 5, teamOvers: 20, oppTotal: 120, oppWickets: 10, oppOvers: 18.4,
    opponentName: 'Rising Phoenix CC', opponentId: null, opponentLabel: 'Rising Phoenix CC', isMarquee: false,
    tournamentId: 't1', tournamentName: 'Trumphate', tournamentTotalLeagueGames: null, isPractice: false,
    groundId: 'g1', groundName: 'Mario Turner', pitchType: null, stageType: null, isOneDay: false, matchStage: null,
    tossWon: true, tossDecision: 'bat', battedFirst: true,
    captainId: 'p1', captainName: 'Muthu',
    ...over,
  }
}

const sample: TeamMatch[] = [
  m({ gameDate: '2026-01-04', result: 'won' }),
  m({ gameDate: '2026-01-11', result: 'lost', tossWon: false, tossDecision: 'bat', battedFirst: false, teamTotal: 90, teamWickets: 10, oppTotal: 180 }),
  m({ gameDate: '2026-02-01', result: 'won', tossWon: true, tossDecision: 'field', battedFirst: false, teamTotal: 181, teamWickets: 4, oppTotal: 180, opponentName: 'Blue Warriors', opponentLabel: 'Blue Warriors', stageType: 'knockout' }),
  m({ gameDate: '2026-02-08', result: 'nr', teamTotal: null, oppTotal: null, tossWon: null, tossDecision: null, battedFirst: null }),
  m({ gameDate: '2026-02-15', result: 'won', teamTotal: 210, teamWickets: 6, oppTotal: 100, format: 'T30', isPractice: true }),
]

describe('normaliseResult', () => {
  it('maps the cache vocabulary', () => {
    expect(normaliseResult('WON')).toBe('won')
    expect(normaliseResult('lost')).toBe('lost')
    expect(normaliseResult('NR')).toBe('nr')
    expect(normaliseResult('Tied')).toBe('tied')
    expect(normaliseResult(null)).toBeNull()
  })
})

describe('summarize', () => {
  it('excludes no-results from win %', () => {
    const s = summarize(sample)
    expect(s).toMatchObject({ played: 5, won: 3, lost: 1, tied: 0, nr: 1 })
    expect(s.winPct).toBe(75)
  })
  it('returns null win % with nothing decided', () => {
    expect(summarize([]).winPct).toBeNull()
  })
})

describe('recentForm / currentStreak', () => {
  it('reads newest-first regardless of input order', () => {
    expect(recentForm(sample, 3)).toEqual(['W', 'NR', 'W'])
  })
  it('skips no-results when counting a streak', () => {
    expect(currentStreak(sample)).toEqual({ letter: 'W', length: 2 })
    expect(currentStreak([m({ gameDate: '2026-03-01', result: 'nr' })])).toBeNull()
  })
})

describe('applyFilters', () => {
  it('excludes practice by default and includes on request', () => {
    expect(applyFilters(sample, {}).length).toBe(4)
    expect(applyFilters(sample, { includePractice: true }).length).toBe(5)
  })
  it('filters by innings, stage, format and year', () => {
    expect(applyFilters(sample, { innings: ['chasing'] }).map(x => x.gameDate)).toEqual(['2026-01-11', '2026-02-01'])
    expect(applyFilters(sample, { stage: ['knockout'] }).length).toBe(1)
    expect(applyFilters(sample, { includePractice: true, format: ['T30'] }).length).toBe(1)
    expect(applyFilters(sample, { year: [2025] }).length).toBe(0)
  })
  it('filters by pitch type', () => {
    const withPitch = [...sample, m({ gameDate: '2026-03-01', pitchType: 'Turf' })]
    expect(applyFilters(withPitch, { pitch: ['Turf'] }).length).toBe(1)
    expect(applyFilters(withPitch, { pitch: ['Matted'] }).length).toBe(0)
    expect(applyFilters(withPitch, {}).length).toBe(5) // pitch: []/absent doesn't restrict, practice still excluded
  })
  // Multi-select (added September 2026) — several selected values on the
  // same dimension OR together, matching how a checkbox list reads: "show
  // me any of these", not "show me only this one".
  it('multi-select ORs several values on the same dimension', () => {
    expect(applyFilters(sample, { stage: ['knockout', 'league'] }).length).toBe(4) // every non-practice match
    expect(applyFilters(sample, { includePractice: true, format: ['T20', 'T30'] }).length).toBe(5)
    const withPitch = [...sample, m({ gameDate: '2026-03-01', pitchType: 'Turf' }), m({ gameDate: '2026-03-08', pitchType: 'Matted' })]
    expect(applyFilters(withPitch, { pitch: ['Turf', 'Matted'] }).map(x => x.gameDate)).toEqual(['2026-03-01', '2026-03-08'])
  })
  it('an empty array is the same as the filter being absent — no restriction', () => {
    expect(applyFilters(sample, { stage: [] }).length).toBe(applyFilters(sample, {}).length)
    expect(applyFilters(sample, { toss: [] }).length).toBe(applyFilters(sample, {}).length)
  })
})

describe('splitBy', () => {
  it('groups opponents by canonical id when reconciled, else normalised spelling', () => {
    const a = m({ gameDate: '2026-03-01', opponentName: 'Blue Warriors ' })
    const b = m({ gameDate: '2026-03-08', opponentName: 'blue warriors' })
    expect(opponentKey(a)).toBe(opponentKey(b))
    const c = m({ gameDate: '2026-03-15', opponentName: 'BW', opponentId: 'o1', opponentLabel: 'Blue Warriors', isMarquee: true })
    const rows = splitBy([a, b, c], 'opponent')
    expect(rows.length).toBe(2)
    // Alphabetical by team name — marquee no longer pins, it gets its own table
    expect(rows[0].label).toBe('Blue Warriors')
  })
  it('partitions opponent rows into marquee and others, each alphabetical', () => {
    const rows = splitBy([
      m({ gameDate: '2026-03-01', opponentName: 'zeta xi', opponentLabel: 'Zeta XI' }),
      m({ gameDate: '2026-03-02', opponentName: 'alpha cc', opponentLabel: 'alpha CC' }),
      m({ gameDate: '2026-03-03', opponentName: 'Yak', opponentId: 'o2', opponentLabel: 'Yak', isMarquee: true }),
      m({ gameDate: '2026-03-04', opponentName: 'Bee', opponentId: 'o3', opponentLabel: 'Bee', isMarquee: true }),
    ], 'opponent')
    const { marquee, others } = splitOpponentRowsByMarquee(rows)
    expect(marquee.map(r => r.label)).toEqual(['Bee', 'Yak'])
    expect(others.map(r => r.label)).toEqual(['alpha CC', 'Zeta XI'])
  })
  it('filters and splits by one-day vs regular tournaments', () => {
    const withOneDay = [...sample, m({ gameDate: '2026-03-19', slotTime: '07:30', isOneDay: true, result: 'won' }), m({ gameDate: '2026-03-19', slotTime: '14:30', isOneDay: true, result: 'lost' })]
    expect(applyFilters(withOneDay, { event: ['oneday'] }).length).toBe(2)
    expect(applyFilters(withOneDay, { event: ['regular'] }).length).toBe(4) // practice still excluded
    expect(applyFilters(withOneDay, { event: ['oneday', 'regular'] }).length).toBe(6)
    const rows = splitBy(applyFilters(withOneDay, {}), 'event')
    const oneDay = rows.find(r => r.key === 'oneday')!
    expect(oneDay.played).toBe(2)
    expect(oneDay.winPct).toBe(50)
    expect(rows.find(r => r.key === 'regular')!.played).toBe(4)
  })

  it('treats unclassified stage as league', () => {
    const rows = splitBy(sample, 'stage')
    expect(rows.map(r => [r.key, r.played])).toEqual([['knockout', 1], ['league', 4]])
  })
  it('groups an unclassified pitch type under its own "Not set" bucket rather than dropping it', () => {
    const withPitch = [...sample.slice(0, 4), m({ gameDate: '2026-03-01', pitchType: 'Turf' })]
    const rows = splitBy(withPitch, 'pitch')
    expect(rows.reduce((n, r) => n + r.played, 0)).toBe(5) // every match lands in exactly one group
    expect(rows.find(r => r.key === 'unset')?.played).toBe(4)
    expect(rows.find(r => r.key === 'Turf')?.played).toBe(1)
  })
  it('buckets each match into exactly one of the four won/lost × bat/field toss groups', () => {
    // 01-04 & 02-15 default to tossWon:true/battedFirst:true → toss-won-bat.
    // 01-11 is tossWon:false/battedFirst:false → toss-lost-field.
    // 02-01 is tossWon:true/battedFirst:false → toss-won-field.
    // 02-08 has no toss data at all and belongs to no group.
    const rows = splitBy(sample, 'toss')
    expect(rows.map(r => r.key)).toEqual(['toss-won-bat', 'toss-won-field', 'toss-lost-field'])
    expect(rows.reduce((n, r) => n + r.played, 0)).toBe(4) // no double-counting
    expect(rows.find(r => r.key === 'toss-won-bat')!.played).toBe(2)
    expect(rows.find(r => r.key === 'toss-won-field')!.played).toBe(1)
    expect(rows.find(r => r.key === 'toss-lost-field')!.played).toBe(1)
  })
  it('drops matches with no toss data from the innings split', () => {
    const rows = splitBy(sample, 'innings')
    expect(rows.reduce((n, r) => n + r.played, 0)).toBe(4)
  })

  it('sorts categorical splits by win % descending by default', () => {
    // Two captains: p1 (Muthu) 2W-1L across the non-practice sample, p2
    // (Keshav) a single loss added on top — higher win % first, even
    // though p1 has more games played.
    const withLosingCaptain = [...sample, m({ gameDate: '2026-03-01', result: 'lost', captainId: 'p2', captainName: 'Keshav' })]
    const rows = splitBy(withLosingCaptain, 'captain')
    expect(rows.map(r => r.label)).toEqual(['Muthu', 'Keshav'])
    expect(rows[0].winPct).toBeGreaterThan(rows[1].winPct!)
  })

  it('sorts a group with no decided result last, not first', () => {
    // An nr-only group has winPct === null — it must never outrank a real
    // number just because null happens to compare oddly.
    const undecidedOnly = m({ gameDate: '2026-04-01', result: 'nr', teamTotal: null, oppTotal: null, format: 'T30', tossWon: null, tossDecision: null, battedFirst: null })
    const rows = splitBy([...sample.filter(x => x.gameDate !== '2026-02-15'), undecidedOnly], 'format')
    expect(rows[rows.length - 1].key).toBe('T30')
    expect(rows[rows.length - 1].winPct).toBeNull()
  })
})

describe('applyFilters — toss / captain / month / slot', () => {
  it('filters by toss outcome, dropping matches with no toss data', () => {
    expect(applyFilters(sample, { toss: ['won'] }).map(x => x.gameDate)).toEqual(['2026-01-04', '2026-02-01'])
    expect(applyFilters(sample, { toss: ['lost'] }).map(x => x.gameDate)).toEqual(['2026-01-11'])
    // The 8 Feb no-toss match is in neither, and the 15 Feb one is
    // practice (excluded by default) — so neither side ever sees it.
    expect(applyFilters(sample, { toss: ['won'] }).some(x => x.gameDate === '2026-02-08')).toBe(false)
  })

  it('filters by captain, month and slot time', () => {
    const withOther = [...sample, m({ gameDate: '2026-03-01', slotTime: '14:30', captainId: 'p2', captainName: 'Keshav' })]
    expect(applyFilters(withOther, { captainKey: ['p2'] }).map(x => x.gameDate)).toEqual(['2026-03-01'])
    expect(applyFilters(withOther, { month: ['2026-01'] }).map(x => x.gameDate)).toEqual(['2026-01-04', '2026-01-11'])
    expect(applyFilters(withOther, { slotTime: ['14:30'] }).map(x => x.gameDate)).toEqual(['2026-03-01'])
    expect(applyFilters(withOther, { slotTime: ['07:30'] })).toHaveLength(4)
  })

  it('buckets a booking with no recorded captain under "unknown"', () => {
    const noCaptain = m({ gameDate: '2026-04-01', captainId: null, captainName: null })
    expect(captainKey(noCaptain)).toBe('unknown')
    expect(applyFilters([...sample, noCaptain], { captainKey: ['unknown'] })).toHaveLength(1)
  })

  it('combines a filter with a split — the two-dimension case', () => {
    // "How does each captain do after winning the toss": filter one, split
    // the other. See features/team-stats.md §3.2.
    const rows = splitBy(applyFilters(sample, { toss: ['won'] }), 'captain')
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ label: 'Muthu', played: 2, won: 2, winPct: 100 })
  })

  it('multi-select ORs several captains/months/slots together', () => {
    const withOther = [...sample, m({ gameDate: '2026-03-01', slotTime: '14:30', captainId: 'p2', captainName: 'Keshav' })]
    expect(applyFilters(withOther, { captainKey: ['p1', 'p2'] }).length).toBe(withOther.filter(x => !x.isPractice).length)
    expect(applyFilters(withOther, { month: ['2026-01', '2026-03'] }).map(x => x.gameDate)).toEqual(['2026-01-04', '2026-01-11', '2026-03-01'])
    expect(applyFilters(withOther, { slotTime: ['07:30', '14:30'] }).length).toBe(withOther.filter(x => !x.isPractice).length)
    expect(applyFilters(sample, { toss: ['won', 'lost'] }).map(x => x.gameDate)).toEqual(['2026-01-04', '2026-01-11', '2026-02-01'])
  })
})

describe('filterOptions', () => {
  it('lists captains, months and slots alongside the existing lists', () => {
    const o = filterOptions([...sample, m({ gameDate: '2026-03-01', slotTime: '14:30', captainId: 'p2', captainName: 'Keshav' })])
    expect(o.captains.map(c => c.name)).toEqual(['Keshav', 'Muthu'])
    expect(o.months.map(x => x.id)).toEqual(['2026-03', '2026-02', '2026-01'])   // newest first
    expect(o.slots.map(x => x.id)).toEqual(['07:30', '14:30'])                    // chronological
  })

  it('sorts "Captain not recorded" last, not alphabetically', () => {
    const o = filterOptions([m({ gameDate: '2026-05-01', captainId: null, captainName: null }), ...sample])
    expect(o.captains[o.captains.length - 1].id).toBe('unknown')
  })
})

describe('splitByNested', () => {
  it('returns a plain split when there is no second dimension', () => {
    expect(splitByNested(sample, 'captain')[0].sub).toBeUndefined()
    expect(splitByNested(sample, 'captain', null)[0].sub).toBeUndefined()
  })

  it('ignores a second dimension equal to the first', () => {
    expect(splitByNested(sample, 'captain', 'captain')[0].sub).toBeUndefined()
  })

  it('breaks each group down by the second dimension', () => {
    const rows = splitByNested(sample, 'captain', 'toss')
    expect(rows).toHaveLength(1)
    const sub = rows[0].sub!
    // splitByNested groups whatever it is given — practice exclusion is
    // applyFilters' job upstream, so all five sample matches are in play.
    expect(sub.find(r => r.key === 'toss-won-bat')).toMatchObject({ played: 2, won: 2 })
    expect(sub.find(r => r.key === 'toss-won-field')).toMatchObject({ played: 1, won: 1 })
    expect(sub.find(r => r.key === 'toss-lost-field')).toMatchObject({ played: 1, lost: 1 })
    // Sub-rows only ever cover the parent's own matches.
    for (const r of sub) for (const match of r.matches) {
      expect(rows[0].matches.map(x => x.bookingId)).toContain(match.bookingId)
    }
  })

  it('leaves a match with no group for the second dimension out of every sub-row', () => {
    // The 8 Feb match has no toss data, so it belongs to no toss bucket —
    // the table adds a "Not recorded" sub-row for exactly this case.
    const rows = splitByNested(sample, 'captain', 'toss')
    const covered = new Set(rows[0].sub!.flatMap(r => r.matches.map(x => x.bookingId)))
    const uncovered = rows[0].matches.filter(x => !covered.has(x.bookingId))
    expect(uncovered.map(x => x.gameDate)).toEqual(['2026-02-08'])
  })
})

describe('splitTournamentRowsByStatus', () => {
  const tournaments: TeamMatch[] = [
    // t1: target hit exactly (2 of 2 league games played) — Completed.
    m({ gameDate: '2026-01-04', tournamentId: 't1', tournamentName: 'Thunder 5', tournamentTotalLeagueGames: 2 }),
    m({ gameDate: '2026-01-11', tournamentId: 't1', tournamentName: 'Thunder 5', tournamentTotalLeagueGames: 2 }),
    // t2: target set but not yet reached (1 of 3) — Ongoing.
    m({ gameDate: '2026-02-01', tournamentId: 't2', tournamentName: 'Mario Sixers', tournamentTotalLeagueGames: 3 }),
    // t3: no target set at all — can never be proven Completed, so Ongoing
    // even though only one match has been played.
    m({ gameDate: '2026-02-08', tournamentId: 't3', tournamentName: 'Weekday Bash', tournamentTotalLeagueGames: null }),
  ]

  it('buckets a tournament as Completed once played reaches its total_league_games target', () => {
    const rows = splitBy(tournaments, 'tournament')
    const { ongoing, completed } = splitTournamentRowsByStatus(rows)
    expect(completed.map(r => r.label)).toEqual(['Thunder 5'])
    expect(ongoing.map(r => r.label).sort()).toEqual(['Mario Sixers', 'Weekday Bash'])
  })

  it('never marks a tournament Completed with no total_league_games target set', () => {
    const rows = splitBy(tournaments, 'tournament')
    const { ongoing, completed } = splitTournamentRowsByStatus(rows)
    expect(completed.some(r => r.label === 'Weekday Bash')).toBe(false)
    expect(ongoing.some(r => r.label === 'Weekday Bash')).toBe(true)
  })
})

describe('records', () => {
  it('derives run and wicket margins from batting order', () => {
    expect(winMargin(sample[0])).toEqual({ kind: 'runs', value: 30 })
    expect(winMargin(sample[2])).toEqual({ kind: 'wickets', value: 6 })
    expect(winMargin(sample[1])).toBeNull()
  })
  it('computes headline records and ignores no-results', () => {
    const recs = computeRecords(sample)
    const by = (t: string) => recs.find(r => r.title === t)!
    expect(by('Highest team total').match.gameDate).toBe('2026-02-15')
    expect(by('Lowest team total (losing cause)').match.gameDate).toBe('2026-01-11')
    expect(by('Highest successful chase').value).toBe('181/4 (20 ov)')
    expect(by('Lowest total defended').match.gameDate).toBe('2026-01-04')
    expect(by('Biggest win by runs').value).toBe('by 110 runs')
    expect(by('Narrowest win by runs').value).toBe('by 30 runs')
    expect(by('Biggest win by wickets').value).toBe('by 6 wickets')
    expect(by('Narrowest win by wickets').value).toBe('by 6 wickets') // only one qualifying win in the sample
    expect(by('Highest total conceded (losing cause)').match.gameDate).toBe('2026-01-11')
    expect(recs.find(r => r.title === 'Lowest total conceded')).toBeUndefined()
  })

  it('scopes "Lowest team total" and "Highest total conceded" to a losing cause, not just the raw min/max (fixed September 2026)', () => {
    // A tiny total we still won with (a defended target) must not win
    // "Lowest team total" — that's a bowling performance, not a capitulation.
    const tinyDefendedWin = m({ gameDate: '2026-03-08', result: 'won', battedFirst: true, teamTotal: 60, teamWickets: 3, oppTotal: 55 })
    // A big total we conceded while still winning a huge chase must not win
    // "Highest total conceded" — that's "Highest successful chase", not a
    // defensive low.
    const bigChaseWin = m({ gameDate: '2026-03-01', result: 'won', battedFirst: false, teamWickets: 3, teamTotal: 200, oppTotal: 190 })
    const recs = computeRecords([...sample, tinyDefendedWin, bigChaseWin])
    const by = (t: string) => recs.find(r => r.title === t)!
    // Still the 2026-01-11 loss (teamTotal 90 / oppTotal 180), not the
    // lower/higher figures from the two wins just added.
    expect(by('Lowest team total (losing cause)').match.gameDate).toBe('2026-01-11')
    expect(by('Highest total conceded (losing cause)').match.gameDate).toBe('2026-01-11')
  })
})
