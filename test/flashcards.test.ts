import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import type Database from 'better-sqlite3'
import { openSqlite } from './sqlite'
import type { Card, NoteCardLine } from '../src/shared/types'
import { DEFAULT_PARAMS } from '../src/shared/fsrs'
import { extractNoteCardLines } from '../src/shared/noteCards'

let raw: DatabaseSync
let db: Database.Database

vi.mock('electron', () => ({ app: { getPath: () => '' } }))
vi.mock('better-sqlite3', () => ({ default: class {} }))
vi.mock('../src/main/db', async (orig) => ({ ...(await orig<object>()), getDb: () => db }))

const { migrate } = await import('../src/main/db')
const { addCard, dueCards, listCards, listDecks, reviewCard, syncNoteCards, updateCard } = await import('../src/main/repos/flashcards')
const { getNote, purgeExpiredNotes, removeNote, restoreNote } = await import('../src/main/repos/notes')
const { searchQuery } = await import('../src/main/repos/search')

const NOTE = 7

beforeEach(() => {
  ;({ raw, db } = openSqlite())
  migrate(db) // the real schema, as a fresh install gets it
  raw.exec(`INSERT INTO notebooks (id, name, color) VALUES (1, 'Biology', 'teal')`)
  raw.exec(`INSERT INTO notes (id, notebook_id, title, content) VALUES (${NOTE}, 1, 'Cells', '{}')`)
})

const line = (front: string, back: string, lineId: number | null = null): NoteCardLine => ({ lineId, front, back })

/** Sync, then hand the stamped ids back the way the editor does. */
function sync(lines: NoteCardLine[]): { deckId: number; lines: NoteCardLine[]; cards: Card[] } {
  const res = syncNoteCards(NOTE, 1, 'Cells', lines)
  return {
    deckId: res.deck.id,
    lines: lines.map((l, i) => ({ ...l, lineId: res.lineIds[i] })),
    cards: listCards(res.deck.id)
  }
}

