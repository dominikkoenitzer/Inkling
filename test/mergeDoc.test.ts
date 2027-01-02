import { describe, expect, it } from 'vitest'
import { getSchema } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { TaskList, TaskItem } from '@tiptap/extension-list'
import { EditorState, TextSelection } from '@tiptap/pm/state'
import { mergeDocs, mergeTitle, replaceChanged, type DocJson } from '../src/renderer/src/lib/mergeDoc'

const p = (text?: string): DocJson => (text ? { type: 'paragraph', content: [{ type: 'text', text }] } : { type: 'paragraph' })
const item = (text: string, taskId: number | null, checked = false): DocJson => ({ type: 'taskItem', attrs: { checked, taskId }, content: [p(text)] })
const list = (...items: DocJson[]): DocJson => ({ type: 'taskList', content: items })
const doc = (...blocks: DocJson[]): DocJson => ({ type: 'doc', content: blocks })

describe('mergeDocs', () => {
  it('takes the side that changed when the other did not', () => {
    const base = doc(p('One'))
    expect(mergeDocs(base, base, doc(p('One'), p('Two')))).toEqual(doc(p('One'), p('Two')))
    expect(mergeDocs(base, doc(p('Uno')), base)).toEqual(doc(p('Uno')))
  })

  it('keeps an edit in the note and the text appended after it', () => {
    const base = doc(p('Intro'), list(item('Old task', 1)), p())
    const mine = doc(p('Intro line'), list(item('Old task', 1)), p())
    const theirs = doc(p('Intro'), list(item('Old task', 1)), p('More'), list(item('Call back', 2)))
    expect(mergeDocs(base, mine, theirs)).toEqual(doc(p('Intro line'), list(item('Old task', 1)), p('More'), list(item('Call back', 2))))
  })

  it('keeps an edit of the last line and the text appended after it', () => {
    const base = doc(p('Intro'), p('Last'))
    const theirs = doc(p('Intro'), p('Last'), p('More'))
    expect(mergeDocs(base, doc(p('Intro'), p('Last line')), theirs)).toEqual(doc(p('Intro'), p('Last line'), p('More')))
  })

  it('keeps a line typed into the empty end and the text appended in its place', () => {
    const base = doc(p('Intro'), p())
    expect(mergeDocs(base, doc(p('Intro'), p('Typed')), doc(p('Intro'), p('More')))).toEqual(doc(p('Intro'), p('Typed'), p('More')))
  })

  it('keeps a tick from one side and an edit of another to-do from the other', () => {
    const base = doc(list(item('Buy agar', 1), item('Book the room', 2)))
    const mine = doc(list(item('Buy more agar', 1), item('Book the room', 2)))
    const theirs = doc(list(item('Buy agar', 1), item('Book the room', 2, true)))
    expect(mergeDocs(base, mine, theirs)).toEqual(doc(list(item('Buy more agar', 1), item('Book the room', 2, true))))
  })

  it('keeps a tick on a to-do whose text the editor changed', () => {
    const base = doc(list(item('Buy agar', 1)))
    expect(mergeDocs(base, doc(list(item('Buy more agar', 1))), doc(list(item('Buy agar', 1, true))))).toEqual(
      doc(list(item('Buy more agar', 1, true)))
    )
  })

  it('keeps a tick next to a to-do the editor added, with no copies', () => {
    const base = doc(list(item('Buy agar', 1), item('Book the room', 2)))
    const mine = doc(list(item('Buy agar', 1), item('Book the room', 2), item('Call Anna', 3)))
    const theirs = doc(list(item('Buy agar', 1), item('Book the room', 2, true)))
    expect(mergeDocs(base, mine, theirs)).toEqual(doc(list(item('Buy agar', 1), item('Book the room', 2, true), item('Call Anna', 3))))
  })

  it('keeps a tick on a to-do the editor reworded above a new line, with no copies', () => {
    const base = doc(list(item('Buy agar', 1), item('Book the room', 2)))
    const mine = doc(list(item('Buy more agar', 1), item('Book the room', 2)), p('Notes'))
    const theirs = doc(list(item('Buy agar', 1, true), item('Book the room', 2)))
    expect(mergeDocs(base, mine, theirs)).toEqual(doc(list(item('Buy more agar', 1, true), item('Book the room', 2)), p('Notes')))
  })

  it('keeps a tick next to a to-do the editor added above a new line, with no copies', () => {
    const base = doc(list(item('Buy agar', 1), item('Book the room', 2)))
    const mine = doc(list(item('Buy agar', 1), item('Book the room', 2), item('Call Anna', 3)), p('Notes'))
    const theirs = doc(list(item('Buy agar', 1, true), item('Book the room', 2)))
    expect(mergeDocs(base, mine, theirs)).toEqual(doc(list(item('Buy agar', 1, true), item('Book the room', 2), item('Call Anna', 3)), p('Notes')))
  })

  it('leaves a stored tick on its to-do, not on a new one the editor typed in its place', () => {
    const base = doc(list(item('Buy agar', 1), item('Book the room', 2)))
    const mine = doc(list(item('Buy agar', 1), item('Call Anna', null)))
    const theirs = doc(list(item('Buy agar', 1), item('Book the room', 2, true)))
    expect(mergeDocs(base, mine, theirs)).toEqual(doc(list(item('Buy agar', 1), item('Book the room', 2, true), item('Call Anna', null))))
  })

  it('keeps a tick on a to-do the editor moved, with no copies', () => {
    const base = doc(list(item('Buy agar', 1), item('Book the room', 2), item('Call Anna', 3)))
    const mine = doc(list(item('Call Anna', 3), item('Buy agar', 1), item('Book the room', 2)))
    const theirs = doc(list(item('Buy agar', 1), item('Book the room', 2), item('Call Anna', 3, true)))
    expect(mergeDocs(base, mine, theirs)).toEqual(doc(list(item('Call Anna', 3, true), item('Buy agar', 1), item('Book the room', 2))))
  })

  it('keeps a tick in a list the editor moved below other lines, with no copies', () => {
    const base = doc(list(item('Buy agar', 1), item('Book the room', 2)), p('Intro'), p('End'))
    const mine = doc(p('Intro'), p('End'), list(item('Buy agar', 1), item('Book the room', 2)))
    const theirs = doc(list(item('Buy agar', 1), item('Book the room', 2, true)), p('Intro'), p('End'))
    expect(mergeDocs(base, mine, theirs)).toEqual(doc(p('Intro'), p('End'), list(item('Buy agar', 1), item('Book the room', 2, true))))
  })

  it('keeps a tick on the first of two copies of a list the editor pasted and moved, with no third copy', () => {
    const base = doc(p('Head'), list(item('Buy agar', 1)))
    const mine = doc(list(item('Buy agar', 1)), list(item('Buy agar', 1)), p('Head'))
    const theirs = doc(p('Head'), list(item('Buy agar', 1, true)))
    expect(mergeDocs(base, mine, theirs)).toEqual(doc(list(item('Buy agar', 1, true)), list(item('Buy agar', 1)), p('Head')))
  })

  it('keeps a tick on a to-do the editor moved out of the list it was nested in', () => {
    const nested = (text: string, taskId: number, ...sub: DocJson[]): DocJson => ({ type: 'taskItem', attrs: { checked: false, taskId }, content: [p(text), list(...sub)] })
    const base = doc(list(nested('Lab', 1, item('Buy agar', 2), item('Book the room', 3))))
    const mine = doc(list(nested('Lab', 1, item('Buy agar', 2)), item('Book the room', 3)))
    const theirs = doc(list(nested('Lab', 1, item('Buy agar', 2), item('Book the room', 3, true))))
    expect(mergeDocs(base, mine, theirs)).toEqual(doc(list(nested('Lab', 1, item('Buy agar', 2)), item('Book the room', 3, true))))
  })

  it('keeps a to-do the stored side moved and ticked once, where it moved it', () => {
    const base = doc(p('Intro'), list(item('Call back', 1)), p('Plan'), p('End'))
    const mine = doc(p('Intro line'), list(item('Call back', 1)), p('Plan'), p('End'))
    const theirs = doc(p('Intro'), p('Plan'), p('End'), list(item('Call back', 1, true)))
    expect(mergeDocs(base, mine, theirs)).toEqual(doc(p('Intro line'), p('Plan'), p('End'), list(item('Call back', 1, true))))
    expect(mergeDocs(base, base, theirs)).toEqual(theirs)
  })

  it('keeps a to-do the stored side moved once when the editor ticked a to-do inside it', () => {
    const nested = (...sub: DocJson[]): DocJson => ({ type: 'taskItem', attrs: { checked: false, taskId: 1 }, content: [p('Lab'), list(...sub)] })
    const base = doc(p('Intro'), list(nested(item('Buy agar', 2), item('Book the room', 3))), p('Plan'), p('End'))
    const mine = doc(p('Intro'), list(nested(item('Buy agar', 2, true), item('Book the room', 3))), p('Plan'), p('End'))
    const theirs = doc(p('Intro'), p('Plan'), p('End'), list(nested(item('Buy agar', 2), item('Book the room', 3))))
    expect(mergeDocs(base, mine, theirs)).toEqual(doc(p('Intro'), p('Plan'), p('End'), list(nested(item('Buy agar', 2, true), item('Book the room', 3)))))
  })

  it('keeps both to-dos when each side put one under the other', () => {
    const under = (text: string, id: number, sub: DocJson): DocJson => ({ type: 'taskItem', attrs: { checked: false, taskId: id }, content: [p(text), list(sub)] })
    const alpha = item('Alpha', 1)
    const beta = item('Beta', 2)
    const merged = JSON.stringify(mergeDocs(doc(p('Intro'), list(alpha, beta)), doc(p('Intro'), list(under('Alpha', 1, beta))), doc(p('Intro'), list(under('Beta', 2, alpha)))))
    expect(merged).toContain('Alpha')
    expect(merged).toContain('Beta')
  })

  it('leaves no empty quote where the stored side moved the ticked to-do out of it', () => {
    const quote = (...blocks: DocJson[]): DocJson => ({ type: 'blockquote', content: blocks })
    const base = doc(quote(list(item('Call back', 1))), p('Plan'), p(), p('End'))
    const mine = doc(quote(list(item('Call back', 1, true))), p('Plan'), p(), p('End'))
    const theirs = doc(p('Plan'), p(), p('End'), list(item('Call back', 1)))
    expect(mergeDocs(base, mine, theirs)).toEqual(doc(p('Plan'), p(), p('End'), list(item('Call back', 1, true))))
  })

  it('keeps a tick on a to-do the stored side moved, with no copies', () => {
    const base = doc(p('Intro'), list(item('Call back', 1)), p('Plan'), p('End'))
    const mine = doc(p('Intro'), list(item('Call back', 1, true)), p('Plan'), p('End'))
    const theirs = doc(p('Intro'), p('Plan'), p('End'), list(item('Call back', 1)))
    expect(mergeDocs(base, mine, theirs)).toEqual(doc(p('Intro'), p('Plan'), p('End'), list(item('Call back', 1, true))))
  })

  it('leaves no empty quote where both sides moved the quote holding a to-do', () => {
    const quote: DocJson = { type: 'blockquote', content: [list(item('Call back', 1))] }
    const mine = doc(quote, p('Intro'), p('Plan'), p('End'))
    expect(mergeDocs(doc(p('Intro'), p('Plan'), quote, p('End')), mine, doc(p('Intro'), quote, p('Plan'), p('End')))).toEqual(mine)
  })

  it('keeps a to-do when both sides split its list and each moved the other to-do of it', () => {
    const base = doc(p('Intro'), list(item('Buy agar', 1), item('Book the room', 2)), p('Plan'), p('End'))
    const mine = doc(p('Intro'), list(item('Buy agar', 1)), p('Plan'), p('End'), list(item('Book the room', 2, true)))
    const theirs = doc(p('Intro'), list(item('Book the room 9', 2)), list(item('Buy agar', 1)), p('Plan'), p('End'))
    for (const merged of [mergeDocs(base, mine, theirs), mergeDocs(base, theirs, mine)]) expect(JSON.stringify(merged).split('"Buy agar"').length - 1).toBe(1)
  })

  it('keeps a to-do list both sides moved to different places once, in the first place', () => {
    const todos = list(item('Buy agar', 1), item('Book the room', 2, true))
    const base = doc(p('Intro'), p('Plan'), todos, p('End'))
    const mine = doc(todos, p('Intro'), p('Plan'), p('End'))
    const theirs = doc(p('Intro'), todos, p('Plan'), p('End'))
    expect(mergeDocs(base, mine, theirs)).toEqual(mine)
    expect(mergeDocs(base, theirs, mine)).toEqual(mine)
  })

  it('keeps a to-do the editor pasted twice in a list the stored side moved, twice', () => {
    const base = doc(p('Intro'), p('Plan'), list(item('Buy agar', 1), item('Book the room', 2, true)), p('End'))
    const mine = doc(p('Intro'), p('Plan'), list(item('Buy agar', 1), item('Book the room', 2, true), item('Buy agar', 1)), p('End'))
    const theirs = doc(p('Intro'), list(item('Buy agar', 1), item('Book the room', 2, true)), p('Plan'), p('End'))
    const merged = doc(p('Intro'), list(item('Buy agar', 1), item('Book the room', 2, true)), p('Plan'), list(item('Buy agar', 1)), p('End'))
    expect(mergeDocs(base, mine, theirs)).toEqual(merged)
    expect(mergeDocs(base, theirs, mine)).toEqual(merged)
  })

  it('keeps a to-do the editor nested in a list the stored side moved, nested', () => {
    const base = doc(p('Intro'), list(item('Buy agar', 1), item('Book the room', 2)), p('End'))
    const nested = list({ type: 'taskItem', attrs: { checked: false, taskId: 1 }, content: [p('Buy agar'), list(item('Book the room', 2))] })
    expect(mergeDocs(base, doc(p('Intro'), nested, p('End')), doc(list(item('Buy agar', 1), item('Book the room', 2)), p('Intro'), p('End')))).toEqual(doc(nested, p('Intro'), p('End')))
  })

  it('changes nothing when both sides ticked a to-do and added a to-do after it the same way', () => {
    const base = doc(list(item('Buy agar', 1), item('Book the room', 2)), p('End'))
    const both = doc(list(item('Buy agar', 1, true), item('Book the room', 2)), list(item('Call Anna', null)), p('End'))
    expect(mergeDocs(base, both, both)).toEqual(both)
    const mine = doc(list(item('Buy agar', 1, true), item('Book the room', 2)), list(item('Call Anna', null)), p('End line'))
    expect(mergeDocs(base, mine, both)).toEqual(mine)
  })

  it('keeps a to-do once when the editor nested a to-do under it and the stored side reworded that one', () => {
    const lab = (...sub: DocJson[]): DocJson => ({ type: 'taskItem', attrs: { checked: true, taskId: 1 }, content: [p('Lab'), list(...sub)] })
    const base = doc(list(item('Lab', 1, true), item('Buy agar', 2)), list(item('Book the room', 3)), p('Plan'), list(item('Call Anna', 4)), p('Notes'), p('End'))
    const mine = doc(list(item('Book the room', 3), item('Buy agar', 2)), p('Plan'), list(item('Call Anna', 4)), list(lab(item('Buy agar', 2))), p('Notes'), p('End'))
    const theirs = doc(p('End'), list(lab(item('Buy agar 2kg', 2))), list(item('Book the room', 3)), p('Plan'), list(item('Call Anna', 4)), p('Notes'))
    const merged = mergeDocs(base, mine, theirs)
    expect(merged).toEqual(doc(p('End'), list(lab(item('Buy agar', 2))), list(item('Book the room', 3), item('Buy agar 2kg', 2)), p('Plan'), list(item('Call Anna', 4)), p('Notes')))
  })

  it('keeps a to-do the editor pasted elsewhere no more often than the editor has it, when the stored side changed it', () => {
    const plan = (...sub: DocJson[]): DocJson => ({ type: 'taskItem', attrs: { checked: true, taskId: 4 }, content: [p('Plan'), list(...sub)] })
    const base = doc(list(item('Lab', 1), item('Read', 2)), list(plan(item('Notes', 5))), p('End'))
    const mine = doc(list(item('Lab', 1), item('Plan', 4, true), item('Read', 2)), list(plan(item('Notes', 5), item('Notes', 5))), p('End'))
    const theirs = doc(list(item('Lab', 1), item('Read', 2)), list(item('Notes', 5, true)), list(item('Plan', 4, true)), p('End'))
    expect(mergeDocs(base, mine, theirs)).toEqual(doc(list(item('Lab', 1), item('Plan', 4, true), item('Read', 2)), list(item('Notes', 5, true)), list(plan(item('Notes', 5))), p('End')))
  })

  it('keeps a to-do both sides moved into different lists once, in the first place', () => {
    const base = doc(list(item('Buy agar', 1)), p('Plan'), list(item('Book the room', 2)), p('Mid'), list(item('Call Anna', 3)))
    const mine = doc(list(item('Buy agar', 1), item('Call Anna', 3)), p('Plan'), list(item('Book the room', 2)), p('Mid'))
    const theirs = doc(list(item('Buy agar', 1)), p('Plan'), list(item('Book the room', 2), item('Call Anna', 3)), p('Mid'))
    expect(mergeDocs(base, mine, theirs)).toEqual(mine)
  })

  it('keeps the editor value of an attribute both sides set differently', () => {
    const h = (level: number): DocJson => ({ type: 'heading', attrs: { level }, content: [{ type: 'text', text: 'Plan' }] })
    expect(mergeDocs(doc(h(1), p('End')), doc(h(2), p('End')), doc(h(3), p('End')))).toEqual(doc(h(2), p('End')))
  })

  it('takes a tick on the one copy left of a to-do the editor had pasted twice, without failing', () => {
    const base = doc(list(item('Call', 1)), p('Mid'), list(item('Call', 1)))
    const theirs = doc(list(item('Call', 1, true)), p('Mid'))
    expect(mergeDocs(base, base, theirs)).toEqual(theirs)
    expect(mergeDocs(base, doc(list(item('Call', 1)), p('Mid line'), list(item('Call', 1))), theirs)).toEqual(doc(list(item('Call', 1, true)), p('Mid line')))
  })

  it('keeps both versions of a line both sides changed, the editor one first', () => {
    const base = doc(p('Intro'), p('Plan'), p('End'))
    const mine = doc(p('Intro'), p('Plan for Monday'), p('End'))
    const theirs = doc(p('Intro'), p('Plan for Friday'), p('End'))
    expect(mergeDocs(base, mine, theirs)).toEqual(doc(p('Intro'), p('Plan for Monday'), p('Plan for Friday'), p('End')))
  })

  it('keeps both versions of a to-do line both sides reworded, inside its item', () => {
    const base = doc(list(item('Call', 1)))
    const merged = mergeDocs(base, doc(list(item('Call Anna', 1))), doc(list(item('Call Ben', 1))))
    expect(merged).toEqual(doc(list({ type: 'taskItem', attrs: { checked: false, taskId: 1 }, content: [p('Call Anna'), p('Call Ben')] })))
  })

  it('lines a list up with the same list on the other side, not with a line next to it', () => {
    const base = doc(list(item('Buy agar', 1), item('Book the room', 2), item('Call Anna', 3)), p('End'))
    const mine = doc(list(item('Buy agar', 1), item('Book the room', 2)), p('Mine'), p('End'))
    const theirs = doc(p('Theirs'), list(item('Book the room', 2), item('Call Anna', 3)))
    expect(mergeDocs(base, mine, theirs)).toEqual(doc(p('Theirs'), list(item('Book the room', 2)), p('Mine')))
  })

  it('keeps a line both sides ended up with once, though one side made it from another line', () => {
    const h = (text: string): DocJson => ({ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text }] })
    const base = doc(h('Title'), p('Plan'))
    expect(mergeDocs(base, doc(h('Title'), h('Plan')), doc(h('Plan')))).toEqual(doc(h('Plan')))
  })

  it('drops a list whose to-dos the two sides deleted between them', () => {
    const base = doc(p('Intro'), list(item('Buy agar', 1), item('Book the room', 2)))
    expect(mergeDocs(base, doc(p('Intro'), list(item('Buy agar', 1))), doc(p('Intro'), list(item('Book the room', 2))))).toEqual(doc(p('Intro')))
  })

  it('leaves one empty line when the two sides deleted every line between them', () => {
    const base = doc(p('A'), p('B'))
    expect(mergeDocs(base, doc(p('B')), doc(p('A')))).toEqual(doc(p()))
  })

  it('adds a change made the same way on both sides once', () => {
    const base = doc(p('Intro'))
    expect(mergeDocs(base, doc(p('Intro'), p('Same')), doc(p('Intro'), p('Same')))).toEqual(doc(p('Intro'), p('Same')))
  })

  it('keeps what one side deleted deleted', () => {
    const base = doc(p('A'), p('B'), p('C'), p('D'))
    expect(mergeDocs(base, doc(p('A'), p('C'), p('D')), doc(p('A'), p('B'), p('C'), p('D'), p('E')))).toEqual(doc(p('A'), p('C'), p('D'), p('E')))
    expect(mergeDocs(base, doc(p('A'), p('B'), p('C'), p('D2')), doc(p('A'), p('C'), p('D')))).toEqual(doc(p('A'), p('C'), p('D2')))
  })
})

