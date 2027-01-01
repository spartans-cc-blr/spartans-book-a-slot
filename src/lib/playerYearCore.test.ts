import { describe, it, expect } from 'vitest'
import { buildPlayerYear, weekIndex, type YearCard, type YearMatch } from './playerYearCore'

const ME = { id: 'me', name: 'Asha' }
const names = new Map([['me', 'Asha'], ['a', 'Dev'], ['b', 'Ravi']])
const match = (i: number, o: Partial<YearMatch> = {}): YearMatch => ({
  matchId: `m${i}`, date: `2026-0${1 + Math.floor(i / 4)}-0${1 + (i % 4) * 2}`, slot: '07:30', opponent: `Opp ${i}`, ground: 'G', tournamentId: 'T', result: 'LOST', ...o,
})
const team = (ms: YearMatch[], ids = ['me', 'a', 'b']) => ms.flatMap(m => ids.map(player_id => ({ match_id: m.matchId, player_id })))
const bat = (m: string, runs: number, o = {}) => ({ match_id: m, player_id: 'me', runs, balls: runs, fours: 0, sixes: 0, not_out: 'N', batted: true, mvp_score: runs / 10, ...o })
const bowl = (m: string, overs: number, wickets: number, runs: number, dots: number, o = {}) => ({ match_id: m, player_id: 'me', overs, wickets, runs, dots, maidens: 0, did_bowl: true, mvp_score: wickets, ...o })
const build = (ms: YearMatch[], rows: any = {}) => buildPlayerYear(ME, ms, { team: team(ms), batting: [], bowling: [], fielding: [], ...rows }, names)
const card = <K extends YearCard['kind']>(y: ReturnType<typeof build>, kind: K) => y!.cards.find(c => c.kind === kind) as Extract<YearCard, { kind: K }> | undefined

describe('buildPlayerYear', () => {
  it('is null for a player in no 2026 team', () => {
    const ms = [match(0)]
    expect(buildPlayerYear(ME, ms, { team: team(ms, ['a']), batting: [], bowling: [], fielding: [] }, names)).toBeNull()
  })

  it('gives one quiet match three cards and no zeros', () => {
    const y = build([match(0)], { batting: [bat('m0', 0)], bowling: [bowl('m0', 1, 0, 14, 1)] })!
    expect(y.cards.map(c => c.kind)).toEqual(['season', 'mates', 'title'])
    expect(y.cards.flatMap(c => c.rows).some(([, v]) => v === '0')).toBe(false)
    expect(card(y, 'title')!.title).toBe('True Spartan')
  })

  it('leads with dot balls when wickets were few, and wickets otherwise', () => {
    expect(card(build([match(0)], { bowling: [bowl('m0', 4, 1, 20, 12)] }), 'bowl')).toMatchObject({ figure: 12, phrase: 'dot balls bowled' })
    expect(card(build([match(0)], { bowling: [bowl('m0', 4, 3, 20, 12)] }), 'bowl')).toMatchObject({ figure: 3, phrase: 'wickets taken' })
  })

  it('counts a player once when two scorecard names point to them', () => {
    const y = build([match(0)], { batting: [bat('m0', 0, { batted: false }), bat('m0', 42)] })
    expect(card(y, 'bat')).toMatchObject({ figure: 42, innings: [{ runs: 42, notOut: false }] })
  })

  it('reads overs as overs and balls for economy', () => {
    const ms = [0, 1, 2].map(i => match(i))
    const y = build(ms, { bowling: ms.map(m => bowl(m.matchId, 3.4, 1, 22, 10)) })   // 66 balls, 66 runs
    expect(card(y, 'bowl')!.rows).toContainEqual(['Economy', '6.00'])
  })

  it('picks the day with the most MVP points that has something to show', () => {
    const y = build([match(0), match(1, { result: 'WON' })], { batting: [bat('m0', 20), bat('m1', 55, { not_out: 'Y' })] })
    expect(card(y, 'day')).toMatchObject({ lines: [['runs off 55 balls', '55*']], rows: [['Against', 'Opp 1'], ['On', '3 Jan'], ['Result', 'Spartans won']] })
  })

  it('titles fit the strength: a winner who barely batted is a Lucky Charm', () => {
    const y = build([0, 1, 2, 3, 4].map(i => match(i, { result: i ? 'WON' : 'LOST' })))
    expect(card(y, 'title')).toMatchObject({ title: 'Lucky Charm', phrase: 'Won 4 of 5 matches played' })
  })

  it('ignores rows from outside the year', () => {
    expect(card(build([match(0)], { batting: [bat('old', 99)] }), 'bat')).toBeUndefined()
  })

  it('numbers weeks Monday to Sunday', () => {
    expect([weekIndex('2026-01-01'), weekIndex('2026-01-04'), weekIndex('2026-01-05'), weekIndex('2026-12-31')]).toEqual([0, 0, 1, 52])
  })
})
