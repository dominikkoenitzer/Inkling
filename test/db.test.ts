import { describe, expect, it, vi } from 'vitest'
import { DatabaseSync, type StatementSync } from 'node:sqlite'
import fs, { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openSqlite } from './sqlite'

// The migration runs in Electron against better-sqlite3; here against Node's own SQLite.
vi.mock('electron', () => ({ app: { getPath: () => '' } }))
const opening = vi.hoisted(() => ({ db: {} as object | (() => object), Sqlite: null as unknown as new (file: string, o: object) => object }))
// `new Database(file)` in openDb hands back the database a test put in `opening`, or what its
// function opens; a backup copy read on its own is opened read-only from disk.
vi.mock('better-sqlite3', () => ({
  default: class {
    constructor(file: string, options?: { readonly?: boolean }) {
      if (options?.readonly) return new opening.Sqlite(file, { readOnly: true })
      return typeof opening.db === 'function' ? opening.db() : opening.db
    }
  }
}))

const { migrate, openDb, settleTheme, startFailure } = await import('../src/main/db')

const open = openSqlite
opening.Sqlite = DatabaseSync

const columns = (raw: DatabaseSync, table: string): string[] =>
  (raw.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((c) => c.name)

const version = (raw: DatabaseSync): number => (raw.prepare('PRAGMA user_version').get() as { user_version: number }).user_version

/** The flashcard tables as a v10 database has them, before notes could own a deck. */
const V10 = `
CREATE TABLE notebooks (id INTEGER PRIMARY KEY, name TEXT NOT NULL, color TEXT NOT NULL);
CREATE TABLE notes (id INTEGER PRIMARY KEY, notebook_id INTEGER, title TEXT, content TEXT NOT NULL, deleted_at DATETIME);
CREATE VIRTUAL TABLE search_index USING fts5(title, content_text, source_type UNINDEXED, source_id UNINDEXED);
CREATE TABLE tasks (id INTEGER PRIMARY KEY, title TEXT NOT NULL, status TEXT);
CREATE TABLE grades (id INTEGER PRIMARY KEY, title TEXT NOT NULL, system TEXT NOT NULL DEFAULT 'percent');
CREATE TABLE flashcard_decks (
  id INTEGER PRIMARY KEY,
  notebook_id INTEGER REFERENCES notebooks(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE flashcards (
  id INTEGER PRIMARY KEY,
  deck_id INTEGER REFERENCES flashcard_decks(id) ON DELETE CASCADE,
  front TEXT NOT NULL,
  back TEXT NOT NULL,
  ease_factor REAL DEFAULT 2.5,
  interval_days INTEGER DEFAULT 0,
  repetitions INTEGER DEFAULT 0,
  next_review_date DATETIME DEFAULT CURRENT_TIMESTAMP,
  stability REAL,
  difficulty REAL,
  state TEXT NOT NULL DEFAULT 'new',
  last_review DATETIME
);
CREATE TABLE review_log (
  id INTEGER PRIMARY KEY,
  card_id INTEGER REFERENCES flashcards(id) ON DELETE SET NULL,
  deck_id INTEGER,
  rating INTEGER NOT NULL,
  state TEXT NOT NULL,
  stability REAL NOT NULL,
  difficulty REAL NOT NULL,
  reviewed_at DATETIME NOT NULL
);
PRAGMA user_version = 10;
`

describe('migrate to v4', () => {
  /** The tables a v3 database has, as far as the later steps read them. */
  const V3 = `
CREATE TABLE notebooks (id INTEGER PRIMARY KEY, name TEXT NOT NULL, color TEXT NOT NULL, created_at DATETIME DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE notes (id INTEGER PRIMARY KEY, notebook_id INTEGER, title TEXT, content TEXT NOT NULL, type TEXT DEFAULT 'page');
CREATE VIRTUAL TABLE search_index USING fts5(title, content_text, source_type UNINDEXED, source_id UNINDEXED);
CREATE TABLE tasks (id INTEGER PRIMARY KEY, title TEXT NOT NULL, status TEXT);
CREATE TABLE grades (id INTEGER PRIMARY KEY, title TEXT NOT NULL, system TEXT NOT NULL DEFAULT 'percent');
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE flashcard_decks (id INTEGER PRIMARY KEY, notebook_id INTEGER, name TEXT NOT NULL, created_at DATETIME DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE flashcards (
  id INTEGER PRIMARY KEY,
  deck_id INTEGER REFERENCES flashcard_decks(id) ON DELETE CASCADE,
  front TEXT NOT NULL,
  back TEXT NOT NULL,
  ease_factor REAL DEFAULT 2.5,
  interval_days INTEGER DEFAULT 0,
  repetitions INTEGER DEFAULT 0,
  next_review_date DATETIME DEFAULT CURRENT_TIMESTAMP
);
PRAGMA user_version = 3;
`

  it('stores the day of the last review of a carried over card', () => {
    const { raw, db } = open()
    raw.exec(V3)
    raw.exec(`INSERT INTO flashcard_decks (id, name) VALUES (1, 'Cells')`)
    raw.exec(`INSERT INTO flashcards (id, deck_id, front, back, interval_days, repetitions, next_review_date) VALUES
              (1, 1, 'Osmosis', 'water', 3, 2, '2026-10-25T12:00:00.000Z'),
              (2, 1, 'Cell', 'unit', 5, 1, '2026-10-25 12:00:00'),
              (3, 1, 'Wall', 'plants', 0, 0, '2026-10-25 12:00:00')`)

    migrate(db)

    expect(version(raw)).toBe(15)
    expect(raw.prepare(`SELECT id, state, last_review, next_review_date FROM flashcards ORDER BY id`).all()).toEqual([
      { id: 1, state: 'review', last_review: '2026-10-22', next_review_date: '2026-10-25' },
      { id: 2, state: 'review', last_review: '2026-10-20', next_review_date: '2026-10-25' },
      { id: 3, state: 'new', last_review: null, next_review_date: '2026-10-25' }
    ])
  })
})

describe('migrate to v11', () => {
  it('links decks to notes and cards to note lines without touching existing cards', () => {
    const { raw, db } = open()
    raw.exec(V10)
    raw.exec(`INSERT INTO notebooks (id, name, color) VALUES (1, 'Biology', 'teal')`)
    raw.exec(`INSERT INTO flashcard_decks (id, notebook_id, name) VALUES (1, 1, 'Cells')`)
    raw.exec(`INSERT INTO flashcards (id, deck_id, front, back, stability, difficulty, state, last_review)
              VALUES (1, 1, 'Osmosis', 'water across a membrane', 12.5, 4.2, 'review', '2026-09-01T10:00:00.000Z')`)
    raw.exec(`INSERT INTO review_log (card_id, deck_id, rating, state, stability, difficulty, reviewed_at)
              VALUES (1, 1, 3, 'review', 12.5, 4.2, '2026-09-01T10:00:00.000Z')`)

    migrate(db)

    expect(version(raw)).toBe(15)
    expect(columns(raw, 'flashcard_decks')).toContain('note_id')
    expect(columns(raw, 'flashcards')).toEqual(expect.arrayContaining(['source_line', 'cloze']))
    expect(raw.prepare(`SELECT * FROM flashcards WHERE id = 1`).get()).toMatchObject({
      front: 'Osmosis',
      stability: 12.5,
      difficulty: 4.2,
      state: 'review',
      source_line: null,
      cloze: 0
    })
    expect(raw.prepare(`SELECT note_id FROM flashcard_decks WHERE id = 1`).get()).toEqual({ note_id: null })
    expect(raw.prepare(`SELECT COUNT(*) AS n FROM review_log WHERE card_id = 1`).get()).toEqual({ n: 1 })
  })

  it('unlinks a deck when its note is purged, and keeps the deck', () => {
    const { raw, db } = open()
    raw.exec(V10)
    migrate(db)
    raw.exec(`INSERT INTO notes (id, notebook_id, content) VALUES (7, 1, '{}')`)
    raw.exec(`INSERT INTO flashcard_decks (id, name, note_id) VALUES (1, 'Cells', 7)`)
    raw.exec(`DELETE FROM notes WHERE id = 7`)
    expect(raw.prepare(`SELECT id, note_id FROM flashcard_decks`).all()).toEqual([{ id: 1, note_id: null }])
  })

  it('creates a fresh database in the same shape the upgrade produces', () => {
    const upgraded = open()
    upgraded.raw.exec(V10)
    migrate(upgraded.db)

    const fresh = open()
    migrate(fresh.db)

    expect(version(fresh.raw)).toBe(15)
    for (const table of ['flashcard_decks', 'flashcards']) {
      expect(columns(fresh.raw, table)).toEqual(columns(upgraded.raw, table))
    }
  })

  it('is a no-op on a database that is already current', () => {
    const { raw, db } = open()
    migrate(db)
    migrate(db)
    expect(version(raw)).toBe(15)
  })
})

describe('migrate to v12', () => {
  it('adds the import key to cards and keeps their data', () => {
    const { raw, db } = open()
    raw.exec(V10)
    raw.exec(`INSERT INTO notebooks (id, name, color) VALUES (1, 'Biology', 'teal')`)
    raw.exec(`INSERT INTO flashcard_decks (id, notebook_id, name) VALUES (1, 1, 'Cells')`)
    raw.exec(`INSERT INTO flashcards (id, deck_id, front, back, stability, difficulty, state, last_review)
              VALUES (1, 1, 'Osmosis', 'water across a membrane', 12.5, 4.2, 'review', '2026-09-01T10:00:00.000Z')`)
    raw.exec(`INSERT INTO review_log (card_id, deck_id, rating, state, stability, difficulty, reviewed_at)
              VALUES (1, 1, 3, 'review', 12.5, 4.2, '2026-09-01T10:00:00.000Z')`)
    migrate(db)
    raw.exec(`PRAGMA user_version = 11`)
    raw.exec(`DROP INDEX idx_cards_external`)
    raw.exec(`ALTER TABLE flashcards DROP COLUMN external_id`)

    migrate(db)

    expect(version(raw)).toBe(15)
    expect(columns(raw, 'flashcards')).toContain('external_id')
    expect(raw.prepare(`SELECT * FROM flashcards WHERE id = 1`).get()).toMatchObject({
      front: 'Osmosis',
      stability: 12.5,
      difficulty: 4.2,
      state: 'review',
      external_id: null
    })
    expect(raw.prepare(`SELECT COUNT(*) AS n FROM review_log WHERE card_id = 1`).get()).toEqual({ n: 1 })
  })

  it('lets many cards have no import key but never two cards the same one', () => {
    const { raw, db } = open()
    migrate(db)
    raw.exec(`INSERT INTO flashcard_decks (id, name) VALUES (1, 'Cells')`)
    raw.exec(`INSERT INTO flashcards (deck_id, front, back) VALUES (1, 'a', 'b'), (1, 'c', 'd')`)
    raw.exec(`INSERT INTO flashcards (deck_id, front, back, external_id) VALUES (1, 'e', 'f', 'pkg:x:0')`)
    expect(() => raw.exec(`INSERT INTO flashcards (deck_id, front, back, external_id) VALUES (1, 'g', 'h', 'pkg:x:0')`)).toThrow()
  })
})

describe('migrate to v13', () => {
  const photosynthesis = JSON.stringify({
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Photo', marks: [{ type: 'bold' }] }, { type: 'text', text: 'synthesis' }] }]
  })
  const indexed = (raw: DatabaseSync): unknown[] =>
    raw.prepare(`SELECT title, content_text, source_type, source_id FROM search_index ORDER BY source_type, source_id`).all()

  /** A v12 database whose search rows were written with a space between text nodes. */
  function v12(): ReturnType<typeof open> {
    const opened = open()
    opened.raw.exec(V10)
    migrate(opened.db)
    opened.raw.exec(`PRAGMA user_version = 12`)
    opened.raw.exec(`INSERT INTO notes (id, notebook_id, title, content) VALUES (1, 1, 'Plants', '${photosynthesis}')`)
    opened.raw.exec(`INSERT INTO notes (id, notebook_id, title, content, deleted_at) VALUES (2, 1, 'Old', '${photosynthesis}', '2026-09-01')`)
    opened.raw.exec(`INSERT INTO search_index (title, content_text, source_type, source_id) VALUES
                     ('Plants', 'Photo synthesis', 'note', '1'), ('Water the plants', '', 'task', '5')`)
    return opened
  }

  it('re-indexes live notes so a partly formatted word is found', () => {
    const { raw, db } = v12()

    migrate(db)

    expect(version(raw)).toBe(15)
    expect(raw.prepare(`SELECT source_id FROM search_index WHERE search_index MATCH '"photosynthesis"*'`).all()).toEqual([{ source_id: '1' }])
    expect(indexed(raw)).toEqual([
      { title: 'Plants', content_text: 'Photosynthesis', source_type: 'note', source_id: '1' },
      { title: 'Water the plants', content_text: '', source_type: 'task', source_id: '5' }
    ])
  })

  it('gives the same index when it runs again', () => {
    const { raw, db } = v12()
    migrate(db)
    const once = indexed(raw)

    raw.exec(`PRAGMA user_version = 12`)
    migrate(db)

    expect(version(raw)).toBe(15)
    expect(indexed(raw)).toEqual(once)
  })
})

describe('migrate to v14', () => {
  /** A database exactly as Inkling 0.8.1 creates it at schema 13. */
  const V13 = `
CREATE TABLE notebooks (id INTEGER PRIMARY KEY, name TEXT NOT NULL, color TEXT NOT NULL, sort_order INTEGER DEFAULT 0, created_at DATETIME DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE notes (
  id INTEGER PRIMARY KEY,
  notebook_id INTEGER REFERENCES notebooks(id) ON DELETE CASCADE,
  title TEXT,
  content TEXT NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  deleted_at DATETIME
);
CREATE TABLE tasks (
  id INTEGER PRIMARY KEY,
  notebook_id INTEGER REFERENCES notebooks(id) ON DELETE CASCADE,
  note_id INTEGER REFERENCES notes(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  status TEXT CHECK(status IN ('todo','done')) DEFAULT 'todo',
  due_date DATETIME,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  completed_at DATETIME
);
CREATE TABLE flashcard_decks (id INTEGER PRIMARY KEY, notebook_id INTEGER REFERENCES notebooks(id) ON DELETE CASCADE, name TEXT NOT NULL, created_at DATETIME DEFAULT CURRENT_TIMESTAMP, note_id INTEGER REFERENCES notes(id) ON DELETE SET NULL);
CREATE TABLE flashcards (id INTEGER PRIMARY KEY, deck_id INTEGER REFERENCES flashcard_decks(id) ON DELETE CASCADE, front TEXT NOT NULL, back TEXT NOT NULL, ease_factor REAL DEFAULT 2.5, interval_days INTEGER DEFAULT 0, repetitions INTEGER DEFAULT 0, next_review_date DATETIME DEFAULT CURRENT_TIMESTAMP, stability REAL, difficulty REAL, state TEXT NOT NULL DEFAULT 'new', last_review DATETIME, source_line INTEGER, cloze INTEGER NOT NULL DEFAULT 0, external_id TEXT);
CREATE TABLE focus_sessions (id INTEGER PRIMARY KEY, task_id INTEGER REFERENCES tasks(id) ON DELETE SET NULL, deck_id INTEGER REFERENCES flashcard_decks(id) ON DELETE SET NULL, duration_minutes INTEGER, started_at DATETIME, completed BOOLEAN DEFAULT 0);
CREATE VIRTUAL TABLE search_index USING fts5(title, content_text, source_type UNINDEXED, source_id UNINDEXED);
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
CREATE INDEX idx_notes_notebook ON notes(notebook_id);
CREATE INDEX idx_tasks_notebook ON tasks(notebook_id);
CREATE INDEX idx_tasks_due ON tasks(due_date);
CREATE INDEX idx_tasks_note ON tasks(note_id);
CREATE INDEX idx_cards_deck ON flashcards(deck_id);
CREATE INDEX idx_decks_note ON flashcard_decks(note_id);
CREATE UNIQUE INDEX idx_cards_external ON flashcards(external_id) WHERE external_id IS NOT NULL;
CREATE TABLE grades (id INTEGER PRIMARY KEY, notebook_id INTEGER REFERENCES notebooks(id) ON DELETE CASCADE, title TEXT NOT NULL, score REAL NOT NULL, max REAL NOT NULL DEFAULT 100, weight REAL NOT NULL DEFAULT 1, system TEXT NOT NULL DEFAULT 'percent', created_at DATETIME DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX idx_grades_notebook ON grades(notebook_id);
CREATE TABLE review_log (id INTEGER PRIMARY KEY, card_id INTEGER REFERENCES flashcards(id) ON DELETE SET NULL, deck_id INTEGER, rating INTEGER NOT NULL, state TEXT NOT NULL, stability REAL NOT NULL, difficulty REAL NOT NULL, elapsed_days REAL NOT NULL DEFAULT 0, scheduled_days REAL NOT NULL DEFAULT 0, reviewed_at DATETIME NOT NULL);
CREATE INDEX idx_review_log_time ON review_log(reviewed_at);
CREATE INDEX idx_review_log_card ON review_log(card_id);
CREATE INDEX idx_review_log_deck ON review_log(deck_id);
CREATE INDEX idx_notes_deleted ON notes(deleted_at);
INSERT INTO settings (key, value) VALUES ('theme', 'light');
PRAGMA user_version = 13;
`
  const lines = (...ids: number[]): string =>
    JSON.stringify({
      type: 'doc',
      content: [{ type: 'taskList', content: ids.map((taskId) => ({ type: 'taskItem', attrs: { checked: false, taskId }, content: [] })) }]
    })

  /** Schema 13 with to-dos in two notebooks, gaps where rows were deleted, and a focus session. */
  function v13(): ReturnType<typeof open> {
    const opened = open()
    opened.raw.exec(V13)
    opened.raw.exec(`
      INSERT INTO notebooks (id, name, color) VALUES (1, 'Home', 'teal'), (2, 'Maths', 'teal');
      INSERT INTO notes (id, notebook_id, title, content) VALUES (1, 1, 'Week', '${lines(1, 2, 5)}'), (2, 2, 'Exam', '${lines(7)}');
      INSERT INTO notes (id, notebook_id, title, content, deleted_at) VALUES (3, 1, 'Old', '${lines(9)}', '2026-10-12 13:02:00');
      INSERT INTO tasks (id, notebook_id, note_id, title, status, due_date, created_at, completed_at) VALUES
        (1, 1, 1, 'Buy agar', 'todo', '2026-10-20', '2026-10-01 08:00:00', NULL),
        (2, 1, 1, 'Book the lab', 'done', NULL, '2026-10-02 08:00:00', '2026-10-03 09:00:00'),
        (5, 1, 1, '', 'todo', NULL, '2026-10-04 08:00:00', NULL),
        (7, 2, 2, 'Learn the proofs', 'todo', '2026-11-02', '2026-10-05 08:00:00', NULL);
      INSERT INTO focus_sessions (id, task_id, duration_minutes, started_at, completed) VALUES (1, 7, 25, '2026-10-06 10:00:00', 1);
      INSERT INTO search_index (title, content_text, source_type, source_id) VALUES ('Buy agar', '', 'task', '1');
    `)
    return opened
  }
  const tasks = (raw: DatabaseSync): unknown[] => raw.prepare(`SELECT * FROM tasks ORDER BY id`).all()
  /** The rows without the two times schema 15 drops. */
  const untimed = (rows: unknown[]): unknown[] => (rows as Array<Record<string, unknown>>).map(({ created_at: _made, completed_at: _done, ...rest }) => rest)
  const tasksSql = (raw: DatabaseSync): string => (raw.prepare(`SELECT sql FROM sqlite_master WHERE name = 'tasks'`).get() as { sql: string }).sql
  const indexes = (raw: DatabaseSync): unknown[] =>
    raw.prepare(`SELECT name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'tasks' ORDER BY name`).all()
  const links = (raw: DatabaseSync, table: string): unknown[] => raw.prepare(`SELECT "table", "from", "to", on_delete FROM pragma_foreign_key_list('${table}') ORDER BY "from"`).all()
  const foreignKeys = (raw: DatabaseSync): unknown => (raw.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number }).foreign_keys
  const add = (raw: DatabaseSync, title: string): number =>
    Number(raw.prepare(`INSERT INTO tasks (notebook_id, note_id, title) VALUES (1, 1, ?)`).run(title).lastInsertRowid)

  it('rebuilds tasks with AUTOINCREMENT and keeps every row, id, link and index', () => {
    const { raw, db } = v13()
    const rows = untimed(tasks(raw))
    const taskLinks = links(raw, 'tasks')
    const sessionLinks = links(raw, 'focus_sessions')
    const named = indexes(raw)

    migrate(db)

    expect(version(raw)).toBe(15)
    expect(tasksSql(raw)).toMatch(/id INTEGER PRIMARY KEY AUTOINCREMENT/)
    expect(tasks(raw)).toEqual(rows)
    expect(links(raw, 'tasks')).toEqual(taskLinks)
    expect(links(raw, 'focus_sessions')).toEqual(sessionLinks)
    expect(indexes(raw)).toEqual(named)
    expect(raw.prepare(`SELECT task_id FROM focus_sessions`).all()).toEqual([{ task_id: 7 }])
    expect(raw.prepare(`SELECT name FROM sqlite_master WHERE name = 'tasks_v14'`).all()).toEqual([])
    expect(raw.prepare('PRAGMA foreign_key_check').all()).toEqual([])
    expect(foreignKeys(raw)).toBe(1)
  })

  it('never hands a deleted id to a new task', () => {
    const { raw, db } = v13()
    migrate(db)

    // 9 is stamped in a trashed note although its row is gone, so new ids start above it.
    const first = add(raw, 'Call Anna')
    expect(first).toBe(10)
    raw.exec(`DELETE FROM tasks WHERE id = ${first}`)
    const second = add(raw, 'Pay rent')
    expect(second).toBe(11)
    raw.exec(`DELETE FROM tasks WHERE id IN (7, ${second})`)
    expect(add(raw, 'Water the plants')).toBe(12)

    // A line pasted back still gets its own id again.
    raw.exec(`INSERT INTO tasks (id, notebook_id, note_id, title) VALUES (${first}, 1, 1, 'Call Anna')`)
    expect(raw.prepare(`SELECT id FROM tasks ORDER BY id`).all().map((r) => (r as { id: number }).id)).toEqual([1, 2, 5, 10, 12])
  })

  it('starts above the highest row when no note carries a higher id', () => {
    const { raw, db } = v13()
    raw.exec(`UPDATE notes SET content = '{"type":"doc"}' WHERE id = 3`)
    raw.exec(`UPDATE notes SET content = 'not json' WHERE id = 2`)
    migrate(db)
    expect(add(raw, 'Call Anna')).toBe(8)
  })

  it('keeps the foreign keys working on the new table', () => {
    const { raw, db } = v13()
    migrate(db)

    raw.exec(`DELETE FROM tasks WHERE id = 7`)
    expect(raw.prepare(`SELECT task_id FROM focus_sessions`).all()).toEqual([{ task_id: null }])
    raw.exec(`DELETE FROM notes WHERE id = 1`)
    expect(raw.prepare(`SELECT id, note_id FROM tasks ORDER BY id`).all()).toEqual([
      { id: 1, note_id: null },
      { id: 2, note_id: null },
      { id: 5, note_id: null }
    ])
    raw.exec(`DELETE FROM notebooks WHERE id = 1`)
    expect(tasks(raw)).toEqual([])
    expect(() => raw.exec(`INSERT INTO tasks (notebook_id, title) VALUES (99, 'Nowhere')`)).toThrow()
  })

  it('gives the same table when it runs again', () => {
    const { raw, db } = v13()
    migrate(db)
    add(raw, 'Call Anna')
    const once = { rows: tasks(raw), sql: tasksSql(raw), named: indexes(raw), seq: raw.prepare(`SELECT * FROM sqlite_sequence`).all() }

    raw.exec(`PRAGMA user_version = 13`)
    migrate(db)

    expect(version(raw)).toBe(15)
    expect({ rows: tasks(raw), sql: tasksSql(raw), named: indexes(raw), seq: raw.prepare(`SELECT * FROM sqlite_sequence`).all() }).toEqual(once)
    expect(foreignKeys(raw)).toBe(1)
  })

  it('leaves the database at schema 13 when the rebuild fails', () => {
    const { raw, db } = v13()
    const rows = tasks(raw)
    const sql = tasksSql(raw)
    // A view in the way makes the rebuild throw halfway.
    raw.exec(`CREATE VIEW tasks_v14 AS SELECT 1`)

    expect(() => migrate(db)).toThrow()

    expect(version(raw)).toBe(13)
    expect(tasksSql(raw)).toBe(sql)
    expect(tasks(raw)).toEqual(rows)
    expect(raw.prepare(`SELECT task_id FROM focus_sessions`).all()).toEqual([{ task_id: 7 }])
    expect(foreignKeys(raw)).toBe(1)
  })

  it('creates a fresh database with the same tasks table the upgrade makes', () => {
    const upgraded = v13()
    migrate(upgraded.db)
    const fresh = open()
    migrate(fresh.db)

    expect(tasksSql(fresh.raw)).toMatch(/id INTEGER PRIMARY KEY AUTOINCREMENT/)
    expect(columns(fresh.raw, 'tasks')).toEqual(columns(upgraded.raw, 'tasks'))
    expect(links(fresh.raw, 'tasks')).toEqual(links(upgraded.raw, 'tasks'))
    expect(indexes(fresh.raw)).toEqual(indexes(upgraded.raw))
  })
})

