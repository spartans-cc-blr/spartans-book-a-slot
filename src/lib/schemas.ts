// src/lib/schemas.ts
import { z } from 'zod'
import { WALLET_KINDS, type WalletKind } from '@/lib/walletView'
import { isCricheroesUrl } from '@/lib/cricheroesId'

// ── SHARED CONSTANTS ────────────────────────────────────────────────────────

export const SKILLS = [
  'Right Hand Opening Batsman',
  'Right Hand Top Order Batsman',
  'Right Hand Middle Order Batsman',
  'Right Hand Lower Order Batsman',
  'Left Hand Opening Batsman',
  'Left Hand Top Order Batsman',
  'Left Hand Middle Order Batsman',
  'Right Hand Wicket Keeping Batsman',
  'Left Hand Wicket Keeping Batsman',
  'Right Arm Fast Medium Bowler',
  'Right Arm Medium Pace Bowler',
  'Right Arm Off Break Bowler',
  'Right Arm Leg Break Bowler',
  'Left Arm Fast Medium Bowler',
  'Left Arm Medium Pace Bowler',
  'Left Arm Off Break Bowler',
  'Left Arm Leg Break Bowler',
] as const

export const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'] as const

// Strict YYYY-MM-DD — 4-digit year only. Postgres `date` will happily accept
// a mistyped 5+ digit year (e.g. '12026-08-15'), which then throws
// `RangeError: Invalid time value` out of date-fns when rendered.
export const GAME_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/

// A previous version of this check was a loose substring regex
// (`/chshare\.link|cricheroes\.in/`) that both rejected real
// cricheroes.com profile URLs and would pass a lookalike host containing
// that substring anywhere (e.g. cricheroes.in.attacker.example). Proper
// hostname check instead — same allowlist src/lib/cricheroesId.ts treats
// as the only hosts it will ever fetch server-side.
export const cricheroesUrlSchema = z
  .string()
  .url('Must be a valid URL')
  .refine(isCricheroesUrl, 'Must be a CricHeroes URL (cricheroes.com, cricheroes.in, or chshare.link)')

// ── PLAYER SELF-EDIT (PATCH /api/players/[id]) ──────────────────────────────

export const playerSelfEditSchema = z.object({
  whatsapp: z
    .string()
    .regex(/^91\d{10}$/, 'WhatsApp must be in format 91XXXXXXXXXX')
    .optional(),
  dob: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'DOB must be YYYY-MM-DD')
    .optional(),
  jersey_name: z
    .string()
    .max(20, 'Jersey name max 20 characters')
    .optional(),
  jersey_number: z
    .number()
    .int()
    .min(0)
    .max(999)
    .optional(),
  blood_group: z
    .enum(BLOOD_GROUPS)
    .optional(),
  primary_skill: z
    .enum(SKILLS)
    .optional(),
  secondary_skill: z
    .enum(SKILLS)
    .optional(),
  cricheroes_url: cricheroesUrlSchema
    .optional()
    .or(z.literal('')),  // allow clearing the field
})

// ── PLAYER REGISTRATION (POST /api/players/register) ────────────────────────

export const playerRegisterSchema = z.object({
  token: z
    .string()
    .min(1, 'Invite token is required'),
  name: z
    .string()
    .min(2, 'Name must be at least 2 characters')
    .max(80, 'Name max 80 characters')
    .trim(),
  whatsapp: z
    .string()
    .regex(/^91\d{10}$/, 'WhatsApp must be in format 91XXXXXXXXXX')
    .optional()
    .or(z.literal('')),
  jersey_name: z
    .string()
    .max(20, 'Jersey name max 20 characters')
    .optional()
    .or(z.literal('')),
  jersey_number: z
    .number()
    .int()
    .min(0)
    .max(999)
    .optional()
    .nullable(),
  primary_skill: z
    .enum(SKILLS)
    .optional(),
  dob: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'DOB must be YYYY-MM-DD')
    .optional()
    .or(z.literal('')),
})

// ── AVAILABILITY (POST /api/player-availability) ─────────────────────────────

export const availabilitySchema = z.object({
  booking_id: z.string().uuid('booking_id must be a valid UUID'),
  response:   z.enum(['Y', 'E', 'O', 'L'], {
    message: 'response must be Y, E, O, or L',
  }),
})

