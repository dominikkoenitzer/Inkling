import { beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'fs'
import { join } from 'path'
import type Database from 'better-sqlite3'
import { openSqlite } from './sqlite'

let db: Database.Database

vi.mock('better-sqlite3', () => ({ default: class {} }))
vi.mock('../src/main/db', async (orig) => ({ ...(await orig<object>()), getDb: () => db }))

const { migrate } = await import('../src/main/db')
const tools = await import('../src/main/mcp/tools')

beforeEach(() => {
  ;({ db } = openSqlite())
  migrate(db)
  tools.forgetEdits()
})

/** The words list_notes gives an assistant for its inTrash field. */
function inTrashWords(): string {
  const server = fs.readFileSync(join(import.meta.dirname, '../src/main/mcp/server.ts'), 'utf8')
  const found = /inTrash: z\.boolean\(\)\.optional\(\)\.describe\('([^']*)'\)/.exec(server)
  if (!found) throw new Error('inTrash field not found in server.ts')
  return found[1]
}

describe('list_notes with inTrash', () => {
  it('says only what its order is: the day of deletion, not the order within a day', () => {
    const earlier = tools.createNote({ title: 'Osmosis' })
    const later = tools.createNote({ title: 'Diffusion' })
    // Diffusion goes to the trash first, Osmosis last, on the same day.
    tools.deleteNote({ id: later.id })
    tools.deleteNote({ id: earlier.id })
    const trash = tools.listNotes({ inTrash: true, limit: 1 }).notes
    // Only the day is kept, so the first one listed need not be the latest deletion.
    expect(trash.map((n) => n.title)).toEqual(['Diffusion'])
    expect(inTrashWords()).not.toMatch(/newest deletion first/)
    expect(inTrashWords()).toMatch(/day/)
  })
})
