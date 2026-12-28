import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import fs, { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openSqlite } from './sqlite'

vi.hoisted(() => {
  process.env.TZ = 'Europe/Zurich'
})
vi.mock('electron', () => ({ app: { getPath: () => '' } }))
const opening = vi.hoisted(() => ({ open: (_file: string, _readOnly: boolean): object => ({}) }))
vi.mock('better-sqlite3', () => ({
  default: class {
    constructor(file: string, options?: { readonly?: boolean }) {
      return opening.open(file, options?.readonly === true)
    }
  }
}))

const { getDb, openDb, startFailure } = await import('../src/main/db')
const repos = await import('../src/main/repos')
const tools = await import('../src/main/mcp/tools')
const { startOfDay } = await import('../src/shared/day')

/** A database exactly as Inkling 0.9.5 creates it, at schema 14. */
const V14 = `
CREATE TABLE notebooks (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  color TEXT NOT NULL,
  sort_order INTEGER DEFAULT 0,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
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
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  notebook_id INTEGER REFERENCES notebooks(id) ON DELETE CASCADE,
  note_id INTEGER REFERENCES notes(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  status TEXT CHECK(status IN ('todo','done')) DEFAULT 'todo',
  due_date DATETIME,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  completed_at DATETIME
);
CREATE TABLE flashcard_decks (
  id INTEGER PRIMARY KEY,
  notebook_id INTEGER REFERENCES notebooks(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  note_id INTEGER REFERENCES notes(id) ON DELETE SET NULL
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
  last_review DATETIME,
  source_line INTEGER,
  cloze INTEGER NOT NULL DEFAULT 0,
  external_id TEXT
);
CREATE TABLE focus_sessions (
  id INTEGER PRIMARY KEY,
  task_id INTEGER REFERENCES tasks(id) ON DELETE SET NULL,
  deck_id INTEGER REFERENCES flashcard_decks(id) ON DELETE SET NULL,
  duration_minutes INTEGER,
  started_at DATETIME,
  completed BOOLEAN DEFAULT 0
);
CREATE VIRTUAL TABLE search_index USING fts5(
  title, content_text, source_type UNINDEXED, source_id UNINDEXED
);
CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT
);
CREATE INDEX idx_notes_notebook ON notes(notebook_id);
CREATE INDEX idx_tasks_notebook ON tasks(notebook_id);
CREATE INDEX idx_tasks_due ON tasks(due_date);
CREATE INDEX idx_tasks_note ON tasks(note_id);
CREATE INDEX idx_cards_deck ON flashcards(deck_id);
CREATE INDEX idx_decks_note ON flashcard_decks(note_id);
CREATE UNIQUE INDEX idx_cards_external ON flashcards(external_id) WHERE external_id IS NOT NULL;
CREATE TABLE grades (
  id INTEGER PRIMARY KEY,
  notebook_id INTEGER REFERENCES notebooks(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  score REAL NOT NULL,
  max REAL NOT NULL DEFAULT 100,
  weight REAL NOT NULL DEFAULT 1,
  system TEXT NOT NULL DEFAULT 'percent',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_grades_notebook ON grades(notebook_id);
CREATE TABLE review_log (
  id INTEGER PRIMARY KEY,
  card_id INTEGER REFERENCES flashcards(id) ON DELETE SET NULL,
  deck_id INTEGER,
  rating INTEGER NOT NULL,
  state TEXT NOT NULL,
  stability REAL NOT NULL,
  difficulty REAL NOT NULL,
  elapsed_days REAL NOT NULL DEFAULT 0,
  scheduled_days REAL NOT NULL DEFAULT 0,
  reviewed_at DATETIME NOT NULL
);
CREATE INDEX idx_review_log_time ON review_log(reviewed_at);
CREATE INDEX idx_review_log_card ON review_log(card_id);
CREATE INDEX idx_review_log_deck ON review_log(deck_id);
CREATE INDEX idx_notes_deleted ON notes(deleted_at);
INSERT INTO settings (key, value) VALUES ('theme', 'light');
PRAGMA user_version = 14;
`

const note = (text: string): string => JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: text ? [{ type: 'text', text }] : [] }] })

