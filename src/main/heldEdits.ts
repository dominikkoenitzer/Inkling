import * as repos from './repos'
import type { HeldEdit } from '@shared/api'

/**
 * Edits not saved yet: a card or deck name in its field, a note as it is typed. Windows ends a session without asking the page, and a
 * closing page cannot stay open when its save fails; the edits are written from here then.
 */
const held = new Map<string, HeldEdit & { at: number }>()
/** Notes this window moved to the trash: nothing typed brings them back. */
const removedHere = new Set<number>()
const key = (kind: HeldEdit['kind'], id: number): string => `${kind} ${id}`

export function holdEdit(edit: HeldEdit): void {
  if (edit.kind === 'note' && removedHere.has(edit.id)) return
  held.set(key(edit.kind, edit.id), { ...edit, at: Date.now() })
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

/** Writes every edit still held, each on its own. False when one could not be saved; that one stays held. */
export function saveHeldEdits(): boolean {
  for (const [name, edit] of held) {
    try {
      if (edit.kind === 'card') repos.updateCard(edit.id, edit.front, edit.back)
      else if (edit.kind === 'note') repos.saveDraft(edit, edit.at)
      else repos.renameDeck(edit.id, edit.name)
      held.delete(name)
    } catch (err) {
      console.error('saving an edit at the end failed', err)
    }
  }
  return held.size === 0
}