// ── INVITE TOKEN GENERATION (POST /api/invite-tokens) ───────────────────────

export const inviteTokenSchema = z.object({
  // No body fields required — created_by comes from session server-side
  // Optional: note for audit purposes
  note: z.string().max(200).optional(),
})

// ── PLAYER IDENTITY RECONCILIATION (POST /api/admin/player-reconciliation) ──
// See src/lib/playerIdentityResolution.ts and
// .claude/rules/features/player-identity-resolution.md

const scorecardNameField = z.string().min(1, 'scorecard_name is required').max(120)

export const playerReconciliationConfirmSchema = z.object({
  mode:           z.literal('confirm'),
  scorecard_name: scorecardNameField,
  player_id:      z.string().uuid('player_id must be a valid UUID'),
  // 'global' writes a player_name_aliases row (applies to every match);
  // { match_id } writes a match_name_overrides row (this match only) —
  // for genuine same-name-same-match collisions the global alias can't express.
  scope: z.union([
    z.literal('global'),
    z.object({ match_id: z.string().min(1, 'match_id is required') }),
  ]),
})

export const playerReconciliationIgnoreSchema = z.object({
  mode:           z.literal('ignore'),
  scorecard_name: scorecardNameField,
})

export const playerReconciliationReconcileSchema = z.object({
  mode:           z.literal('reconcile'),
  scorecard_name: scorecardNameField,
})

export const playerReconciliationRequestSchema = z.discriminatedUnion('mode', [
  playerReconciliationConfirmSchema,
  playerReconciliationIgnoreSchema,
  playerReconciliationReconcileSchema,
])

// ── BOOKING BACKFILL (POST /api/admin/booking-backfill) ────────────────────
// Creates a Hub `bookings` row for a match that happened but was never
// entered into Hub at all (predates the portal, or was simply missed) — a
// different gap from scorecardBackfill.ts, which assumes the booking
// already exists. See src/lib/bookingBackfill.ts.

const backfillMatchIdField = z.string().min(1, 'match_id is required').max(30)

// Optional booking details, accepted by both the auto and the manual create
// paths. captain_player_id is for a past-match stand-in with no captains row
// (see src/lib/bookingCaptain.ts).
const backfillExtras = {
  cricheroes_url:    z.string().trim().max(500).refine(isCricheroesUrl, 'Must be a CricHeroes URL').optional(),
  ground_id:         z.string().uuid().optional(),
  captain_id:        z.string().uuid().optional(),
  captain_player_id: z.string().uuid().optional(),
}

export const bookingBackfillPreviewSchema = z.object({
  dry_run:  z.literal(true),
  match_id: backfillMatchIdField,
}).strict()

export const bookingBackfillConfirmSchema = z.object({
  dry_run:       z.literal(false),
  match_id:      backfillMatchIdField,
  tournament_id: z.string().uuid('tournament_id must be a valid UUID'),
  format:        z.enum(['T20', 'T30']),
  slot_time:     z.enum(['07:30', '10:30', '12:30', '14:30']),
  ...backfillExtras,
}).strict()

// Fallback path for when CricHeroes itself is unreachable (rate limited or
// otherwise) and the normal confirm step above — which re-derives
// game_date/opponent_name/ground from a fresh CricHeroes fetch — has
// nothing to re-derive them from. The admin supplies game_date (and,
// optionally, opponent_name) directly instead; every other guard
// (duplicate match_id, tournament-exists, the past-date check) still
// applies exactly as the auto path. `.strict()` on every variant here is
// load-bearing, not cosmetic: without it, a manual-mode payload (which
// happens to carry every field bookingBackfillConfirmSchema requires, plus
// some it doesn't know about) would silently also validate against the
// confirm schema in the z.union below, and whichever schema the union
// tries first would win — `.strict()` makes the extra/missing fields a
// real mismatch instead of a silently-ignored one, so each payload shape
// can only ever match its own schema. See
// features/post-match-scorecard.md §18.
export const bookingBackfillManualSchema = z.object({
  dry_run:       z.literal(false),
  manual:        z.literal(true),
  match_id:      backfillMatchIdField,
  tournament_id: z.string().uuid('tournament_id must be a valid UUID'),
  format:        z.enum(['T20', 'T30']),
  slot_time:     z.enum(['07:30', '10:30', '12:30', '14:30']),
  game_date:     z.string().regex(GAME_DATE_REGEX, 'game_date must be YYYY-MM-DD'),
  opponent_name: z.string().trim().min(1).max(120).optional(),
  ...backfillExtras,
}).strict()