/** Made-up rows with times that tie, times in both stored forms and times late in the evening. */
const ROWS = `
  INSERT INTO notebooks (id, name, color, created_at) VALUES (1, 'Home', 'teal', '2026-10-11 08:30:01');
  INSERT INTO notes (id, notebook_id, title, content, created_at, updated_at, deleted_at) VALUES
    (1, 1, 'Edited last', '${note('a')}', '2026-10-11 08:31:02', '2026-11-02T15:20:03.123Z', NULL),
    (2, 1, 'Tie one', '${note('b')}', '2026-10-11 08:31:04', '2026-11-02T09:10:05.000Z', NULL),
    (3, 1, 'Tie two', '${note('c')}', '2026-10-11 08:31:06', '2026-11-02 09:10:05', NULL),
    (4, 1, 'Late evening', '${note('d')}', '2026-10-11 08:31:08', '2026-11-01T23:30:07.000Z', NULL),
    (5, 1, 'Never edited', '${note('')}', '2026-10-12T08:31:09.000Z', '2026-10-12T08:31:09.000Z', NULL),
    (6, 1, 'Unreadable', '${note('f')}', 'not a date', 'not a date', NULL),
    (7, 1, 'Deleted second', '${note('g')}', '2026-10-11 08:31:10', '2026-10-13T08:31:11.000Z', '2026-11-03T07:45:12.000Z'),
    (8, 1, 'Deleted first', '${note('h')}', '2026-10-11 08:31:13', '2026-10-13T08:31:14.000Z', '2026-11-03T06:45:15.000Z'),
    (9, 1, 'Deleted last', '${note('i')}', '2026-10-11 08:31:16', '2026-10-13T08:31:17.000Z', '2026-11-03T08:45:18.000Z'),
    (10, 1, 'Deleted with it', '${note('j')}', '2026-10-11 08:31:18', '2026-10-13T08:31:19.000Z', '2026-11-03T08:45:18.000Z');
  INSERT INTO tasks (id, notebook_id, note_id, title, status, due_date, created_at, completed_at) VALUES
    (1, 1, 3, 'from tie two', 'todo', NULL, '2026-10-12 13:02:19', NULL),
    (2, 1, 2, 'from tie one', 'todo', NULL, '2026-10-12 13:02:20', NULL),
    (3, 1, 3, 'from tie two again', 'todo', NULL, '2026-10-12 13:02:21', NULL),
    (4, 1, 4, 'from late evening', 'todo', NULL, '2026-10-12 13:02:22', NULL),
    (5, 1, 1, 'from edited last', 'todo', NULL, '2026-10-12 13:02:23', NULL),
    (6, 1, 4, 'picked day', 'todo', '2026-11-20T00:00:00.000Z', '2026-10-12 13:02:24', NULL),
    (7, 1, 1, 'done', 'done', NULL, '2026-10-12 13:02:25', '2026-11-02T20:59:26.999Z');
  INSERT INTO flashcard_decks (id, notebook_id, name, created_at) VALUES (1, 1, 'Cells', '2026-10-13 10:00:27');
  INSERT INTO flashcards (id, deck_id, front, back, next_review_date, last_review, state, stability, difficulty) VALUES
    (1, 1, 'added later', 'x', '2026-11-04T14:00:28.000Z', NULL, 'new', NULL, NULL),
    (2, 1, 'added first', 'x', '2026-11-04 09:00:29', NULL, 'new', NULL, NULL),
    (3, 1, 'missed, tie one', 'x', '2026-11-04T12:00:30.000Z', '2026-11-04T11:50:30.000Z', 'relearning', 2, 5),
    (4, 1, 'missed, tie two', 'x', '2026-11-04 12:00:30', '2026-11-04 11:50:30', 'relearning', 2, 5),
    (5, 1, 'from the start of the day', 'x', '2026-11-03T23:00:00.000Z', '2026-11-02 23:30:31', 'review', 2, 5),
    (6, 1, 'the day before', 'x', '2026-11-03T21:15:32.000Z', '2026-11-01T21:15:32.000Z', 'review', 2, 5),
    (7, 1, 'the same start of the day', 'x', '2026-11-03T23:00:00.000Z', '2026-11-01T21:15:33.000Z', 'review', 2, 5),
    (8, 1, 'next week', 'x', '2026-11-11T23:00:00.000Z', '2026-11-04T21:15:34.000Z', 'review', 9, 5);
  INSERT INTO review_log (id, card_id, deck_id, rating, state, stability, difficulty, elapsed_days, scheduled_days, reviewed_at) VALUES
    (1, 5, 1, 3, 'review', 2, 5, 3, 1, '2026-11-02 23:30:31'),
    (2, 6, 1, 3, 'review', 2, 5, 0.75, 2, '2026-11-01T21:15:32.000Z'),
    (3, 6, 1, 3, 'review', 2, 5, 0.25, 2, '2026-11-02T03:15:35.000Z');
  INSERT INTO focus_sessions (id, task_id, duration_minutes, started_at, completed) VALUES (1, 5, 25, '2026-10-14 10:00:36', 1);
  INSERT INTO grades (id, notebook_id, title, score, created_at) VALUES (1, 1, 'Test', 5, '2026-10-14 10:00:37');
`

