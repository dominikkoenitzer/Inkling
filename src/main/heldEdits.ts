import * as repos from './repos'
import { saveDraft, type OwnWrite } from './drafts'
import type { HeldEdit } from '@shared/api'
import type { Note, NoteBase } from '@shared/types'

/**
 * Edits not saved yet: a card or deck name in its field, a note as it is typed. Windows ends a
 * session without asking the page, and a closing page cannot stay open when its save fails, so
 * the edits are written from here then.
 */
const held = new Map<string, HeldEdit & { stay: number | null }>()
/** Notes this window moved to the trash: nothing typed brings them back. */
const removedHere = new Set<number>()
/** The last save of each note that landed. What is typed before its reply is in still names the version before it. */
const ownWrites = new Map<number, OwnWrite>()
/** A close was refused, and nothing was typed since: the next one goes through. */
let refused = false
let gone = false
const key = (kind: HeldEdit['kind'], id: number): string => `${kind} ${id}`
const version = ({ title, content }: NoteBase): NoteBase => ({ title, content })

/** Whether an assistant has the note in the trash while it is typed in. Unknown counts as no: its text is then kept there. */
function stayOf(id: number): number | null {
  try {
    return repos.trashStay(id)
  } catch (err) {
    console.error('looking a note up in the trash failed', err)
    return null
  }
}

export function holdEdit(edit: HeldEdit): void {
  if (edit.kind === 'note' && removedHere.has(edit.id)) return
  refused = false
  held.set(key(edit.kind, edit.id), { ...edit, stay: edit.kind === 'note' ? stayOf(edit.id) : null })
}

/** Forgets an edit: its field saved it, dropped it, or holds nothing that can be saved. */
export function dropEdit(kind: HeldEdit['kind'], id: number): void {
  held.delete(key(kind, id))
}

export function noteRemovedHere(id: number): void {
  removedHere.add(id)
  dropEdit('note', id)
}

/** The note is live again, so a later trash is not this window's. */
export function noteLive(id: number): void {
  removedHere.delete(id)
}

/** The page's save landed: `sent` is stored as `note`, over `base`. */
export function noteSaved(note: Note, sent: NoteBase, base: NoteBase | undefined): void {
  noteLive(note.id)
  dropEdit('note', note.id)
  if (base) ownWrites.set(note.id, { base: version(base), sent: version(sent), stored: version(note) })
  else ownWrites.delete(note.id)
}

/** Making cards stamped their ids into the note; what is typed meanwhile names the version before. */
export function noteStamped(before: Note, after: Note): void {
  ownWrites.set(after.id, { base: version(before), sent: version(before), stored: version(after) })
}

/** The page has this version now. Set back to the one before our last save, it is a start of its own again. */
export function noteRead(note: Note): void {
  const own = ownWrites.get(note.id)
  if (own && own.base.content === note.content && own.base.title === note.title) ownWrites.delete(note.id)
}

/**
 * Writes every edit still held, each on its own; one that could not be saved stays held. A note
 * waits until the rest is saved unless this is the `last` chance: a page that stays open would go
 * on from a version it does not know was written.
 */
export function saveHeldEdits(last = true): boolean {
  const edits = [...held].sort(([, a], [, b]) => Number(a.kind === 'note') - Number(b.kind === 'note'))
  let failed = false
  for (const [name, edit] of edits) {
    if (failed && !last && edit.kind === 'note') continue
    try {
      if (edit.kind === 'card') repos.updateCard(edit.id, edit.front, edit.back)
      else if (edit.kind === 'note') saveDraft(edit, edit.stay, ownWrites.get(edit.id))
      else repos.renameDeck(edit.id, edit.name)
      held.delete(name)
    } catch (err) {
      failed = true
      console.error('saving an edit at the end failed', err)
    }
  }
  return !failed
}

/**
 * The window is closing: what was typed is written first. Null when it may go, else the kind of
 * edit that could not be saved. Refused once only, so a note that can never be written does not
 * keep the window open for good.
 */
export function saveBeforeClose(): HeldEdit['kind'] | null {
  if (!saveHeldEdits(refused) && !refused) {
    refused = true
    return [...held.values()].find((e) => e.kind !== 'note')?.kind ?? 'note'
  }
  windowEnds()
  return null
}

/** From here on the page's own saves of a note are not taken: they start from a version already written over. */
export function windowEnds(): void {
  held.clear()
  gone = true
}

export function windowGone(): boolean {
  return gone
}

export function windowOpened(): void {
  refused = false
  gone = false
  ownWrites.clear()
}
