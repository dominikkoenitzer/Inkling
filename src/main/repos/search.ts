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
/** Han, Hiragana and Katakana go without spaces, so the index keeps a whole run of them as one token. */
const UNSPACED = '\\p{scx=Han}\\p{scx=Hira}\\p{scx=Kana}'
/** Stored text read at most per search to find such a word inside a token, newest rows first. */
const INSIDE_CHARS = 4_000_000
/** What a row counts toward that at least, so the walk ends after some thousands of rows. */
const ROW_CHARS = 1_000

/** Ten words around the first hit, as `snippet()` cuts them; a character of those scripts counts as a word. */
function windowSnippet(text: string, hit: RegExp): string {
  hit.lastIndex = 0
  const at = hit.exec(text)?.index ?? 0
  const from = Math.max(0, at - 400)
  const words = [...text.slice(from, at + 800).matchAll(new RegExp(`(?:(?![${UNSPACED}])[\\p{L}\\p{N}])+|[\\p{L}\\p{N}]`, 'gu'))]
    .map((m) => ({ start: from + m.index, end: from + m.index + m[0].length }))
    .filter((w) => w.start > from || from === 0)
  const first = Math.max(0, Math.min(words.findIndex((w) => w.end > at) - 4, words.length - 10))
  const picked = words.slice(first, first + 10)
  if (picked.length === 0) return ''
  const start = picked[0].start
  const end = picked[picked.length - 1].end
  const before = /[\p{L}\p{N}]/u.test(text.slice(0, start)) ? '…' : ''
  return before + text.slice(start, end).replace(hit, '⟪$&⟫') + (/[\p{L}\p{N}]/u.test(text.slice(end)) ? '…' : '')
}

type Hit = { rowid: number; title: string; source_type: string; source_id: string; note_id: number | null; tier: number; inside?: boolean }

const LIVE_JOINS = `LEFT JOIN notes n ON s.source_type = 'note' AND n.id = s.source_id AND n.deleted_at IS NULL
       LEFT JOIN tasks t ON s.source_type = 'task' AND t.id = s.source_id
       LEFT JOIN notes tn ON tn.id = t.note_id AND tn.deleted_at IS NULL
       LEFT JOIN flashcard_decks d ON s.source_type = 'deck' AND d.id = s.source_id
         AND NOT EXISTS (SELECT 1 FROM notes dn WHERE dn.id = d.note_id AND dn.deleted_at IS NOT NULL)`

