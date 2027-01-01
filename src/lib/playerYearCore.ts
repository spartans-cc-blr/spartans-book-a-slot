// A player's own 2026 in cards (/players/[id]/2026): pure rules, no DB access.
// See .claude/rules/features/player-year-in-review.md.
//
// Guiding rule: a card, row or title appears only when it says something good.
// Nobody is ranked, and nothing compares one player with another.

export const PLAYER_YEAR = 2026

export interface YearMatch {
  matchId: string
  date: string            // YYYY-MM-DD
  slot: string | null     // HH:MM
  opponent: string
  ground: string | null
  tournamentId: string | null
  result: string | null   // WON | LOST | DRAW | NR
}

/** Raw analytics rows for the matches above. `team` covers every Spartan; the rest may too. */
export interface YearRows {
  team: { match_id: string; player_id: string | null }[]
  batting: any[]
  bowling: any[]
  fielding: any[]
}

export type Row = [label: string, value: string]

export type YearCard =
  | { kind: 'season'; figure: number; phrase: string; results: boolean[]; rows: Row[] }
  | { kind: 'weeks'; figure: number; phrase: string; weeks: number[]; rows: Row[] }
  | { kind: 'day'; phrase: string; lines: Row[]; rows: Row[] }
  | { kind: 'bat'; figure: number; phrase: string; innings: { runs: number; notOut: boolean }[]; rows: Row[] }
  | { kind: 'bowl'; figure: number; phrase: string; dots: number; wickets: number; rows: Row[] }
  | { kind: 'field'; figure: number; phrase: string; catches: number; runOuts: number; stumpings: number; rows: Row[] }
  | { kind: 'mates'; figure: number; phrase: string; together: number[]; rows: Row[] }
  | { kind: 'title'; title: string; phrase: string; rows: Row[] }

export interface PlayerYear {
  name: string
  cards: YearCard[]
}

const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0)
const fmt = (n: number) => n.toLocaleString('en-IN')
const count = (n: number, one: string, many = `${one}s`) => `${fmt(n)} ${n === 1 ? one : many}`
const times = (n: number) => (n === 1 ? 'Once' : n === 2 ? 'Twice' : `${fmt(n)} times`)
const sum = <T,>(rows: T[], f: (r: T) => number) => rows.reduce((t, r) => t + f(r), 0)

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const LONG_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const day = (iso: string) => `${Number(iso.slice(8))} ${MONTHS[Number(iso.slice(5, 7)) - 1]}`

// "3.4" overs is 3 overs and 4 balls.
function oversToBalls(overs: unknown): number {
  const o = num(overs), whole = Math.trunc(o)
  return whole * 6 + Math.round((o - whole) * 10)
}

/** Monday-to-Sunday week of the year, 0 for the week holding 1 January. */
export function weekIndex(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number)
  const jan1 = Date.UTC(y, 0, 1)
  const offset = (new Date(jan1).getUTCDay() + 6) % 7   // days since Monday
  return Math.floor(((Date.UTC(y, m - 1, d) - jan1) / 86_400_000 + offset) / 7)
}

/** The most common key and how often it came up; the first one seen wins a tie. */
function mode(keys: (string | null)[]): { key: string; n: number } | null {
  const counts = new Map<string, number>()
  for (const k of keys) if (k) counts.set(k, (counts.get(k) ?? 0) + 1)
  let best: { key: string; n: number } | null = null
  counts.forEach((n, key) => { if (!best || n > best.n) best = { key, n } })
  return best
}

// Two scorecard spellings of one player can leave two rows for a match: keep
// the one that shows they took part (same rule as captaincyStats.ts).
function onePerMatch(rows: any[], flag: 'batted' | 'did_bowl'): any[] {
  const byMatch = new Map<string, any>()
  for (const r of rows) if (r[flag] && !byMatch.has(r.match_id)) byMatch.set(r.match_id, r)
  return Array.from(byMatch.values())
}

interface Totals {
  played: number; won: number; grounds: number; early: number; weeks: number
  runs: number; balls: number; sixes: number; strikeRate: number
  wickets: number; dots: number; bowled: number; economy: number
  dismissals: number; stumpings: number
}