export const bookingBackfillRequestSchema = z.union([
  bookingBackfillPreviewSchema,
  bookingBackfillManualSchema,
  bookingBackfillConfirmSchema,
])

// ── SCORECARD VERIFICATION & RECONCILIATION ─────────────────────────────────
// POST /api/matches/[id]/verify-scorecard
// POST/DELETE /api/matches/[id]/flag-reconciliation
// See .claude/rules/features/post-match-scorecard.md

export const flagReconciliationSchema = z.object({
  note: z
    .string()
    .min(3, 'Note must be at least 3 characters')
    .max(500, 'Note max 500 characters')
    .trim(),
})

export const resolveReconciliationSchema = z.object({
  note: z.string().max(500, 'Note max 500 characters').trim().optional(),
})

// ── BOOKING RULE OVERRIDES (admin-only) ─────────────────────────────────────
// POST /api/bookings, PATCH /api/bookings/[id] — see booking_rule_overrides
// and .claude/rules/architecture.md §7 (R1-R7 rules engine)

export const bookingRuleOverrideSchema = z.object({
  // R8 (captain unavailable for this exact slot) is a pure warning — never
  // blocking, so it never actually reaches the override flow — but kept in
  // this enum so ValidationError['rule'] and this schema stay in sync,
  // matching how R7 was added here alongside its own addition.
  rule: z.enum(['R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7', 'R8', 'R9']),
  reason: z
    .string()
    .min(3, 'Override reason must be at least 3 characters')
    .max(500, 'Override reason max 500 characters')
    .trim(),
  // Only used by PATCH /api/bookings/[id] (which never re-runs
  // validateBooking server-side) to log the exact rule message the admin
  // saw client-side at the time they overrode it. POST /api/bookings
  // ignores this field entirely and freezes the message it computed itself.
  message: z.string().max(500).trim().optional(),
})

export const bookingRuleOverridesSchema = z.array(bookingRuleOverrideSchema).max(9).optional()

// ── CAPTAIN UNAVAILABLE DATES (POST /api/player/future-availability) ───────
// Slot-level "I already know I can't lead a game" marker for dates that
// don't have a booking yet — feeds the tournament share page's suggestion
// engines (getSuggestedOpenDates()'s day-level exclusion, R8's exact-slot
// warning), never anything else. See player_future_availability (migration
// 067) and .claude/rules/features/player-future-availability.md.
//
// 'L' only — captain-only, Captains' Corner "Unavailable Dates" page. Y/O/E
// were dropped (August 2026): nothing has ever consumed them (only 'L' is
// checked anywhere), and the route was narrowed from every active player to
// isCaptain||isAdmin at the same time (see route.ts) since a "when am I
// generally free" signal from non-captains had no consumer either — the
// table/column names and shape are unchanged, only what's accepted here.
//
// Two request shapes: a single (game_date, slot_time) row, or
// `whole_day: true` which the route fans out server-side to all 4
// slot_time rows.

export const futureAvailabilitySlotTimeSchema = z.enum(['07:30', '10:30', '12:30', '14:30'])
export const futureAvailabilityResponseSchema = z.literal('L')

export const futureAvailabilityRequestSchema = z.object({
  game_date: z.string().regex(GAME_DATE_REGEX, 'game_date must be YYYY-MM-DD'),
  response:  futureAvailabilityResponseSchema,
  slot_time: futureAvailabilitySlotTimeSchema.optional(),
  whole_day: z.literal(true).optional(),
}).refine(data => data.whole_day === true || !!data.slot_time, {
  message: 'slot_time is required unless whole_day is true',
})

// ── WALLET TRANSACTIONS (admin-only) ────────────────────────────────────────
// POST/GET /api/wallet/transactions — see wallet_transactions table
// (live in Supabase, not yet in supabase/migrations/ — same drift pattern
// documented elsewhere in this repo) and .claude/rules/security.md §10.

