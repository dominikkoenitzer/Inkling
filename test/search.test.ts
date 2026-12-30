import { beforeEach, describe, expect, it, vi } from 'vitest'
import type Database from 'better-sqlite3'
import { openSqlite } from './sqlite'

let db: Database.Database

vi.mock('better-sqlite3', () => ({ default: class {} }))
vi.mock('../src/main/db', async (orig) => ({ ...(await orig<object>()), getDb: () => db }))

const { migrate } = await import('../src/main/db')
const { createNote } = await import('../src/main/repos/notes')
const { searchQuery, tiptapToText } = await import('../src/main/repos/search')

const text = (value: string, bold = false): object => (bold ? { type: 'text', text: value, marks: [{ type: 'bold' }] } : { type: 'text', text: value })
const paragraph = (...content: object[]): object => ({ type: 'paragraph', content })
const doc = (...content: object[]): string => JSON.stringify({ type: 'doc', content })

describe('tiptapToText', () => {
  it('keeps a partly formatted word in one piece', () => {
    expect(tiptapToText(doc(paragraph(text('Photo', true), text('synthesis'))))).toBe('Photosynthesis')
  })

  it('keeps words apart across paragraphs, list items and line breaks', () => {
    const json = doc(
      paragraph(text('cell')),
      paragraph(text('wall'), { type: 'hardBreak' }, text('membrane')),
      { type: 'bulletList', content: [{ type: 'listItem', content: [paragraph(text('nucleus'))] }] },
      { type: 'taskList', content: [{ type: 'taskItem', attrs: { checked: false }, content: [paragraph(text('stain'))] }] }
    )
    expect(tiptapToText(json).split(/\s+/)).toEqual(['cell', 'wall', 'membrane', 'nucleus', 'stain'])
  })

  it('reads nothing out of an empty or broken document', () => {
    expect(tiptapToText(doc(paragraph()))).toBe('')
    expect(tiptapToText('not json')).toBe('')
  })
})

describe('searchQuery on a very long note', () => {
  const note = (title: string, body: string): number => createNote({ notebook_id: 1, title, content: doc(paragraph(text(body))) }).id
  // About 1.9 million characters, as a pasted book.
  const long = 'The river carried water past the old mill and the fields beyond. '.repeat(29_000)
  const timed = (q: string, limit?: number): { ms: number; hits: ReturnType<typeof searchQuery> } => {
    const start = performance.now()
    const hits = searchQuery(q, limit)
    return { ms: performance.now() - start, hits }
  }

  beforeEach(() => {
    db = openSqlite().db
    migrate(db)
    db.exec(`INSERT INTO notebooks (id, name, color) VALUES (1, 'Rivers', '#888888')`)
  })

  it('shows each hit its own text', () => {
    note('A', 'apple water one')
    note('B', 'berry water two')
    note('C', 'cherry water three')
    expect(Object.fromEntries(searchQuery('water').map((h) => [h.title, h.snippet]))).toEqual({
      A: 'apple ⟪water⟫ one',
      B: 'berry ⟪water⟫ two',
      C: 'cherry ⟪water⟫ three'
    })
  })

  // A time bound, as snippet() runs inside SQLite where nothing can count its calls; it took seconds before.
  it('answers quickly with one note of 1.9 million characters among the matches', { timeout: 120_000 }, () => {
    const longId = note('Mill', long)
    for (let i = 1; i <= 60; i++) note(`Field ${i}`, `Notes ${i} on how water moves through soil.`)
    const { ms, hits } = timed('water')
    expect(hits).toHaveLength(20)
    const found = hits.find((h) => h.source_id === longId)
    expect(found?.snippet).toMatch(/⟪water⟫/)
    expect(found?.snippet.length).toBeLessThan(200)
    expect(ms).toBeLessThan(1500)
  })

  it('answers quickly on a first letter over long notes', { timeout: 120_000 }, () => {
    const prose = 'The river carried water past the old mill and the fields beyond. '.repeat(1_600)
    for (let i = 1; i <= 20; i++) note(`Chapter ${i}`, prose)
    const { ms, hits } = timed('t')
    expect(hits).toHaveLength(20)
    expect(hits[0].snippet).toMatch(/⟪[Tt]he⟫/)
    expect(ms).toBeLessThan(1500)
  })

  it('answers quickly on accented words and on a query of many words', { timeout: 300_000 }, () => {
    note('Summer', 'été '.repeat(49_000))
    const accented = timed('ete')
    expect(accented.hits).toHaveLength(1)
    expect(accented.ms).toBeLessThan(1500)
    for (let i = 1; i <= 10; i++) note(`Bank ${i}`, 'water river stone '.repeat(160))
    const many = timed('water river '.repeat(40))
    expect(many.hits).toHaveLength(10)
    expect(many.ms).toBeLessThan(1500)
  })
})
