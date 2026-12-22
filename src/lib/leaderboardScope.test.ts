import { describe, expect, it } from 'vitest'
import { isSmallSampleScope, matchesEvent, matchesStage, parseEvent, parseStage, scopeSuffix } from './leaderboardScope'

describe('leaderboardScope', () => {
  it('ignores unknown URL values', () => {
    expect(parseStage('final')).toBeUndefined()
    expect(parseStage('knockout')).toBe('knockout')
    expect(parseEvent('1')).toBeUndefined()
    expect(parseEvent('oneday')).toBe('oneday')
  })
  it('counts an unclassified stage as league', () => {
    expect(matchesStage(null, 'league')).toBe(true)
    expect(matchesStage(null, 'knockout')).toBe(false)
    expect(matchesStage('knockout', 'knockout')).toBe(true)
    expect(matchesStage('knockout', 'league')).toBe(false)
    expect(matchesStage('knockout')).toBe(true)
  })
  it('splits one-day and regular tournaments', () => {
    expect(matchesEvent(true, 'oneday')).toBe(true)
    expect(matchesEvent(false, 'oneday')).toBe(false)
    expect(matchesEvent(false, 'regular')).toBe(true)
    expect(matchesEvent(true)).toBe(true)
  })
  it('relaxes bars only for the rare sides', () => {
    expect(isSmallSampleScope('knockout')).toBe(true)
    expect(isSmallSampleScope(undefined, 'oneday')).toBe(true)
    expect(isSmallSampleScope('league', 'regular')).toBe(false)
  })
  it('describes the scope', () => {
    expect(scopeSuffix()).toBe('')
    expect(scopeSuffix('knockout', 'oneday')).toBe(' (knockout games, one-day tournaments only)')
  })
})