describe('mergeDocs on generated edits', () => {
  // To-dos carry the task id the editor stamps; one the editor adds has none until it is saved.
  const Linked = TaskItem.extend({ addAttributes: () => ({ checked: { default: false }, taskId: { default: null } }) })
  const schema = getSchema([StarterKit, TaskList, Linked.configure({ nested: true })])
  let seed = 1
  const rnd = (): number => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    return seed / 0x7fffffff
  }
  const any = <T,>(a: T[]): T => a[Math.floor(rnd() * a.length)]
  let uid = 0
  const fresh = (tag: string): string => `${tag}${uid++}`
  const todo = (tag: string): DocJson => ({ type: 'taskItem', attrs: { checked: false, taskId: tag === 'm' ? null : uid }, content: [p(fresh(tag))] })
  const norm = (d: DocJson): DocJson => schema.nodeFromJSON(d).toJSON() as DocJson
  const copy = (d: DocJson): DocJson => JSON.parse(JSON.stringify(d)) as DocJson

  const lines = (n: DocJson, out: string[] = []): string[] => {
    if (n.type === 'paragraph') out.push((n.content ?? []).map((c) => c.text ?? '').join(''))
    else for (const c of n.content ?? []) lines(c, out)
    return out
  }
  const ticks = (d: DocJson): Map<string, boolean> => {
    const out = new Map<string, boolean>()
    const walk = (n: DocJson): void => {
      if (n.type === 'taskItem') out.set(lines(n)[0], n.attrs!.checked as boolean)
      n.content?.forEach(walk)
    }
    walk(d)
    return out
  }
  const times = (a: string[], t: string): number => a.filter((x) => x === t).length

  // What the editor can do: edit, insert, delete, tick, add or reword to-dos, append.
  const edit = (d: DocJson, tag: string): DocJson => {
    const out = copy(d)
    const blocks = out.content!
    for (let k = 1 + Math.floor(rnd() * 3); k > 0; k--) {
      const op = any(['editP', 'insertP', 'delete', 'tick', 'addItem', 'editItem', 'append'])
      const i = Math.floor(rnd() * blocks.length)
      const b = blocks[i]
      if (op === 'append') blocks.push(rnd() < 0.5 ? p(fresh(tag)) : list(todo(tag)))
      else if (op === 'insertP') blocks.splice(i, 0, p(fresh(tag)))
      else if (op === 'delete' && blocks.length > 1) blocks.splice(i, 1)
      else if (op === 'editP' && b?.type === 'paragraph') blocks[i] = p(fresh(tag))
      else if (b?.type === 'taskList') {
        const items = b.content!
        const j = Math.floor(rnd() * items.length)
        if (op === 'tick') items[j].attrs = { ...items[j].attrs, checked: !items[j].attrs!.checked }
        else if (op === 'addItem') items.splice(j + (rnd() < 0.5 ? 1 : 0), 0, todo(tag))
        else if (op === 'editItem') items[j].content = [p(fresh(tag))]
      }
    }
    return out
  }

  // What the assistant can do: tick or untick a to-do, and append after dropping empty end lines.
  const assistant = (d: DocJson, tag: string): DocJson => {
    const out = copy(d)
    const blocks = out.content!
    const items: DocJson[] = []
    const walk = (n: DocJson): void => {
      if (n.type === 'taskItem') items.push(n)
      n.content?.forEach(walk)
    }
    walk(out)
    if (rnd() < 0.6 && items.length) {
      const it = any(items)
      it.attrs = { ...it.attrs, checked: !it.attrs!.checked }
    }
    if (rnd() < 0.6) {
      while (blocks.length && blocks[blocks.length - 1].type === 'paragraph' && !blocks[blocks.length - 1].content?.length) blocks.pop()
      blocks.push(rnd() < 0.5 ? p(fresh(tag)) : list(todo(tag)))
    }
    return out
  }

  const problems = (stored: (d: DocJson, tag: string) => DocJson): string[] => {
    const found: string[] = []
    for (let run = 0; run < 3000; run++) {
      seed = run + 1
      const blank = rnd() < 0.5 ? [{ type: 'paragraph' }] : []
      const base = norm(doc(p(fresh('b')), list(todo('b'), todo('b')), p(fresh('b')), list(todo('b')), ...blank))
      const mine = norm(edit(base, 'm'))
      const theirs = norm(stored(base, 't'))
      const merged = mergeDocs(base, mine, theirs)
      try {
        schema.nodeFromJSON(merged).check()
      } catch (e) {
        found.push(`run ${run}: invalid, ${(e as Error).message}`)
      }
      const [lb, lm, lt, lo] = [lines(base), lines(mine), lines(theirs), lines(merged)]
      for (const t of [...lm, ...lt]) if (!lb.includes(t) && !lo.includes(t)) found.push(`run ${run}: lost ${t}`)
      for (const t of lb) if (times(lo, t) > Math.max(times(lm, t), times(lt, t))) found.push(`run ${run}: ${t} copied`)
      const [kb, km, kt, ko] = [ticks(base), ticks(mine), ticks(theirs), ticks(merged)]
      for (const [t, v] of kb) {
        if (km.get(t) === v && kt.has(t) && kt.get(t) !== v && ko.has(t) && ko.get(t) !== kt.get(t)) found.push(`run ${run}: stored tick on ${t} dropped`)
        if (kt.get(t) === v && km.has(t) && km.get(t) !== v && ko.has(t) && ko.get(t) !== km.get(t)) found.push(`run ${run}: editor tick on ${t} dropped`)
      }
    }
    return found
  }

  it('loses no text, copies no line and drops no tick against what the assistant can do', () => {
    expect(problems(assistant)).toEqual([])
  })

  it('loses no text, copies no line and drops no tick against any stored edit', () => {
    expect(problems(edit)).toEqual([])
  })
})