let dir: string
let opened: DatabaseSync[]
/** Runs on the connection of a start before the app sees it. */
let onOpen: (raw: DatabaseSync) => void

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'inkling-days-'))
  opened = []
  onOpen = () => undefined
  opening.open = (file, readOnly) => {
    if (readOnly) return new DatabaseSync(file, { readOnly: true })
    const { raw, db } = openSqlite(file)
    opened.push(raw)
    onOpen(raw)
    return db
  }
  vi.useFakeTimers({ toFake: ['Date'] })
  // In the afternoon, after every made-up card but the last came due.
  vi.setSystemTime(new Date(2026, 10, 4, 16, 37, 12, 345))
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  closeAll()
  rmSync(dir, { recursive: true, force: true })
})

function closeAll(): void {
  for (const raw of opened.splice(0)) if (raw.isOpen) raw.close()
}

/** A library at `version` in `at`; steps before it that ran already run again without harm. */
function library(version = 14, at = dir): void {
  mkdirSync(at, { recursive: true })
  const raw = new DatabaseSync(join(at, 'inkling.db'))
  raw.exec('PRAGMA journal_mode = WAL')
  raw.exec(V14)
  raw.exec(ROWS)
  raw.exec(`PRAGMA user_version = ${version}`)
  raw.close()
}

const start = (at = dir): DatabaseSync => openDb(at) as unknown as DatabaseSync
const look = <T>(file: string, read: (raw: DatabaseSync) => T): T => {
  const raw = new DatabaseSync(file, { readOnly: true })
  try {
    return read(raw)
  } finally {
    raw.close()
  }
}
const version = (raw: DatabaseSync): number => (raw.prepare('PRAGMA user_version').get() as { user_version: number }).user_version
const has = (raw: DatabaseSync, table: string, column: string): boolean =>
  (raw.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).some((c) => c.name === column)
const TABLES = ['notebooks', 'notes', 'tasks', 'flashcard_decks', 'flashcards', 'review_log', 'focus_sessions', 'grades', 'settings']
const everything = (raw: DatabaseSync): unknown => TABLES.map((t) => raw.prepare(`SELECT * FROM ${t} ORDER BY 1`).all())

/** Every text in the database that holds a clock time. A due date a person picked is content, as a note's text is. */
function clockTimes(raw: DatabaseSync): string[] {
  const found: string[] = []
  for (const table of TABLES) {
    for (const row of raw.prepare(`SELECT * FROM ${table}`).all()) {
      for (const [column, value] of Object.entries(row)) {
        if (column !== 'due_date' && column !== 'content' && typeof value === 'string' && /\d\d:\d\d/.test(value)) found.push(`${table}.${column} ${value}`)
      }
    }
  }
  return found
}

