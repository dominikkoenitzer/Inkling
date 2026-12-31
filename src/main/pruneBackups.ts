/**
 * Which backup copies go. Only copies Inkling made itself are ever removed: it notes the name and
 * size of each in a small list next to the database, one list for its own copies and one for the
 * assistant's. Anything else in `backups/` stays, whatever its name.
 */

import type Database from 'better-sqlite3'
import fs from 'fs'
import { join } from 'path'
import { backupsOldestFirst, isTimed } from './backupNames'

interface BackupList {
  /** The size of each copy by its name, so another file under the same name is not taken for it. */
  made: Record<string, number>
  /** Copies from before the data shrank, which stay for good. */
  held: string[]
}

const listPath = (dataDir: string, prefix: string): string => join(dataDir, `${prefix}-backups.json`)

export function readList(dataDir: string, prefix: string): BackupList {
  try {
    const list = JSON.parse(fs.readFileSync(listPath(dataDir, prefix), 'utf8')) as Partial<BackupList>
    return { made: { ...list.made }, held: Array.isArray(list.held) ? list.held : [] }
  } catch {
    // None yet, or not readable: then no numbered copy counts as Inkling's own.
    return { made: {}, held: [] }
  }
}

function writeList(dataDir: string, prefix: string, list: BackupList): void {
  const path = listPath(dataDir, prefix)
  fs.writeFileSync(`${path}.tmp`, JSON.stringify(list), 'utf8')
  fs.renameSync(`${path}.tmp`, path)
}

const TEXT = [
  ['notes', `COALESCE(title, '') || content`],
  ['tasks', 'title'],
  ['flashcards', 'front || back']
]

/** How much text a database holds: every note, to-do and card, deleted ones too. A missing table holds nothing. */
function textIn(d: Database.Database, schema: 'main' | 'copy'): number {
  let sum = 0
  for (const [table, text] of TEXT) {
    if (!d.prepare(`SELECT 1 FROM ${schema}.sqlite_master WHERE type = 'table' AND name = ?`).get(table)) continue
    sum += (d.prepare(`SELECT COALESCE(SUM(LENGTH(${text})), 0) AS n FROM ${schema}.${table}`).get() as { n: number }).n
  }
  return sum
}

/** The same for a copy on disk, or null for one that cannot be read. */
function textInCopy(d: Database.Database, path: string): number | null {
  try {
    d.prepare('ATTACH ? AS copy').run(path)
  } catch {
    return null
  }
  try {
    return textIn(d, 'copy')
  } catch {
    return null
  } finally {
    d.prepare('DETACH copy').run()
  }
}

/**
 * Notes `made`, a copy just finished, and removes Inkling's oldest copies past `keep`. When the data
 * now holds less than half of what an earlier copy does, as after a lost or emptied database, every
 * copy there is stays for good. Returns whether that happened now, once for each time.
 */
export function pruneBackups(d: Database.Database, dataDir: string, prefix: string, keep: number, made: string): boolean {
  const dir = join(dataDir, 'backups')
  const size = (name: string): number => fs.statSync(join(dir, name)).size
  const list = readList(dataDir, prefix)
  const names = backupsOldestFirst(fs.readdirSync(dir), prefix)
  const there = new Set(names)
  const held = new Set(list.held.filter((f) => there.has(f)))
  const own = (f: string): boolean => f === made || isTimed(prefix, f) || list.made[f] === size(f)

  const earlier = names.filter((f) => f !== made && !held.has(f))
  const now = textIn(d, 'main')
  const shrunk = earlier.some((f) => (textInCopy(d, join(dir, f)) ?? 0) > now * 2)
  if (shrunk) for (const f of earlier) held.add(f)

  const mine = names.filter(own)
  writeList(dataDir, prefix, { made: Object.fromEntries(mine.map((f) => [f, size(f)])), held: [...held] })

  const free = mine.filter((f) => !held.has(f))
  for (const f of free.slice(0, Math.max(0, free.length - keep))) {
    // One copy that cannot be removed must not stop the pruning, or every start would add one.
    try {
      fs.unlinkSync(join(dir, f))
    } catch (err) {
      console.error('removing an old backup failed', err)
    }
  }
  return shrunk
}

/** The highest number Inkling gave a copy of its own, or null without a list. */
export function lastOwnNumber(dataDir: string, prefix: string): number | null {
  const numbers = Object.keys(readList(dataDir, prefix).made).flatMap((f) => (isTimed(prefix, f) ? [] : [Number(f.slice(prefix.length + 1, -3))]))
  return numbers.length > 0 ? Math.max(...numbers) : null
}