// ── MATCH FEE APPLICATION + PER-PLAYER SHARE ADJUSTMENTS (admin-only) ──────
// POST /api/fees/apply — see match_fee_waivers table and
// .claude/rules/features/post-match-scorecard.md §16.
//
// player_units maps player_id -> number of fee "shares" (0-12). A player
// not present in the map falls back to the server-computed default
// (0 for a standing exemption or no recorded batting/bowling role, 1 for a
// recognized role) — the client only ever needs to send entries that
// diverge from what it was shown. Whether a reason is required depends on
// comparing the final units against those server-computed defaults, which
// this schema has no way to know — that check happens in the route handler
// itself, not here.

export const feesApplySchema = z.object({
  booking_id: z.string().uuid('booking_id must be a valid UUID'),
  confirm: z.boolean(),
  player_units: z.record(z.string().uuid(), z.number().int().min(0).max(12))
    .refine(units => Object.keys(units).length <= 20, 'Too many players')
    .optional()
    .default({}),
  adjustment_reason: z.string().min(3).max(300).trim().optional(),
})

// PATCH /api/fees/apply — corrects an already-applied match fee split at
// the match level. Recomputes the per-player share the same way the
// original apply did (computeMatchFeeSplit — same squad/exemptions/units
// logic) and posts one adjusting debit/credit per affected player for
// exactly the difference against what they've actually been charged so
// far — never a per-wallet manual edit. correction_reason is required
// whenever confirm is true — why the whole match's fee is being revisited,
// distinct from adjustment_reason (a single player's share diverging from
// the server-computed default). See features/post-match-scorecard.md §6.1.
export const feesCorrectSchema = z.object({
  booking_id: z.string().uuid('booking_id must be a valid UUID'),
  confirm: z.boolean(),
  player_units: z.record(z.string().uuid(), z.number().int().min(0).max(12))
    .refine(units => Object.keys(units).length <= 20, 'Too many players')
    .optional()
    .default({}),
  adjustment_reason: z.string().min(3).max(300).trim().optional(),
  correction_reason: z.string().min(3, 'Correction reason must be at least 3 characters').max(300, 'Correction reason max 300 characters').trim().optional(),
}).refine(
  data => !data.confirm || !!data.correction_reason,
  { message: 'A reason is required to confirm a match fee correction', path: ['correction_reason'] }
)

// A plain ISO datetime string, never in the future — used for admin
// backdating (a historic transaction the ledger never captured at the
// time) on both the create and edit wallet-transaction routes.
const pastIsoDatetimeSchema = z.string().refine(v => {
  const t = Date.parse(v)
  return !isNaN(t) && t <= Date.now() + 60_000 // small clock-skew allowance
}, 'created_at must be a valid date, not in the future')

export const walletTransactionSchema = z.object({
  player_id: z.string().uuid('player_id must be a valid UUID'),
  type: z.enum(['credit', 'debit'], { message: 'type must be credit or debit' }),
  // Magnitude only — direction comes from `type`. Capped well above any
  // real club fee/top-up to catch a fat-fingered extra zero.
  amount: z.number().positive('amount must be greater than 0').max(100000, 'amount is too large'),
  reason: z
    .string()
    .min(3, 'Reason must be at least 3 characters')
    .max(200, 'Reason max 200 characters')
    .trim(),
  notes: z.string().max(500, 'Notes max 500 characters').trim().optional(),
  // Admin backdating — inserting a historic entry (e.g. a pre-ledger fee or
  // top-up an admin wants on record) at the date it actually happened,
  // rather than "now". Omitted = defaults to now() at the DB layer, same
  // as before this field existed.
  created_at: pastIsoDatetimeSchema.optional(),
})

// PATCH /api/wallet/transactions — admin correction of an existing row.
// player_id and booking_id are deliberately never editable here (see the
// route's own comment) — only the fields a fat-fingered entry or a
// discovered mistake would actually need fixing.
export const walletTransactionEditSchema = z.object({
  id: z.string().uuid('id must be a valid UUID'),
  type: z.enum(['credit', 'debit']).optional(),
  // 0 is allowed here (unlike the create schema's .positive()) — a
  // correction's whole point can be reversing a mistaken charge down to
  // ₹0 while keeping the row visible with an explanation, rather than
  // removing it outright (see walletTransactionDeleteSchema for that).
  amount: z.number().min(0, 'amount cannot be negative').max(100000, 'amount is too large').optional(),
  reason: z.string().min(3, 'Reason must be at least 3 characters').max(200, 'Reason max 200 characters').trim().optional(),
  notes: z.string().max(500, 'Notes max 500 characters').trim().nullable().optional(),
  created_at: pastIsoDatetimeSchema.optional(),
  // Required on every edit — why the correction was made, distinct from
  // (and never overwriting) the transaction's own original `reason`.
  edit_reason: z.string().min(3, 'Edit reason must be at least 3 characters').max(300, 'Edit reason max 300 characters').trim(),
}).refine(
  data => data.type !== undefined || data.amount !== undefined || data.reason !== undefined
    || data.notes !== undefined || data.created_at !== undefined,
  'At least one field must change'
)

