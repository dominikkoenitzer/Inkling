import { getNote, restoreNote, trashAgain } from './repos/notes'
import { withIndex } from './repos/search'
import { saveNoteWithTasks } from './repos/tasks'
import { mergeDocs, mergeTitle, type DocJson } from '@shared/mergeDoc'
import { extractNoteTaskItems } from '@shared/noteTasks'
import type { HeldNote } from '@shared/api'
import type { NoteBase } from '@shared/types'

/** A save of this window that landed: what it started from, what it sent, and what was stored, ids included. */
export type OwnWrite = { base: NoteBase; sent: NoteBase; stored: NoteBase }

/** Reads a doc the way the editor writes it. Until `loadSchema` is done, docs compare as they are stored. */
let asEditor: (doc: DocJson) => DocJson = (doc) => doc

/** Loaded once the window is up: it costs the start time, and a session that ends leaves no time for it. */
export async function loadSchema(): Promise<void> {
  asEditor = (await import('@shared/noteSchema')).asEditorDoc
}

const read = (content: string): DocJson => {
  try {
    const doc: unknown = JSON.parse(content)
    if (doc && typeof doc === 'object' && !Array.isArray(doc)) return asEditor(doc as DocJson)
  } catch {
    // not JSON
  }
  return { type: 'doc', content: [] }
}

const same = (a: NoteBase, b: NoteBase): boolean => a.content === b.content && a.title === b.title

const ID_OF: Record<string, string> = { taskItem: 'taskId', paragraph: 'cardLine' }
const textOf = (n: DocJson): string => n.text ?? (n.content ?? []).map(textOf).join('\n')
const linesOf = (n: DocJson, type: string): DocJson[] => [...(n.type === type ? [n] : []), ...(n.content ?? []).flatMap((c) => linesOf(c, type))]

/** Puts the ids a save stamped on lines that had none onto the same lines typed on since: by their text, else by their place. */
function carryIds(typed: DocJson, sent: DocJson, stored: DocJson): void {
  for (const [type, attr] of Object.entries(ID_OF)) {
    const written = linesOf(stored, type)
    const fresh = linesOf(sent, type)
      .map((n, i) => ({ text: textOf(n), without: n.attrs?.[attr] == null, id: written[i]?.attrs?.[attr] }))
      .filter((l) => l.without)
    const open = linesOf(typed, type).filter((n) => n.attrs?.[attr] == null)
    const sameCount = open.length === fresh.length
    const texts = open.map(textOf)
    const left = new Set(fresh)
    const give = (n: DocJson, line: (typeof fresh)[number]): void => {
      left.delete(line)
      if (line.id != null) n.attrs = { ...n.attrs, [attr]: line.id }
    }
    const unmatched = open.filter((n, i) => {
      const line = [...left].find((l) => l.text === texts[i])
      if (line) give(n, line)
      return !line
    })
    if (sameCount) [...left].forEach((line, i) => give(unmatched[i], line))
  }
}

/**
 * Writes a note as it was being typed when the app ends, with no page left to ask. Changed by an
 * assistant meanwhile, it is merged; `own`, this window's last save, is no such change even when
 * its reply had not reached the page. In the trash now, the note comes back when it was already
 * there while it was typed in (`typedInStay`, see trashStay); else the text is kept in it there. A note gone for good stays gone.
 */
export function saveDraft(draft: Omit<HeldNote, 'kind'>, typedInStay: number | null, own?: OwnWrite): void {
  withIndex(() => {
    const stored = getNote(draft.id)
    if (!stored) return
    let { base, content } = draft
    if (own && same(own.base, base)) {
      const typed = read(content)
      carryIds(typed, read(own.sent.content), read(own.stored.content))
      content = JSON.stringify(typed)
      base = own.stored
    }
    if (stored.content !== base.content && stored.content !== content) {
      content = JSON.stringify(mergeDocs(read(base.content), read(content), read(stored.content)))
    }
    const title = mergeTitle(base.title, draft.title, stored.title)
    if (content === stored.content && (title ?? '') === (stored.title ?? '')) return
    if (stored.deleted_at) restoreNote(draft.id)
    saveNoteWithTasks(draft.id, stored.notebook_id, { title, content }, extractNoteTaskItems(JSON.parse(content) as Record<string, unknown>))
    if (stored.deleted_at && stored.trash_seq !== typedInStay) trashAgain(stored)
  }, true)
}