// Each title is a strength measured against its own yardstick. The one a
// player clears by most is theirs, so a bowler, a keeper and someone who just
// turned up every Sunday all have a way in.
function pickTitle(t: Totals): { title: string; phrase: string } {
  const winPct = t.played ? t.won / t.played : 0
  const options: [score: number, title: string, phrase: string][] = [
    [t.runs / 400, 'Run Machine', `${count(t.runs, 'run')} in the year`],
    [t.sixes / 12, 'Six Hitter', `${count(t.sixes, 'six', 'sixes')} over the rope`],
    [t.balls >= 50 ? t.strikeRate / 130 : 0, 'Fast Scorer', `Strike rate of ${Math.round(t.strikeRate)}`],
    [t.wickets / 18, 'Strike Bowler', `${count(t.wickets, 'wicket')} in the year`],
    [t.dots / 180, 'Dot Ball Boss', `${count(t.dots, 'dot ball')} in the year`],
    [t.bowled >= 60 && t.economy > 0 ? 6.5 / t.economy : 0, 'Hard to Hit', `Only ${t.economy.toFixed(1)} runs an over`],
    [t.stumpings / 4, 'Fast Gloves', `${count(t.stumpings, 'stumping')} behind the wicket`],
    [t.dismissals / 14, 'Safe Hands', `${count(t.dismissals, 'dismissal')} in the field`],
    [1.25 * Math.min(t.runs / 200, t.wickets / 10), 'Complete Package', `${count(t.runs, 'run')} and ${count(t.wickets, 'wicket')}`],
    [t.won >= 4 ? winPct / 0.62 : 0, 'Lucky Charm', `Won ${t.won} of ${t.played} matches played`],
    [t.early / 10, 'Early Riser', `${count(t.early, 'match', 'matches')} at the 7:30 am start`],
    [t.grounds / 12, 'Ground Hopper', `Played at ${count(t.grounds, 'ground')}`],
    [t.played / 40, 'Ever Present', `${count(t.played, 'match', 'matches')} in Spartans colours`],
  ]
  const best = options.reduce((a, b) => (b[0] > a[0] ? b : a))
  if (best[0] >= 1) return { title: best[1], phrase: best[2] }
  if (t.grounds >= 8) return { title: 'Ground Hopper', phrase: `Played at ${t.grounds} grounds` }
  const often = t.played === 1 ? 'in 2026' : t.played === 2 ? 'twice in 2026' : `${t.played} times in 2026`
  return { title: 'True Spartan', phrase: `Answered the call ${often}` }
}

