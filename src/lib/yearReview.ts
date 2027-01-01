// The 2026 club year in review (/records/2026) — pure data, no DB access.
// See .claude/rules/features/year-in-review.md.
//
// A fixed snapshot on purpose: these are the all-time records as they stood on
// 31 Dec 2026. Reading the live Record Book instead would drop a card the
// moment a 2027 match broke that record. `old` is the best from before 2026,
// and `stood` runs from that match to the first 2026 match that beat it.

export type CardArt = 'board' | 'bat' | 'bowl' | 'shield' | 'pair' | 'road' | 'medal' | 'cup'
export type CardTone = 'red' | 'blue' | 'green' | 'purple'

export interface RecordCard {
  kind: 'record'
  title: string
  format: 'T20' | 'T30'
  figure: string
  detail?: string
  holder: string
  opponent: string
  date: string           // YYYY-MM-DD
  old: string
  oldBy: string
  stood?: string
  timesBroken?: string   // set when the record fell more than once in 2026
  art: CardArt
  tone: CardTone
}

export interface SeasonCard {
  kind: 'season'
  title: string
  figure: string
  detail: string
  teaser: string
  rows: [name: string, result: string][]
  summary: string
  art: CardArt
  tone: CardTone
}

export type ReviewCard = RecordCard | SeasonCard

const record = (c: Omit<RecordCard, 'kind'>): RecordCard => ({ kind: 'record', ...c })
const season = (c: Omit<SeasonCard, 'kind'>): SeasonCard => ({ kind: 'season', ...c })

