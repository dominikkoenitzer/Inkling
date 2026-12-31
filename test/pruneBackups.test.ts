import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openSqlite } from './sqlite'

// Real files and a real start each time: `new Database(file)` opens it through Node's own SQLite.
const opened = vi.hoisted(() => ({ raws: [] as Array<{ close(): void }> }))
vi.mock('electron', () => ({ app: { getPath: () => '' } }))
vi.mock('better-sqlite3', () => ({
  default: class {
    constructor(file: string) {
      const { raw, db } = openSqlite(file)
      opened.raws.push(raw)
      return db
    }
  }
}))
const { dataShrank, openDb } = await import('../src/main/db')
const { bootstrapFirstRun, createNote, homeNotebookId } = await import('../src/main/repos')

let dir: string
const backups = (): string[] => readdirSync(join(dir, 'backups')).sort()
const put = (name: string, text = 'made by hand'): void => writeFileSync(join(dir, 'backups', name), text)
const closeAll = (): void => opened.raws.splice(0).forEach((d) => d.close())

/** One start and quit of the app; true when it found the data shrunk. */
function start(): boolean {
  openDb(dir)
  bootstrapFirstRun()
  const less = dataShrank()
  closeAll()
  return less
}
function write(title: string, words = 40): void {
  openDb(dir)
  createNote({
    notebook_id: homeNotebookId(),
    title,
    content: JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'pipette '.repeat(words) }] }] })
  })
  closeAll()
}
const titles = (name: string): string[] => {
  const d = new DatabaseSync(join(dir, 'backups', name))
  try {
    if (!d.prepare(`SELECT 1 FROM sqlite_master WHERE name = 'notes'`).get()) return []
    return (d.prepare('SELECT title FROM notes').all() as Array<{ title: string }>).map((n) => n.title)
  } finally {
    d.close()
  }
}
const withNotes = (): string[] => backups().filter((f) => titles(f).includes('Lab notes'))

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'inkling-prune-'))
  mkdirSync(join(dir, 'backups'))
})
afterEach(() => {
  closeAll()
  rmSync(dir, { recursive: true, force: true })
})

describe('copies made by hand', () => {
  it('stay whatever their name, next to five of the app\'s own', () => {
    const byHand = ['inkling-20261231.db', 'inkling-2026.db', 'inkling-1000.db', 'inkling-003.db', 'inkling-999999999999999999999.db']
    start()
    for (const f of byHand) put(f)
    for (let n = 0; n < 8; n++) start()
    for (const f of byHand) expect(readFileSync(join(dir, 'backups', f), 'utf8')).toBe('made by hand')
    expect(backups().filter((f) => !byHand.includes(f))).toEqual(['inkling-5.db', 'inkling-6.db', 'inkling-7.db', 'inkling-8.db', 'inkling-9.db'])
  })

  it('stay when they are there before the first start that keeps a list', () => {
    const before = ['inkling-1.db', 'inkling-2.db', 'inkling-20261231.db']
    for (const f of before) put(f)
    for (let n = 0; n < 8; n++) start()
    expect(backups()).toEqual(expect.arrayContaining(before))
    expect(backups()).toHaveLength(before.length + 5)
  })

  it('stay under a name the app used itself, and are never written over', () => {
    for (let n = 0; n < 5; n++) start()
    rmSync(join(dir, 'backups', 'inkling-3.db'))
    put('inkling-3.db')
    put('inkling-6.db')
    for (let n = 0; n < 8; n++) start()
    for (const f of ['inkling-3.db', 'inkling-6.db']) expect(readFileSync(join(dir, 'backups', f), 'utf8')).toBe('made by hand')
  })

  it('stay, and so does everything numbered, when the list is lost', () => {
    for (let n = 0; n < 5; n++) start()
    const before = backups()
    writeFileSync(join(dir, 'inkling-backups.json'), '{"made":')
    for (let n = 0; n < 8; n++) start()
    expect(backups()).toEqual(expect.arrayContaining(before))
  })
})

describe('an empty or damaged inkling.db', () => {
  const lose = (how: 'empty' | 'gone'): void => {
    for (const f of ['inkling.db', 'inkling.db-wal', 'inkling.db-shm']) rmSync(join(dir, f), { force: true })
    if (how === 'empty') writeFileSync(join(dir, 'inkling.db'), '')
  }

  it.each([
    ['empty', 400],
    ['gone', 400],
    ['empty', 1]
  ] as const)('never pushes out the copies with notes: %s, %i words', (how, words) => {
    write('Lab notes', words)
    for (let n = 0; n < 5; n++) start()
    const good = withNotes()
    expect(good.length).toBeGreaterThanOrEqual(4)
    const bytes = good.map((f) => readFileSync(join(dir, 'backups', f)))
    lose(how)

    // Told once, and the welcome note or a new one does not start the pruning again.
    expect.soft(start()).toBe(true)
    write('A new note')
    for (let n = 0; n < 8; n++) expect.soft(start()).toBe(false)

    expect(withNotes()).toEqual(good)
    expect(good.map((f) => readFileSync(join(dir, 'backups', f)))).toEqual(bytes)
    // The copies made since still take turns.
    expect(backups().filter((f) => !titles(f).includes('Lab notes') && titles(f).includes('A new note'))).toHaveLength(5)
  })

  it('keeps copies from a version that had the time in the name', () => {
    write('Lab notes', 400)
    start()
    const copy = readFileSync(join(dir, 'backups', withNotes()[0]))
    const old = [1, 2, 3, 4, 5].map((day) => `inkling-2026-10-0${day}T08-00-00.db`)
    for (const f of backups()) rmSync(join(dir, 'backups', f))
    rmSync(join(dir, 'inkling-backups.json'), { force: true })
    for (const f of old) writeFileSync(join(dir, 'backups', f), copy)
    lose('empty')
    for (let n = 0; n < 8; n++) start()
    expect(backups()).toEqual(expect.arrayContaining(old))
  })

  it('leaves a damaged file and every copy as they are', () => {
    write('Lab notes', 400)
    for (let n = 0; n < 5; n++) start()
    const before = backups()
    lose('gone')
    writeFileSync(join(dir, 'inkling.db'), 'not a database at all '.repeat(400))
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      for (let n = 0; n < 6; n++) expect(() => openDb(dir)).toThrow()
    } finally {
      quiet.mockRestore()
    }
    expect(backups()).toEqual(before)
    expect(readFileSync(join(dir, 'inkling.db'), 'utf8')).toContain('not a database')
  })

  it('says nothing on the first start ever', () => {
    expect(start()).toBe(false)
    expect(start()).toBe(false)
    expect(existsSync(join(dir, 'inkling-backups.json'))).toBe(true)
  })
})
