import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import type Database from 'better-sqlite3'
import { openSqlite } from './sqlite'
import type { Card } from '../src/shared/types'

let raw: DatabaseSync
let db: Database.Database

vi.mock('better-sqlite3', () => ({ default: class {} }))
vi.mock('../src/main/db', async (orig) => ({ ...(await orig<object>()), getDb: () => db }))

const { migrate } = await import('../src/main/db')
const tools = await import('../src/main/mcp/tools')

beforeEach(() => {
  ;({ raw, db } = openSqlite())
  migrate(db)
  tools.forgetEdits()
})

const linkedCards = (noteId: number): Card[] =>
  raw
    .prepare(`SELECT c.* FROM flashcards c JOIN flashcard_decks d ON d.id = c.deck_id WHERE d.note_id = ? ORDER BY c.id`)
    .all(noteId) as unknown as Card[]

describe('a card whose answer is on the lines below', () => {
  it('keeps its card and review history when edit_note rewords its front', () => {
    const note = tools.createNote({ title: 'Bio', markdown: 'Parts of a nucleotide ::\n a phosphate group\n a sugar\nCell :: Unit' })
    tools.makeFlashcardsFromNote({ id: note.id })
    const [parts] = linkedCards(note.id)
    tools.gradeFlashcard({ id: parts.id, grade: 'good' })

    tools.editNote({ id: note.id, oldText: 'Parts of a nucleotide', newText: 'Three parts of a nucleotide' })
    expect(tools.makeFlashcardsFromNote({ id: note.id })).toMatchObject({ cards: 2, added: 0 })
    const kept = linkedCards(note.id).find((c) => c.id === parts.id)!
    expect([kept.front, kept.back, kept.state]).toEqual(['Three parts of a nucleotide', 'a phosphate group\na sugar', 'review'])
  })

  it('keeps both cards through two rewordings, with another line between them', () => {
    const note = tools.createNote({ title: 'Bio', markdown: 'Bases of DNA ::\n adenine\n thymine\nJust prose\nBases of RNA ::\n uracil' })
    tools.makeFlashcardsFromNote({ id: note.id })
    const before = linkedCards(note.id).map((c) => c.id)
    tools.editNote({ id: note.id, oldText: 'Bases of', newText: 'Some bases of', replaceAll: true })
    tools.editNote({ id: note.id, oldText: 'Some bases of RNA', newText: 'Two bases of RNA' })
    expect(tools.makeFlashcardsFromNote({ id: note.id })).toMatchObject({ cards: 2, added: 0 })
    expect(linkedCards(note.id).map((c) => [c.id, c.front, c.back])).toEqual([
      [before[0], 'Some bases of DNA', 'adenine\nthymine'],
      [before[1], 'Two bases of RNA', 'uracil']
    ])
  })

  it('gives no card to a Term :: line without an answer that sits beside reworded card lines', () => {
    const note = tools.createNote({ title: 'Bio', markdown: 'A cell :: Unit\n\nParts ::\n\n- nucleus\n\nA tissue :: Group' })
    tools.makeFlashcardsFromNote({ id: note.id })
    const before = linkedCards(note.id).map((c) => c.id)
    tools.editNote({
      id: note.id,
      oldText: 'A cell :: Unit\n\nParts ::\n\n- nucleus\n\nA tissue',
      newText: 'One cell :: Unit\n\nParts ::\n\n- nucleus\n\nOne tissue'
    })
    expect(tools.makeFlashcardsFromNote({ id: note.id })).toMatchObject({ cards: 2, added: 0 })
    expect(linkedCards(note.id).map((c) => [c.id, c.front])).toEqual([
      [before[0], 'One cell'],
      [before[1], 'One tissue']
    ])
    const other = tools.createNote({ title: 'Bio 2', markdown: 'Intro\n\nA cell :: Unit' })
    tools.makeFlashcardsFromNote({ id: other.id })
    const [cell] = linkedCards(other.id)
    tools.editNote({ id: other.id, oldText: 'A cell :: Unit', newText: 'Parts ::\n\n- nucleus\n\nOne cell :: Unit' })
    expect(tools.makeFlashcardsFromNote({ id: other.id })).toMatchObject({ cards: 1, added: 0 })
    expect(linkedCards(other.id).map((c) => [c.id, c.front])).toEqual([[cell.id, 'One cell']])
  })
})
