import { describe, it, expect, vi } from 'vitest'

vi.hoisted(() => {
  process.env.TZ = 'Europe/Zurich'
})

import { RELEARN_MINUTES, schedule, type SchedulableCard } from '../src/shared/fsrs'

const fresh: SchedulableCard = { state: 'new', stability: null, difficulty: null, lastReview: null }

// "2d" reads as a calendar day: a card is due from the start of that local day, whatever the hour of the review.
describe('the day a card comes due', () => {
  it('a card due in n days is due from the start of that local day', () => {
    const evening = new Date(2026, 11, 1, 20, 0)
    const r = schedule(fresh, 3, evening)
    expect(r.scheduledDays).toBeGreaterThan(0)
    expect(Date.parse(r.due)).toBe(new Date(2026, 11, 1 + r.scheduledDays).getTime())
  })

  it('keeps the local midnight across a clock change', () => {
    // Summer time starts in Zurich on 29 March 2026.
    const before = new Date(2026, 2, 27, 23, 30)
    const r = schedule({ state: 'review', stability: 4, difficulty: 5, lastReview: new Date(2026, 2, 23, 9).toISOString() }, 3, before)
    const due = new Date(Date.parse(r.due))
    expect([due.getHours(), due.getMinutes()]).toEqual([0, 0])
    expect(due.getTime()).toBe(new Date(2026, 2, 27 + r.scheduledDays).getTime())
  })

  it('still brings a lapse back within the session', () => {
    const now = new Date(2026, 11, 1, 20, 0)
    const r = schedule({ state: 'review', stability: 4, difficulty: 5, lastReview: new Date(2026, 10, 27).toISOString() }, 1, now)
    expect(Date.parse(r.due) - now.getTime()).toBe(RELEARN_MINUTES * 60_000)
  })
})
