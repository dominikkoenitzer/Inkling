/** Rows keep the day something was done, never the time: local midnight as a UTC ISO string. */

import { dayStamp, nextDayFrom } from '@shared/day'

export { localDay } from '@shared/day'

/** Today, as the stamp every date column stores. */
export const today = (): string => dayStamp()

/** The first stamp that names tomorrow: a card is due when its date falls before it, from whichever zone it was stamped in. */
export const dueBefore = (): string => nextDayFrom(new Date()).toISOString()
