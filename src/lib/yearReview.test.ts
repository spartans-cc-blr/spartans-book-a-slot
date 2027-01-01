import { describe, it, expect } from 'vitest'
import { REVIEW_2026, isReviewBannerLive, shortDate, splitFigure } from './yearReview'

describe('2026 year in review', () => {
  const records = REVIEW_2026.cards.flatMap(c => (c.kind === 'record' ? [c] : []))

  it('has 17 distinct records, all set in 2026', () => {
    expect(records).toHaveLength(17)
    expect(new Set(records.map(r => `${r.format} ${r.title}`)).size).toBe(17)
    expect(records.every(r => r.date.startsWith('2026-'))).toBe(true)
  })

  it('every record beats the old one', () => {
    for (const r of records) {
      const now = splitFigure(r.figure).n, old = splitFigure(r.old).n
      if (r.title.startsWith('Lowest')) expect(now).toBeLessThan(old)
      else expect(now).toBeGreaterThan(old)
    }
  })

  it('season figures match the tournaments listed', () => {
    for (const c of REVIEW_2026.cards) if (c.kind === 'season') expect(c.rows).toHaveLength(Number(c.figure))
  })

  it('shows the Home banner for January 2027 in IST only', () => {
    expect(isReviewBannerLive(new Date('2026-12-31T18:29:59Z'))).toBe(false)
    expect(isReviewBannerLive(new Date('2026-12-31T18:30:00Z'))).toBe(true)
    expect(isReviewBannerLive(new Date('2027-01-31T18:29:59Z'))).toBe(true)
    expect(isReviewBannerLive(new Date('2027-01-31T18:30:00Z'))).toBe(false)
  })

  it('formats dates and figures', () => {
    expect(shortDate('2026-05-03')).toBe('3 May')
    expect(splitFigure('91*')).toEqual({ n: 91, rest: '*' })
  })
})
