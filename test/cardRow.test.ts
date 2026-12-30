import { describe, it, expect, vi } from 'vitest'

vi.hoisted(() => {
  ;(globalThis as unknown as { window: unknown }).window = { inkling: {} }
})

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { CardRow } from '../src/renderer/src/components/study/StudyView'
import type { Card } from '../src/shared/types'

const card = (front: string, back: string): Card => ({
  id: 3,
  deck_id: 1,
  front,
  back,
  interval_days: 0,
  next_review_date: '2026-03-01',
  stability: null,
  difficulty: null,
  state: 'new',
  last_review: null,
  source_line: null,
  cloze: 0
})
const motion = { 'data-row': '3' }

/** What each editable field of the row holds: the text a field keeps, line breaks and all. */
const fields = (html: string): string[] =>
  Array.from(html.matchAll(/<textarea[^>]*>([\s\S]*?)<\/textarea>/g), (m) => m[1].replace(/&amp;/g, '&'))

describe('a card row', () => {
  it('holds a back of several lines in a field that keeps its line breaks', () => {
    const html = renderToStaticMarkup(createElement(CardRow, { card: card('Steps of the made-up dance', 'step left\nturn twice\nbow'), motion }))
    expect(fields(html)).toEqual(['Steps of the made-up dance', 'step left\nturn twice\nbow'])
  })

  it('holds a front of several lines the same way', () => {
    const html = renderToStaticMarkup(createElement(CardRow, { card: card('Made-up rule\nsecond line', 'Answer & more'), motion }))
    expect(fields(html)).toEqual(['Made-up rule\nsecond line', 'Answer & more'])
  })
})
