/** Rows keep the day something was done, never the time: `YYYY-MM-DD` in the user's own calendar. */

import { localDay } from '@shared/day'

export { localDay }

/** Today, as every day column stores it. */
export const today = (): string => localDay()
