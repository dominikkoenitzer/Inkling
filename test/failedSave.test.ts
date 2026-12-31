import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type Database from 'better-sqlite3'
import { openSqlite } from './sqlite'
import { hostComponent } from './hookHost'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { tiptapDocToMarkdown } from '../src/shared/markdown'

let db: Database.Database

type Json = { type?: string; text?: string; content?: Json[]; attrs?: Record<string, unknown> }
type Fake = { doc: Json; type(from: string, to: string): void }
const held = vi.hoisted(() => ({ editor: null as unknown }))

const main = vi.hoisted(() => ({ dir: '', handlers: new Map<string, (event: unknown, ...args: unknown[]) => unknown>() }))
vi.mock('electron', () => ({
  app: { getPath: () => main.dir },
  ipcMain: { handle: (channel: string, fn: (event: unknown, ...args: unknown[]) => unknown) => void main.handlers.set(channel, fn) }
}))
vi.mock('better-sqlite3', () => ({ default: class {} }))
vi.mock('../src/main/db', async (orig) => ({ ...(await orig<object>()), getDb: () => db }))
// The editor stands in as its JSON doc alone: this file is about when the page saves, not how ProseMirror edits.
vi.mock('@tiptap/react', async () => {
  const React = await import('react')
  const node = (json: Json): unknown => ({ json, toJSON: () => json })
  const make = (options: { onUpdate?: () => void }): unknown => {
    const editor = {
      doc: { type: 'doc', content: [{ type: 'paragraph' }] } as Json,
      isDestroyed: false,
      schema: { nodeFromJSON: (json: Json) => node(json) },
      get state() {
        return { doc: node(editor.doc) }
      },
      view: { dispatch: (tr: { json: Json }) => void (editor.doc = tr.json) },
      get isEmpty() {
        return JSON.stringify(editor.doc).indexOf('"text"') === -1
      },
      getJSON: () => editor.doc,
      setEditable: (): void => {},
      commands: { focus: () => true },
      chain() {
        let next: Json | null = null
        const chain = {
          setMeta: () => chain,
          setContent: (content: Json) => ((next = content), chain),
          run: () => ((editor.doc = next!), true)
        }
        return chain
      },
      // Typing: one text changed in place, the way a keystroke changes the doc, then TipTap's update.
      type(from: string, to: string) {
        editor.doc = JSON.parse(JSON.stringify(editor.doc).replace(JSON.stringify(from), JSON.stringify(to)))
        options.onUpdate?.()
      }
    }
    held.editor = editor
    return editor
  }
  return {
    useEditor: (options: { onUpdate?: () => void }) => {
      const ref = React.useRef<unknown>(null)
      if (!ref.current) ref.current = make(options)
      return ref.current
    },
    EditorContent: () => null
  }
})
vi.mock('@tiptap/core', () => ({ Extension: { create: (config: object) => config } }))
vi.mock('@tiptap/starter-kit', () => ({ default: { configure: () => ({}) } }))
vi.mock('@tiptap/extension-highlight', () => ({ default: {} }))
vi.mock('@tiptap/extensions', () => ({ Placeholder: { configure: () => ({}) } }))
vi.mock('@tiptap/extension-list', () => ({ TaskList: {}, TaskItem: { extend: () => ({ configure: () => ({}) }) } }))
vi.mock('@tiptap/pm/state', () => ({ NodeSelection: class {} }))
vi.mock('../src/renderer/src/lib/mergeDoc', async (orig) => ({
  ...(await orig<object>()),
  replaceChanged: (_state: unknown, next: { json: Json }) => {
    const tr = { json: next.json, setMeta: () => tr }
    return tr
  }
}))

