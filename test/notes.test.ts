import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import { openSqlite } from './sqlite'

/**
 * better-sqlite3 is rebuilt for Electron on install, so it cannot load under Node here.
 * Node's own SQLite speaks the same prepare/run/get/all dialect the repos use, and has
 * FTS5, which is enough to exercise the notes repo against a real database.
 */
let db: DatabaseSync
let repoDb: ReturnType<typeof openSqlite>['db']

vi.mock('../src/main/db', () => ({ getDb: () => repoDb }))

const { createNote, listNotes, removeNote, restoreNote, updateNote } = await import('../src/main/repos/notes')
const { searchQuery } = await import('../src/main/repos/search')

const doc = (text: string): string => JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })

beforeEach(() => {
  ;({ raw: db, db: repoDb } = openSqlite())
  db.exec(`
    CREATE TABLE notes (
      id INTEGER PRIMARY KEY,
      notebook_id INTEGER,
      title TEXT,
      content TEXT NOT NULL,
      updated_at DATETIME,
      deleted_at DATETIME,
      edit_seq INTEGER NOT NULL DEFAULT 0,
      trash_seq INTEGER NOT NULL DEFAULT 0,
      written INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE tasks (id INTEGER PRIMARY KEY, notebook_id INTEGER, note_id INTEGER, title TEXT, status TEXT);
    CREATE TABLE flashcard_decks (id INTEGER PRIMARY KEY, notebook_id INTEGER, name TEXT, note_id INTEGER);
    CREATE VIRTUAL TABLE search_index USING fts5(
      title, content_text, source_type UNINDEXED, source_id UNINDEXED
    );
    CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
  `)
})

describe('a save whose search entry cannot be written', () => {
  it('updateNote keeps the edit when the search index cannot be written, and marks the index to be built again', () => {
    const note = createNote({ notebook_id: 1, title: 'Lab notes', content: doc('photosynthesis') })
    // The disk fills up between the note row and its search entry.
    const prepare = db.prepare.bind(db)
    const full = vi.spyOn(db, 'prepare').mockImplementation((sql: string) => {
      if (sql.startsWith('INSERT INTO search_index')) throw new Error('database or disk is full')
      return prepare(sql)
    })
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      expect(updateNote(note.id, { content: doc('chlorophyll') })?.content).toBe(doc('chlorophyll'))
    } finally {
      full.mockRestore()
      quiet.mockRestore()
    }
    expect((db.prepare('SELECT content FROM notes WHERE id = ?').get(note.id) as { content: string }).content).toBe(doc('chlorophyll'))
    expect(db.prepare(`SELECT value FROM settings WHERE key = 'search_rebuild'`).get()).toEqual({ value: '1' })
    // Everything in one step when the index is fine.
    updateNote(note.id, { content: doc('stomata') })
    expect(searchQuery('stomata').map((r) => r.source_id)).toEqual([note.id])
  })

  it('still fails a save whose note row cannot be written, and leaves the index alone', () => {
    const note = createNote({ notebook_id: 1, title: 'Lab notes', content: doc('photosynthesis') })
    const prepare = db.prepare.bind(db)
    const full = vi.spyOn(db, 'prepare').mockImplementation((sql: string) => {
      if (sql.startsWith('UPDATE notes')) throw new Error('database or disk is full')
      return prepare(sql)
    })
    try {
      expect(() => updateNote(note.id, { content: doc('chlorophyll') })).toThrow('disk is full')
    } finally {
      full.mockRestore()
    }
    expect(searchQuery('photosynthesis').map((r) => r.source_id)).toEqual([note.id])
    expect(db.prepare(`SELECT 1 FROM settings WHERE key = 'search_rebuild'`).get()).toBeUndefined()
  })
})

describe('listNotes', () => {
  it('orders notes a step to counters found with the same time by their id', () => {
    const first = createNote({ notebook_id: 1, title: 'First', content: doc('a') })
    const second = createNote({ notebook_id: 1, title: 'Second', content: doc('b') })
    const third = createNote({ notebook_id: 1, title: 'Third', content: doc('c') })
    db.exec(`UPDATE notes SET updated_at = '2026-10-26', edit_seq = 4`)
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
  it('skips an index row that still points at a trashed page', () => {
    const note = createNote({ notebook_id: 1, title: 'Chapter 2', content: doc('mitochondria') })
    db.prepare(`UPDATE notes SET deleted_at = ? WHERE id = ?`).run(new Date().toISOString(), note.id)
    expect(searchQuery('mitochondria')).toEqual([])
  })
})