describe('syncNoteCards', () => {
  it('a reworded line keeps its card when the note is read back after a press', () => {
    const paragraph = (text: string): object => ({ type: 'paragraph', content: [{ type: 'text', text }] })
    raw.prepare('UPDATE notes SET content = ? WHERE id = ?').run(JSON.stringify({ type: 'doc', content: [paragraph('Mitochondria :: powerhouse')] }), NOTE)
    // The lines as the stored note holds them: the editor's own save of the ids may never land.
    const fromNote = (): NoteCardLine[] =>
      extractNoteCardLines(JSON.parse(getNote(NOTE)!.content) as Record<string, unknown>).map(({ lineId, front, back }) => ({ lineId, front, back }))
    const first = syncNoteCards(NOTE, 1, 'Cells', fromNote())
    const reviewed = reviewCard(listCards(first.deck.id)[0].id, 'good')
    // Reworded in the editor: the text changes, the paragraph keeps the attributes it had.
    const stored = JSON.parse(getNote(NOTE)!.content) as { content: Array<{ content: Array<{ text: string }> }> }
    stored.content[0].content[0].text = 'Mitochondrion :: powerhouse'
    raw.prepare('UPDATE notes SET content = ? WHERE id = ?').run(JSON.stringify(stored), NOTE)
    const again = syncNoteCards(NOTE, 1, 'Cells', fromNote())
    expect(listCards(again.deck.id)).toMatchObject([{ id: reviewed.id, front: 'Mitochondrion', stability: reviewed.stability }])
  })

  it('leaves the note alone when its lines are not the ones sent', () => {
    const content = JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Osmosis :: water' }] }] })
    raw.prepare('UPDATE notes SET content = ? WHERE id = ?').run(content, NOTE)
    syncNoteCards(NOTE, 1, 'Cells', [line('Osmosis', 'water'), line('Mitochondria', 'powerhouse')])
    expect(getNote(NOTE)!.content).toBe(content)
  })

  it('creates one deck linked to the note and never a second one', () => {
    const first = sync([line('Osmosis', 'water across a membrane'), line('Mitochondria', 'the powerhouse')])
    const again = sync(first.lines)
    expect(again.deckId).toBe(first.deckId)
    expect(listDecks()).toHaveLength(1)
    expect(listDecks()[0].note_id).toBe(NOTE)
    expect(again.cards.map((c) => c.id)).toEqual(first.cards.map((c) => c.id))
  })

  it('does not duplicate when the same lines come back without their ids', () => {
    const first = sync([line('Osmosis', 'water'), line('Mitochondria', 'powerhouse')])
    const again = sync([line('Osmosis', 'water'), line('Mitochondria', 'powerhouse')])
    expect(again.cards.map((c) => c.id)).toEqual(first.cards.map((c) => c.id))
  })

  it('rewords a card in place and keeps its scheduling and history', () => {
    const first = sync([line('Osmosis', 'water')])
    const reviewed = reviewCard(first.cards[0].id, 'good')

    const edited = first.lines.map((l) => ({ ...l, front: 'Osmosis (biology)', back: 'water across a membrane' }))
    const again = sync(edited)

    expect(again.cards).toHaveLength(1)
    expect(again.cards[0]).toMatchObject({
      id: reviewed.id,
      front: 'Osmosis (biology)',
      back: 'water across a membrane',
      stability: reviewed.stability,
      difficulty: reviewed.difficulty,
      state: reviewed.state,
      next_review_date: reviewed.next_review_date
    })
    expect(raw.prepare(`SELECT card_id FROM review_log`).all()).toEqual([{ card_id: reviewed.id }])
  })

  it('adds new lines and removes cards whose line is gone, keeping their review log', () => {
    const first = sync([line('Osmosis', 'water'), line('Mitochondria', 'powerhouse')])
    const gone = first.cards[1]
    reviewCard(gone.id, 'hard')

    const again = sync([first.lines[0], line('Ribosome', 'makes proteins')])

    expect(again.cards.map((c) => c.front)).toEqual(['Osmosis', 'Ribosome'])
    expect(again.cards[0].id).toBe(first.cards[0].id)
    expect(raw.prepare(`SELECT card_id, deck_id FROM review_log`).all()).toEqual([{ card_id: null, deck_id: again.deckId }])
  })

  it('keeps each card on its own line when lines are reordered', () => {
    const first = sync([line('A', '1'), line('B', '2')])
    const again = sync([first.lines[1], first.lines[0]])
    const byFront = new Map(again.cards.map((c) => [c.front, c.id]))
    expect(byFront.get('A')).toBe(first.cards[0].id)
    expect(byFront.get('B')).toBe(first.cards[1].id)
  })

  it('leaves cards added to the deck by hand alone', () => {
    const first = sync([line('Osmosis', 'water')])
    addCard(first.deckId, 'By hand', 'kept')
    const again = sync([])
    expect(again.cards.map((c) => c.front)).toEqual(['By hand'])
  })

  it('makes one card per cloze number and keeps them when the line is reworded', () => {
    const first = sync([line('The {{c1::mitochondria}} is the {{c2::powerhouse}}', '')])
    expect(first.cards.map((c) => c.cloze)).toEqual([1, 2])
    expect(new Set(first.cards.map((c) => c.source_line)).size).toBe(1)
    reviewCard(first.cards[1].id, 'easy')

    const again = sync([{ ...first.lines[0], front: 'The {{c1::mitochondrion}} is the cell’s {{c2::powerhouse}}' }])
    expect(again.cards.map((c) => [c.id, c.cloze])).toEqual(first.cards.map((c) => [c.id, c.cloze]))
    expect(again.cards[1].state).not.toBe('new')

    const fewer = sync([{ ...first.lines[0], front: 'The {{c1::mitochondrion}} makes energy' }])
    expect(fewer.cards.map((c) => [c.id, c.cloze])).toEqual([[first.cards[0].id, 1]])
  })

  it('makes a new deck when the linked one was deleted', () => {
    const first = sync([line('Osmosis', 'water')])
    raw.exec(`DELETE FROM flashcard_decks WHERE id = ${first.deckId}`)
    const again = sync(first.lines)
    expect(listDecks()).toMatchObject([{ id: again.deckId, note_id: NOTE, card_count: 1 }])
  })
})

