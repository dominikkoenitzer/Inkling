import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.hoisted(() => {
  process.env.TZ = 'America/New_York'
})

import type { DatabaseSync } from 'node:sqlite'
import type Database from 'better-sqlite3'
import { openSqlite } from './sqlite'
import { DEFAULT_PARAMS, nextShortTermStability } from '../src/shared/fsrs'

let raw: DatabaseSync
let db: Database.Database

vi.mock('electron', () => ({ app: { getPath: () => '' } }))
vi.mock('better-sqlite3', () => ({ default: class {} }))
vi.mock('../src/main/db', async (orig) => ({ ...(await orig<object>()), getDb: () => db }))

const { migrate } = await import('../src/main/db')
const { addCard, createDeck, dueCards, listDecks, reviewCard } = await import('../src/main/repos/flashcards')

// Rows written in Zurich hold its local midnight: the 12th of November is 2026-11-11T23:00:00.000Z.
const ZURICH_12TH = '2026-11-11T23:00:00.000Z'
/** The afternoon of the 12th in New York. */
const NY_12TH = new Date(Date.UTC(2026, 10, 12, 20, 0))

beforeEach(() => {
  ;({ raw, db } = openSqlite())
  migrate(db)
  raw.exec(`INSERT INTO notebooks (id, name, color) VALUES (1, 'Biology', 'teal')`)
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NY_12TH)
})
afterEach(() => {
  vi.useRealTimers()
})

describe('days stored in another zone', () => {
  it('runs west of the zone the rows were written in', () => {
    expect(new Date(ZURICH_12TH).getTimezoneOffset()).toBeGreaterThan(0)
  })

  it('counts a review on the same calendar day as the last one as no day later', () => {
    const card = addCard(createDeck(1, 'Cells').id, 'front', 'back')
    raw.prepare(`UPDATE flashcards SET state = 'review', stability = 5, difficulty = 5, last_review = ?, next_review_date = ? WHERE id = ?`).run(ZURICH_12TH, ZURICH_12TH, card.id)
    const saved = reviewCard(card.id, 'good')
    const log = raw.prepare(`SELECT elapsed_days FROM review_log WHERE card_id = ?`).get(card.id) as { elapsed_days: number }
    expect(log.elapsed_days).toBe(0)
    expect(saved.stability).toBeCloseTo(nextShortTermStability(5, 3, DEFAULT_PARAMS), 6)
  })

  it('counts a card due on the 12th as due from the 12th, not the evening before', () => {
    const deck = createDeck(1, 'Cells')
    const card = addCard(deck.id, 'front', 'back')
    raw.prepare(`UPDATE flashcards SET next_review_date = ? WHERE id = ?`).run(ZURICH_12TH, card.id)
    vi.setSystemTime(new Date(Date.UTC(2026, 10, 12, 1, 0))) // the evening of the 11th in New York
    expect(dueCards(deck.id)).toEqual([])
    expect(listDecks()).toMatchObject([{ id: deck.id, due_count: 0 }])
    vi.setSystemTime(new Date(Date.UTC(2026, 10, 12, 5, 30))) // just after midnight on the 12th
    expect(dueCards(deck.id).map((c) => c.id)).toEqual([card.id])
    expect(listDecks()).toMatchObject([{ id: deck.id, due_count: 1 }])
  })
})