const { migrate } = await import('../src/main/db')
const repos = await import('../src/main/repos')
const tools = await import('../src/main/mcp/tools')
const unsaved = await import('../src/main/unsaved')
const { registerIpc } = await import('../src/main/ipc')
registerIpc()
const call = (channel: string, ...args: unknown[]): never => main.handlers.get(channel)!({}, ...args) as never
// The window's bridge, answered by the real handlers; a test makes one save fail, or the database refuse them all.
const inkling = {
  notes: {
    get: vi.fn(async (id: number) => repos.getNote(id)),
    update: vi.fn(async (...args: unknown[]) => call('notes.update', ...args)),
    saveWithTasks: vi.fn(async (...args: unknown[]) => call('notes.saveWithTasks', ...args)),
    saveLast: async (...args: unknown[]) => call('notes.saveLast', ...args),
    remove: async (id: number) => call('notes.remove', id),
    restore: async (id: number) => repos.restoreNote(id),
    dropIfEmpty: async (id: number) => call('notes.dropIfEmpty', id)
  }
}
const freshWindow = (): void => {
  ;(globalThis as unknown as { window: unknown }).window = Object.assign(new EventTarget(), { inkling })
}
freshWindow()
;(globalThis as unknown as { document: unknown }).document = { activeElement: null, hidden: false, documentElement: { style: {} }, addEventListener() {}, removeEventListener() {} }
const { PageEditor } = await import('../src/renderer/src/components/notes/PageEditor')
const { deleteNote, setUnsavedEdit, settleNote, useApp } = await import('../src/renderer/src/stores/app')

/** From here on the database itself refuses every change to a note, as a full disk does. */
const refuse = (): void => void db.exec(`CREATE TEMP TRIGGER full BEFORE UPDATE OF content ON notes BEGIN SELECT RAISE(ABORT, 'database or disk is full'); END`)
const allow = (): void => void db.exec('DROP TRIGGER full')
const files = (): string[] => (existsSync(join(main.dir, 'unsaved')) ? readdirSync(join(main.dir, 'unsaved')).sort() : [])
const all = (): string[] => repos.listNotes().map((n) => `${n.title}: ${tiptapDocToMarkdown(JSON.parse(n.content)).trim()}`)

const editor = (): Fake => held.editor as Fake
const shown = (): string => JSON.stringify(editor().doc)
const stored = (id: number): string => repos.getNote(id)!.content

async function open(title: string, markdown: string): Promise<{ id: number; settle(): Promise<void> }> {
  return show(tools.createNote({ title, markdown }).id)
}

/** Opens a note's page, as choosing it in the list does. */
async function show(id: number): Promise<{ id: number; settle(): Promise<void> }> {
  const view = hostComponent(PageEditor as (p: { noteId: number }) => unknown, { noteId: id })
  const settle = async (): Promise<void> => {
    view.render()
    // The debounced save and the bridge's answers.
    await vi.advanceTimersByTimeAsync(600)
    view.render()
  }
  await settle()
  return { id, settle }
}