describe('cards of a note in the trash', () => {
  const deckHits = (): number[] => searchQuery('cells').filter((r) => r.source_type === 'deck').map((r) => r.source_id)

  it('stop counting while the note is trashed and come back with it', () => {
    const first = sync([line('Osmosis', 'water'), line('Mitochondria', 'powerhouse')])

    removeNote(NOTE)
    expect(listDecks()).toEqual([])
    expect(dueCards(first.deckId)).toEqual([])
    expect(deckHits()).toEqual([])

    restoreNote(NOTE)
    expect(listDecks()).toMatchObject([{ id: first.deckId, note_id: NOTE, card_count: 2, due_count: 2 }])
    expect(dueCards(first.deckId).map((c) => c.id).sort()).toEqual(first.cards.map((c) => c.id).sort())
    expect(listCards(first.deckId)).toEqual(first.cards)
    expect(deckHits()).toEqual([first.deckId])
  })

  it('become editable once the note is purged for good', () => {
    const first = sync([line('Osmosis', 'water')])
    raw.exec(`UPDATE notes SET deleted_at = '2020-01-01T00:00:00.000Z' WHERE id = ${NOTE}`)

    expect(purgeExpiredNotes()).toBe(1)

    expect(listDecks()).toMatchObject([{ id: first.deckId, note_id: null, due_count: 1 }])
    expect(listCards(first.deckId)).toMatchObject([{ id: first.cards[0].id, front: 'Osmosis', source_line: null }])
    expect(deckHits()).toEqual([first.deckId])
  })
})