describe('an upgrade while the assistant writes', () => {
  type Outcome = 'wrote' | 'refused'

  /** A file in WAL mode at schema `from`, with an MCP server from the older build still attached to it. */
  function attached(from: number): { raw: DatabaseSync; db: ReturnType<typeof open>['db']; assistant: DatabaseSync; close: () => void } {
    const dir = mkdtempSync(join(tmpdir(), 'inkling-upgrade-'))
    const file = join(dir, 'inkling.db')
    const { raw, db } = open(file)
    raw.exec('PRAGMA journal_mode = WAL')
    raw.exec(V10)
    raw.exec(`
      INSERT INTO notebooks (id, name, color) VALUES (1, 'Biology', 'teal');
      INSERT INTO notes (id, notebook_id, title, content) VALUES (1, 1, 'Plants', '{"type":"doc","content":[]}');
      INSERT INTO tasks (id, title, status) VALUES (1, 'Buy agar', 'todo');
      PRAGMA user_version = ${from};
    `)
    const assistant = new DatabaseSync(file)
    const close = (): void => {
      assistant.close()
      raw.close()
      rmSync(dir, { recursive: true, force: true })
    }
    return { raw, db, assistant, close }
  }

  /** One write by the assistant. Node's SQLite does not wait for a lock, so a held one refuses it. */
  const assistantWrites = (assistant: DatabaseSync): void =>
    void assistant.prepare(`INSERT INTO notebooks (name, color) VALUES ('Probe', 'teal')`).run()

  /** Runs `fn` and has the assistant try a write before each statement the app runs inside a transaction. */
  function whileAssistantWrites(raw: DatabaseSync, assistant: DatabaseSync, fn: () => void): Outcome[] {
    const prepare = raw.prepare.bind(raw)
    const exec = raw.exec.bind(raw)
    const outcomes: Outcome[] = []
    const attempt = (): void => {
      if (!raw.isTransaction) return
      try {
        assistantWrites(assistant)
        outcomes.push('wrote')
      } catch (err) {
        if (!/locked|busy/i.test(String(err))) throw err
        outcomes.push('refused')
      }
    }
    raw.prepare = ((sql: string) => {
      const stmt = prepare(sql)
      for (const m of ['run', 'get', 'all'] as const) {
        const call = stmt[m].bind(stmt) as (...args: unknown[]) => unknown
        Object.assign(stmt, {
          [m]: (...args: unknown[]) => {
            attempt()
            return call(...args)
          }
        })
      }
      return stmt as StatementSync
    }) as typeof raw.prepare
    raw.exec = ((sql: string) => {
      attempt()
      exec(sql)
    }) as typeof raw.exec
    try {
      fn()
      return outcomes
    } finally {
      raw.prepare = prepare
      raw.exec = exec
    }
  }

  it.each([9, 10, 11, 12, 13])('from schema %i holds the write lock before its first statement', (from) => {
    const { raw, db, assistant, close } = attached(from)
    try {
      const outcomes = whileAssistantWrites(raw, assistant, () => migrate(db))

      expect(version(raw)).toBe(15)
      expect(outcomes.length).toBeGreaterThan(1)
      expect(outcomes).not.toContain('wrote')
      // The write that waited lands once the upgrade is done.
      assistantWrites(assistant)
    } finally {
      close()
    }
  })
})

