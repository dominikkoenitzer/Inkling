import { describe, it, expect, vi } from 'vitest'

vi.hoisted(() => {
  process.env.TZ = 'Europe/Zurich'
})

import { schedule, type SchedulableCard } from '../src/shared/fsrs'
import { localDay, storedTime } from '../src/shared/day'

const fresh: SchedulableCard = { state: 'new', stability: null, difficulty: null, lastReview: null }

// "2d" reads as a calendar day: a card is due from the start of that local day, whatever the hour of the review.
describe('the day a card comes due', () => {
  it('a card due in n days is due from the start of that local day', () => {
    const evening = new Date(2026, 11, 1, 20, 0)
    const r = schedule(fresh, 3, evening)
    expect(r.scheduledDays).toBeGreaterThan(0)
    expect(r.due).toBe(localDay(new Date(2026, 11, 1 + r.scheduledDays)))
  })

  it('keeps the day across a clock change', () => {
    // Summer time starts in Zurich on 29 March 2026.
    const before = new Date(2026, 2, 27, 23, 30)
    const r = schedule({ state: 'review', stability: 4, difficulty: 5, lastReview: new Date(2026, 2, 23, 9).toISOString() }, 3, before)
    expect(r.due).toBe(localDay(new Date(2026, 2, 27 + r.scheduledDays)))
  })

  it('keeps a lapse due today', () => {
    const now = new Date(2026, 11, 1, 20, 0)
    const r = schedule({ state: 'review', stability: 4, difficulty: 5, lastReview: new Date(2026, 10, 27).toISOString() }, 1, now)
    expect(r.due).toBe('2026-12-01')
  })
})

// Due from midnight, the next answer can come less than 24 hours after the last one; that is
// still the next day, not a second look on the same day.
describe('reviews earlier in the day than the one before', () => {
  type Seen = { day: number; scheduledDays: number; elapsedDays: number }
  /** First Hard, then Good on the morning each card is due, two minutes earlier every time. */
  function mornings(count: number): Seen[] {
    const start = new Date(2026, 11, 1, 8, 0)
    let card: SchedulableCard = fresh
    let at = start
    const seen: Seen[] = []
    for (let i = 0; i < count; i++) {
      const r = schedule(card, i === 0 ? 2 : 3, at)
      seen.push({ day: Math.round((new Date(at).setHours(0, 0, 0, 0) - new Date(start).setHours(0, 0, 0, 0)) / 86_400_000), scheduledDays: r.scheduledDays, elapsedDays: r.elapsedDays })
      card = { state: r.state, stability: r.stability, difficulty: r.difficulty, lastReview: localDay(at) }
      const due = new Date(storedTime(r.due))
      at = new Date(due.getFullYear(), due.getMonth(), due.getDate(), 8, 0 - 2 * (i + 1))
    }
    return seen
  }

  it('counts a second and a third review as the next day, so the interval grows', () => {
    const seen = mornings(4)
    expect(seen.slice(1).map((s) => s.elapsedDays)).toEqual(seen.slice(0, -1).map((s) => s.scheduledDays))
    for (let i = 2; i < seen.length; i++) expect(seen[i].scheduledDays).toBeGreaterThan(seen[i - 1].scheduledDays)
  })

  it('counts 23:50 to 00:10 as one day', () => {
    const r = schedule({ state: 'review', stability: 3, difficulty: 5, lastReview: new Date(2026, 11, 1, 23, 50).toISOString() }, 3, new Date(2026, 11, 2, 0, 10))
    expect(r.elapsedDays).toBe(1)
  })
})