describe('mergeDocs on generated moves', () => {
  let seed = 1
  const rnd = (): number => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    return seed / 0x7fffffff
  }
  const int = (n: number): number => Math.floor(rnd() * n)
  const any = <T,>(a: T[]): T => a[int(a.length)]
  const copy = <T,>(d: T): T => JSON.parse(JSON.stringify(d)) as T
  // Texts repeat in the base; what a side writes is new.
  const POOL = ['Read ch 3', 'Lab report', 'Call Ana', 'Notes']
  let uid = 0
  let nextId = 1
  const text = (tag: string): string => (tag === 'b' && rnd() < 0.35 ? any(POOL) : `${tag}${uid++}`)
  const bullets = (...texts: string[]): DocJson => ({ type: 'bulletList', content: texts.map((t) => ({ type: 'listItem', content: [p(t)] })) })
  const base = (): DocJson =>
    doc(
      ...Array.from({ length: 3 + int(4) }, () => {
        const r = rnd()
        if (r < 0.3) return p(text('b'))
        if (r < 0.45) return bullets(text('b'), text('b'))
        return list(...Array.from({ length: 1 + int(3) }, () => item(text('b'), nextId++, rnd() < 0.3)))
      })
    )
  const todos = (n: DocJson, out: DocJson[] = []): DocJson[] => {
    if (n.type === 'taskItem') out.push(n)
    n.content?.forEach((c) => todos(c, out))
    return out
  }
  const lists = (d: DocJson): DocJson[] => d.content!.filter((b) => b.type === 'taskList' && b.content!.length > 0)
  const line = (n: DocJson): string => (n.content?.[0]?.content ?? []).map((c) => c.text ?? '').join('')

  // Moves of blocks and to-dos, ticks, rewording, nesting, new lines and a to-do pasted twice.
  const side = (from: DocJson, tag: string): DocJson => {
    const d = copy(from)
    const blocks = d.content!
    for (let k = 1 + int(3); k > 0; k--) {
      const op = any(['moveBlock', 'moveItem', 'split', 'tick', 'reword', 'nest', 'insert', 'paste'])
      const ls = lists(d)
      if (op === 'moveBlock' && blocks.length > 1) blocks.splice(int(blocks.length), 0, ...blocks.splice(int(blocks.length), 1))
      else if (op === 'moveItem' && ls.length) {
        const [it] = any(ls).content!.splice(0, 1)
        any(ls).content!.push(it)
      } else if (op === 'split' && ls.length) {
        const from = any(ls).content!
        blocks.splice(int(blocks.length + 1), 0, list(...from.splice(int(from.length), 1)))
      } else if (op === 'tick' && todos(d).length) {
        const t = any(todos(d))
        t.attrs = { ...t.attrs, checked: !t.attrs!.checked }
      } else if (op === 'reword' && todos(d).length) any(todos(d)).content![0] = p(text(tag))
      else if (op === 'nest') {
        const l = ls.find((x) => x.content!.length > 1)
        if (l) {
          const [it] = l.content!.splice(1, 1)
          l.content![0].content!.push(list(it))
        }
      } else if (op === 'insert') blocks.splice(int(blocks.length + 1), 0, rnd() < 0.5 ? p(text(tag)) : list(item(text(tag), null)))
      // Only the editor pastes: an assistant edit gives each task id to one line.
      else if (op === 'paste' && tag === 'm' && ls.length && todos(d).length) any(ls).content!.push(copy(any(todos(d))))
      d.content = blocks.filter((b) => b.type !== 'taskList' || b.content!.length > 0)
    }
    return d
  }

  it('copies and loses no to-do, drops no tick and loses no new line when both sides move lines around', () => {
    const found: string[] = []
    for (let run = 0; run < 3000; run++) {
      seed = run + 1
      const b = base()
      const mine = side(b, 'm')
      const theirs = side(b, 't')
      const merged = mergeDocs(b, mine, theirs)
      const ids = (d: DocJson, id: unknown): DocJson[] => todos(d).filter((t) => t.attrs!.taskId === id)
      for (const id of new Set(todos(merged).map((t) => t.attrs!.taskId).filter((x) => x !== null))) {
        const [m, t, o] = [mine, theirs, merged].map((d) => ids(d, id))
        const reworded = (s: DocJson[]): boolean => s.some((x) => !ids(b, id).some((y) => line(y) === line(x)))
        // Each side put it under the other's: both nestings stay, so neither side's is lost.
        const inItself = o.some((x) => todos(x).some((y) => y !== x && o.includes(y)))
        if (o.length > Math.max(m.length, t.length) && !(reworded(m) && reworded(t)) && !inItself) found.push(`run ${run}: to-do ${id} ${o.length} times`)
        const [bt] = ids(b, id)
        for (const [s, other] of [[m, t], [t, m]]) {
          const tick = s[0]?.attrs!.checked
          if (bt && s.length === 1 && tick !== bt.attrs!.checked && other.every((x) => x.attrs!.checked === bt.attrs!.checked) && !o.some((x) => x.attrs!.checked === tick)) found.push(`run ${run}: tick on ${id} dropped`)
        }
      }
      for (const id of new Set(todos(b).map((t) => t.attrs!.taskId))) {
        if (ids(mine, id).length && ids(theirs, id).length && !ids(merged, id).length) found.push(`run ${run}: to-do ${id} gone`)
      }
      const texts = (d: DocJson): string[] => JSON.stringify(d).match(/"text":"[^"]*"/g) ?? []
      const [tb, to] = [b, merged].map(texts)
      for (const t of [...texts(mine), ...texts(theirs)]) if (!tb.includes(t) && !to.includes(t)) found.push(`run ${run}: lost ${t}`)
      if (JSON.stringify(mergeDocs(b, mine, copy(mine))) !== JSON.stringify(mine)) found.push(`run ${run}: both sides the same, result differs`)
    }
    expect(found).toEqual([])
  })
})

