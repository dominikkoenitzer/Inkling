import type { Node as PMNode } from '@tiptap/pm/model'
import type { EditorState, Transaction } from '@tiptap/pm/state'

export { mergeDocs, mergeTitle, type DocJson } from '@shared/mergeDoc'

/**
 * A transaction that turns the editor's doc into `next` by replacing only the range that
 * differs, so a cursor outside it stays put; null when the two are the same.
 */
export function replaceChanged(state: EditorState, next: PMNode): Transaction | null {
  const { doc } = state
  const start = doc.content.findDiffStart(next.content)
  if (start == null) return null
  let { a: endA, b: endB } = doc.content.findDiffEnd(next.content)!
  // Repeated content can put the end before the start; ProseMirror's own input moves it the same way.
  if (endA < start && doc.content.size < next.content.size) {
    endB += start - endA
    endA = start
  } else if (endB < start) {
    endA += start - endB
    endB = start
  }
  return state.tr.replace(start, endA, next.slice(start, endB))
}
