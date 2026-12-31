/**
 * What the window could not save. The main process keeps every edit the database refused, in
 * memory and as a plain file in `unsaved/` next to the database, so closing the window, leaving
 * the note or a crash never takes the text along. The next start puts it back.
 */

import fs from 'fs'
import { join } from 'path'
import { getDb } from './db'
import * as repos from './repos'
import { startOfDay } from '@shared/day'
import { tiptapDocToMarkdown } from '@shared/markdown'
import { extractNoteTaskItems } from '@shared/noteTasks'
import type { NoteBase } from '@shared/types'

type Json = Record<string, unknown>

/** A refused save: the note, what it should hold, and the title and content the edit started from. */
export interface Edit {
  id: number
  title: string | null
  content: string
  base?: NoteBase
}

const refused = new Map<number, Edit>()
// The file each note's refused edit is in, chosen once, so one left by an earlier run is never written over.
const files = new Map<number, string>()

const FILE = /^note-\d+(?:-\d+)?\.md$/
// Not a dot: that one stops at a line separator (U+2028), which pasted text often holds.
const DATA = /\n<!-- inkling (\{[^\n]*\}) -->\n$/

/** The note as Markdown to read, and at the end the exact edit for the next start. */
export function asFile(edit: Edit): string {
  let text: string
  try {
    text = tiptapDocToMarkdown(JSON.parse(edit.content))
  } catch {
    text = ''
  }
  // Two dashes would end the comment early; escaped, the JSON reads the same.
  const data = JSON.stringify(edit).replace(/--/g, '-\\u002d')
  return `# ${edit.title?.trim() || 'Untitled'}\n\n${text}\n\n<!-- inkling ${data} -->\n`
}

/** The edit in a kept file, or null for a file that is not one. */
export function fromFile(text: string): Edit | null {
  const data = DATA.exec(text.replace(/\r\n/g, '\n'))
  if (!data) return null
  try {
    const edit = JSON.parse(data[1]) as Edit
    return typeof edit.id === 'number' && typeof edit.content === 'string' ? edit : null
  } catch {
    return null
  }
}

function freePath(dir: string, id: number): string {
  for (let n = 1; ; n++) {
    const path = join(dir, 'unsaved', n === 1 ? `note-${id}.md` : `note-${id}-${n}.md`)
    if (!fs.existsSync(path)) return path
  }
}

/** Writes the edit to its file; false when the disk refuses that too. */
function writeKept(dir: string, edit: Edit): boolean {
  let temp: string | undefined
  try {
    fs.mkdirSync(join(dir, 'unsaved'), { recursive: true })
    const path = files.get(edit.id) ?? freePath(dir, edit.id)
    temp = `${path}.tmp`
    const fd = fs.openSync(temp, 'w')
    try {
      fs.writeFileSync(fd, asFile(edit), 'utf8')
      fs.fsyncSync(fd)
    } finally {
      fs.closeSync(fd)
    }
    // The day only, as for every other date Inkling leaves on disk.
    fs.utimesSync(temp, startOfDay(), startOfDay())
    fs.renameSync(temp, path)
    files.set(edit.id, path)
    return true
  } catch (err) {
    console.error('keeping an unsaved note failed', err)
    try {
      if (temp) fs.rmSync(temp, { force: true })
    } catch {
      // the message above says it
    }
    return false
  }
}

function forget(id: number): void {
  refused.delete(id)
  const path = files.get(id)
  if (!path) return
  try {
    fs.rmSync(path, { force: true })
    files.delete(id)
  } catch (err) {
    console.error('removing the file of a saved note failed', err)
  }
}

/** The doc without the ids of rows that belong to another note. */
function withoutIds(node: Json): Json {
  const copy: Json = { ...node }
  if (node.attrs) {
    const attrs = { ...(node.attrs as Json) }
    if ('taskId' in attrs) attrs.taskId = null
    if ('cardLine' in attrs) attrs.cardLine = null
    copy.attrs = attrs
  }
  if (Array.isArray(node.content)) copy.content = (node.content as Json[]).map(withoutIds)
  return copy
}

type Text = Pick<Edit, 'title' | 'content'>

/** The same title and text, whatever ids the rows of its to-dos and cards have. */
function sameText(a: Text, b: Text): boolean {
  if (a.title !== b.title) return false
  if (a.content === b.content) return true
  const plain = (content: string): string => JSON.stringify(withoutIds(JSON.parse(content) as Json))
  return plain(a.content) === plain(b.content)
}

/**
 * Saves an edit: into its note while that still holds what the edit started from, or `sent`, the
 * page's save just before it. Otherwise as a note of its own, so it never replaces a change made
 * meanwhile. Throws when it is refused.
 */