describe('due days', () => {
  it('count every card of today, ordered by its day and then by the counter', () => {
    const { deckId, cards } = sync([line('second', '1'), line('first', '2'), line('yesterday', '3'), line('tomorrow', '4'), line('unreadable', '5'), line('empty', '6')])
    const due = (front: string, day: string, seq: number): void => {
      raw.prepare(`UPDATE flashcards SET next_review_date = ?, due_seq = ? WHERE id = ?`).run(day, seq, cards.find((c) => c.front === front)!.id)
    }
    due('second', '2026-10-23', 7)
    due('first', '2026-10-23', 0)
    due('yesterday', '2026-10-22', 9)
    due('tomorrow', '2026-10-24', 0)
    due('unreadable', 'not a day', 0)
    due('empty', '', 0)
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-10-23T08:00:00.000Z'))
    try {
      expect(dueCards(deckId).map((c) => c.front)).toEqual(['yesterday', 'first', 'second'])
      expect(listDecks()).toMatchObject([{ id: deckId, due_count: 3 }])
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('cloze cards from the card editor', () => {
  it('adds one card per cloze number', () => {
    const deckId = sync([]).deckId
    addCard(deckId, '{{c1::Bern}} is the capital of {{c2::Switzerland}}', '')
    expect(listCards(deckId).map((c) => c.cloze)).toEqual([1, 2])
  })

  it('edits the text of every sibling and adds or drops numbers', () => {
    const deckId = sync([]).deckId
    const first = addCard(deckId, '{{c1::Bern}} is in {{c2::Switzerland}}', '')
    updateCard(first.id, '{{c1::Bern}} is the capital of {{c3::Switzerland}}', '')
    const cards = listCards(deckId)
    expect(cards.map((c) => c.cloze)).toEqual([1, 3])
    expect(cards[0].id).toBe(first.id)
    expect(new Set(cards.map((c) => c.front)).size).toBe(1)
  })

  it('edits a plain card in place', () => {
    const deckId = sync([]).deckId
    const card = addCard(deckId, 'Front', 'Back')
    updateCard(card.id, 'Front 2', 'Back 2')
    expect(listCards(deckId)).toMatchObject([{ id: card.id, front: 'Front 2', back: 'Back 2', cloze: 0 }])
  })

  /** Adds the same cloze text twice by hand and reviews every card of the second copy. */
  const twins = (front: string): { deckId: number; first: Card[]; second: Card[] } => {
    const deckId = sync([]).deckId
    const before = new Set(listCards(deckId).map((c) => c.id))
    addCard(deckId, front, 'Star')
    const first = listCards(deckId).filter((c) => !before.has(c.id))
    addCard(deckId, front, 'Star')
    const second = listCards(deckId)
      .filter((c) => !before.has(c.id) && !first.some((f) => f.id === c.id))
      .map((c) => reviewCard(c.id, 'good'))
    return { deckId, first, second }
  }

  for (const [label, front] of [
    ['one cloze', 'The {{c1::sun}} is hot'],
    ['two clozes', 'The {{c1::sun}} is {{c2::hot}}']
  ] as const) {
    for (const edited of ['first', 'second'] as const) {
      it(`keeps the other copy of a card added twice when the ${edited} is edited (${label})`, () => {
        const sets = twins(front)
        const other = edited === 'first' ? sets.second : sets.first
        const mine = sets[edited]
        const newFront = front.replace('hot', 'very hot')
        updateCard(mine[mine.length - 1].id, newFront, 'Our star')

        const cards = listCards(sets.deckId)
        expect(cards).toHaveLength(sets.first.length + sets.second.length)
        expect(cards.filter((c) => mine.some((m) => m.id === c.id))).toMatchObject(
          mine.map((m) => ({ id: m.id, cloze: m.cloze, front: newFront, back: 'Our star' }))
        )
        expect(cards.filter((c) => other.some((o) => o.id === c.id))).toEqual(other)
        const logged = raw.prepare(`SELECT card_id FROM review_log ORDER BY id`).all() as Array<{ card_id: number | null }>
        expect(logged.map((r) => r.card_id)).toEqual(sets.second.map((c) => c.id))
      })
    }
  }

  it('keeps two copies apart after one gains a cloze number and the other is edited to match', () => {
    const { deckId, first, second } = twins('The {{c1::sun}} is {{c2::hot}}')
    const three = 'The {{c1::sun}} is {{c2::hot}} and {{c3::bright}}'
    updateCard(first[0].id, three, 'Star')
    updateCard(second[0].id, three, 'Star')
    updateCard(first[1].id, `${three}!`, 'Star')

    const cards = listCards(deckId)
    expect(cards).toHaveLength(6)
    const firstSet = cards.filter((c) => c.front === `${three}!`)
    const secondSet = cards.filter((c) => c.front === three)
    expect(firstSet.map((c) => c.cloze)).toEqual([1, 2, 3])
    expect(secondSet.map((c) => c.cloze)).toEqual([1, 2, 3])
    expect(firstSet.slice(0, 2).map((c) => c.id)).toEqual(first.map((c) => c.id))
    expect(secondSet.slice(0, 2)).toMatchObject(second.map((c) => ({ id: c.id, state: c.state, stability: c.stability })))
  })
})

describe('reviewCard settings', () => {
  const firstGood = (): Card => {
    const deckId = sync([line('Osmosis', 'water')]).deckId
    const card = addCard(deckId, `Card ${Math.random()}`, 'Back')
    return reviewCard(card.id, 'good')
  }

  it('keeps scheduling for 90% even with a retention stored before 0.6.0 removed the setting', () => {
    const standard = firstGood()
    raw.exec(`INSERT INTO settings (key, value) VALUES ('desired_retention', '0.8')`)
    const after = firstGood()
    expect(after.stability).toBe(standard.stability)
    expect(after.interval_days).toBe(standard.interval_days)
  })

  it('uses fitted parameters from the settings, and the defaults when they are unusable', () => {
    const standard = firstGood()
    raw.exec(`INSERT INTO settings (key, value) VALUES ('fsrs_params', 'broken')`)
    expect(firstGood().stability).toBe(standard.stability)
    const w = [...DEFAULT_PARAMS]
    w[2] = 20 // first-review stability for Good
    raw.exec(`UPDATE settings SET value = '${JSON.stringify(w)}' WHERE key = 'fsrs_params'`)
    expect(firstGood().stability).toBe(20)
  })
})
