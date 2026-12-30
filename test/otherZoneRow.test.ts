import { afterEach, describe, expect, it, vi } from 'vitest'

vi.hoisted(() => {
  process.env.TZ = 'America/New_York'
  ;(globalThis as unknown as { window: unknown }).window = { inkling: {} }
})

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { CardRow } from '../src/renderer/src/components/study/StudyView'
import type { Card } from '../src/shared/types'

// Due on the 12th of November, as a computer in Zurich stamps it.
const card: Card = {
  id: 3,
  deck_id: 1,
  front: 'Made-up term',
  back: 'Made-up meaning',
  interval_days: 2,
  next_review_date: '2026-11-11T23:00:00.000Z',
  stability: 2,
  difficulty: 5,
  state: 'review',
  last_review: '2026-11-09T23:00:00.000Z',
  source_line: 4,
  cloze: 0
}

afterEach(() => {
  vi.useRealTimers()
})

describe('the due label of a card stamped in another zone', () => {
  it('says tomorrow on the evening of the 11th and due on the 12th', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(Date.UTC(2026, 10, 12, 1, 0))) // the evening of the 11th in New York
    expect(renderToStaticMarkup(createElement(CardRow, { card, motion: { 'data-row': '3' } }))).toContain('>in 1d<')
    vi.setSystemTime(new Date(Date.UTC(2026, 10, 12, 15, 0))) // the 12th
    expect(renderToStaticMarkup(createElement(CardRow, { card, motion: { 'data-row': '3' } }))).toContain('>due<')
  })
})
