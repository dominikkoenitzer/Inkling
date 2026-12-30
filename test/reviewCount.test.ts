import { describe, expect, it } from 'vitest'
import { countReviewed } from '../src/renderer/src/lib/review'

describe('the count on the last screen of a review', () => {
  it('counts a card graded Again and then once more as one card', () => {
    // Two welcome cards: the first is graded Again, comes back at the end and is graded Good.
    expect(countReviewed([11, 12, 11])).toBe(2)
  })

  it('counts each card once however often it came back, and nothing when nothing was saved', () => {
    expect(countReviewed([5, 5, 5])).toBe(1)
    expect(countReviewed([5, 6, 5, 7, 6])).toBe(3)
    expect(countReviewed([])).toBe(0)
  })
})