describe('the step to days: the backup before it', () => {
  it('is made first and holds every time as it was', () => {
    library()
    const before = look(join(dir, 'inkling.db'), everything)
    start()
    expect(readdirSync(join(dir, 'backups'))).toEqual(['inkling-1.db'])
    look(join(dir, 'backups', 'inkling-1.db'), (raw) => {
      expect(version(raw)).toBe(14)
      expect(everything(raw)).toEqual(before)
    })
  })

  it('that fails leaves the library as it was, and the next start with a good one goes on', () => {
    library()
    const before = look(join(dir, 'inkling.db'), everything)
    // A file where the backups folder should be: the copy cannot be made.
    writeFileSync(join(dir, 'backups'), 'in the way')
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    let thrown: unknown
    try {
      start()
    } catch (err) {
      thrown = err
    }
    expect(startFailure(thrown)).toBe(
      `Inkling could not make a backup before updating your data, so it left the data as it was. Check that the disk has free space and that Inkling can write to ${join(dir, 'backups')}, then start it again.`
    )
    expect(opened.every((raw) => !raw.isOpen)).toBe(true)
    look(join(dir, 'inkling.db'), (raw) => {
      expect(version(raw)).toBe(14)
      expect(everything(raw)).toEqual(before)
    })
    quiet.mockRestore()
    rmSync(join(dir, 'backups'))
    expect(version(start())).toBe(15)
  })

  it('that fails does not stop a start once the step is done', () => {
    library()
    start()
    closeAll()
    rmSync(join(dir, 'backups'), { recursive: true })
    writeFileSync(join(dir, 'backups'), 'in the way')
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    expect(version(start())).toBe(15)
  })

  it('shows the day only in its name and its file times, also on the copies kept from before', () => {
    library()
    const backups = join(dir, 'backups')
    mkdirSync(backups)
    const old = join(backups, 'inkling-2026-11-01T08-15-30.db')
    copyFileSync(join(dir, 'inkling.db'), old)
    fs.utimesSync(old, new Date(2026, 10, 1, 9, 15, 30), new Date(2026, 10, 1, 9, 15, 30))
    start()
    const times = (path: string): number[] => [statSync(path).mtimeMs, statSync(path).atimeMs]
    const [today, then] = [startOfDay().getTime(), new Date(2026, 10, 1).getTime()]
    expect(times(join(backups, 'inkling-1.db'))).toEqual([today, today])
    expect(times(backups)).toEqual([today, today])
    expect(times(old)).toEqual([then, then])
  })
})

describe('the step to days: what is left', () => {
  it('is the day of reviews, of the last change and of the trash, in this calendar', () => {
    library()
    const raw = start()
    expect(version(raw)).toBe(15)
    expect(raw.prepare(`SELECT id, updated_at AS changed, deleted_at AS deleted FROM notes ORDER BY id`).all()).toEqual([
      { id: 1, changed: '2026-11-02', deleted: null },
      { id: 2, changed: '2026-11-02', deleted: null },
      { id: 3, changed: '2026-11-02', deleted: null },
      // 23:30 in UTC is the next morning here.
      { id: 4, changed: '2026-11-02', deleted: null },
      { id: 5, changed: '2026-10-12', deleted: null },
      // It never was a time, so it stays as it is.
      { id: 6, changed: 'not a date', deleted: null },
      { id: 7, changed: '2026-10-13', deleted: '2026-11-03' },
      { id: 8, changed: '2026-10-13', deleted: '2026-11-03' },
      { id: 9, changed: '2026-10-13', deleted: '2026-11-03' },
      { id: 10, changed: '2026-10-13', deleted: '2026-11-03' }
    ])
    expect(raw.prepare(`SELECT id, next_review_date AS due, last_review AS last FROM flashcards ORDER BY id`).all()).toEqual([
      { id: 1, due: '2026-11-04', last: null },
      { id: 2, due: '2026-11-04', last: null },
      { id: 3, due: '2026-11-04', last: '2026-11-04' },
      { id: 4, due: '2026-11-04', last: '2026-11-04' },
      { id: 5, due: '2026-11-04', last: '2026-11-03' },
      { id: 6, due: '2026-11-03', last: '2026-11-01' },
      { id: 7, due: '2026-11-04', last: '2026-11-01' },
      { id: 8, due: '2026-11-12', last: '2026-11-04' }
    ])
    // A part of a day would tell the hour, so it becomes the days between the two reviews: none, and one over midnight.
    expect(raw.prepare(`SELECT id, reviewed_at AS day, elapsed_days AS days FROM review_log ORDER BY id`).all()).toEqual([
      { id: 1, day: '2026-11-03', days: 3 },
      { id: 2, day: '2026-11-01', days: 0 },
      { id: 3, day: '2026-11-02', days: 1 }
    ])
    expect(clockTimes(raw)).toEqual([])
  })

  it('has no column for the times nothing reads, and keeps every other value', () => {
    library()
    const raw = start()
    for (const [table, column] of [
      ['notebooks', 'created_at'],
      ['notes', 'created_at'],
      ['tasks', 'created_at'],
      ['tasks', 'completed_at'],
      ['flashcard_decks', 'created_at'],
      ['focus_sessions', 'started_at'],
      ['grades', 'created_at']
    ]) {
      expect(has(raw, table, column), `${table}.${column}`).toBe(false)
    }
    const was = (table: string, keep: string): unknown => look(join(dir, 'backups', 'inkling-1.db'), (b) => b.prepare(`SELECT ${keep} FROM ${table} ORDER BY id`).all())
    for (const [table, keep] of [
      ['notebooks', 'id, name, color, sort_order'],
      ['notes', 'id, notebook_id, title, content'],
      ['tasks', 'id, notebook_id, note_id, title, status, due_date'],
      ['flashcard_decks', 'id, notebook_id, name, note_id'],
      ['flashcards', 'id, deck_id, front, back, stability, difficulty, state, source_line, cloze, external_id'],
      ['review_log', 'id, card_id, deck_id, rating, state, stability, difficulty, scheduled_days'],
      ['focus_sessions', 'id, task_id, duration_minutes, completed'],
      ['grades', 'id, notebook_id, title, score, max, weight, system']
    ]) {
      expect(raw.prepare(`SELECT ${keep} FROM ${table} ORDER BY id`).all(), table).toEqual(was(table, keep))
    }
    expect(raw.prepare('PRAGMA foreign_key_check').all()).toEqual([])
    expect(raw.prepare('PRAGMA integrity_check').get()).toEqual({ integrity_check: 'ok' })
  })

  it('has the columns a new library has, in the same order', () => {
    library()
    const shape = (raw: DatabaseSync): unknown => TABLES.map((t) => [t, (raw.prepare(`PRAGMA table_info(${t})`).all() as Array<{ name: string }>).map((c) => c.name)])
    const upgraded = shape(start())
    expect(upgraded).toEqual(shape(start(join(dir, 'fresh'))))
  })

  it('tells an empty note that once held text from one never typed in', () => {
    library()
    const raw = start()
    raw.prepare(`UPDATE notes SET title = NULL, content = ? WHERE id IN (2, 5)`).run(note(''))
    raw.exec('DELETE FROM tasks WHERE note_id = 2')
    expect([repos.dropIfEmpty(2), repos.dropIfEmpty(5)]).toEqual([true, true])
    expect(repos.getNote(2)?.deleted_at).toBe('2026-11-04')
    expect(repos.getNote(5)).toBeNull()
  })

  it('settles the theme from the times before they go', () => {
    const theme = (madeAt: string, at: string): unknown => {
      library(14, at)
      const raw = new DatabaseSync(join(at, 'inkling.db'))
      raw.exec(`DELETE FROM settings; UPDATE notebooks SET created_at = '${madeAt}'`)
      raw.close()
      start(at)
      return repos.getSetting('theme')
    }
    // Both were made on the day 0.8.0 shipped, one before it and one after.
    expect(theme('2026-10-10 17:00:00', join(dir, 'a'))).toBe('dark')
    expect(theme('2026-10-10 19:00:00', join(dir, 'b'))).toBe('light')
  })
})

