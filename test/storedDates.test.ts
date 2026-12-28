import { describe, it, expect, vi } from 'vitest'

vi.hoisted(() => {
  process.env.TZ = 'Europe/Zurich'
})

import { calendarDaysBetween } from '../src/shared/fsrs'
import { storedTime } from '../src/shared/day'

// The step to days finds times in two forms: ISO from the app, and SQLite's own UTC form from the v4 migration.
describe('review days and times in every stored form', () => {
  const now = new Date('2026-10-23T12:00:00.000Z')

  it('runs in a zone away from UTC', () => {
    expect(now.getTimezoneOffset()).not.toBe(0)
  })

  it('measure the same span from a last review in either form', () => {
    expect(calendarDaysBetween('2026-10-22T12:00:00.000Z', now)).toBe(1)
    expect(calendarDaysBetween('2026-10-22 12:00:00', now)).toBe(1)
    expect(calendarDaysBetween('2026-10-22', now)).toBe(1)
    expect(calendarDaysBetween('2026-10-22 12:00:00.500', now)).toBe(1)
  })

  it('read a due date as the same instant in either form', () => {
    const iso = Date.parse('2026-10-23T12:00:00.000Z')
    expect(storedTime('2026-10-23T12:00:00.000Z')).toBe(iso)
    expect(storedTime('2026-10-23 12:00:00')).toBe(iso)
    expect(storedTime('2026-10-23 12:00')).toBe(iso)
    expect(storedTime('not a date')).toBeNaN()
  })

  it('reads a day as the start of it here, not in UTC, and refuses one that does not exist', () => {
    expect(storedTime('2026-10-23')).toBe(new Date(2026, 9, 23).getTime())
    expect(storedTime('2026-02-30')).toBeNaN()
  })
})
