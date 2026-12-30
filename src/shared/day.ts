/** A Date rendered as its local calendar day (`YYYY-MM-DD`), not its UTC one. */
export function localDay(d: Date = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Local midnight of the day `d` falls on: the most Inkling keeps of when something was done. */
export function startOfDay(d: Date = new Date()): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate())
}

/** Local midnight `days` calendar days after the day `d` falls on. */
export function addDays(d: Date, days: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days)
}

/** The day `d` falls on, as the UTC ISO string rows are stamped with. */
export function dayStamp(d: Date = new Date()): string {
  return startOfDay(d).toISOString()
}

/** From this moment on the day of `d`, a stored local midnight names the next day: zones lie in UTC-12 to UTC+14, and the nearer one wins. */
export function nextDayFrom(d: Date): Date {
  const offset = -new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12).getTimezoneOffset()
  const from = Math.max((offset + 600) * 60_000, Math.min(offset + 720, 720) * 60_000 + 1)
  return new Date(Math.min(new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, from).getTime(), addDays(d, 1).getTime()))
}

/** A stored day restamped as local midnight of the day it names, so a day written in another zone keeps its date. */
export function localStamp(value: string): string {
  const t = storedTime(value)
  if (Number.isNaN(t)) return value
  const at = new Date(t)
  return dayStamp(t >= nextDayFrom(at).getTime() ? addDays(at, 1) : at)
}

/** Whole calendar days from the day of `from` to the day of `to`. */
export function daysApart(from: Date, to: Date): number {
  return Math.round((startOfDay(to).getTime() - startOfDay(from).getTime()) / 86_400_000)
}

/**
 * A stored timestamp in milliseconds, NaN when unreadable. SQLite's own `YYYY-MM-DD HH:MM:SS`
 * form is UTC like the ISO one, though `Date.parse` would read it as local time.
 */
export function storedTime(value: string): number {
  const sqlite = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(value)
  return Date.parse(sqlite ? `${value.replace(' ', 'T')}Z` : value)
}