/** Null when the player appears in none of the year's teams. */
export function buildPlayerYear(
  player: { id: string; name: string },
  allMatches: YearMatch[],
  rows: YearRows,
  names: Map<string, string>,
): PlayerYear | null {
  const teams = new Map<string, Set<string>>()
  for (const r of rows.team) {
    if (!r.player_id) continue
    if (!teams.has(r.match_id)) teams.set(r.match_id, new Set())
    teams.get(r.match_id)!.add(r.player_id)
  }
  const matches = allMatches
    .filter(m => teams.get(m.matchId)?.has(player.id))
    .sort((a, b) => `${a.date}${a.slot ?? ''}`.localeCompare(`${b.date}${b.slot ?? ''}`))
  if (matches.length === 0) return null

  const ids = new Set(matches.map(m => m.matchId))
  const order = new Map(matches.map((m, i) => [m.matchId, i]))
  const mine = (r: any) => r.player_id === player.id && ids.has(r.match_id)
  const bat = onePerMatch(rows.batting.filter(mine), 'batted').sort((a, b) => order.get(a.match_id)! - order.get(b.match_id)!)
  const bowl = onePerMatch(rows.bowling.filter(mine), 'did_bowl')
  const field = rows.fielding.filter(mine)

  const cards: YearCard[] = []
  const played = matches.length
  const won = matches.filter(m => m.result === 'WON').length
  const days = new Set(matches.map(m => m.date)).size
  const grounds = new Set(matches.map(m => m.ground).filter(Boolean)).size
  const tournaments = new Set(matches.map(m => m.tournamentId).filter(Boolean)).size
  const early = matches.filter(m => m.slot?.startsWith('07:')).length

  // 1. The season: every match is a ball, a win is gold.
  cards.push({
    kind: 'season', figure: played, phrase: played === 1 ? 'match for Spartans' : 'matches for Spartans',
    results: matches.map(m => m.result === 'WON'),
    rows: [
      ...(won ? [['Wins', fmt(won)] as Row] : []),
      ...(days > 1 ? [['Days at the cricket', fmt(days)] as Row] : []),
      ...(tournaments > 1 ? [['Tournaments', fmt(tournaments)] as Row] : []),
      ...(grounds > 1 ? [['Grounds', fmt(grounds)] as Row] : []),
      ...(played < 4 ? [[played === 1 ? 'Played on' : 'First match', day(matches[0].date)] as Row] : []),
      ...(played === 1 ? [['Against', matches[0].opponent] as Row] : []),
    ].slice(0, 4),
  })

  // 2. Turning up, which is worth a card of its own.
  const weeks = Array.from(new Set(matches.map(m => weekIndex(m.date))))
  if (weeks.length >= 4) {
    const month = mode(matches.map(m => m.date.slice(5, 7)))!
    const home = mode(matches.map(m => m.ground))
    cards.push({
      kind: 'weeks', figure: weeks.length, phrase: 'weeks with a Spartans match', weeks,
      rows: [
        ['Busiest month', `${LONG_MONTHS[Number(month.key) - 1]}, ${month.n} matches`],
        ...(early > 1 ? [['7:30 am starts', fmt(early)] as Row] : []),
        ...(home && home.n > 1 ? [['Second home', home.key] as Row] : []),
      ],
    })
  }

  // 3. The best day, by the scorecard's own MVP points.
  const mvp = new Map<string, number>()
  for (const r of [...bat, ...bowl, ...field]) mvp.set(r.match_id, (mvp.get(r.match_id) ?? 0) + num(r.mvp_score))
  const dayLines = (id: string): Row[] => {
    const lines: Row[] = []
    const b = bat.find(r => r.match_id === id), w = bowl.find(r => r.match_id === id)
    const caught = sum(field.filter(r => r.match_id === id), r => num(r.catches) + num(r.caught_behind))
    const runOuts = sum(field.filter(r => r.match_id === id), r => num(r.run_outs))
    const stumped = sum(field.filter(r => r.match_id === id), r => num(r.stumpings))
    if (b && num(b.runs) >= 10) lines.push([num(b.balls) ? `runs off ${num(b.balls)} balls` : 'runs', `${num(b.runs)}${b.not_out === 'Y' ? '*' : ''}`])
    if (w && num(w.wickets) > 0) lines.push([`in ${num(w.overs)} overs`, `${num(w.wickets)}/${num(w.runs)}`])
    else if (w && num(w.dots) >= 6) lines.push(['dot balls', fmt(num(w.dots))])
    if (caught) lines.push([caught === 1 ? 'catch' : 'catches', fmt(caught)])
    if (stumped) lines.push([stumped === 1 ? 'stumping' : 'stumpings', fmt(stumped)])
    if (runOuts) lines.push([runOuts === 1 ? 'run-out' : 'run-outs', fmt(runOuts)])
    return lines.slice(0, 3)
  }
  const bestDay = [...matches].sort((a, b) => (mvp.get(b.matchId) ?? 0) - (mvp.get(a.matchId) ?? 0))
    .map(m => ({ m, lines: dayLines(m.matchId) })).find(x => x.lines.length > 0)
  if (bestDay) {
    const { m, lines } = bestDay
    cards.push({
      kind: 'day', phrase: 'The day to remember', lines,
      rows: [
        ['Against', m.opponent],
        ['On', day(m.date)],
        ...(m.result === 'WON' ? [['Result', 'Spartans won'] as Row] : m.ground ? [['At', m.ground] as Row] : []),
      ],
    })
  }

  // 4. Batting
  const runs = sum(bat, r => num(r.runs)), balls = sum(bat, r => num(r.balls))
  const fours = sum(bat, r => num(r.fours)), sixes = sum(bat, r => num(r.sixes))
  const notOuts = bat.filter(r => r.not_out === 'Y').length
  const strikeRate = balls ? (runs / balls) * 100 : 0
  if (runs >= 10) {
    const top = bat.reduce((a, r) => (num(r.runs) > num(a.runs) || (num(r.runs) === num(a.runs) && r.not_out === 'Y') ? r : a))
    const fifties = bat.filter(r => num(r.runs) >= 50 && num(r.runs) < 100).length
    const hundreds = bat.filter(r => num(r.runs) >= 100).length
    const outs = bat.length - notOuts
    cards.push({
      kind: 'bat', figure: runs, phrase: bat.length === 1 ? 'runs in one innings' : `runs in ${bat.length} innings`,
      innings: bat.map(r => ({ runs: num(r.runs), notOut: r.not_out === 'Y' })),
      rows: ([
        bat.length > 1 && ['Best', `${num(top.runs)}${top.not_out === 'Y' ? '*' : ''}`],
        hundreds > 0 && ['Hundreds', fmt(hundreds)],
        fifties > 0 && ['Fifties', fmt(fifties)],
        fours + sixes > 0 && ['Fours and sixes', `${fmt(fours)} and ${fmt(sixes)}`],
        balls >= 30 && strikeRate >= 110 && ['Strike rate', String(Math.round(strikeRate))],
        outs >= 5 && runs / outs >= 20 && ['Average', (runs / outs).toFixed(1)],
        notOuts > 0 && ['Not out', times(notOuts)],
      ] as (Row | false)[]).filter((r): r is Row => !!r).slice(0, 4),
    })
  }

  // 5. Bowling. Dots lead when the wickets were few.
  const wickets = sum(bowl, r => num(r.wickets)), dots = sum(bowl, r => num(r.dots))
  const ballsBowled = sum(bowl, r => oversToBalls(r.overs)), conceded = sum(bowl, r => num(r.runs))
  const maidens = sum(bowl, r => num(r.maidens))
  const economy = ballsBowled ? conceded / (ballsBowled / 6) : 0
  if (wickets >= 3 || dots >= 6) {
    const best = bowl.reduce((a, r) => (num(r.wickets) > num(a.wickets) || (num(r.wickets) === num(a.wickets) && num(r.runs) < num(a.runs)) ? r : a))
    const lead = wickets >= 3
    const hauls = bowl.filter(r => num(r.wickets) >= 3).length
    cards.push({
      kind: 'bowl', figure: lead ? wickets : dots, phrase: lead ? 'wickets taken' : 'dot balls bowled', dots, wickets,
      rows: ([
        lead ? dots > 0 && ['Dot balls', fmt(dots)] : wickets > 0 && ['Wickets', fmt(wickets)],
        num(best.wickets) >= 2 && ['Best figures', `${num(best.wickets)}/${num(best.runs)}`],
        hauls > 0 && ['Three wickets or more', times(hauls)],
        ballsBowled >= 60 && economy <= 7.5 && ['Economy', economy.toFixed(2)],
        maidens > 0 && ['Maidens', fmt(maidens)],
        ballsBowled >= 30 && ['Overs bowled', fmt(Math.floor(ballsBowled / 6))],
      ] as (Row | false)[]).filter((r): r is Row => !!r).slice(0, 4),
    })
  }

  // 6. Fielding
  const catches = sum(field, r => num(r.catches) + num(r.caught_behind))
  const runOuts = sum(field, r => num(r.run_outs)), stumpings = sum(field, r => num(r.stumpings))
  const dismissals = catches + runOuts + stumpings
  if (dismissals > 0) {
    cards.push({
      kind: 'field', figure: dismissals, phrase: dismissals === 1 ? 'dismissal in the field' : 'dismissals in the field', catches, runOuts, stumpings,
      rows: ([
        catches > 0 && ['Catches', fmt(catches)],
        runOuts > 0 && ['Run-outs', fmt(runOuts)],
        stumpings > 0 && ['Stumpings', fmt(stumpings)],
      ] as (Row | false)[]).filter((r): r is Row => !!r),
    })
  }

  // 7. The people, which everyone has.
  const together = new Map<string, number>()
  for (const m of matches) teams.get(m.matchId)!.forEach(id => { if (id !== player.id && names.has(id)) together.set(id, (together.get(id) ?? 0) + 1) })
  const mates = Array.from(together.entries()).sort((a, b) => b[1] - a[1] || names.get(a[0])!.localeCompare(names.get(b[0])!))
  if (mates.length > 0) {
    cards.push({
      kind: 'mates', figure: mates.length, phrase: mates.length === 1 ? 'teammate in 2026' : 'teammates in 2026', together: mates.map(x => x[1]),
      rows: played >= 4 ? mates.slice(0, 4).map(([id, n]) => [names.get(id)!, `${n} matches`] as Row) : [],
    })
  }

  // 8. The title, and the year on one card.
  cards.push({
    kind: 'title',
    ...pickTitle({ played, won, grounds, early, weeks: weeks.length, runs, balls, sixes, strikeRate, wickets, dots, bowled: ballsBowled, economy, dismissals, stumpings }),
    rows: ([
      ['Matches', fmt(played)],
      won > 0 && ['Wins', fmt(won)],
      runs >= 10 && ['Runs', fmt(runs)],
      wickets > 0 && ['Wickets', fmt(wickets)],
      wickets < 3 && dots >= 6 && ['Dot balls', fmt(dots)],
      dismissals > 0 && ['Dismissals', fmt(dismissals)],
      ['Teammates', fmt(mates.length)],
    ] as (Row | false)[]).filter((r): r is Row => !!r).slice(0, 6),
  })

  return { name: player.name, cards }
}