// GET /api/wallet/transactions?scope=all — admin club-wide ledger filters.
export const walletLedgerQuerySchema = z.object({
  month: z.union([z.literal('latest'), z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/)]).optional(),
  type: z.enum(['credit', 'debit']).optional(),
  kind: z.enum(WALLET_KINDS as [WalletKind, ...WalletKind[]]).optional(),
  player_id: z.string().uuid().optional(),
  offset: z.coerce.number().int().min(0).default(0),
})

// DELETE /api/wallet/transactions — admin-only removal of a mistaken row.
// Soft-delete only (see migration 076) — never a raw DELETE — so a reason
// is required, same as every other wallet correction.
export const walletTransactionDeleteSchema = z.object({
  id: z.string().uuid('id must be a valid UUID'),
  delete_reason: z.string().min(3, 'A reason is required to delete a transaction').max(300, 'Reason max 300 characters').trim(),
})

// PATCH /api/wallet/opening-balance — admin override of a player's
// "Brought Forward" statement line. amount: null explicitly clears the
// override back to the auto-computed default.
export const walletOpeningBalanceSchema = z.object({
  player_id: z.string().uuid('player_id must be a valid UUID'),
  amount: z.number().max(1000000, 'amount is too large').nullable(),
  note: z.string().max(300, 'Note max 300 characters').trim().optional(),
})

// POST /api/wallet/transfers — admin-recorded player-to-player sponsorship.
// Produces a debit on sponsor_player_id and an equal credit on
// beneficiary_player_id; see that route's own header comment.
export const walletTransferSchema = z.object({
  sponsor_player_id: z.string().uuid('sponsor_player_id must be a valid UUID'),
  beneficiary_player_id: z.string().uuid('beneficiary_player_id must be a valid UUID'),
  amount: z.number().positive('amount must be greater than 0').max(100000, 'amount is too large'),
  reason: z
    .string()
    .min(3, 'Reason must be at least 3 characters')
    .max(200, 'Reason max 200 characters')
    .trim(),
}).refine(
  data => data.sponsor_player_id !== data.beneficiary_player_id,
  { message: 'Sponsor and beneficiary must be different players', path: ['beneficiary_player_id'] }
)

// ── OPPONENT MASTER (/api/opponents — captain / GC / wrangler / admin) ──────
// See features/team-stats.md §5.

const opponentNameSchema = z.string().trim().min(2, 'Name is too short').max(80, 'Name is too long')

export const opponentCreateSchema = z.object({
  name:                opponentNameSchema,
  is_marquee:          z.boolean().optional(),
  cricheroes_team_url: cricheroesUrlSchema.nullable().optional(),
  notes:               z.string().trim().max(500).nullable().optional(),
  // Optional raw spelling (from the unlinked queue) to link straight away —
  // written to opponent_aliases and applied to every matching booking.
  link_name:           z.string().trim().min(1).max(120).optional(),
}).strict()

export const opponentUpdateSchema = z.object({
  id:                  z.string().uuid(),
  name:                opponentNameSchema.optional(),
  is_marquee:          z.boolean().optional(),
  cricheroes_team_url: cricheroesUrlSchema.nullable().optional(),
  notes:               z.string().trim().max(500).nullable().optional(),
}).strict()

export const opponentLinkSchema = z.object({
  opponent_id: z.string().uuid(),
  name:        z.string().trim().min(1).max(120),
}).strict()

// ── SQUAD BACKFILL — quick-add historic player (/api/wrangler/quick-add-player) ──
// See features/squad-backfill.md §3.
export const quickAddPlayerSchema = z.object({
  name: z.string().trim().min(2, 'Name is too short').max(120, 'Name is too long'),
}).strict()

