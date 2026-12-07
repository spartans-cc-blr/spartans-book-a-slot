import { describe, it, expect } from 'vitest'
import { computeNextStep, effectiveMatchFee, type NextStepInput } from './matchNextStep'

const base: NextStepInput = {
  status: 'confirmed', match_id: '123', is_practice: false,
  scorecard_status: null, fees_reconciled_externally: false, needs_reconciliation: false,
}

describe('computeNextStep', () => {
  it('ignores non-confirmed bookings', () => {
    expect(computeNextStep({ ...base, status: 'soft_block' })).toBeNull()
  })
  it('walks the scorecard → sync → fee sequence', () => {
    expect(computeNextStep(base)?.kind).toBe('no_scorecard')
    expect(computeNextStep({ ...base, match_id: null })?.kind).toBe('no_match_id')
    expect(computeNextStep({ ...base, scorecard_status: 'pending_parse' })?.kind).toBe('no_scorecard')
    expect(computeNextStep({ ...base, scorecard_status: 'parsed' })?.kind).toBe('awaiting_sync')
    expect(computeNextStep({ ...base, scorecard_status: 'synced' })?.kind).toBe('fee_due')
    expect(computeNextStep({ ...base, scorecard_status: 'fees_applied' })).toBeNull()
  })
  it('never asks for a fee on practice or externally-settled games', () => {
    expect(computeNextStep({ ...base, scorecard_status: 'synced', is_practice: true })).toBeNull()
    expect(computeNextStep({ ...base, scorecard_status: 'synced', fees_reconciled_externally: true })).toBeNull()
  })
  it('never asks for a fee when the match fee is explicitly zero', () => {
    expect(computeNextStep({ ...base, scorecard_status: 'synced', effective_fee: 0 })).toBeNull()
    expect(computeNextStep({ ...base, scorecard_status: 'synced', effective_fee: 1500 })?.kind).toBe('fee_due')
    // No fee set at all is still flagged, so a forgotten fee isn't hidden
    expect(computeNextStep({ ...base, scorecard_status: 'synced', effective_fee: null })?.kind).toBe('fee_due')
  })
  it('effectiveMatchFee: a zero override wins over the tournament fee', () => {
    expect(effectiveMatchFee(0, 2000)).toBe(0)
    expect(effectiveMatchFee(null, 2000)).toBe(2000)
    expect(effectiveMatchFee(undefined, null)).toBeNull()
  })
  it('flagged stats take priority', () => {
    expect(computeNextStep({ ...base, scorecard_status: 'fees_applied', needs_reconciliation: true })?.kind).toBe('flagged')
  })
})