describe('the step to days: every order', () => {
  /** What the lists showed in 0.9.5, by the queries it had. */
  const ORDERS_095 = {
    notes: `SELECT id FROM notes WHERE deleted_at IS NULL ORDER BY julianday(updated_at) DESC, id DESC`,
    todos: `SELECT t.id FROM tasks t JOIN notes n ON n.id = t.note_id WHERE t.status != 'done' AND n.deleted_at IS NULL AND TRIM(t.title) != ''
            ORDER BY t.due_date IS NULL, t.due_date, julianday(n.updated_at) DESC, t.id`,
    trash: `SELECT id FROM notes WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC`,
    cards: `SELECT c.id FROM flashcards c WHERE julianday(c.next_review_date) <= julianday('2026-11-04T15:37:12.345Z') ORDER BY julianday(c.next_review_date), c.id`
  }
  const ids = (rows: unknown[]): number[] => (rows as Array<{ id: number }>).map((r) => r.id)

  it('is the same after it as before, ties included', () => {
    library()
    const before = look(join(dir, 'inkling.db'), (raw) => Object.fromEntries(Object.entries(ORDERS_095).map(([k, sql]) => [k, ids(raw.prepare(sql).all())])))
    expect(before).toEqual({ notes: [1, 3, 2, 4, 5, 6], todos: [6, 5, 1, 2, 3, 4], trash: [10, 9, 7, 8], cards: [6, 5, 7, 2, 3, 4, 1] })
    start()
    expect({
      notes: ids(repos.listNotes()),
      todos: ids(repos.openTasks()),
      trash: ids(tools.listNotes({ inTrash: true }).notes),
      cards: ids(repos.dueCards(1))
    }).toEqual(before)
    expect(ids(tools.listDueFlashcards({}).cards)).toEqual(before.cards)
  })

  it('puts what is done after it on top', () => {
    library()
    start()
    repos.updateNote(4, { title: 'Edited now' })
    expect(ids(repos.listNotes())).toEqual([4, 1, 3, 2, 5, 6])
    expect(ids(repos.openTasks())).toEqual([6, 4, 5, 1, 2, 3])
    repos.removeNote(1)
    expect(ids(tools.listNotes({ inTrash: true }).notes)).toEqual([1, 10, 9, 7, 8])
  })

  it('keeps cards of one day as they were added and missed, after those due from its start', () => {
    library()
    start()
    // Those due from the start of their day share 0 with every card scheduled from now on.
    expect(repos.listCards(1).filter((c) => c.due_seq === 0).map((c) => c.id)).toEqual([5, 7, 8])
    const added = repos.addCard(1, 'added now', 'x').id
    repos.reviewCard(6, 'again')
    expect(ids(repos.dueCards(1))).toEqual([5, 7, 2, 3, 4, 1, added, 6])
    expect(repos.reviewCard(6, 'good')).toMatchObject({ last_review: '2026-11-04', due_seq: 0 })
  })
})