// ── OPPONENT MERGE (/api/opponents/merge) — opponent-identity.md ──
export const opponentMergeSchema = z.object({
  source_id: z.string().uuid(),
  target_id: z.string().uuid(),
}).strict()

// ── PLAYER ABSENCES — why a player is inactive (/api/players/[id]/absence) ──
// See features/player-directory.md §8. reason null = clear the current absence.
export const ABSENCE_REASONS = ['injured', 'family_personal', 'work_abroad', 'left_club', 'unknown'] as const
export const playerAbsenceSchema = z.object({
  reason:          z.enum(ABSENCE_REASONS).nullable(),
  expected_return: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').nullable().optional(),
  note:            z.string().trim().max(300).nullable().optional(),
}).strict()

// ── RECORD BREAKS (/api/admin/record-breaks/[id]) — record-breaking.md ──
// Admin decides per break: share to the club WhatsApp group, ignore it, or put it back to pending.
export const recordBreakDecisionSchema = z.object({
  status: z.enum(['pending', 'shared', 'ignored']),
}).strict()

// ── COMMENTARY PENALTY RUNS (/api/wrangler/commentary/penalty) — commentary-upload.md ──
export const commentaryPenaltySchema = z.object({
  booking_id: z.string().uuid(),
  side: z.enum(['spartans', 'opponent']),
  penalty_runs: z.number().int().min(0).max(50),
  note: z.string().trim().max(200).optional(),
}).strict()

// ── Club balance sheet (/admin/finance) — see features/finance-balance-sheet.md ──
// Line keys are validated against the registry in the routes (financeCore.ts),
// not here, so this file stays free of that import.
const financeAmount = z.number().finite().refine(v => v !== 0, 'amount cannot be 0')
  .refine(v => Math.abs(v) <= 10000000, 'amount is too large')

export const financeEntrySchema = z.object({
  entry_date: z.string().regex(GAME_DATE_REGEX, 'entry_date must be YYYY-MM-DD'),
  line_key: z.string().min(1).max(60),
  amount: financeAmount,
  particulars: z.string().trim().min(3, 'Particulars: at least 3 characters').max(200),
  remarks: z.string().trim().max(300).optional(),
}).strict()

export const financeEntryDeleteSchema = z.object({
  id: z.string().uuid(),
  delete_reason: z.string().trim().min(3, 'Reason: at least 3 characters').max(300),
}).strict()

export const financeBankBalanceSchema = z.object({
  as_of: z.string().regex(GAME_DATE_REGEX, 'as_of must be YYYY-MM-DD'),
  amount: z.number().finite().refine(v => Math.abs(v) <= 100000000, 'amount is too large'),
  note: z.string().trim().max(300).optional(),
}).strict()

export const financeOpeningSchema = z.object({
  period: z.enum(['till_2024', '2025', '2026']),
  line_key: z.string().min(1).max(60),
  amount: z.number().finite().refine(v => Math.abs(v) <= 100000000, 'amount is too large'),
}).strict()

// ── DUES REMINDERS (/api/admin/dues) — see features/dues-reminders.md ──
export const duesWhatsappSchema = z.object({ player_id: z.string().uuid() }).strict()

// ── HOLIDAYS (/api/admin/holidays) — see features/holidays.md ──
const holidayFields = {
  holiday_date: z.string().regex(GAME_DATE_REGEX, 'Date must be YYYY-MM-DD')
    // Rejects impossible dates such as 2027-02-30, which JS would roll over.
    .refine(v => {
      const d = new Date(`${v}T00:00:00Z`)
      return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v
    }, 'Not a real date'),
  name: z.string().trim().min(2, 'Name: at least 2 characters').max(60, 'Name: at most 60 characters'),
  affects_weekend: z.boolean(),
  wish_title: z.string().trim().min(2, 'Title: at least 2 characters').max(60, 'Title: at most 60 characters'),
  wish_message: z.string().trim().min(2, 'Message: at least 2 characters').max(240, 'Message: at most 240 characters'),
  send_push: z.boolean(),
  show_modal: z.boolean(),
}
export const holidayCreateSchema = z.object(holidayFields).strict()
export const holidayUpdateSchema = z.object(holidayFields).partial().strict()
  .refine(v => Object.keys(v).length > 0, 'Nothing to change')