beforeEach(() => {
  vi.useFakeTimers()
  freshWindow()
  main.dir = mkdtempSync(join(tmpdir(), 'inkling-unsaved-'))
  ;({ db } = openSqlite())
  migrate(db)
  tools.forgetEdits()
  inkling.notes.update.mockClear()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  for (const edit of unsaved.settleRefused(main.dir)) unsaved.release(edit.id)
  for (const { id } of db.prepare('SELECT id FROM notes').all() as Array<{ id: number }>) setUnsavedEdit(id, null)
  rmSync(main.dir, { recursive: true, force: true })
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('an edit whose save was refused', () => {
  it('stays on the page when an assistant writes to the note, and goes in with its line on the next save', async () => {
    const note = await open('Lab notes', 'Buffer at pH 7')
    inkling.notes.update.mockRejectedValueOnce(new Error('SQLITE_BUSY: database is locked'))
    editor().type('Buffer at pH 7', 'Buffer at pH 7.4')
    await note.settle()
    expect(useApp.getState().toast?.message).toBe('Could not save the note. Its text is kept.')
    expect(stored(note.id)).not.toContain('pH 7.4')

    tools.appendToNote({ id: note.id, markdown: 'Stir for an hour' })
    window.dispatchEvent(new Event('inkling:outside-write'))
    await note.settle()
    expect(shown()).toContain('Buffer at pH 7.4')

    // Leaving the window saves what is on the page, the assistant's line merged in.
    window.dispatchEvent(new Event('blur'))
    await note.settle()
    expect(stored(note.id)).toContain('Buffer at pH 7.4')
    expect(stored(note.id)).toContain('Stir for an hour')
  })

  it('is saved when the window closes', async () => {
    const note = await open('Lab notes', 'Buffer at pH 7')
    inkling.notes.update.mockRejectedValueOnce(new Error('SQLITE_FULL: database or disk is full'))
    editor().type('Buffer at pH 7', 'Buffer at pH 7.4')
    await note.settle()
    expect(stored(note.id)).not.toContain('pH 7.4')

    window.dispatchEvent(new Event('beforeunload'))
    await note.settle()
    expect(stored(note.id)).toContain('Buffer at pH 7.4')
  })

  it('is not saved again once a later save went in', async () => {
    const note = await open('Lab notes', 'Buffer at pH 7')
    inkling.notes.update.mockRejectedValueOnce(new Error('SQLITE_BUSY: database is locked'))
    editor().type('Buffer at pH 7', 'Buffer at pH 7.4')
    await note.settle()
    editor().type('Buffer at pH 7.4', 'Buffer at pH 7.5')
    await note.settle()
    expect(stored(note.id)).toContain('Buffer at pH 7.5')
    const calls = inkling.notes.update.mock.calls.length

    window.dispatchEvent(new Event('blur'))
    await note.settle()
    expect(inkling.notes.update.mock.calls.length).toBe(calls)
  })
})

describe('while the database keeps refusing', () => {
  const typed = async (): Promise<{ id: number; settle(): Promise<void> }> => {
    const note = await open('Lab notes', 'Buffer at pH 7\n\n- [ ] Order gloves')
    refuse()
    editor().type('Buffer at pH 7', 'Buffer at pH 7.4 -- not 7')
    await note.settle()
    return note
  }

  it('keeps the text in a file anyone can read, and puts it into the note at the next start', async () => {
    const note = await typed()
    window.dispatchEvent(new Event('beforeunload'))
    await note.settle()
    expect(unsaved.settleRefused(main.dir)).toMatchObject([{ id: note.id, title: 'Lab notes', kept: true }])
    unsaved.release(note.id)
    expect(files()).toEqual([`note-${note.id}.md`])
    expect(readFileSync(join(main.dir, 'unsaved', files()[0]), 'utf8')).toMatch(/^# Lab notes\n\nBuffer at pH 7\.4 -- not 7\n/)

    // Still refused at one start: the file waits for the next.
    unsaved.restoreKept(main.dir)
    expect(files()).toHaveLength(1)
    allow()
    unsaved.restoreKept(main.dir)
    expect(all()).toEqual(['Lab notes: Buffer at pH 7.4 -- not 7\n\n- [ ] Order gloves'])
    expect(files()).toEqual([])
    expect(repos.openTasks().map((t) => t.title)).toEqual(['Order gloves'])
  })

  it('goes in without a word when the last try at closing works', async () => {
    const note = await typed()
    allow()
    expect(unsaved.settleRefused(main.dir)).toEqual([])
    expect(stored(note.id)).toContain('pH 7.4')
    expect(files()).toEqual([])
  })

  it('says so when the disk takes no file either', async () => {
    writeFileSync(join(main.dir, 'unsaved'), 'in the way')
    const note = await typed()
    expect(unsaved.settleRefused(main.dir)).toMatchObject([{ id: note.id, kept: false }])
    const copy = join(main.dir, 'elsewhere.md')
    expect(unsaved.saveCopy(copy, unsaved.settleRefused(main.dir)[0])).toBe(true)
    expect(readFileSync(copy, 'utf8')).toContain('pH 7.4')
  })

  it('shows the text again when the note is opened again, and saves it once that works', async () => {
    const other = tools.createNote({ title: 'Shopping', markdown: 'Milk' }).id
    const note = await typed()
    await settleNote(note.id)
    await show(other)
    expect(shown()).toContain('Milk')

    const again = await show(note.id)
    expect(shown()).toContain('pH 7.4')
    allow()
    editor().type('Buffer at pH 7.4 -- not 7', 'Buffer at pH 7.4 -- not 7, twice')
    await again.settle()
    expect(all().sort()).toEqual(['Lab notes: Buffer at pH 7.4 -- not 7, twice\n\n- [ ] Order gloves', 'Shopping: Milk'])
    expect(files()).toEqual([])
    expect(unsaved.settleRefused(main.dir)).toEqual([])
  })

  it('merges with what an assistant wrote while the page was left', async () => {
    const note = await typed()
    await settleNote(note.id)
    allow()
    tools.appendToNote({ id: note.id, markdown: 'Stir for an hour' })
    const again = await show(note.id)
    await again.settle()
    expect(stored(note.id)).toContain('pH 7.4')
    expect(stored(note.id)).toContain('Stir for an hour')
    expect(files()).toEqual([])
  })

  it('never replaces a note changed meanwhile: the text comes back as a note of its own', async () => {
    const note = await typed()
    unsaved.release(note.id)
    allow()
    tools.appendToNote({ id: note.id, markdown: 'Stir for an hour' })
    unsaved.restoreKept(main.dir)
    expect(all().sort()).toEqual([
      'Lab notes (recovered): Buffer at pH 7.4 -- not 7\n\n- [ ] Order gloves',
      'Lab notes: Buffer at pH 7\n\n- [ ] Order gloves\n\nStir for an hour'
    ])
    // Two notes, two to-dos: neither line points at the other's.
    expect(new Set(repos.openTasks().map((t) => t.id)).size).toBe(2)
    expect(files()).toEqual([])
    unsaved.restoreKept(main.dir)
    expect(all()).toHaveLength(2)
  })

  it('does not take a new note for an empty one', async () => {
    const id = repos.createNote({ notebook_id: repos.homeNotebookId() }).id
    useApp.setState({ view: 'notes', selectedNoteId: id })
    const note = await show(id)
    refuse()
    editor().doc = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'x' }] }] }
    editor().type('x', 'First words')
    await note.settle()
    useApp.setState({ selectedNoteId: null })
    await note.settle()
    allow()
    expect(repos.getNote(id)).not.toBeNull()
    await (await show(id)).settle()
    expect(stored(id)).toContain('First words')
  })

  // The window asks before it has heard of the refusal, as when another program locks the database for seconds.
  it('keeps the new note also when the window asks for it to be cleared too early', async () => {
    const id = repos.createNote({ notebook_id: repos.homeNotebookId() }).id
    const note = await show(id)
    refuse()
    editor().doc = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'x' }] }] }
    editor().type('x', 'First words')
    await note.settle()
    allow()
    expect(call('notes.dropIfEmpty', id)).toBe(false)
    expect(repos.getNote(id)).not.toBeNull()
  })

  it.each([['line', '\u2028'], ['paragraph', '\u2029']])('comes back with a %s separator in it, as pasted text often has', async (_name, separator) => {
    const note = await open('Lab notes', 'Buffer at pH 7')
    refuse()
    editor().type('Buffer at pH 7', `Buffer${separator}at pH 7.4`)
    await note.settle()
    unsaved.release(note.id)
    allow()
    unsaved.restoreKept(main.dir)
    expect(stored(note.id)).toContain(`Buffer${separator}at pH 7.4`)
    expect(files()).toEqual([])
  })

  it('goes to the trash with the note, so Undo brings it back', async () => {
    const note = await typed()
    allow()
    inkling.notes.update.mockRejectedValueOnce(new Error('SQLITE_BUSY: database is locked'))
    await deleteNote(note.id, 'Lab notes')
    await note.settle()
    expect(repos.getNote(note.id)!.deleted_at).not.toBeNull()
    expect(all()).toEqual([])
    useApp.getState().toast!.onAction!()
    await note.settle()
    expect(stored(note.id)).toContain('pH 7.4')
    expect(files()).toEqual([])
  })

  it('becomes a new note when the note was deleted elsewhere', async () => {
    const note = await typed()
    allow()
    repos.removeNote(note.id)
    window.dispatchEvent(new Event('blur'))
    await note.settle()
    expect(all()).toEqual(['Lab notes (recovered): Buffer at pH 7.4 -- not 7\n\n- [ ] Order gloves'])
    expect(useApp.getState().toast?.message).toBe('This note was deleted elsewhere. Your text is in a new note.')
    expect(files()).toEqual([])
  })

  it('leaves files alone that are not its own, and never writes over one', async () => {
    const note = await typed()
    unsaved.release(note.id)
    editor().type('Buffer at pH 7.4 -- not 7', 'Buffer at pH 7.4 -- not 8')
    await note.settle()
    unsaved.release(note.id)
    expect(files()).toEqual([`note-${note.id}-2.md`, `note-${note.id}.md`])
    writeFileSync(join(main.dir, 'unsaved', 'mine.md'), 'mine')
    writeFileSync(join(main.dir, 'unsaved', 'note-9.md'), '# cut off')
    allow()
    unsaved.restoreKept(main.dir)
    expect(files()).toEqual(['mine.md', 'note-9.md'])
    expect(all().join()).toContain('not 7')
    expect(all().join()).toContain('not 8')
  })
})

