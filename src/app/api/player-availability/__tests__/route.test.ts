// E ("either game today") can't be saved when the day has only one game.
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { createFakeSupabase, type FakeTables } from '../../squad/__tests__/fakeSupabase'
import { singleGameDates, SINGLE_GAME_DAY_MESSAGE } from '@/lib/singleGameDay'

let tables: FakeTables
let user: Record<string, unknown>

vi.mock('next-auth', () => ({ getServerSession: async () => ({ user }) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/rateLimit', () => ({ rateLimit: async () => null, RATE_LIMITS: {} }))
vi.mock('@/lib/supabase', () => ({ createServiceClient: () => createFakeSupabase(tables) }))

import { POST } from '../route'

const mark = (booking_id: string, response: string) =>
  POST(new NextRequest('http://localhost/api/player-availability', {
    method: 'POST',
    body: JSON.stringify({ booking_id, response }),
  }))

beforeEach(() => {
  user = { playerId: 'p1', playerStatus: 'active' }
  tables = {
    squad: [], availability: [], availability_audit: [], squad_audit: [],
    players: [{ id: 'p1', wallet_balance: 0, dues_override: false, dues_override_at: null, status: 'active' }],
    bookings: [
      { id: 'sat',  game_date: '2027-01-02', status: 'confirmed' },
      { id: 'held', game_date: '2027-01-02', status: 'soft_block' },
      { id: 'sun1', game_date: '2027-01-03', status: 'confirmed' },
      { id: 'sun2', game_date: '2027-01-03', status: 'confirmed' },
    ],
  } as FakeTables
})

describe('E on a single-game day', () => {
  it('is refused, and a reserved slot does not count as a second game', async () => {
    const res = await mark('sat', 'E')
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe(SINGLE_GAME_DAY_MESSAGE)
    expect(tables.availability).toHaveLength(0)
  })

  it('is refused for a captain too', async () => {
    user.isCaptain = true
    expect((await mark('sat', 'E')).status).toBe(400)
  })

  it('leaves Y, O and L alone', async () => {
    for (const code of ['Y', 'O', 'L']) expect((await mark('sat', code)).status).toBe(200)
  })

  it('is allowed when the day has two games', async () => {
    expect((await mark('sun1', 'E')).status).toBe(200)
  })

  it('singleGameDates returns only dates with one game', () => {
    const d = (game_date: string) => ({ game_date })
    expect(Array.from(singleGameDates([d('2027-01-02'), d('2027-01-03'), d('2027-01-03')]))).toEqual(['2027-01-02'])
  })
})
