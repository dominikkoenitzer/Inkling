import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import type Database from 'better-sqlite3'
import { openSqlite } from './sqlite'
import { asEditorDoc } from '../src/shared/noteSchema'
import { markdownToDoc } from '../src/shared/markdownToDoc'
import { tiptapDocToMarkdown } from '../src/shared/markdown'
import { extractNoteTaskItems } from '../src/shared/noteTasks'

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
const { saveBeforeClose, saveHeldEdits, windowOpened } = await import('../src/main/heldEdits')
const { loadSchema } = await import('../src/main/drafts')
const { addCard, createDeck, listCards, listDecks, removeCard, removeDeck } = await import('../src/main/repos/flashcards')
const { getNote, removeNote, restoreNote, updateNote } = await import('../src/main/repos/notes')
const { openTasks } = await import('../src/main/repos/tasks')
const { searchQuery } = await import('../src/main/repos/search')

/** Called the way the page calls it. */
const call = (channel: string, ...args: unknown[]): unknown => mocks.handlers.get(channel)!({}, ...args)
const card = (id: number, front: string, back = 'back'): object => ({ kind: 'card', id, front, back })
const name = (id: number, to: string): object => ({ kind: 'deck', id, name: to })

let deck: number
beforeEach(() => {
  busy = null
  windowOpened()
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

describe('a note still being typed when the app ends', () => {
  const doc = (...lines: string[]): string =>
    JSON.stringify({ type: 'doc', content: lines.map((text) => ({ type: 'paragraph', attrs: { cardLine: null }, content: [{ type: 'text', text }] })) })
  const text = (id: number): string[] => (JSON.parse(getNote(id)!.content) as { content: { content: { text: string }[] }[] }).content.map((p) => p.content[0].text)
  const start = doc('alpha', 'end')
  let id: number
  beforeEach(() => {
    id = (call('notes.create', { notebook_id: 1, title: 'Lab', content: start }) as { id: number }).id
  })
  const typed = (...lines: string[]): unknown => call('app.holdEdit', { kind: 'note', id, title: 'Lab typed', content: doc(...lines), base: { title: 'Lab', content: start } })

  it('is written with its title, its search entry and its to-dos', () => {
    const list = JSON.stringify({ type: 'doc', content: [{ type: 'taskList', content: [{ type: 'taskItem', attrs: { checked: false, taskId: null }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Buy agar' }] }] }] }] })
    call('app.holdEdit', { kind: 'note', id, title: 'Lab typed', content: list, base: { title: 'Lab', content: start } })
    expect(saveHeldEdits()).toBe(true)
    expect(getNote(id)!.title).toBe('Lab typed')
    expect(searchQuery('agar').length).toBeGreaterThan(0)
    expect(openTasks().map((t) => t.title)).toEqual(['Buy agar'])
  })

  it('leaves what the page saved alone, and keeps a draft whose save did not land', () => {
    typed('alpha b', 'end')
    call('notes.update', id, { title: 'Lab typed', content: doc('alpha bravo', 'end') }, { title: 'Lab', content: start })
    updateNote(id, { content: doc('assistant') })
    expect(saveHeldEdits()).toBe(true)
    expect(text(id)).toEqual(['assistant'])
    typed('alpha bravo charlie', 'end')
    call('notes.update', id, { title: 'Lab typed', content: doc('alpha bravo charlie', 'end') }, { title: 'Lab', content: start })
    saveHeldEdits()
    expect(text(id)).toEqual(['alpha bravo charlie', 'assistant'])
  })

  it('is merged with what an assistant wrote meanwhile', () => {
    typed('alpha bravo', 'end')
    // Written without the empty attributes the editor adds.
    updateNote(id, { content: JSON.stringify({ type: 'doc', content: ['alpha', 'end', 'from outside'].map((t) => ({ type: 'paragraph', content: [{ type: 'text', text: t }] })) }) })
    expect(saveHeldEdits()).toBe(true)
    expect(text(id)).toEqual(['alpha bravo', 'end', 'from outside'])
  })

  it('comes back from the trash when typed in after the move', () => {
    removeNote(id)
    typed('alpha bravo', 'end')
    expect(saveHeldEdits()).toBe(true)
    expect(getNote(id)!.deleted_at).toBeNull()
    expect(text(id)[0]).toBe('alpha bravo')
  })

  it('stays in the trash with its text when it was only typed in before the move', () => {
    typed('alpha bravo', 'end')
    removeNote(id)
    raw.prepare('UPDATE notes SET deleted_at = ? WHERE id = ?').run('2026-12-01', id)
    const { trash_seq } = getNote(id)!
    expect(saveHeldEdits()).toBe(true)
    // Its days there and its place among the deleted notes stay.
    expect(getNote(id)).toMatchObject({ deleted_at: '2026-12-01', trash_seq })
    expect(text(id)[0]).toBe('alpha bravo')
    expect(searchQuery('bravo')).toEqual([])
  })

  it('stays in the trash when it was restored and moved there again after it was typed in', () => {
    removeNote(id)
    typed('alpha bravo', 'end')
    restoreNote(id)
    removeNote(id)
    expect(saveHeldEdits()).toBe(true)
    expect(getNote(id)!.deleted_at).not.toBeNull()
    expect(text(id)[0]).toBe('alpha bravo')
  })

  it('stays deleted when this window deleted it, until it is live again', () => {
    typed('alpha b', 'end')
    call('notes.remove', id)
    typed('alpha bravo', 'end')
    expect(saveHeldEdits()).toBe(true)
    expect(getNote(id)!.deleted_at).not.toBeNull()
    expect(text(id)[0]).toBe('alpha')
    call('notes.restore', id)
    typed('alpha bravo', 'end')
    expect(saveHeldEdits()).toBe(true)
    expect(text(id)[0]).toBe('alpha bravo')
  })
})

/** Notes the way the editor writes them, and the way an assistant does: no empty attributes, keys in another order. */
describe('a note typed in while saves and an assistant are at work', () => {
  const asPage = (md: string): string => JSON.stringify(asEditorDoc(markdownToDoc(md)))
  const asAssistant = (md: string): string => JSON.stringify(markdownToDoc(md))
  const stored = (): string => tiptapDocToMarkdown(JSON.parse(getNote(id)!.content) as Record<string, unknown>).trim()
  const version = (content: string): object => ({ title: 'Lab', content })
  const hold = (content: string, base: string): unknown => call('app.holdEdit', { kind: 'note', id, title: 'Lab', content, base: version(base) })
  const save = (content: string, base: string): unknown => call('notes.update', id, version(content), version(base))
  const saveTodos = (content: string, base: string): unknown =>
    call('notes.saveWithTasks', id, 1, version(content), extractNoteTaskItems(JSON.parse(content) as Record<string, unknown>), version(base))
  const create = (content: string): void => {
    id = (call('notes.create', { notebook_id: 1, title: 'Lab', content }) as { id: number }).id
  }
  let id: number
  beforeEach(() => loadSchema())

  it.each([
    ['a line typed on', 'hello', 'hello wor', 'hello world'],
    ['a new line typed on', 'hello', 'hello\n\nnew li', 'hello\n\nnew line'],
    ['a line taken out and put back', 'one\n\ntwo\n\nthree', 'one\n\nthree', 'one\n\ntwo\n\nthree'],
    ['a new to-do typed on', 'x', 'x\n\n- [ ] buy', 'x\n\n- [ ] buy milk'],
    ['a second to-do after the first', 'x', 'x\n\n- [ ] buy milk', 'x\n\n- [ ] buy milk\n- [ ] eggs']
  ])('takes its own save for no change from outside: %s', (_name, start, sent, end) => {
    create(asPage(start))
    saveTodos(asPage(sent), asPage(start))
    // Typed before the reply, so it still names the version before the save.
    hold(asPage(end), asPage(start))
    expect(saveHeldEdits()).toBe(true)
    expect(stored()).toBe(end)
    expect(openTasks()).toHaveLength((end.match(/\[ \]/g) ?? []).length)
  })

  it('keeps the due date a to-do got after its first save', () => {
    create(asPage('x'))
    saveTodos(asPage('- [ ] buy'), asPage('x'))
    raw.exec(`UPDATE tasks SET due_date = '2030-01-01'`)
    hold(asPage('- [ ] buy milk'), asPage('x'))
    saveHeldEdits()
    expect(openTasks().map((t) => [t.title, t.due_date])).toEqual([['buy milk', '2030-01-01']])
  })

  it('merges an assistant that wrote after its own save', () => {
    create(asPage('hello\n\nend'))
    save(asPage('hello wor\n\nend'), asPage('hello\n\nend'))
    updateNote(id, { content: asAssistant('hello wor\n\nend\n\nfrom outside') })
    hold(asPage('hello world\n\nend'), asPage('hello\n\nend'))
    saveHeldEdits()
    expect(stored()).toBe('hello world\n\nend\n\nfrom outside')
  })

  it('starts from the version before its last save again when that is set back', () => {
    create(asPage('one'))
    save(asPage('one\n\ntwo'), asPage('one'))
    updateNote(id, { content: asPage('one') })
    call('notes.get', id)
    // The same words typed again are new words.
    hold(asPage('one\n\ntwo'), asPage('one'))
    saveHeldEdits()
    expect(stored()).toBe('one\n\ntwo')
  })

  it('keeps the card ids stamped while a line is typed on', () => {
    create(asPage('Cell :: a unit'))
    call('notes.syncCards', id, 1, 'Lab', [{ lineId: null, front: 'Cell', back: 'a unit' }])
    hold(asPage('Cell :: a unit of life'), asPage('Cell :: a unit'))
    saveHeldEdits()
    expect(stored()).toBe('Cell :: a unit of life')
    expect(getNote(id)!.content).toMatch(/"cardLine":\d+/)
  })

  it.each([
    ['bold off', 'a **bold** line', 'a bold line'],
    ['a link off', 'see [site](https://a.b) now', 'see site now'],
    ['a link beside bold', 'see [site](https://a.b) now', 'see [site](https://a.b) **right** now'],
    ['a list item with a link', '1. see [s](https://a.b)\n2. two', '1. see [s](https://a.b) and **more**\n2. two'],
    ['a list starting at 3', '3. one\n4. two', '3. one\n4. two changed'],
    ['a quote with bold', '> a **b** c', '> a b c'],
    ['a highlight', '==h== z', '==h== zz'],
    ['a heading', '# Head', '# Head two'],
    ['code', '```\nx\n```', '```\ny\n```'],
    ['a ticked to-do', '- [ ] one', '- [x] one'],
    ['a list taken out', '1. one\n2. two', ''],
    ['a bold line taken out', 'a **bold** line', '']
  ])('reads an assistant block it never touched as untouched: %s', (_name, from, to) => {
    const start = asAssistant(`${from}\n\nlast`)
    create(start)
    hold(JSON.stringify(asEditorDoc(markdownToDoc(`${from}\n\nlast\n\ntyped`))), start)
    updateNote(id, { content: asAssistant(to ? `${to}\n\nlast` : 'last') })
    saveHeldEdits()
    expect(stored()).toBe(to ? `${to}\n\nlast\n\ntyped` : 'last\n\ntyped')
  })

  it('takes no late save from a page that is closing', async () => {
    create(asPage('x'))
    hold(asPage('x\n\n- [ ] buy milk'), asPage('x'))
    expect(saveBeforeClose()).toBeNull()
    // An answer would have the page merge what was just written with itself, and send that.
    const late = [saveTodos(asPage('x\n\n- [ ] buy milk'), asPage('x')), save(asPage('late'), asPage('x'))]
    expect(await Promise.race([...late, Promise.resolve('no answer')])).toBe('no answer')
    expect(stored()).toBe('x\n\n- [ ] buy milk')
    expect(openTasks()).toHaveLength(1)
  })

  it('is held again after a save that landed on a note deleted here and restored elsewhere', () => {
    create(asPage('one'))
    call('notes.remove', id)
    raw.prepare('UPDATE notes SET deleted_at = NULL WHERE id = ?').run(id)
    save(asPage('one two'), asPage('one'))
    hold(asPage('one two three'), asPage('one two'))
    saveHeldEdits()
    expect(stored()).toBe('one two three')
  })
})

describe('a window closing on an edit that cannot be saved', () => {
  it('stays open once, says what it was, and has the note wait with it', () => {
    const { id } = addCard(deck, 'one', 'back')
    const note = (call('notes.create', { notebook_id: 1, title: 'Lab', content: '{}' }) as { id: number }).id
    call('app.holdEdit', { kind: 'note', id: note, title: 'Lab typed', content: '{}', base: { title: 'Lab', content: '{}' } })
    call('app.holdEdit', card(id, 'one typed'))
    busy = 'flashcards'
    expect(saveBeforeClose()).toBe('card')
    expect(getNote(note)!.title).toBe('Lab')
    busy = null
    expect(saveBeforeClose()).toBeNull()
    expect(getNote(note)!.title).toBe('Lab typed')
    expect(fronts()).toEqual(['one typed'])
  })

  it('goes at the second close in a row, and stays open again after more typing', () => {
    const { id } = addCard(deck, 'one', 'back')
    busy = 'flashcards'
    call('app.holdEdit', card(id, 'one t'))
    expect(saveBeforeClose()).toBe('card')
    call('app.holdEdit', card(id, 'one typed'))
    expect(saveBeforeClose()).toBe('card')
    expect(saveBeforeClose()).toBeNull()
    expect(fronts()).toEqual(['one'])
  })
})
