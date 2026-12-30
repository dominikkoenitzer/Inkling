import { beforeEach, describe, expect, it, vi } from 'vitest'
import type Database from 'better-sqlite3'
import { openSqlite } from './sqlite'
import type { Deck } from '../src/shared/types'
import { flashcardsStep } from '../src/renderer/src/lib/parse'

let db: Database.Database

vi.mock('electron', () => ({ app: { getPath: () => '' } }))
vi.mock('better-sqlite3', () => ({ default: class {} }))
vi.mock('../src/main/db', async (orig) => ({ ...(await orig<object>()), getDb: () => db }))

const { migrate } = await import('../src/main/db')
const { addCard, listCards, listDecks, syncNoteCards } = await import('../src/main/repos/flashcards')

const NOTE = 4
const OTHER = 9

beforeEach(() => {
  const opened = openSqlite()
  db = opened.db
  migrate(db)
  opened.raw.exec(`INSERT INTO notebooks (id, name, color) VALUES (1, 'Notes', 'teal')`)
  opened.raw.exec(`INSERT INTO notes (id, notebook_id, title, content) VALUES (${NOTE}, 1, 'Plants', '{}'), (${OTHER}, 1, 'Other', '{}')`)
})

const deck = (id: number, noteId: number | null): Deck => ({ id, notebook_id: 1, name: 'D', created_at: '2026-01-01', note_id: noteId, card_count: 1, due_count: 0 })

describe('Flashcards pressed on a note', () => {
  it('syncs whenever the note has card lines, without looking at the decks', () => {
    expect(flashcardsStep(2, NOTE, undefined)).toBe('sync')
    expect(flashcardsStep(1, NOTE, [])).toBe('sync')
  })

  it('with no card lines, syncs when the note has a deck, so its last removed line takes its cards', () => {
    expect(flashcardsStep(0, NOTE, [deck(3, NOTE)])).toBe('sync')
    expect(flashcardsStep(0, NOTE, [deck(1, null), deck(2, OTHER), deck(3, NOTE)])).toBe('sync')
  })

  it('with no card lines and no deck of its own, asks for a card line', () => {
    expect(flashcardsStep(0, NOTE, [])).toBe('none')
    expect(flashcardsStep(0, NOTE, [deck(1, null), deck(2, OTHER)])).toBe('none')
  })

  it('with no card lines and a deck lookup that failed, does nothing', () => {
    expect(flashcardsStep(0, NOTE, undefined)).toBe('failed')
  })

  it('removing the last card line takes the note-made cards and keeps the ones added by hand', () => {
    const first = syncNoteCards(NOTE, 1, 'Plants', [{ lineId: null, front: 'Photosynthesis', back: 'Light into energy' }])
    addCard(first.deck.id, 'By hand', 'kept')
    syncNoteCards(OTHER, 1, 'Other', [{ lineId: null, front: 'Osmosis', back: 'Water' }])

    // The note now has no card line left: the decks as the editor reads them decide.
    expect(flashcardsStep(0, NOTE, listDecks())).toBe('sync')
    syncNoteCards(NOTE, 1, 'Plants', [])

    expect(listCards(first.deck.id).map((c) => c.front)).toEqual(['By hand'])
    const other = listDecks().find((d) => d.note_id === OTHER)!
    expect(listCards(other.id).map((c) => c.front)).toEqual(['Osmosis'])
    // Pressed again with nothing left, it changes nothing and makes no second deck.
    syncNoteCards(NOTE, 1, 'Plants', [])
    expect(listDecks().filter((d) => d.note_id === NOTE).map((d) => d.id)).toEqual([first.deck.id])
    expect(listCards(first.deck.id).map((c) => c.front)).toEqual(['By hand'])
  })

  it('a note that never had a deck still gets none from an empty press', () => {
    expect(flashcardsStep(0, NOTE, listDecks())).toBe('none')
  })
})
