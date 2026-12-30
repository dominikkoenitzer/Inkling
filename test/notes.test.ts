import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DatabaseSync } from 'node:sqlite'

/**
 * better-sqlite3 is rebuilt for Electron on install, so it cannot load under Node here.
 * Node's own SQLite speaks the same prepare/run/get/all dialect the repos use, and has
 * FTS5, which is enough to exercise the notes repo against a real database.
 */
let db: DatabaseSync

vi.mock('../src/main/db', () => ({ getDb: () => db }))

const { createNote, listNotes, removeNote, restoreNote, updateNote } = await import('../src/main/repos/notes')
const { searchQuery } = await import('../src/main/repos/search')

const doc = (text: string): string => JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })

beforeEach(() => {
  db = new DatabaseSync(':memory:')
  db.exec(`
    CREATE TABLE notes (
      id INTEGER PRIMARY KEY,
      notebook_id INTEGER,
      title TEXT,
      content TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      deleted_at DATETIME,
      edit_seq INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE tasks (id INTEGER PRIMARY KEY, notebook_id INTEGER, note_id INTEGER, title TEXT, status TEXT);
    CREATE TABLE flashcard_decks (id INTEGER PRIMARY KEY, notebook_id INTEGER, name TEXT, note_id INTEGER);
    CREATE VIRTUAL TABLE search_index USING fts5(
      title, content_text, source_type UNINDEXED, source_id UNINDEXED
    );
  `)
})

describe('listNotes', () => {
  it('keeps the same order for notes edited in the same instant', () => {
    const first = createNote({ notebook_id: 1, title: 'First', content: doc('a') })
    const second = createNote({ notebook_id: 1, title: 'Second', content: doc('b') })
    const third = createNote({ notebook_id: 1, title: 'Third', content: doc('c') })
    db.exec(`UPDATE notes SET updated_at = '2026-10-26T10:00:00.000Z'`)
    expect(listNotes().map((n) => n.id)).toEqual([third.id, second.id, first.id])
  })
})

describe('updateNote after a soft delete', () => {
  it('does not write to a trashed page or put it back in search', () => {
    const note = createNote({ notebook_id: 1, title: 'Chapter 2', content: doc('mitochondria') })
    removeNote(note.id)

    // the editor's debounced save lands after the page went to the trash
    expect(updateNote(note.id, { title: 'Chapter 2', content: doc('mitochondria and more') })).toBeNull()

    expect(searchQuery('mitochondria')).toEqual([])
    const row = db.prepare(`SELECT content FROM notes WHERE id = ?`).get(note.id) as { content: string }
    expect(row.content).toBe(doc('mitochondria'))
  })

  it('still saves a live page and keeps it searchable', () => {
    const note = createNote({ notebook_id: 1, title: 'Chapter 2', content: doc('mitochondria') })
    expect(updateNote(note.id, { content: doc('ribosomes') })?.content).toBe(doc('ribosomes'))
    expect(searchQuery('ribosomes').map((r) => r.source_id)).toEqual([note.id])
  })

  it('comes back in search once restored', () => {
    const note = createNote({ notebook_id: 1, title: 'Chapter 2', content: doc('mitochondria') })
    removeNote(note.id)
    restoreNote(note.id)
    expect(searchQuery('mitochondria').map((r) => r.source_id)).toEqual([note.id])
  })
})

describe('searchQuery', () => {
  it('puts notes called what was typed before the to-dos and texts that only mention it', () => {
    const wanted = createNote({ notebook_id: 1, title: 'Lecture 2 January', content: doc('plants and their cells '.repeat(200)) })
    createNote({ notebook_id: 1, title: 'Lecture 20 January', content: doc('rocks') })
    const list = createNote({ notebook_id: 1, title: 'List', content: doc('things') })
    for (let i = 1; i <= 30; i++) {
      db.prepare(`INSERT INTO tasks (id, note_id, title, status) VALUES (?, ?, 'lecture 2 january', 'todo')`).run(i, list.id)
      db.prepare(`INSERT INTO search_index (title, content_text, source_type, source_id) VALUES ('lecture 2 january', '', 'task', ?)`).run(String(i))
    }
    db.exec(`INSERT INTO flashcard_decks (id, name) VALUES (1, 'Lecture 2 January')`)
    db.exec(`INSERT INTO search_index (title, content_text, source_type, source_id) VALUES ('Lecture 2 January', '', 'deck', '1')`)
    expect(searchQuery('lecture').slice(0, 3).map((r) => r.source_type)).toEqual(['note', 'note', 'deck'])
    expect(searchQuery('lecture 2 jan')[0]).toMatchObject({ source_type: 'note', source_id: wanted.id })
    expect(searchQuery('lecture')).toHaveLength(20)
  })

  it('skips an index row that still points at a trashed page', () => {
    const note = createNote({ notebook_id: 1, title: 'Chapter 2', content: doc('mitochondria') })
    db.prepare(`UPDATE notes SET deleted_at = ? WHERE id = ?`).run(new Date().toISOString(), note.id)
    expect(searchQuery('mitochondria')).toEqual([])
  })
})