describe('mergeTitle', () => {
  it('takes the stored title when the editor kept its own', () => {
    expect(mergeTitle('Lab', 'Lab', 'Lab week 3')).toBe('Lab week 3')
    expect(mergeTitle(null, '', 'Lab')).toBe('Lab')
  })

  it('keeps the title typed here, even when the stored one changed too', () => {
    expect(mergeTitle('Lab', 'Lab notes', 'Lab')).toBe('Lab notes')
    expect(mergeTitle('Lab', 'Lab notes', 'Lab week 3')).toBe('Lab notes')
  })
})

describe('replaceChanged', () => {
  const schema = getSchema([StarterKit, TaskList, TaskItem.configure({ nested: true })])
  const stateOf = (json: DocJson, cursor: number): EditorState => {
    const state = EditorState.create({ schema, doc: schema.nodeFromJSON(json) })
    return state.apply(state.tr.setSelection(TextSelection.create(state.doc, cursor)))
  }

  it('adds text at the end and leaves the cursor where it was', () => {
    const state = stateOf(doc(p('Hello'), p('World')), 3)
    const next = schema.nodeFromJSON(doc(p('Hello'), p('World'), p('More')))
    const after = state.apply(replaceChanged(state, next)!)
    expect(after.doc.eq(next)).toBe(true)
    expect(after.selection.from).toBe(3)
  })

  it('ticks a to-do below the cursor and leaves the cursor where it was', () => {
    const json = doc(p('Hello'), list({ type: 'taskItem', attrs: { checked: false }, content: [p('Buy agar')] }))
    const state = stateOf(json, 4)
    const next = schema.nodeFromJSON(doc(p('Hello'), list({ type: 'taskItem', attrs: { checked: true }, content: [p('Buy agar')] })))
    const after = state.apply(replaceChanged(state, next)!)
    expect(after.doc.eq(next)).toBe(true)
    expect(after.selection.from).toBe(4)
  })

  it('makes no change when the two are the same', () => {
    const state = stateOf(doc(p('Hello')), 2)
    expect(replaceChanged(state, schema.nodeFromJSON(doc(p('Hello'))))).toBeNull()
  })
})
