import { expect, it } from 'vitest'
import { saveDelay } from '../src/renderer/src/lib/saveDelay'

it('saves in the middle of steady typing, not only at a pause', () => {
  let since: number | null = null
  let due = Infinity
  const saves: number[] = []
  // Ten seconds with a key every 100 ms, each of which starts the timer again.
  for (let now = 0; now <= 10_000; now += 100) {
    if (now >= due) {
      saves.push(now)
      since = null
    }
    since ??= now
    due = now + saveDelay(since, now)
  }
  expect(saves).toHaveLength(3)
  expect(due - 10_000).toBeLessThanOrEqual(400)
})

it('waits for the pause when typing stops', () => {
  expect(saveDelay(0, 0)).toBe(400)
  expect(saveDelay(0, 2900)).toBe(100)
  expect(saveDelay(0, 9000)).toBe(0)
})
