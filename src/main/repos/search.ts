import { getDb } from '../db'
import type { SearchResult } from '@shared/types'

/** One `search_index` table for notes, tasks and decks, keyed by (source_type, source_id). */

export { tiptapToText } from './text'

/** Set at the next start when an index write could not be made; the start builds the index again. */
export const SEARCH_REBUILD_KEY = 'search_rebuild'

let depth = 0
let skipping = false

/**
 * Runs `write` as one transaction with its search entries, so a note and its entry never part.
 * SQLite holds index writes back until the transaction ends, and a damaged or full index then
 * undoes the whole transaction; so the rows are written again without their entries and the
 * index is built again at the next start: the typed text is kept, the index can be remade.
 */
export function withIndex<T>(write: () => T, immediate = false): T {
  const tx = getDb().transaction(write)
  const run = (): T => (immediate ? tx.immediate() : tx()) as T
  // A nested call is part of the outer one, which decides.
  if (depth > 0 || getDb().inTransaction) return run()
  depth++
  try {
    return run()
  } catch (err) {
    // Another program holds the database, which says nothing about the index: a second try only waits as long again.
    if ((err as { code?: string }).code === 'SQLITE_BUSY') throw err
    skipping = true
    let result: T
    try {
      result = getDb()
        .transaction(() => {
          const r = write()
          getDb()
            .prepare(`INSERT INTO settings (key, value) VALUES (?, '1') ON CONFLICT(key) DO NOTHING`)
            .run(SEARCH_REBUILD_KEY)
          return r
        })
        .immediate() as T
    } catch {
      throw err
    } finally {
      skipping = false
    }
    console.error('search index write failed; it is built again at the next start', err)
    return result
  } finally {
    depth--
  }
}

export function ftsDelete(sourceType: string, sourceId: number): void {
  if (skipping) return
  getDb().prepare(`DELETE FROM search_index WHERE source_type = ? AND source_id = ?`).run(sourceType, String(sourceId))
}

export function ftsUpsert(sourceType: string, sourceId: number, title: string, contentText: string): void {
  if (skipping) return
  ftsDelete(sourceType, sourceId)
  getDb()
    .prepare(`INSERT INTO search_index (title, content_text, source_type, source_id) VALUES (?, ?, ?, ?)`)
    .run(title, contentText, sourceType, String(sourceId))
}

export function searchQuery(q: string, limit = 20): SearchResult[] {
  const tokens = q
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
  if (tokens.length === 0) return []
  const match = tokens.map((t) => `"${t.replace(/"/g, '')}"*`).join(' AND ')
  // Hits whose target is gone (a trashed note, a task or deck of one) are dropped before the limit,
  // so they can never crowd live results out. A task opens the note it lives in.
  const rows = getDb()
    .prepare(
      `SELECT s.title, snippet(search_index, 1, '⟪', '⟫', '…', 10) AS snippet, s.source_type, s.source_id,
              CASE s.source_type WHEN 'note' THEN n.id WHEN 'task' THEN tn.id END AS note_id
       FROM search_index s
       LEFT JOIN notes n ON s.source_type = 'note' AND n.id = s.source_id AND n.deleted_at IS NULL
       LEFT JOIN tasks t ON s.source_type = 'task' AND t.id = s.source_id
       LEFT JOIN notes tn ON tn.id = t.note_id AND tn.deleted_at IS NULL
       LEFT JOIN flashcard_decks d ON s.source_type = 'deck' AND d.id = s.source_id
         AND NOT EXISTS (SELECT 1 FROM notes dn WHERE dn.id = d.note_id AND dn.deleted_at IS NOT NULL)
       WHERE search_index MATCH ?
         AND (n.id IS NOT NULL OR tn.id IS NOT NULL OR d.id IS NOT NULL)
       ORDER BY rank LIMIT ?`
    )
    .all(match, limit) as Array<{ title: string; snippet: string; source_type: string; source_id: string; note_id: number | null }>
  const results: SearchResult[] = rows.map((r) => ({
    source_type: r.source_type as SearchResult['source_type'],
    source_id: Number(r.source_id),
    title: r.title,
    snippet: r.snippet,
    note_id: r.source_type === 'deck' ? null : r.note_id
  }))
  return results
}