describe('the step to days: once, and whole', () => {
  it('does not run a second time', () => {
    library()
    start()
    repos.updateNote(4, { title: 'Edited now' })
    const once = everything(getDb() as unknown as DatabaseSync)
    closeAll()
    expect(everything(start())).toEqual(once)
  })

  it.each([12, 13, 14])('opens a library of schema %i', (from) => {
    library(from)
    const raw = start()
    expect(version(raw)).toBe(15)
    expect(raw.prepare(`SELECT COUNT(*) AS n FROM notes`).get()).toEqual({ n: 10 })
    expect(clockTimes(raw)).toEqual([])
  })

  /** Copies the files as they lie on the disk when `sql` is about to run: what a killed start leaves. */
  function killedBefore(sql: string): string {
    const left = join(dir, 'left')
    onOpen = (raw) => {
      const exec = raw.exec.bind(raw)
      raw.exec = (s: string) => {
        if (s === sql && !existsSync(left)) {
          mkdirSync(left)
          for (const f of ['inkling.db', 'inkling.db-wal']) if (existsSync(join(dir, f))) copyFileSync(join(dir, f), join(left, f))
        }
        return exec(s)
      }
    }
    library()
    start()
    onOpen = () => undefined
    expect(existsSync(left)).toBe(true)
    return left
  }

  it('leaves schema 14 whole when the app is killed in the middle, and the next start does it', () => {
    const done = { rows: null as unknown }
    const left = killedBefore('PRAGMA user_version = 15')
    done.rows = everything(getDb() as unknown as DatabaseSync)
    // Opened for writing, so the log beside it is read as the next start reads it.
    const raw = new DatabaseSync(join(left, 'inkling.db'))
    expect(version(raw)).toBe(14)
    expect(everything(raw)).toEqual(look(join(dir, 'backups', 'inkling-1.db'), everything))
    raw.close()
    expect(everything(start(left))).toEqual(done.rows)
  })

  it('finishes clearing the file at the next start when the app is killed before that', () => {
    const left = killedBefore('VACUUM')
    const raw = new DatabaseSync(join(left, 'inkling.db'))
    expect(version(raw)).toBe(15)
    expect(raw.prepare(`SELECT value FROM settings WHERE key = 'compact_pending'`).get()).toEqual({ value: '1' })
    raw.close()
    start(left)
    expect(repos.getSetting('compact_pending')).toBeNull()
    closeAll()
    expect(oldTimesIn(join(left, 'inkling.db'))).toEqual([])
  })
})

/** Clock times of the made-up rows found anywhere in the bytes of the file or its log. */
const OLD_TIMES = [...ROWS.matchAll(/'(\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d[^']*)'/g)].map((m) => m[1]).filter((t) => t !== '2026-11-20T00:00:00.000Z')
function oldTimesIn(file: string): string[] {
  const bytes = [file, `${file}-wal`].filter((f) => existsSync(f)).map((f) => readFileSync(f).toString('latin1')).join('')
  return OLD_TIMES.filter((t) => bytes.includes(t))
}

