// Recommended wallet top-up on the match card. Pure, so the cards and tests
// can use it. See features/fee-reminders.md §10.

const ROUND_TO = 100

export interface WalletTopUp {
  amount: number       // rounded up to the next ₹100
  matches: number      // selected matches the amount pays for
  pendingFees: number  // fees for matches already played but not yet debited
}

export interface SelectedMatchFee { bookingId: string; fee: number }

// One figure covering every match the player is selected for, plus fees still
// to be debited, that leaves `oneMatchFee` in the wallet. That is the balance
// the finance PDF calls "Ready to play". null when the wallet already does.
export function recommendTopUp(input: {
  balance: number
  matches: SelectedMatchFee[]                         // charged to this player, in date order
  pending: { booking_id: string; share: number }[]
  oneMatchFee: number
}): { bookingId: string; topUp: WalletTopUp } | null {
  if (!input.matches.length) return null
  const listed = new Set(input.matches.map(m => m.bookingId))
  const pendingFees = input.pending
    .filter(f => !listed.has(f.booking_id))
    .reduce((s, f) => s + f.share, 0)
  const fees = input.matches.reduce((s, m) => s + m.fee, 0)
  const short = input.oneMatchFee - (input.balance - pendingFees - fees)
  if (short <= 0) return null
  return {
    // Shown once, on the nearest match, so two cards never show two amounts
    // that a player could add together.
    bookingId: input.matches[0].bookingId,
    topUp: { amount: Math.ceil(short / ROUND_TO) * ROUND_TO, matches: input.matches.length, pendingFees },
  }
}

const inr = (n: number) => `₹${n.toLocaleString('en-IN')}`

export function topUpMessage(t: WalletTopUp): { amount: string; reason: string } {
  const covers = t.matches === 1 ? 'this match' : `your ${t.matches} selected matches`
  const played = t.pendingFees > 0 ? ` (includes ${inr(t.pendingFees)} not yet debited for matches played)` : ''
  return { amount: `Top up ${inr(t.amount)}`, reason: `to cover ${covers} and your next one${played}` }
}
