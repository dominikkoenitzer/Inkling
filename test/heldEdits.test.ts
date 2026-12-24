import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import type Database from 'better-sqlite3'
import { openSqlite } from './sqlite'

const mocks = vi.hoisted(() => ({ handlers: new Map<string, (event: unknown, ...args: unknown[]) => unknown>() }))
let raw: DatabaseSync
let db: Database.Database
let busy: string | null = null

vi.mock('electron', () => ({
  app: { getPath: () => '' },
  ipcMain: { handle: (channel: string, fn: (event: unknown, ...args: unknown[]) => unknown) => void mocks.handlers.set(channel, fn) }
}))
vi.mock('better-sqlite3', () => ({ default: class {} }))
vi.mock('../src/main/db', async (orig) => ({ ...(await orig<object>()), getDb: () => db }))

const { migrate } = await import('../src/main/db')
const { registerIpc } = await import('../src/main/ipc')
const { saveHeldEdits } = await import('../src/main/heldEdits')
const { addCard, createDeck, listCards, listDecks, removeCard, removeDeck } = await import('../src/main/repos/flashcards')
const { searchQuery } = await import('../src/main/repos/search')

/** Called the way the page calls it. */
const call = (channel: string, ...args: unknown[]): unknown => mocks.handlers.get(channel)!({}, ...args)
const card = (id: number, front: string, back = 'back'): object => ({ kind: 'card', id, front, back })
const name = (id: number, to: string): object => ({ kind: 'deck', id, name: to })

let deck: number
beforeEach(() => {
  busy = null
  ;({ raw, db } = openSqlite())
  migrate(db)
  raw.exec(`INSERT INTO notebooks (id, name, color) VALUES (1, 'Biology', 'teal')`)
  deck = createDeck(1, 'Botany').id
  registerIpc()
  const prepare = raw.prepare.bind(raw)
  // A write to the named table fails, as it does while another program holds the database.
  vi.spyOn(raw, 'prepare').mockImplementation((sql) => {
    if (busy && sql.startsWith('UPDATE') && sql.includes(busy)) throw new Error('database is locked')
    return prepare(sql)
  })
})
afterEach(() => {
  busy = null
  expect(saveHeldEdits()).toBe(true)
  vi.restoreAllMocks()
  raw.close()
})

const fronts = (): string[] => listCards(deck).map((c) => c.front)

describe('edits still in their fields when the app ends', () => {
  it('writes every one, a card and a deck name', () => {
    const [a, b] = [addCard(deck, 'one', 'back'), addCard(deck, 'two', 'back')]
    call('app.holdEdit', card(a.id, 'one typed'))
    call('app.holdEdit', card(b.id, 'two typed'))
    call('app.holdEdit', name(deck, 'Botany terms'))
    expect(saveHeldEdits()).toBe(true)
    expect(fronts()).toEqual(['one typed', 'two typed'])
    expect(listDecks()[0].name).toBe('Botany terms')
    expect(searchQuery('terms')).toHaveLength(1)
  })

  it('leaves what a field saved, and what Escape dropped, alone', () => {
    const [a, b] = [addCard(deck, 'one', 'back'), addCard(deck, 'two', 'back')]
    call('app.holdEdit', card(a.id, 'half'))
    call('decks.updateCard', a.id, 'whole', 'back')
    call('app.holdEdit', card(b.id, 'dropped'))
    call('app.dropEdit', 'card', b.id)
    call('app.holdEdit', name(deck, 'Half'))
    call('decks.rename', deck, 'Whole')
    expect(saveHeldEdits()).toBe(true)
    expect(fronts()).toEqual(['whole', 'two'])
    expect(listDecks()[0].name).toBe('Whole')
  })

  it('brings no deleted card or deck back, and still writes the others', () => {
    const [a, b] = [addCard(deck, 'one', 'back'), addCard(deck, 'two', 'back')]
    const gone = createDeck(1, 'Spare').id
    call('app.holdEdit', card(a.id, 'one typed'))
    call('app.holdEdit', name(gone, 'Ghost'))
    call('app.holdEdit', card(b.id, 'two typed'))
    removeCard(a.id)
    removeDeck(gone)
    expect(saveHeldEdits()).toBe(true)
    expect(fronts()).toEqual(['two typed'])
    expect(listDecks().map((d) => d.name)).toEqual(['Botany'])
    expect(searchQuery('Ghost')).toEqual([])
  })

  it('keeps a cloze set whole when the field saves the same edit again', () => {
    const first = addCard(deck, '{{c1::leaf}} and {{c2::stem}}', '')
    const edit = '{{c1::leaf}} and {{c2::root}}'
    call('app.holdEdit', card(first.id, edit, ''))
    expect(saveHeldEdits()).toBe(true)
    call('decks.updateCard', first.id, edit, '')
    expect(listCards(deck).map((c) => [c.cloze, c.front])).toEqual([[1, edit], [2, edit]])
  })

  it('waits for a locked database once per edit', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    call('app.holdEdit', name(deck, 'Botany terms'))
    const prepare = vi.mocked(raw.prepare)
    const plain = prepare.getMockImplementation()!
    let tries = 0
    prepare.mockImplementation((sql) => {
      if (!sql.startsWith('UPDATE flashcard_decks')) return plain(sql)
      tries++
      throw Object.assign(new Error('database is locked'), { code: 'SQLITE_BUSY' })
    })
    expect(saveHeldEdits()).toBe(false)
    expect(tries).toBe(1)
    prepare.mockImplementation(plain)
  })

  it('says so when one cannot be written, writes the others, and has it for the next try', () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const a = addCard(deck, 'one', 'back')
    call('app.holdEdit', name(deck, 'Secret name'))
    call('app.holdEdit', card(a.id, 'one typed'))
    busy = 'flashcard_decks'
    expect(saveHeldEdits()).toBe(false)
    expect(fronts()).toEqual(['one typed'])
    expect(listDecks()[0].name).toBe('Botany')
    expect(JSON.stringify(quiet.mock.calls.flat().map(String))).not.toContain('Secret name')
    busy = null
    expect(saveHeldEdits()).toBe(true)
    expect(listDecks()[0].name).toBe('Secret name')
  })
})