describe('the step to days: the bytes of the old times', () => {
  it('are gone from the file and its log after the start', () => {
    library()
    expect(oldTimesIn(join(dir, 'inkling.db'))).toEqual(OLD_TIMES)
    start()
    expect(oldTimesIn(join(dir, 'inkling.db'))).toEqual([])
  })

  it('are gone after the next start when an assistant held the file', () => {
    library()
    onOpen = (raw) => {
      const exec = raw.exec.bind(raw)
      raw.exec = (s: string) => {
        if (s === 'VACUUM') throw Object.assign(new Error('database is locked'), { code: 'SQLITE_BUSY' })
        return exec(s)
      }
    }
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    expect(version(start())).toBe(15)
    closeAll()
    expect(oldTimesIn(join(dir, 'inkling.db'))).not.toEqual([])
    onOpen = () => undefined
    start()
    expect(oldTimesIn(join(dir, 'inkling.db'))).toEqual([])
  })

  it('are gone after the next start when an assistant kept the log from being emptied', () => {
    library()
    onOpen = (raw) => {
      const prepare = raw.prepare.bind(raw)
      raw.prepare = ((sql: string) =>
        sql === 'PRAGMA wal_checkpoint(TRUNCATE)' ? { get: () => ({ busy: 1, log: 9, checkpointed: 0 }) } : prepare(sql)) as typeof raw.prepare
    }
    start()
    expect(repos.getSetting('compact_pending')).toBe('1')
    closeAll()
    onOpen = () => undefined
    start()
    expect(repos.getSetting('compact_pending')).toBeNull()
    expect(oldTimesIn(join(dir, 'inkling.db'))).toEqual([])
  })
})

describe('nothing keeps the clock time of what someone does', () => {
  it.each(['a new library', 'an upgraded one'])('in %s', (which) => {
    if (which === 'an upgraded one') library()
    const raw = start()
    const home = repos.homeNotebookId()
    const line = (taskId: number | null, checked: boolean): string =>
      JSON.stringify({ type: 'doc', content: [{ type: 'taskList', content: [{ type: 'taskItem', attrs: { checked, taskId }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Buy agar' }] }] }] }] })
    const made = repos.createNote({ notebook_id: home, title: 'Lab', content: line(null, false) })
    const { note: saved, ids } = repos.saveNoteWithTasks(made.id, home, { title: 'Lab', content: line(null, false) }, [{ taskId: null, title: 'Buy agar', checked: false }])!
    const seq = saved.edit_seq
    repos.setTaskDone(ids![0], true)
    // Ticking writes the box into the note, which is a change of the note.
    expect(repos.getNote(made.id)!.content).toContain('"checked":true')
    expect(repos.getNote(made.id)!.edit_seq).toBeGreaterThan(seq)
    repos.setTaskDone(ids![0], false)
    const deck = repos.createDeck(home, 'Terms')
    for (const grade of ['again', 'hard', 'good', 'easy'] as const) repos.reviewCard(repos.addCard(deck.id, grade, 'x').id, grade)
    const bio = tools.createNote({ title: 'Bio', markdown: 'Cell :: The smallest unit of life' })
    tools.makeFlashcardsFromNote({ id: bio.id })
    tools.appendToNote({ id: bio.id, markdown: '- [x] Read chapter 2' })
    tools.deleteNote({ id: bio.id })
    tools.restoreNote({ id: bio.id })
    tools.deleteNote({ id: made.id })
    expect(clockTimes(raw)).toEqual([])
    expect(raw.prepare(`SELECT DISTINCT reviewed_at AS day FROM review_log WHERE deck_id = ?`).all(deck.id)).toEqual([{ day: '2026-11-04' }])
    expect(repos.getNote(made.id)).toMatchObject({ updated_at: '2026-11-04', deleted_at: '2026-11-04' })
  })

  it('and the trash still keeps a note for thirty days', () => {
    start()
    const id = repos.createNote({ notebook_id: repos.homeNotebookId(), title: 'Old plan' }).id
    repos.removeNote(id)
    vi.setSystemTime(new Date(2026, 11, 4, 23, 59))
    expect(repos.purgeExpiredNotes()).toBe(0)
    vi.setSystemTime(new Date(2026, 11, 5, 0, 1))
    expect(repos.purgeExpiredNotes()).toBe(1)
  })
})