describe('the theme of a database without one', () => {
  const theme = (raw: DatabaseSync): unknown => (raw.prepare(`SELECT value FROM settings WHERE key = 'theme'`).get() as { value: string } | undefined)?.value

  /** The times a library had until schema 15, and no theme. */
  const TIMES = `ALTER TABLE notebooks ADD COLUMN created_at DATETIME; ALTER TABLE notes ADD COLUMN created_at DATETIME; DELETE FROM settings`

  it('is light in a database made fresh', () => {
    const { raw, db } = open()
    migrate(db)
    expect(theme(raw)).toBe('light')
  })

  it('stays dark for data from before 0.8.0, which read a missing theme as dark', () => {
    const { raw, db } = open()
    migrate(db)
    raw.exec(TIMES)
    raw.exec(`INSERT INTO notebooks (name, color, created_at) VALUES ('My Notebook', 'teal', '2026-09-20 08:00:00')`)
    raw.exec(`INSERT INTO notes (notebook_id, content, created_at) VALUES (1, '{}', '2026-09-21T08:00:00.000Z')`)

    settleTheme(db)

    expect(theme(raw)).toBe('dark')
  })

  it('is light for data 0.8 made, and a chosen theme is never changed', () => {
    const { raw, db } = open()
    migrate(db)
    raw.exec(TIMES)
    raw.exec(`INSERT INTO notebooks (name, color, created_at) VALUES ('Notes', 'teal', '2026-10-11 08:00:00')`)
    settleTheme(db)
    expect(theme(raw)).toBe('light')

    raw.exec(`UPDATE notebooks SET created_at = '2026-09-20 08:00:00'`)
    raw.exec(`UPDATE settings SET value = 'light' WHERE key = 'theme'`)
    settleTheme(db)
    expect(theme(raw)).toBe('light')
  })

  it('does not stop the app from starting when it cannot be written', () => {
    const { raw, db } = open()
    migrate(db)
    raw.exec(`DELETE FROM settings`)
    // The MCP server holds the write lock.
    const prepare = raw.prepare.bind(raw)
    opening.db = Object.assign(db, {
      prepare: (sql: string) => {
        if (sql.startsWith('INSERT INTO settings')) throw Object.assign(new Error('database is locked'), { code: 'SQLITE_BUSY' })
        return prepare(sql)
      }
    })
    const dir = mkdtempSync(join(tmpdir(), 'inkling-db-'))
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      expect(openDb(dir)).toBe(db)
      expect(quiet).toHaveBeenCalledWith('settling the theme failed', expect.any(Error))
      expect(theme(raw)).toBeUndefined()
    } finally {
      quiet.mockRestore()
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('the startup backup', () => {
  const kept = (dir: string): string[] => readdirSync(join(dir, 'backups')).sort()
  const earlier = [1, 2, 3, 4, 5].map((day) => `inkling-2026-10-0${day}T08-00-00.db`)

  /** A database file in a fresh folder, with five earlier backups when asked. */
  function folder(withEarlier: boolean): { dir: string; raw: DatabaseSync; db: ReturnType<typeof open>['db'] } {
    const dir = mkdtempSync(join(tmpdir(), 'inkling-backup-'))
    const { raw, db } = open(join(dir, 'inkling.db'))
    raw.exec('PRAGMA journal_mode = WAL')
    migrate(db)
    mkdirSync(join(dir, 'backups'))
    if (withEarlier) for (const f of earlier) writeFileSync(join(dir, 'backups', f), 'earlier')
    opening.db = db
    return { dir, raw, db }
  }

  it('holds what is still in the write-ahead log while another connection reads', () => {
    const { dir, raw } = folder(false)
    const reader = new DatabaseSync(join(dir, 'inkling.db'))
    let copy: DatabaseSync | undefined
    try {
      // The MCP server in the middle of a read.
      reader.exec('BEGIN')
      reader.prepare('SELECT COUNT(*) AS n FROM notes').get()
      raw.exec(`INSERT INTO notebooks (name, color) VALUES ('Biology', 'teal')`)

      openDb(dir)
      reader.exec('COMMIT')

      expect(kept(dir)).toHaveLength(1)
      copy = new DatabaseSync(join(dir, 'backups', kept(dir)[0]))
      expect(copy.prepare('SELECT name FROM notebooks').all()).toEqual([{ name: 'Biology' }])
    } finally {
      copy?.close()
      reader.close()
      raw.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('keeps the newest five', () => {
    const { dir, raw } = folder(true)
    try {
      openDb(dir)
      // The oldest copy with a time in its name goes; the new one is numbered.
      expect(kept(dir)).toEqual(['inkling-1.db', ...earlier.slice(1)])
    } finally {
      raw.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('keeps pruning past an old copy it cannot remove', () => {
    const { dir, raw } = folder(true)
    // Oldest of all and cannot be unlinked, like a copy open in another program.
    const stuck = 'inkling-2026-01-01T00-00-00.db'
    mkdirSync(join(dir, 'backups', stuck))
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      openDb(dir)
      expect(quiet).not.toHaveBeenCalledWith('backup failed', expect.anything())
      expect(quiet).toHaveBeenCalledWith('removing an old backup failed', expect.any(Error))
      expect(kept(dir)).toEqual(['inkling-1.db', stuck, ...earlier.slice(1)])
    } finally {
      quiet.mockRestore()
      raw.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('has the copy on disk before it takes its place among the five', () => {
    const { dir, raw } = folder(false)
    const steps: string[] = []
    const flush = vi.spyOn(fs, 'fsyncSync').mockImplementation(() => void steps.push('flush'))
    const rename = vi.spyOn(fs, 'renameSync').mockImplementation(() => void steps.push('rename'))
    try {
      openDb(dir)
      expect(steps).toEqual(['flush', 'rename'])
    } finally {
      flush.mockRestore()
      rename.mockRestore()
      raw.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('never keeps a copy that failed halfway, so it cannot push out a good one', () => {
    const { dir, raw, db } = folder(true)
    writeFileSync(join(dir, 'backups', 'inkling-2026-10-06T08-00-00.db.partial'), 'left by a crash')
    // The disk fills up in the middle of the copy, whichever way the copy is made.
    const halfway = (target: string): never => {
      writeFileSync(target, 'half')
      throw new Error('ENOSPC: no space left on device')
    }
    const copyFile = vi.spyOn(fs, 'copyFileSync').mockImplementation((_from, to) => halfway(String(to)))
    const prepare = raw.prepare.bind(raw)
    opening.db = Object.assign(db, {
      prepare: (sql: string) => (sql.startsWith('VACUUM INTO') ? { run: (to: string) => halfway(to) } : prepare(sql))
    })
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      openDb(dir)
      expect(quiet).toHaveBeenCalledWith('backup failed', expect.any(Error))
      expect(kept(dir)).toEqual(earlier)
    } finally {
      copyFile.mockRestore()
      quiet.mockRestore()
      raw.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  describe('a data file that is gone or empty while backups are kept', () => {
    /** A folder whose backups hold a library with one note, and no data file of its own yet. */
    function lost(): { dir: string; copy: string } {
      const dir = mkdtempSync(join(tmpdir(), 'inkling-lost-'))
      const made = open(join(dir, 'made.db'))
      migrate(made.db)
      made.raw.exec(`INSERT INTO notes (notebook_id, title, content) VALUES (NULL, 'Field notes', '{}')`)
      mkdirSync(join(dir, 'backups'))
      const copy = 'inkling-2026-10-05T08-00-00.db'
      made.raw.prepare('VACUUM INTO ?').run(join(dir, 'backups', copy))
      made.raw.close()
      rmSync(join(dir, 'made.db'), { force: true })
      return { dir, copy }
    }
    const refused = (dir: string): unknown => {
      try {
        openDb(dir)
      } catch (err) {
        return err
      }
      return undefined
    }

    it('starts no new library when the data file is missing', () => {
      const { dir, copy } = lost()
      const { raw, db } = open()
      opening.db = db
      try {
        for (let start = 0; start < 5; start++) expect(refused(dir)).toBeInstanceOf(Error)
        expect(startFailure(refused(dir))).toMatch(/backups/)
        expect(fs.existsSync(join(dir, 'inkling.db'))).toBe(false)
        expect(kept(dir)).toEqual([copy])
      } finally {
        raw.close()
        rmSync(dir, { recursive: true, force: true })
      }
    })

    it('starts no new library over an empty data file', () => {
      const { dir, copy } = lost()
      const file = join(dir, 'inkling.db')
      writeFileSync(file, '')
      const starts: DatabaseSync[] = []
      try {
        for (let start = 0; start < 5; start++) {
          const { raw, db } = open(file)
          starts.push(raw)
          opening.db = db
          expect(refused(dir)).toBeInstanceOf(Error)
        }
        expect(readFileSync(file)).toHaveLength(0)
        expect(kept(dir)).toEqual([copy])
      } finally {
        for (const raw of starts) if (raw.isOpen) raw.close()
        rmSync(dir, { recursive: true, force: true })
      }
    })

    it('still starts a first library when there are no backups, and keeps no copy of the empty file', () => {
      const dir = mkdtempSync(join(tmpdir(), 'inkling-first-'))
      const { raw, db } = open(join(dir, 'inkling.db'))
      opening.db = db
      try {
        openDb(dir)
        expect(version(raw)).toBeGreaterThan(0)
        expect(fs.existsSync(join(dir, 'backups')) ? kept(dir) : []).toEqual([])
      } finally {
        raw.close()
        rmSync(dir, { recursive: true, force: true })
      }
    })

    it('starts on the next try after a first start that failed while making the library', () => {
      const dir = mkdtempSync(join(tmpdir(), 'inkling-first-'))
      const file = join(dir, 'inkling.db')
      const starts: DatabaseSync[] = []
      try {
        const first = open(file)
        starts.push(first.raw)
        const exec = first.raw.exec.bind(first.raw)
        // The disk is full while the tables are made.
        opening.db = Object.assign(first.db, {
          exec: (sql: string) => {
            if (sql.includes('CREATE TABLE notebooks')) throw new Error('database or disk is full')
            return exec(sql)
          }
        })
        expect(refused(dir)).toBeInstanceOf(Error)
        first.raw.close()
        for (let start = 0; start < 2; start++) {
          const next = open(file)
          starts.push(next.raw)
          opening.db = next.db
          expect(refused(dir)).toBeUndefined()
          expect(version(next.raw)).toBeGreaterThan(0)
          next.raw.close()
        }
      } finally {
        for (const raw of starts) if (raw.isOpen) raw.close()
        rmSync(dir, { recursive: true, force: true })
      }
    })

    it('counts only a copy that holds a library as kept', () => {
      const dir = mkdtempSync(join(tmpdir(), 'inkling-first-'))
      mkdirSync(join(dir, 'backups'))
      const blank = new DatabaseSync(join(dir, 'blank.db'))
      blank.exec('PRAGMA journal_mode = WAL')
      blank.prepare('VACUUM INTO ?').run(join(dir, 'backups', 'inkling-2026-10-05T08-00-00.db'))
      blank.close()
      const { raw, db } = open(join(dir, 'inkling.db'))
      opening.db = db
      try {
        expect(refused(dir)).toBeUndefined()
        expect(version(raw)).toBeGreaterThan(0)
      } finally {
        raw.close()
        rmSync(dir, { recursive: true, force: true })
      }
    })

    it('counts a copy it cannot read as kept', () => {
      const { dir, copy } = lost()
      // Damaged, or held by another program.
      writeFileSync(join(dir, 'backups', copy), 'not readable as a library')
      opening.db = () => {
        throw new Error('opened the data file')
      }
      try {
        expect(startFailure(refused(dir))).toMatch(/backups/)
        expect(fs.existsSync(join(dir, 'inkling.db'))).toBe(false)
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    })

    it('does not take a backups folder it cannot read for one without backups', () => {
      const { dir } = lost()
      const readdir = fs.readdirSync.bind(fs)
      const locked = vi.spyOn(fs, 'readdirSync').mockImplementation(((path: string, ...rest: unknown[]) => {
        if (String(path).endsWith('backups')) throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' })
        return (readdir as (...a: unknown[]) => unknown)(path, ...rest)
      }) as typeof fs.readdirSync)
      opening.db = () => {
        throw new Error('opened the data file')
      }
      try {
        expect(startFailure(refused(dir))).toMatch(/backups/)
        expect(fs.existsSync(join(dir, 'inkling.db'))).toBe(false)
      } finally {
        locked.mockRestore()
        rmSync(dir, { recursive: true, force: true })
      }
    })

    it('does not open an empty data file, so the log beside it stays', () => {
      const { dir } = lost()
      const file = join(dir, 'inkling.db')
      writeFileSync(file, '')
      writeFileSync(`${file}-wal`, 'pages not yet in the data file')
      let opened = false
      opening.db = () => {
        opened = true
        return open(file).db
      }
      try {
        expect(startFailure(refused(dir))).toMatch(/backups/)
        expect(opened).toBe(false)
        expect(readFileSync(`${file}-wal`, 'utf8')).toBe('pages not yet in the data file')
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    })
  })

  it('keeps the newest copy with notes in it when the library has none', () => {
    const { dir, raw } = folder(false)
    const noted = open(join(dir, 'noted.db'))
    migrate(noted.db)
    noted.raw.exec(`INSERT INTO notes (notebook_id, title, content) VALUES (NULL, 'Field notes', '{}')`)
    noted.raw.prepare('VACUUM INTO ?').run(join(dir, 'backups', earlier[0]))
    noted.raw.close()
    for (const f of earlier.slice(1)) raw.prepare('VACUUM INTO ?').run(join(dir, 'backups', f))
    try {
      openDb(dir)
      expect(kept(dir)).toEqual(['inkling-1.db', earlier[0], ...earlier.slice(2)])
    } finally {
      raw.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('still makes its copy while an assistant is writing one', () => {
    const { dir, raw } = folder(false)
    const busy = 'assistant-2026-10-06T08-00-00.db.4242.partial'
    writeFileSync(join(dir, 'backups', busy), 'half')
    // Windows refuses to delete a file the MCP server's SQLite still holds open.
    const rm = fs.rmSync.bind(fs)
    const remove = vi.spyOn(fs, 'rmSync').mockImplementation((path, opts) => {
      if (String(path).endsWith(busy)) throw Object.assign(new Error(`EBUSY: resource busy or locked, unlink '${String(path)}'`), { code: 'EBUSY' })
      rm(path, opts)
    })
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      openDb(dir)
      expect(quiet).not.toHaveBeenCalled()
      expect(kept(dir)).toEqual([busy, 'inkling-1.db'])
    } finally {
      remove.mockRestore()
      quiet.mockRestore()
      raw.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('data from a newer Inkling', () => {
  const NEWER = 'Your Inkling data is newer than this copy of Inkling. Update Inkling, then try again.'

  it('is left untouched and refused with the sentence the assistant path uses', () => {
    const dir = mkdtempSync(join(tmpdir(), 'inkling-newer-'))
    const file = join(dir, 'inkling.db')
    const made = open(file)
    migrate(made.db)
    // Without a stored theme the start would write one, and five backups would lose the oldest.
    made.raw.exec(`DELETE FROM settings WHERE key = 'theme'`)
    made.raw.exec(`PRAGMA user_version = ${version(made.raw) + 1}`)
    made.raw.close()
    mkdirSync(join(dir, 'backups'))
    const earlier = [1, 2, 3, 4, 5].map((day) => `inkling-2026-10-0${day}T08-00-00.db`)
    for (const f of earlier) writeFileSync(join(dir, 'backups', f), 'earlier')
    const before = readFileSync(file)
    const { raw, db } = open(file)
    opening.db = db
    try {
      let thrown: unknown
      try {
        openDb(dir)
      } catch (err) {
        thrown = err
      }
      expect.soft(thrown).toBeInstanceOf(Error)
      expect.soft(startFailure(thrown)).toBe(NEWER)
      expect.soft(readFileSync(file).equals(before)).toBe(true)
      expect.soft(readdirSync(dir).sort()).toEqual(['backups', 'inkling.db'])
      expect.soft(readdirSync(join(dir, 'backups')).sort()).toEqual(earlier)
    } finally {
      if (raw.isOpen) raw.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('leaves every other start failure to the general sentence', () => {
    expect(startFailure(new Error('SQLITE_CORRUPT: database disk image is malformed'))).toBe('Inkling could not open its data.')
    expect(startFailure('not an error')).toBe('Inkling could not open its data.')
  })
})

describe('a damaged search index', () => {
  it('still stores an edit, a new note and a delete, and is built again at the next start', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'inkling-index-'))
    const file = join(dir, 'inkling.db')
    const starts: DatabaseSync[] = []
    const start = (): void => {
      const { raw, db } = open(file)
      starts.push(raw)
      opening.db = db
      openDb(dir)
    }
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      start()
      const { createNote, getNote, removeNote, updateNote } = await import('../src/main/repos/notes')
      const { searchQuery } = await import('../src/main/repos/search')
      starts[0].exec("INSERT INTO notebooks (id, name, color) VALUES (1, 'Biology', 'teal')")
      const kept = createNote({ notebook_id: 1, title: 'Field notes', content: '{}' })
      const gone = createNote({ notebook_id: 1, title: 'Shopping list', content: '{}' })
      // One damaged block, written past SQLite's guard by a second connection.
      const damage = new DatabaseSync(file, { defensive: false } as never)
      damage.exec('UPDATE search_index_data SET block = zeroblob(length(block)) WHERE id > 1')
      damage.close()

      updateNote(kept.id, { title: 'Field notes renamed' })
      const added = createNote({ notebook_id: 1, title: 'Lab plan', content: '{}' })
      removeNote(gone.id)
      const { saveNoteWithTasks } = await import('../src/main/repos/tasks')
      const list = JSON.stringify({
        type: 'doc',
        content: [{ type: 'taskList', content: [{ type: 'taskItem', attrs: { checked: false }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Order seed trays' }] }] }] }]
      })
      const saved = saveNoteWithTasks(added.id, 1, { title: 'Lab plan', content: list }, [{ taskId: null, title: 'Order seed trays', checked: false }])
      expect(saved?.ids).toHaveLength(1)
      // Decks, and a task ticked on Today, which writes into its note.
      const { createDeck, removeDeck, renameDeck } = await import('../src/main/repos/flashcards')
      const { setTaskDone } = await import('../src/main/repos/tasks')
      const deck = createDeck(1, 'Botany')
      renameDeck(deck.id, 'Botany terms')
      const spare = createDeck(1, 'Spare deck')
      removeDeck(spare.id)
      expect(setTaskDone(saved!.ids![0], true)?.status).toBe('done')
      expect(getNote(added.id)?.content).toContain('"checked":true')
      expect(getNote(kept.id)?.title).toBe('Field notes renamed')
      expect(getNote(added.id)).not.toBeNull()
      expect(getNote(gone.id)?.deleted_at).toEqual(expect.any(String))

      start()
      expect(searchQuery('renamed').map((r) => r.source_id)).toEqual([kept.id])
      expect(searchQuery('Lab').map((r) => r.source_id)).toEqual([added.id])
      expect(searchQuery('Shopping')).toEqual([])
      expect(searchQuery('Botany').map((r) => [r.source_type, r.source_id])).toEqual([['deck', deck.id]])
      expect(searchQuery('Spare')).toEqual([])
      expect(searchQuery('seed').map((r) => [r.source_type, r.source_id]).sort()).toEqual([['note', added.id], ['task', saved!.ids![0]]])
      expect(starts.at(-1)!.prepare(`SELECT 1 FROM settings WHERE key = 'search_rebuild'`).get()).toBeUndefined()
    } finally {
      quiet.mockRestore()
      for (const raw of starts) if (raw.isOpen) raw.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('a write run again after its search entry failed', () => {
  it('gives each card line one id and a line back its old task row', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'inkling-index-'))
    const file = join(dir, 'inkling.db')
    const { raw, db } = open(file)
    opening.db = db
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      openDb(dir)
      raw.exec("INSERT INTO notebooks (id, name, color) VALUES (1, 'Biology', 'teal')")
      const { createNote } = await import('../src/main/repos/notes')
      const { saveNoteWithTasks, getTask } = await import('../src/main/repos/tasks')
      const { syncNoteCards } = await import('../src/main/repos/flashcards')
      const note = createNote({ notebook_id: 1, title: 'Lab plan', content: '{}' })
      const item = (taskId: number | null) => ({ taskId, title: 'Order seed trays', checked: false })
      const [first] = saveNoteWithTasks(note.id, 1, { title: 'Lab plan', content: '{"type":"doc"}' }, [item(null)])!.ids!
      raw.prepare('UPDATE tasks SET due_date = ? WHERE id = ?').run('2026-12-28', first)
      saveNoteWithTasks(note.id, 1, { title: 'Lab plan', content: '{"type":"doc"}' }, [])
      // Every index write fails from here on.
      const prepare = db.prepare.bind(db)
      const full = vi.spyOn(db, 'prepare').mockImplementation(((sql: string) => {
        if (sql.startsWith('INSERT INTO search_index')) throw new Error('database or disk is full')
        return prepare(sql)
      }) as typeof db.prepare)
      try {
        const back = saveNoteWithTasks(note.id, 1, { title: 'Lab plan', content: '{"type":"doc"}' }, [item(first)])
        expect(back?.ids).toEqual([first])
        expect(getTask(first)?.due_date).toBe('2026-12-28')
        const lines = [
          { lineId: null, front: 'Xylem', back: 'carries water' },
          { lineId: null, front: 'Phloem', back: 'carries sugar' }
        ]
        expect(syncNoteCards(note.id, 1, 'Lab plan', lines).lineIds).toHaveLength(2)
      } finally {
        full.mockRestore()
      }
    } finally {
      quiet.mockRestore()
      raw.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
