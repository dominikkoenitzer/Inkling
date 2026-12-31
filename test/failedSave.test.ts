import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type Database from 'better-sqlite3'
import { openSqlite } from './sqlite'
import { hostComponent } from './hookHost'

let db: Database.Database

type Json = { type?: string; text?: string; content?: Json[]; attrs?: Record<string, unknown> }
type Fake = { doc: Json; type(from: string, to: string): void }
const held = vi.hoisted(() => ({ editor: null as unknown }))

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
// The window's bridge, answered by the real repos; a test makes one save fail.
const inkling = {
  notes: {
    get: vi.fn(async (id: number) => repos.getNote(id)),
    update: vi.fn(async (id: number, patch: Record<string, unknown>, base?: never) => repos.updateNote(id, patch, base)),
    saveWithTasks: vi.fn(async (...args: Parameters<typeof repos.saveNoteWithTasks>) => repos.saveNoteWithTasks(...args)),
    dropIfEmpty: async () => false
  }
}
const freshWindow = (): void => {
  ;(globalThis as unknown as { window: unknown }).window = Object.assign(new EventTarget(), { inkling })
}
freshWindow()
;(globalThis as unknown as { document: unknown }).document = { activeElement: null, hidden: false, documentElement: { style: {} }, addEventListener() {}, removeEventListener() {} }
const { PageEditor } = await import('../src/renderer/src/components/notes/PageEditor')
const { useApp } = await import('../src/renderer/src/stores/app')

const editor = (): Fake => held.editor as Fake
const shown = (): string => JSON.stringify(editor().doc)
const stored = (id: number): string => repos.getNote(id)!.content

async function open(title: string, markdown: string): Promise<{ id: number; settle(): Promise<void> }> {
  const { id } = tools.createNote({ title, markdown })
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
  ;({ db } = openSqlite())
  migrate(db)
  tools.forgetEdits()
  inkling.notes.update.mockClear()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('an edit whose save was refused', () => {
  it('stays on the page when an assistant writes to the note, and goes in with its line on the next save', async () => {
    const note = await open('Lab notes', 'Buffer at pH 7')
    inkling.notes.update.mockRejectedValueOnce(new Error('SQLITE_BUSY: database is locked'))
    editor().type('Buffer at pH 7', 'Buffer at pH 7.4')
    await note.settle()
    expect(useApp.getState().toast?.message).toBe('Could not save the note.')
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
