/** A note is saved once typing pauses this long, and in steady typing after this long at the latest. */
const PAUSE_MS = 400
const LATEST_MS = 3000

/** How long the next save waits, for edits unsaved since `since`. */
export const saveDelay = (since: number, now: number): number => Math.max(0, Math.min(PAUSE_MS, since + LATEST_MS - now))
