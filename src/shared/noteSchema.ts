import { Extension, getSchema } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import Highlight from '@tiptap/extension-highlight'
import { TaskList, TaskItem } from '@tiptap/extension-list'
import type { DocJson } from './mergeDoc'

/** TaskItem carrying the linked task row's id, so a note's checkboxes are its tasks. */
const LinkedTaskItem = TaskItem.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      taskId: {
        default: null,
        // A new line made by Enter is a new task, not a second copy of this one.
        keepOnSplit: false,
        parseHTML: (el) => {
          const v = el.getAttribute('data-task-id')
          return v ? Number(v) : null
        },
        renderHTML: (attrs) => (attrs.taskId ? { 'data-task-id': String(attrs.taskId) } : {})
      }
    }
  }
})

/**
 * Paragraphs carry the id of the card line an earlier sync made them, so a reworded line
 * updates its own cards. Not copied onto the next paragraph when Enter splits one.
 */
const CardLineId = Extension.create({
  name: 'cardLineId',
  addGlobalAttributes() {
    return [
      {
        types: ['paragraph'],
        attributes: {
          cardLine: {
            default: null,
            keepOnSplit: false,
            parseHTML: (el) => {
              const v = el.getAttribute('data-card-line')
              return v ? Number(v) : null
            },
            renderHTML: (attrs) => (attrs.cardLine ? { 'data-card-line': String(attrs.cardLine) } : {})
          }
        }
      }
    ]
  }
})

/** Everything that shapes a note's content. The editor adds only what shapes the typing. */
export const noteExtensions = [
  // StarterKit v3 bundles Underline and Link; configured here rather than registered twice.
  StarterKit.configure({ heading: { levels: [1, 2, 3] }, link: { openOnClick: true } }),
  Highlight,
  TaskList,
  LinkedTaskItem.configure({ nested: true }),
  CardLineId
]

const schema = getSchema(noteExtensions)

/** A doc as the editor writes it, so one written elsewhere compares like its own. */
export function asEditorDoc(doc: DocJson): DocJson {
  try {
    return schema.nodeFromJSON(doc).toJSON() as DocJson
  } catch {
    return doc
  }
}
