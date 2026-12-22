// Pure rules and wording for outstanding-dues reminders — no server imports,
// so client components and tests can use it. See features/dues-reminders.md.

export const MIN_DUES_FOR_PUSH = 100

export interface DuesRow {
  player_id: string
  name: string
  status: string
  owed: number
  has_push: boolean
  left_club: boolean
  whatsapp_url: string | null
  last_reminder: { channel: 'push' | 'whatsapp'; at: string } | null
}

export const rupees = (n: number) => `₹${Math.abs(n).toLocaleString('en-IN')}`

export function qualifiesForPush(p: { status: string; balance: number; leftClub: boolean }): boolean {
  return p.status !== 'expelled' && !p.leftClub && p.balance <= -MIN_DUES_FOR_PUSH
}

// Monday (YYYY-MM-DD) of the IST week containing `now`.
export function istWeekStart(now: Date): string {
  const ist = new Date(now.getTime() + 5.5 * 60 * 60 * 1000)
  ist.setUTCDate(ist.getUTCDate() - ((ist.getUTCDay() + 6) % 7))
  return ist.toISOString().slice(0, 10)
}

export function buildDuesPush(balance: number) {
  return {
    title: 'Spartans wallet: dues pending',
    body: `Your wallet balance is -${rupees(balance)}. Please top up when you can. Tap to see your statement and how to pay.`,
    url: '/wallet',
    tag: 'dues-reminder',
  }
}

// wa.me needs a country code; a bare 10-digit number is treated as Indian.
// null when there is no usable number.
export function buildDuesWhatsAppUrl(input: {
  name: string; whatsapp: string | null; balance: number; upiId: string | null
}): string | null {
  const digits = (input.whatsapp ?? '').replace(/\D/g, '').replace(/^0+/, '')
  if (digits.length < 10) return null
  const phone = digits.length === 10 ? `91${digits}` : digits
  const pay = input.upiId
    ? `\n\nUPI ID: ${input.upiId}\nPlease share the payment screenshot here once done.`
    : ''
  const text =
    `Hi ${input.name.trim().split(/\s+/)[0]}, your Spartans CC wallet balance is *-${rupees(input.balance)}*. ` +
    `Could you please top it up when you get a chance?${pay}\n\n` +
    `You can see the full statement on the Hub:\nhttps://hub.spartanscricketclub.in/wallet\n\nThanks! 🏏`
  return `https://wa.me/${phone}?text=${encodeURIComponent(text)}`
}