function putBack(edit: Edit, sent?: Text): void {
  const doc = JSON.parse(edit.content) as Json
  getDb()
    .transaction(() => {
      const note = repos.getNote(edit.id)
      const live = note && !note.deleted_at ? note : null
      if (live && sameText(live, edit)) return
      if (live && [edit.base, sent].some((from) => from && sameText(live, from))) {
        repos.saveNoteWithTasks(live.id, live.notebook_id, { title: edit.title, content: edit.content }, extractNoteTaskItems(doc))
        return
      }
      const own = withoutIds(doc)
      const title = `${edit.title?.trim() || 'Untitled'} (recovered)`
      const made = repos.createNote({ notebook_id: repos.homeNotebookId(), title, content: JSON.stringify(own) })
      repos.saveNoteWithTasks(made.id, made.notebook_id, { title, content: made.content }, extractNoteTaskItems(own))
    })
    .immediate()
}

/**
 * Runs the window's save of a note. A refused one is kept before the error goes back to the window.
 * `landed` tells a save that went in from one that found the note changed meanwhile.
 */
export function saveOrKeep<T>(dir: string, edit: Edit, save: () => T | null, landed: (saved: T) => boolean): T | null {
  let saved: T | null
  try {
    saved = save()
  } catch (err) {
    refused.set(edit.id, edit)
    writeKept(dir, edit)
    throw err
  }
  if (saved !== null) {
    if (landed(saved)) forget(edit.id)
    return saved
  }
  // Deleted elsewhere while an edit of it was refused: that text becomes a note of its own.
  if (refused.has(edit.id)) {
    try {
      putBack(edit)
    } catch (err) {
      refused.set(edit.id, edit)
      writeKept(dir, edit)
      throw err
    }
    forget(edit.id)
  }
  return null
}

/** The newest text of a page that closes while a save of it is under way: that save is through by now, `sent` is what it held. */
export function saveLast(dir: string, edit: Edit, sent?: Text): void {
  try {
    putBack(edit, sent)
    forget(edit.id)
  } catch (err) {
    console.error('saving a note at the end failed', err)
    refused.set(edit.id, edit)
    writeKept(dir, edit)
  }
}

/** Clears a note left empty, but never one whose text is still waiting to be saved: it is empty in the database only. */
export function dropUnlessKept(id: number): boolean {
  return !refused.has(id) && repos.dropIfEmpty(id)
}

/** Moves a note to the trash with its refused edit in it. Refused again, the note stays, and its text with it. */
export function removeWithEdit(id: number): void {
  const edit = refused.get(id)
  if (edit) {
    putBack(edit)
    forget(id)
  }
  repos.removeNote(id)
}

/** Tries every refused edit once more, for a window that is gone. Returns the ones refused again, and whether each has its file. */
export function settleRefused(dir: string): Array<Edit & { kept: boolean }> {
  const left: Array<Edit & { kept: boolean }> = []
  for (const edit of [...refused.values()]) {
    try {
      putBack(edit)
      forget(edit.id)
    } catch (err) {
      console.error('saving a note at the end failed', err)
      left.push({ ...edit, kept: writeKept(dir, edit) })
    }
  }
  return left
}

/** Writes a refused edit where the person chose; false when that place refuses it too. */
export function saveCopy(file: string, edit: Edit): boolean {
  try {
    fs.writeFileSync(file, asFile(edit), 'utf8')
    return true
  } catch (err) {
    console.error('saving a note elsewhere failed', err)
    return false
  }
}

/** The edit is told about or given up: nothing asks for it again in this run. Its file stays. */
export function release(id: number): void {
  refused.delete(id)
  files.delete(id)
}

/** What the person reads once the window is gone and these notes have their files. */
export function keptMessage(titles: Array<string | null>): string {
  if (titles.length > 1) return `${titles.length} notes could not be saved, so Inkling keeps their text and puts it back at the next start.`
  return `“${titles[0]?.trim() || 'Untitled'}” could not be saved, so Inkling keeps its text and puts it back at the next start.`
}

/** Called once at startup: edits an earlier run could not save go into the database, each file only once its text is in. */
export function restoreKept(dir: string): void {
  const folder = join(dir, 'unsaved')
  if (!fs.existsSync(folder)) return
  for (const name of fs.readdirSync(folder).filter((f) => FILE.test(f)).sort()) {
    const path = join(folder, name)
    try {
      const edit = fromFile(fs.readFileSync(path, 'utf8'))
      if (!edit) continue
      putBack(edit)
      fs.rmSync(path)
    } catch (err) {
      console.error('putting an unsaved note back failed', err)
    }
  }
}