describe('deleting a note whose text is refused again', () => {
  it('leaves the note there, with its text on the page', async () => {
    const { id, settle } = await open('Lab notes', 'Buffer at pH 7')
    refuse()
    editor().type('Buffer at pH 7', 'Buffer at pH 7.4')
    await settle()
    useApp.setState({ view: 'notes', selectedNoteId: id })
    await deleteNote(id, 'Lab notes')
    expect(repos.getNote(id)!.deleted_at).toBeNull()
    expect(useApp.getState().toast?.message).toBe('Could not delete the note.')
    expect(useApp.getState().selectedNoteId).toBe(id)
    await show(id)
    expect(shown()).toContain('pH 7.4')
    expect(files()).toHaveLength(1)
    useApp.setState({ selectedNoteId: null })
  })
})

describe('closing while a save is still under way', () => {
  /** Types twice and closes: the first save is with the main process, its answer never reaches the page. */
  async function closeMidSave(markdown: string, first: [string, string], second: [string, string]): Promise<number> {
    const { id, settle } = await open('Lab notes', markdown)
    const unanswered = (channel: string) => async (...args: unknown[]): Promise<never> => {
      try {
        call(channel, ...args)
      } catch {
        // the page does not hear of this either
      }
      return new Promise<never>(() => undefined)
    }
    inkling.notes.update.mockImplementationOnce(unanswered('notes.update'))
    inkling.notes.saveWithTasks.mockImplementationOnce(unanswered('notes.saveWithTasks'))
    editor().type(...first)
    window.dispatchEvent(new Event('blur'))
    await settle()
    editor().type(...second)
    window.dispatchEvent(new Event('beforeunload'))
    return id
  }
  afterEach(() => {
    inkling.notes.update.mockReset().mockImplementation(async (...args: unknown[]) => call('notes.update', ...args))
    inkling.notes.saveWithTasks.mockReset().mockImplementation(async (...args: unknown[]) => call('notes.saveWithTasks', ...args))
  })

  it('saves the last letters without waiting for it', async () => {
    const id = await closeMidSave('Buffer', ['Buffer', 'Buffer at pH'], ['Buffer at pH', 'Buffer at pH 7.4'])
    expect(stored(id)).toContain('Buffer at pH 7.4')
    expect(all()).toHaveLength(1)
  })

  it('and when the first one gave a to-do its row', async () => {
    const id = await closeMidSave('Buffer\n\n- [ ] Order', ['Order', 'Order gloves'], ['Order gloves', 'Order gloves, size M'])
    expect(stored(id)).toContain('Order gloves, size M')
    expect(all()).toHaveLength(1)
    expect(repos.openTasks().map((t) => t.title)).toEqual(['Order gloves, size M'])
  })

  it('keeps them when both are refused', async () => {
    const { id, settle } = await open('Lab notes', 'Buffer')
    refuse()
    editor().type('Buffer', 'Buffer at pH')
    await settle()
    inkling.notes.update.mockImplementationOnce(() => new Promise<never>(() => undefined))
    window.dispatchEvent(new Event('blur'))
    await settle()
    editor().type('Buffer at pH', 'Buffer at pH 7.4')
    window.dispatchEvent(new Event('beforeunload'))
    expect(readFileSync(join(main.dir, 'unsaved', `note-${id}.md`), 'utf8')).toContain('Buffer at pH 7.4')
    allow()
    expect(unsaved.settleRefused(main.dir)).toEqual([])
    expect(stored(id)).toContain('Buffer at pH 7.4')
  })
})
