import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import type Database from 'better-sqlite3'
import { openSqlite } from './sqlite'

let raw: DatabaseSync
let db: Database.Database

vi.mock('better-sqlite3', () => ({ default: class {} }))
vi.mock('../src/main/db', async (orig) => ({ ...(await orig<object>()), getDb: () => db }))

const { migrate } = await import('../src/main/db')
const tools = await import('../src/main/mcp/tools')

beforeEach(() => {
  ;({ raw, db } = openSqlite())
  migrate(db)
  tools.forgetEdits()
})

const text = (t: string): object => ({ type: 'paragraph', content: [{ type: 'text', text: t }] })
const store = (id: number, content: object[]): void => {
  raw.prepare(`UPDATE notes SET content = ? WHERE id = ?`).run(JSON.stringify({ type: 'doc', content }), id)
}

// edit_note matches against the Markdown read_note shows, so any piece of that text is found.
describe('edit_note with text copied from read_note', () => {
  it('finds the whole note, line end included', () => {
    const n = tools.createNote({ title: 'Cells', markdown: 'Osmosis moves water\n\nDiffusion moves solutes' })
    const all = tools.readNote({ id: n.id }).markdown
    expect(all).toBe('Osmosis moves water\n\nDiffusion moves solutes\n')
    const r = tools.editNote({ id: n.id, oldText: all, newText: 'Osmosis moves water\n\nDiffusion moves gases\n' })
    expect(r.replaced).toBe(1)
    expect(tools.readNote({ id: n.id }).markdown).toBe('Osmosis moves water\n\nDiffusion moves gases\n')
  })

  it('finds the last line with its line end, again after an edit', () => {
    const n = tools.createNote({ title: 'Cells', markdown: 'Mitosis\n\nMeiosis' })
    tools.editNote({ id: n.id, oldText: 'Meiosis\n', newText: 'Meiosis halves the chromosomes\n' })
    expect(tools.readNote({ id: n.id }).markdown).toBe('Mitosis\n\nMeiosis halves the chromosomes\n')
    tools.editNote({ id: n.id, oldText: 'Meiosis halves the chromosomes\n', newText: 'Meiosis\n' })
    expect(tools.readNote({ id: n.id }).markdown).toBe('Mitosis\n\nMeiosis\n')
  })

  it('finds text across a line that ends in a line break, and leaves the other lines as stored', () => {
    const n = tools.createNote({ title: 'Cells' })
    const tail = { type: 'paragraph', attrs: { cardLine: 7 }, content: [{ type: 'text', text: 'Ribosome :: makes proteins' }] }
    store(n.id, [text('Top'), { type: 'paragraph', content: [{ type: 'text', text: 'Nucleus' }, { type: 'hardBreak' }] }, text('holds DNA'), tail])
    const md = tools.readNote({ id: n.id }).markdown
    expect(md).toBe('Top\n\nNucleus  \n\nholds DNA\n\nRibosome :: makes proteins\n')
    const r = tools.editNote({ id: n.id, oldText: 'Nucleus  \n\nholds DNA', newText: 'Nucleus  \n\nholds the DNA' })
    expect(r.replaced).toBe(1)
    expect(tools.readNote({ id: n.id }).markdown).toBe('Top\n\nNucleus  \n\nholds the DNA\n\nRibosome :: makes proteins\n')
    const stored = JSON.parse((raw.prepare(`SELECT content FROM notes WHERE id = ?`).get(n.id) as { content: string }).content)
    expect(stored.content[0]).toEqual(text('Top'))
    expect(stored.content[1]).toEqual({ type: 'paragraph', content: [{ type: 'text', text: 'Nucleus' }, { type: 'hardBreak' }] })
    expect(stored.content[3]).toEqual(tail)
  })

  it('still finds text typed without the space a line ends in, and prefers the exact text', () => {
    const n = tools.createNote({ title: 'Cells' })
    store(n.id, [text('Osmosis moves water '), text('Diffusion moves solutes'), text('End')])
    expect(tools.readNote({ id: n.id }).markdown).toBe('Osmosis moves water \n\nDiffusion moves solutes\n\nEnd\n')
    tools.editNote({ id: n.id, oldText: 'water\n\nDiffusion moves', newText: 'water\n\nDiffusion carries' })
    expect(tools.readNote({ id: n.id }).markdown).toMatch(/water ?\n\nDiffusion carries solutes\n\nEnd\n$/)

    store(n.id, [text('One '), text('Two'), text('One'), text('Two')])
    expect(tools.editNote({ id: n.id, oldText: 'One \n\nTwo', newText: 'Three' }).replaced).toBe(1)
    expect(tools.readNote({ id: n.id }).markdown).toBe('Three\n\nOne\n\nTwo\n')
  })
})