export const REVIEW_2026 = {
  year: 2026,
  matches: 135,   // confirmed, non-practice, all formats
  wins: 73,
  cards: [
    record({ title: 'Highest team total', format: 'T30', figure: '355/5', detail: 'in 30 overs', holder: 'Spartans', opponent: 'Meister Undefeated', date: '2026-05-03', old: '298/5', oldBy: 'vs GutsNGlory., Nov 2024', stood: '1 year 4 months', timesBroken: 'twice', art: 'board', tone: 'red' }),
    record({ title: 'Highest individual score', format: 'T30', figure: '158', detail: 'off 92 balls', holder: 'Kushal Vidya', opponent: 'Team Oldmonks', date: '2026-09-06', old: '136*', oldBy: 'Shijil Narayanan, Jun 2023', stood: '3 years 3 months', art: 'bat', tone: 'blue' }),
    record({ title: 'Best bowling figures', format: 'T30', figure: '6/31', holder: 'Trinadh Gondu', opponent: 'Born Crickets Club', date: '2026-04-05', old: '5/34', oldBy: 'Shabarinath, Jul 2025', stood: '7 months', timesBroken: 'three times', art: 'bowl', tone: 'green' }),
    record({ title: 'Highest successful chase', format: 'T30', figure: '262/6', detail: 'in 26.1 overs', holder: 'Spartans', opponent: 'Deadline Smashers', date: '2026-03-14', old: '196/7', oldBy: 'vs Phoenix Legion, Aug 2025', stood: '7 months', art: 'board', tone: 'purple' }),
    record({ title: 'Highest successful chase', format: 'T20', figure: '198/4', detail: 'in 17 overs', holder: 'Spartans', opponent: 'Sabre Spartans', date: '2026-07-25', old: '182/8', oldBy: 'vs Bootstrap Journeys, Mar 2025', stood: '1 year 4 months', art: 'board', tone: 'red' }),
    record({ title: 'Lowest total defended', format: 'T20', figure: '74', detail: 'bowled them out for 66', holder: 'Spartans', opponent: 'The Batallion', date: '2026-03-19', old: '123', oldBy: 'vs Thunderbolts Cricket Club, Oct 2025', stood: '5 months', art: 'shield', tone: 'green' }),
    record({ title: 'Lowest total defended', format: 'T30', figure: '131', detail: 'kept them to 99', holder: 'Spartans', opponent: 'Rejigx', date: '2026-10-17', old: '135', oldBy: 'vs Asteroids, Oct 2025', stood: '11 months', art: 'shield', tone: 'blue' }),
    record({ title: 'Most run-outs in a match', format: 'T20', figure: '3', detail: 'run-outs', holder: 'Rahul Priyadarshi', opponent: 'Gladiator', date: '2026-01-26', old: '2', oldBy: 'Shared by five players', art: 'bowl', tone: 'purple' }),
    record({ title: '1st-wicket partnership', format: 'T20', figure: '158', detail: 'off 91 balls', holder: 'DS Sakketha & Kushal Vidya', opponent: 'Icarus Xi', date: '2026-10-17', old: '114', oldBy: 'Rahul Priyadarshi & Shabarinath, Sep 2024', stood: '2 years', art: 'pair', tone: 'blue' }),
    record({ title: '3rd-wicket partnership', format: 'T20', figure: '145', detail: 'off 81 balls', holder: 'Kushal Vidya & DS Sakketha', opponent: 'Misfield Mafia', date: '2026-09-05', old: '119', oldBy: 'Anurag T & Rahul Priyadarshi, Feb 2024', stood: '2 years 7 months', art: 'pair', tone: 'red' }),
    record({ title: '5th-wicket partnership', format: 'T20', figure: '91*', detail: 'off 50 balls', holder: 'Harsha Konka & Kushal Vidya', opponent: 'Sabre Spartans', date: '2026-07-25', old: '84*', oldBy: 'Udaya Shankar & Siva Kumar, Apr 2025', stood: '1 year 3 months', art: 'pair', tone: 'purple' }),
    record({ title: '6th-wicket partnership', format: 'T20', figure: '77*', detail: 'off 36 balls', holder: 'Udaya Shankar & Kathiresh Kumar', opponent: 'BR Echo', date: '2026-02-14', old: '64', oldBy: 'Siva & Karan, May 2025', stood: '8 months', art: 'pair', tone: 'green' }),
    record({ title: '9th-wicket partnership', format: 'T20', figure: '29', detail: 'off 15 balls', holder: 'Siva Kumar & Kiran Kumar', opponent: 'Kalinga Cricket Club', date: '2026-03-28', old: '22*', oldBy: 'Muthukumar R & Ramesh Shanmugamoorthy, May 2024', stood: '1 year 8 months', timesBroken: 'twice', art: 'pair', tone: 'blue' }),
    record({ title: '10th-wicket partnership', format: 'T20', figure: '27', detail: 'off 19 balls', holder: 'Pranab Naidu & Ramesh Shanmugamoorthy', opponent: 'Smashers', date: '2026-06-27', old: '8', oldBy: 'Nagarjun H & Muthukumar R, Sep 2025', stood: '7 months', timesBroken: 'twice', art: 'pair', tone: 'red' }),
    record({ title: '3rd-wicket partnership', format: 'T30', figure: '127', detail: 'off 77 balls', holder: 'Gunasagar & Harsha Konka', opponent: 'Deadline Smashers', date: '2026-03-14', old: '80', oldBy: 'Venkat R & Chan, Jan 2025', stood: '1 year 2 months', art: 'pair', tone: 'purple' }),
    record({ title: '4th-wicket partnership', format: 'T30', figure: '128', detail: 'off 83 balls', holder: 'Tushar Shankar & Siva Kumar', opponent: 'Bangalore Bolsters', date: '2026-07-04', old: '85', oldBy: 'Kiran Spartans & Muthukumar R, Oct 2023', stood: '2 years 9 months', art: 'pair', tone: 'green' }),
    record({ title: '6th-wicket partnership', format: 'T30', figure: '88', detail: 'off 47 balls', holder: 'Udaya Shankar & Kushal Vidya', opponent: 'Deadline Smashers', date: '2026-10-24', old: '84', oldBy: 'Muthukumar R & Vivek B, Aug 2024', stood: '2 years 2 months', art: 'pair', tone: 'blue' }),
    season({
      title: 'Tournaments in the knockouts', figure: '7', detail: 'tournaments', teaser: 'How many times did we get past the league stage?',
      summary: 'Past the league stage', art: 'road', tone: 'blue',
      rows: [
        ['Glanz T20 Premier League', 'Final'], ['Champions League Edition III', 'Final in Feb'], ['NVD Championship', 'Semi-final'],
        ['BlendIn Challengers 3.0', 'Semi-final'], ['Professionals League T30', 'Semi-final'], ['SSL 15.0', 'Quarter-final'],
        ['Trumphate Cash Prize League', 'Second round'],
      ],
    }),
    season({
      title: 'Runners-up', figure: '1', detail: 'final, lost by 4 wickets', teaser: 'One match away from the trophy',
      summary: 'Glanz T20 Premier League', art: 'medal', tone: 'purple', rows: [['Glanz T20 Premier League', 'vs CricFlames, 9 May']],
    }),
    season({
      title: 'Trophies won', figure: '2', detail: 'one-day cups, every game won', teaser: 'And the silverware?',
      summary: 'Republic Day Cup, Christmas Cup', art: 'cup', tone: 'red', rows: [['Republic Day Cup', '26 Jan'], ['Christmas Cup', '25 Dec']],
    }),
  ] as ReviewCard[],
}

// '2026-05-03' → '3 May'. No Date parsing, so no timezone shift.
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export function shortDate(iso: string): string {
  const [, m, d] = iso.split('-').map(Number)
  return `${d} ${MONTHS[m - 1]}`
}

/** The Home banner shows for January 2027 only, in IST. */
export function isReviewBannerLive(now: Date = new Date()): boolean {
  return new Date(now.getTime() + 5.5 * 3600_000).toISOString().startsWith('2027-01')
}

/** '355/5' → 355 and '/5', so the count-up can animate the leading number. */
export function splitFigure(figure: string): { n: number; rest: string } {
  const n = parseInt(figure, 10)
  return { n, rest: figure.slice(String(n).length) }
}