export function searchQuery(q: string, limit = 20): SearchResult[] {
  const tokens = q
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
  if (tokens.length === 0) return []
  const match = tokens.map((t) => `"${t}"*`).join(' AND ')
  // The last word may still be half typed; the ones before it are whole.
  const whole = (t: string, i: number): string => (i === tokens.length - 1 ? `"${t}"*` : `"${t}"`)
  const named = `{title} : (${tokens.map(whole).join(' AND ')})`
  // Hits whose target is gone (a trashed note, a task or deck of one) are dropped before the limit,
  // so they can never crowd live results out. A task opens the note it lives in.
  // Notes called what was typed come first, then such decks: by rank alone, short to-dos fill the list before them.
  const rows = getDb()
    .prepare(
      `SELECT s.rowid, s.title, s.source_type, s.source_id,
              CASE s.source_type WHEN 'note' THEN n.id WHEN 'task' THEN tn.id END AS note_id,
              CASE WHEN s.source_type = 'task' OR s.rowid NOT IN (SELECT rowid FROM search_index WHERE search_index MATCH ?) THEN 2
                   WHEN s.source_type = 'deck' THEN 1 ELSE 0 END AS tier
       FROM search_index s
       ${LIVE_JOINS}
       WHERE search_index MATCH ?
         AND (n.id IS NOT NULL OR tn.id IS NOT NULL OR d.id IS NOT NULL)
       ORDER BY tier, rank
       LIMIT ?`
    )
    .all(named, match, limit) as Hit[]
  let kept = rows
  // A word in those scripts can sit inside a token, so it is also looked for in the stored text, within a budget.
  const inner = tokens.filter((t) => new RegExp(`[${UNSPACED}]`, 'u').test(t))
  if (inner.length > 0) {
    const rest = tokens.map((t, i) => ({ t, i })).filter(({ t }) => !inner.includes(t))
    const within = (col: string, t: string): string => `instr(${/[a-z]/.test(t) ? `lower(${col})` : col}, ?) > 0`
    const scan = getDb().prepare(
      `SELECT s.rowid, s.title, s.source_type, s.source_id, length(s.content_text) AS size,
              CASE s.source_type WHEN 'note' THEN n.id WHEN 'task' THEN tn.id END AS note_id,
              (n.id IS NOT NULL OR tn.id IS NOT NULL OR d.id IS NOT NULL)
                AND ${inner.map((t) => `(${within('s.title', t)} OR ${within('s.content_text', t)})`).join(' AND ')} AS found,
              ${inner.map((t) => within('s.title', t)).join(' AND ')} AS titled
       FROM search_index s
       ${LIVE_JOINS}
       WHERE s.rowid < ?
       ORDER BY s.rowid DESC
       LIMIT ?`
    )
    // The other words go through the index once, not once per chunk.
    const matching = (q: string): Set<number> =>
      new Set((getDb().prepare(`SELECT rowid FROM search_index WHERE search_index MATCH ?`).all(q) as Array<{ rowid: number }>).map((r) => r.rowid))
    const restAll = rest.length ? matching(rest.map(({ t }) => `"${t}"*`).join(' AND ')) : null
    const restNamed = rest.length ? matching(`{title} : (${rest.map(({ t, i }) => whole(t, i)).join(' AND ')})`) : null
    const params = [...inner.flatMap((t) => [t, t]), ...inner]
    const seen = new Set(rows.map((r) => r.rowid))
    const extra: Hit[] = []
    let below = Number.MAX_SAFE_INTEGER
    // Rows per step: few at first, then as many as the rows seen so far leave room for in the budget.
    let take = 16
    for (let read = 0; extra.length < limit && read < INSIDE_CHARS; ) {
      const chunk = scan.all(...params, BigInt(below), take) as Array<Hit & { size: number | null; found: number; titled: number }>
      if (chunk.length === 0) break
      const before = read
      for (const r of chunk) {
        // A row with little or no text still costs a step, so a library of many small rows ends the walk too.
        read += Math.max(r.size ?? 0, ROW_CHARS)
        below = r.rowid
        if (!r.found || seen.has(r.rowid) || extra.length >= limit || (restAll && !restAll.has(r.rowid))) continue
        const tier = r.source_type === 'task' || !r.titled || (restNamed && !restNamed.has(r.rowid)) ? 2 : r.source_type === 'deck' ? 1 : 0
        extra.push({ rowid: r.rowid, title: r.title, source_type: r.source_type, source_id: r.source_id, note_id: r.note_id, tier, inside: true })
      }
      take = Math.max(16, Math.min(256, Math.floor((INSIDE_CHARS - read) / ((read - before) / chunk.length))))
    }
    kept = [...rows, ...extra].sort((a, b) => a.tier - b.tier).slice(0, limit)
  }
  // Snippets are cut after the limit, so each kept text can be sized up first.
  const textOf = getDb().prepare(`SELECT content_text FROM search_index WHERE rowid = ?`)
  // The driver binds a number as a decimal one, and the text index ignores a row condition that is no whole number.
  const snippetOf = getDb().prepare(`SELECT snippet(search_index, 1, '⟪', '⟫', '…', 10) AS snippet FROM search_index WHERE search_index MATCH ? AND rowid = ?`)
  const starts = `(?<![\\p{L}\\p{N}])(?:${tokens.join('|')})[\\p{L}\\p{N}]*`
  const hit = new RegExp(starts, 'giu')
  const anywhere = new RegExp(`${inner.map((t) => `${t}|`).join('')}${starts}`, 'giu')
  // Hits are counted as the index finds them, accents folded, and weigh as much as there are words to mark.
  const fold = (x: string): string => x.normalize('NFD').replace(/\p{M}/gu, '')
  const counted = new RegExp(fold(starts), 'giu')
  const results: SearchResult[] = kept.map((r) => {
    const text = String((textOf.get(BigInt(r.rowid)) as { content_text: string | null } | undefined)?.content_text ?? '')
    const plain = !r.inside && text.length <= SNIPPET_CHARS ? fold(text) : ''
    counted.lastIndex = 0
    let hits = 0
    while (plain && hits * tokens.length <= SNIPPET_HITS && counted.exec(plain)) hits++
    const small = !r.inside && text.length <= SNIPPET_CHARS && hits * tokens.length <= SNIPPET_HITS
    const snippet = small ? (snippetOf.get(match, BigInt(r.rowid)) as { snippet: string }).snippet : windowSnippet(text, r.inside ? anywhere : hit)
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
