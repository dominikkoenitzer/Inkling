import * as repos from './repos'
import type { HeldEdit } from '@shared/api'

/**
 * Card and deck edits still in their fields. Windows ends a session without asking the page, and a
 * closing page cannot stay open when its save fails; the edits are written from here then.
 */
const held = new Map<string, HeldEdit>()
const key = (kind: HeldEdit['kind'], id: number): string => `${kind} ${id}`

export function holdEdit(edit: HeldEdit): void {
  held.set(key(edit.kind, edit.id), edit)
}

/** Forgets an edit: its field saved it, dropped it, or holds nothing that can be saved. */
export function dropEdit(kind: HeldEdit['kind'], id: number): void {
  held.delete(key(kind, id))
}

/** Writes every edit still held, each on its own. False when one could not be saved; that one stays held. */
export function saveHeldEdits(): boolean {
  for (const [name, edit] of held) {
    try {
      if (edit.kind === 'card') repos.updateCard(edit.id, edit.front, edit.back)
      else repos.renameDeck(edit.id, edit.name)
      held.delete(name)
    } catch (err) {
      console.error('saving an edit at the end failed', err)
    }
  }
  return held.size === 0
}
