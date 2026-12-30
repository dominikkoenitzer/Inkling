import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type Database from 'better-sqlite3'
import { TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state'
import { undo } from '@tiptap/pm/history'
import { openSqlite } from './sqlite'
import { hostComponent, type Element } from './hookHost'

let db: Database.Database

type Shell = { state: EditorState; view: { dispatch(tr: Transaction): void } }
const held = vi.hoisted(() => ({ editor: null as unknown }))

vi.mock('better-sqlite3', () => ({ default: class {} }))
vi.mock('../src/main/db', async (orig) => ({ ...(await orig<object>()), getDb: () => db }))
// TipTap's editor shell over a real ProseMirror state with the undo history StarterKit brings; setContent replaces the whole doc as TipTap's command does.
vi.mock('@tiptap/react', async () => {
  const React = await import('react')
  const { getSchema } = await import('@tiptap/core')
  const { EditorState } = await import('@tiptap/pm/state')
  const { history } = await import('@tiptap/pm/history')
  type Options = { extensions: Parameters<typeof getSchema>[0]; onUpdate?: () => void }
  const make = (options: Options): unknown => {
    const schema = getSchema(options.extensions)
    const editor = {
      schema,
      state: EditorState.create({ schema, plugins: [history()] }),
      isDestroyed: false,
      view: {
        dispatch: (tr: Transaction): void => {
          editor.state = editor.state.apply(tr)
          if (tr.docChanged && !tr.getMeta('preventUpdate')) options.onUpdate?.()
        }
      },
      get isEmpty(): boolean {
        return editor.state.doc.textContent === '' && editor.state.doc.childCount <= 1
      },
      getJSON: () => editor.state.doc.toJSON(),
      setEditable: (): void => {},
      commands: { focus: () => true },
      chain() {
        const tr = editor.state.tr
        const chain = {
          setMeta: (key: string, value: unknown) => (tr.setMeta(key, value), chain),
          setContent: (content: object, opts: { emitUpdate?: boolean } = {}) => (
            tr.replaceWith(0, tr.doc.content.size, schema.nodeFromJSON(content).content).setMeta('preventUpdate', opts.emitUpdate === false),
            chain
          ),
          run: () => (editor.view.dispatch(tr), true)
        }
        return chain
      }
    }
    held.editor = editor
    return editor
  }
  return {
    useEditor: (options: Options) => {
      const ref = React.useRef<unknown>(null)
      if (!ref.current) ref.current = make(options)
      return ref.current
    },
    EditorContent: () => null
  }
})

const { migrate } = await import('../src/main/db')
const repos = await import('../src/main/repos')
const tools = await import('../src/main/mcp/tools')
// The window's bridge, answered by the real repos.
const inkling = {
  notes: {
    get: async (id: number) => repos.getNote(id),
    update: async (id: number, patch: Record<string, unknown>, base?: never) => repos.updateNote(id, patch, base),
    saveWithTasks: async (...args: Parameters<typeof repos.saveNoteWithTasks>) => repos.saveNoteWithTasks(...args),
    dropIfEmpty: async () => false
  }
}
// A window of its own for each test, so a page left from an earlier test hears nothing.
const freshWindow = (): void => {
  ;(globalThis as unknown as { window: unknown }).window = Object.assign(new EventTarget(), { inkling })
}
freshWindow()
;(globalThis as unknown as { document: unknown }).document = { activeElement: null, hidden: false, documentElement: { style: {} }, addEventListener() {}, removeEventListener() {} }
const { PageEditor } = await import('../src/renderer/src/components/notes/PageEditor')
const { useApp } = await import('../src/renderer/src/stores/app')

const editor = (): Shell => held.editor as Shell
const text = (): string[] => {
  const out: string[] = []
  editor().state.doc.descendants((n) => (n.isTextblock ? (out.push(n.textContent), false) : true))
  return out
}
/** The position just after `needle` in the editor's doc. */
const after = (needle: string): number => {
  let at = -1
  editor().state.doc.descendants((n, pos) => {
    if (at < 0 && n.isText && n.text!.includes(needle)) at = pos + n.text!.indexOf(needle) + needle.length
    return at < 0
  })
  return at
}
const place = (from: number, to = from): void => editor().view.dispatch(editor().state.tr.setSelection(TextSelection.create(editor().state.doc, from, to)))
const type = (s: string): void => editor().view.dispatch(editor().state.tr.insertText(s))
const stored = (id: number): string => repos.getNote(id)!.content

async function open(title: string, markdown: string): Promise<{ id: number; settle(): Promise<void>; title(): unknown }> {
  const { id } = tools.createNote({ title, markdown })
  const view = hostComponent(PageEditor as (p: { noteId: number }) => unknown, { noteId: id })
  const settle = async (): Promise<void> => {
    view.render()
    // The debounced save and the bridge's answers.
    await vi.advanceTimersByTimeAsync(600)
    view.render()
  }
  await settle()
  return { id, settle, title: () => view.find((e: Element) => e.type === 'textarea')[0]?.props.value }
}

beforeEach(() => {
  vi.useFakeTimers()
  freshWindow()
  ;({ db } = openSqlite())
  migrate(db)
  tools.forgetEdits()
})

afterEach(() => {
  vi.useRealTimers()
})

describe.each(['inkling:outside-write', 'focus'])('an open note written from outside, heard by %s', (signal) => {
  const hear = (): boolean => window.dispatchEvent(new Event(signal))

  it('keeps the cursor where the person was typing when a line is appended', async () => {
    const note = await open('Cell biology', 'Mitosis has four phases\n\nProphase comes first\n\nTelophase ends it')
    place(after('Prophase'))
    type(' lasts longest and')
    await note.settle()
    expect(stored(note.id)).toContain('lasts longest and')

    tools.appendToNote({ id: note.id, markdown: 'Cytokinesis follows' })
    hear()
    await note.settle()
    expect(text()).toEqual(['Mitosis has four phases', 'Prophase lasts longest and comes first', 'Telophase ends it', 'Cytokinesis follows'])
    expect(editor().state.selection.empty).toBe(true)
    expect(editor().state.selection.from).toBe(after('lasts longest and'))

    type(' it')
    await note.settle()
    expect(text()).toEqual(['Mitosis has four phases', 'Prophase lasts longest and it comes first', 'Telophase ends it', 'Cytokinesis follows'])
    expect(stored(note.id)).toContain('lasts longest and it comes')
    expect(stored(note.id)).toContain('Cytokinesis follows')
  })

  it('keeps a selection outside the change', async () => {
    const note = await open('Cell biology', 'Prophase comes first\n\nTelophase ends it')
    place(after('Prophase') - 'Prophase'.length, after('Prophase'))
    const { from, to } = editor().state.selection
    tools.appendToNote({ id: note.id, markdown: 'Cytokinesis follows' })
    hear()
    await note.settle()
    expect(text()).toEqual(['Prophase comes first', 'Telophase ends it', 'Cytokinesis follows'])
    expect([editor().state.selection.from, editor().state.selection.to]).toEqual([from, to])
  })

  it('takes back with undo what was typed, and leaves the appended line', async () => {
    const note = await open('Cell biology', 'Prophase comes first\n\nTelophase ends it')
    place(after('Prophase'))
    type(' lasts longest and')
    await note.settle()
    tools.appendToNote({ id: note.id, markdown: 'Cytokinesis follows' })
    hear()
    await note.settle()

    expect(undo(editor().state, editor().view.dispatch)).toBe(true)
    expect(text()).toEqual(['Prophase comes first', 'Telophase ends it', 'Cytokinesis follows'])
    expect(editor().state.selection.from).toBe(after('Prophase'))
    await note.settle()
    expect(stored(note.id)).not.toContain('lasts longest')
    expect(stored(note.id)).toContain('Cytokinesis follows')
  })

  it('keeps the cursor and the undo when a to-do on another line is ticked', async () => {
    const note = await open('Cell biology', 'Prophase comes first\n\n- [ ] Draw the spindle')
    const task = repos.openTasks().find((t) => t.note_id === note.id)!
    place(after('Prophase'))
    type(' lasts longest and')
    await note.settle()

    tools.setTodoDone({ id: task.id }, true)
    hear()
    await note.settle()
    let checked: unknown = null
    editor().state.doc.descendants((n) => (n.type.name === 'taskItem' ? ((checked = n.attrs.checked), false) : true))
    expect(checked).toBe(true)
    expect(editor().state.selection.from).toBe(after('lasts longest and'))
    expect(undo(editor().state, editor().view.dispatch)).toBe(true)
    expect(text()).toEqual(['Prophase comes first', 'Draw the spindle'])
  })

  it('keeps the cursor and the undo in the to-do line it ticks', async () => {
    const note = await open('Cell biology', 'Prophase comes first\n\n- [ ] Draw the spindle')
    const task = repos.openTasks().find((t) => t.note_id === note.id)!
    place(after('Draw the'))
    type(' mitotic')
    await note.settle()

    tools.setTodoDone({ id: task.id }, true)
    hear()
    await note.settle()
    let checked: unknown = null
    editor().state.doc.descendants((n) => (n.type.name === 'taskItem' ? ((checked = n.attrs.checked), false) : true))
    expect(checked).toBe(true)
    expect(editor().state.selection.from).toBe(after('Draw the mitotic'))
    expect(undo(editor().state, editor().view.dispatch)).toBe(true)
    expect(text()).toEqual(['Prophase comes first', 'Draw the spindle'])
    editor().state.doc.descendants((n) => (n.type.name === 'taskItem' ? ((checked = n.attrs.checked), false) : true))
    expect(checked).toBe(true)
    type(' green')
    expect(text()).toEqual(['Prophase comes first', 'Draw the green spindle'])
  })

  it('closes the page once a save finds the note trashed meanwhile', async () => {
    const note = await open('Cell biology', 'Prophase comes first')
    useApp.setState({ view: 'notes', selectedNoteId: note.id })
    place(after('Prophase'))
    type(' lasts longest and')
    // Trashed while the save is still pending, when the page does not look.
    tools.deleteNote({ id: note.id })
    hear()
    await note.settle()
    expect(useApp.getState().selectedNoteId).toBe(null)
  })

  it('leaves the cursor and the doc alone when only the title changed', async () => {
    const note = await open('Cell biology', 'Prophase comes first\n\nTelophase ends it')
    place(after('Prophase'))
    type(' lasts longest and')
    await note.settle()

    tools.renameNote({ id: note.id, title: 'Cell division' })
    hear()
    await note.settle()
    expect(note.title()).toBe('Cell division')
    expect(editor().state.selection.from).toBe(after('lasts longest and'))
    expect(undo(editor().state, editor().view.dispatch)).toBe(true)
    expect(text()).toEqual(['Prophase comes first', 'Telophase ends it'])
  })
})
