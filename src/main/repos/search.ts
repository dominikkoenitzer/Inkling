import { getDb } from '../db'
import type { SearchResult } from '@shared/types'

/** One `search_index` table for notes, tasks and decks, keyed by (source_type, source_id). */

export { tiptapToText } from './text'

export function ftsDelete(sourceType: string, sourceId: number): void {
  getDb().prepare(`DELETE FROM search_index WHERE source_type = ? AND source_id = ?`).run(sourceType, String(sourceId))
}

export function ftsUpsert(sourceType: string, sourceId: number, title: string, contentText: string): void {
  ftsDelete(sourceType, sourceId)
  getDb()
    .prepare(`INSERT INTO search_index (title, content_text, source_type, source_id) VALUES (?, ?, ?, ?)`)
    .run(title, contentText, sourceType, String(sourceId))
}

/** Up to these, a text gets FTS5 `snippet()`, whose work grows with its length and the square of its hits. */
const SNIPPET_CHARS = 200_000
const SNIPPET_HITS = 500

/** Ten words around the first hit, as `snippet()` cuts them, for a text with too many hits for it. */
function windowSnippet(text: string, hit: RegExp): string {
  hit.lastIndex = 0
  const at = hit.exec(text)?.index ?? 0
  const from = Math.max(0, at - 400)
  const words = [...text.slice(from, at + 800).matchAll(/[\p{L}\p{N}]+/gu)]
    .map((m) => ({ start: from + m.index, end: from + m.index + m[0].length }))
    .filter((w) => w.start > from || from === 0)
  const first = Math.max(0, Math.min(words.findIndex((w) => w.start >= at) - 4, words.length - 10))
  const picked = words.slice(first, first + 10)
  if (picked.length === 0) return ''
  const start = picked[0].start
  const end = picked[picked.length - 1].end
  let out = /[\p{L}\p{N}]/u.test(text.slice(0, start)) ? '…' : ''
  let pos = start
  for (const w of picked) {
    const word = text.slice(w.start, w.end)
    hit.lastIndex = 0
    out += text.slice(pos, w.start) + (hit.exec(word)?.index === 0 ? `⟪${word}⟫` : word)
    pos = w.end
  }
  return out + (/[\p{L}\p{N}]/u.test(text.slice(end)) ? '…' : '')
}

export function searchQuery(q: string, limit = 20): SearchResult[] {
  const tokens = q
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
  if (tokens.length === 0) return []
  const match = tokens.map((t) => `"${t}"*`).join(' AND ')
  // The last word may still be half typed; the ones before it are whole.
  const named = `{title} : (${tokens.map((t, i) => (i === tokens.length - 1 ? `"${t}"*` : `"${t}"`)).join(' AND ')})`
  // Hits whose target is gone (a trashed note, a task or deck of one) are dropped before the limit,
  // so they can never crowd live results out. A task opens the note it lives in.
  // Notes called what was typed come first, then such decks: by rank alone, short to-dos fill the list before them.
  const rows = getDb()
    .prepare(
      `SELECT s.rowid, s.title, s.source_type, s.source_id,
              CASE s.source_type WHEN 'note' THEN n.id WHEN 'task' THEN tn.id END AS note_id
       FROM search_index s
       LEFT JOIN notes n ON s.source_type = 'note' AND n.id = s.source_id AND n.deleted_at IS NULL
       LEFT JOIN tasks t ON s.source_type = 'task' AND t.id = s.source_id
       LEFT JOIN notes tn ON tn.id = t.note_id AND tn.deleted_at IS NULL
       LEFT JOIN flashcard_decks d ON s.source_type = 'deck' AND d.id = s.source_id
         AND NOT EXISTS (SELECT 1 FROM notes dn WHERE dn.id = d.note_id AND dn.deleted_at IS NOT NULL)
       WHERE search_index MATCH ?
         AND (n.id IS NOT NULL OR tn.id IS NOT NULL OR d.id IS NOT NULL)
       ORDER BY CASE WHEN s.source_type = 'task' OR s.rowid NOT IN (SELECT rowid FROM search_index WHERE search_index MATCH ?) THEN 2
                     WHEN s.source_type = 'deck' THEN 1 ELSE 0 END, rank
       LIMIT ?`
    )
    .all(match, named, limit) as Array<{ rowid: number; title: string; source_type: string; source_id: string; note_id: number | null }>
  // Snippets are cut after the limit, so each kept text can be sized up first.
  const textOf = getDb().prepare(`SELECT content_text FROM search_index WHERE rowid = ?`)
  // The driver binds a number as a decimal one, and the text index ignores a row condition that is no whole number.
  const snippetOf = getDb().prepare(`SELECT snippet(search_index, 1, '⟪', '⟫', '…', 10) AS snippet FROM search_index WHERE search_index MATCH ? AND rowid = ?`)
  const hit = new RegExp(`(?<![\\p{L}\\p{N}])(?:${tokens.join('|')})`, 'giu')
  // Hits are counted as the index finds them, accents folded, and weigh as much as there are words to mark.
  const fold = (x: string): string => x.normalize('NFD').replace(/\p{M}/gu, '')
  const counted = new RegExp(fold(hit.source), 'giu')
  const results: SearchResult[] = rows.map((r) => {
    const text = String((textOf.get(BigInt(r.rowid)) as { content_text: string | null } | undefined)?.content_text ?? '')
    const plain = text.length <= SNIPPET_CHARS ? fold(text) : ''
    counted.lastIndex = 0
    let hits = 0
    while (plain && hits * tokens.length <= SNIPPET_HITS && counted.exec(plain)) hits++
    const small = text.length <= SNIPPET_CHARS && hits * tokens.length <= SNIPPET_HITS
    const snippet = small ? (snippetOf.get(match, BigInt(r.rowid)) as { snippet: string }).snippet : windowSnippet(text, hit)
    return {
      source_type: r.source_type as SearchResult['source_type'],
      source_id: Number(r.source_id),
      title: r.title,
      snippet,
      note_id: r.source_type === 'deck' ? null : r.note_id
    }
  })
  return results
}
