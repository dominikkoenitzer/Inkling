/**
 * Edits on a stored note doc for the MCP server: sections under a heading and exact text
 * swaps. Only the blocks an edit touches are rebuilt from Markdown; every other block stays
 * as stored, ids and all. Pure, so it is tested without a database.
 */
import { blockMarkdownInDoc, tiptapDocToMarkdown } from '@shared/markdown'
import { markdownToDoc } from '@shared/markdownToDoc'
import { extractNoteTaskItems, stampTaskIds } from '@shared/noteTasks'
import { extractNoteCardLines, stampCardLines } from '@shared/noteCards'
import { hasCloze } from '@shared/cloze'

export type Block = Record<string, unknown>
export type Doc = { type: 'doc'; content: Block[] }

const docOf = (content: Block[]): Doc => ({ type: 'doc', content })

/** One block as Markdown, without the trailing newline. Empty for a blank line. */
export const blockMarkdown = (block: Block): string => tiptapDocToMarkdown(docOf([block])).replace(/\n$/, '')

/** The whole doc as Markdown, the text read_note shows. */
export const docMarkdown = (blocks: Block[]): string => tiptapDocToMarkdown(docOf(blocks))

export const isBlank = (b: Block): boolean => b.type === 'paragraph' && !(Array.isArray(b.content) && b.content.length > 0)

/** Markdown as blocks; nothing at all for blank text. */
export function parseBlocks(md: string): Block[] {
  if (!md.trim()) return []
  return markdownToDoc(md).content.filter((b) => !isBlank(b))
}

const plain = (n: Block): string => {
  if (typeof n.text === 'string') return n.text
  return Array.isArray(n.content) ? (n.content as Block[]).map(plain).join('') : ''
}

/** A heading as the user would type it: no leading #, spaces collapsed, any case. */
const headingKey = (s: string): string => s.replace(/^\s*#+\s*/, '').replace(/\s+/g, ' ').trim().toLowerCase()

export interface Section {
  /** Index of the heading block. */
  heading: number
  /** First block after the section, exclusive. */
  end: number
  level: number
}

/** The headings of a doc, for error messages. */
export function headings(blocks: Block[]): string[] {
  return blocks.filter((b) => b.type === 'heading').map((b) => plain(b).trim())
}

/**
 * The section under the heading called `name`: the heading itself up to the next heading of
 * the same or a higher level. Throws a message the assistant can act on when there is none
 * or more than one.
 */
export function findSection(blocks: Block[], name: string): Section {
  const key = headingKey(name)
  const hits = blocks.flatMap((b, i) => (b.type === 'heading' && headingKey(plain(b)) === key ? [i] : []))
  if (hits.length === 0) {
    const all = headings(blocks)
    throw new Error(
      all.length > 0
        ? `There is no heading "${name.trim()}" in this note. Its headings: ${all.slice(0, 30).map((h) => `"${h}"`).join(', ')}.`
        : 'This note has no headings. Use append_to_note or edit_note instead.'
    )
  }
  if (hits.length > 1) throw new Error(`${hits.length} headings are called "${name.trim()}". Use edit_note to change the one you mean.`)
  const at = hits[0]
  const level = Number((blocks[at].attrs as Record<string, unknown> | undefined)?.level ?? 1)
  let end = at + 1
  while (end < blocks.length) {
    const b = blocks[end]
    if (b.type === 'heading' && Number((b.attrs as Record<string, unknown> | undefined)?.level ?? 1) <= level) break
    end++
  }
  return { heading: at, end, level }
}

/**
 * Picks an old id for each new key: the same text first, then, with `inOrder`, what is left in order.
 * With `open`, a leftover id goes only to a line of the same kind (answer still to come or not).
 */
function matchIds(old: Array<{ key: string; id: number; open?: boolean }>, keys: string[], inOrder: boolean, open?: boolean[]): number[] {
  const free = [...old]
  const out = keys.map((key) => {
    const at = free.findIndex((o) => o.key === key)
    return at === -1 ? 0 : free.splice(at, 1)[0].id
  })
  if (!inOrder) return out
  return out.map((id, i) => {
    if (id > 0) return id
    const at = free.findIndex((o) => !open || !!o.open === open[i])
    return at === -1 ? 0 : free.splice(at, 1)[0].id
  })
}

/**
 * Gives rebuilt blocks the ids their old version carried: a to-do line keeps its to-do (and
 * so its date and history), a card line keeps its cards and their schedule. Lines are paired
 * by the same text; with `inOrder`, as when a line is reworded in place, the rest pair up in
 * order, the way the editor keeps an id on a line being typed in.
 */
export function carryIds(oldBlocks: Block[], newBlocks: Block[], inOrder = false): Block[] {
  const oldTasks = extractNoteTaskItems(docOf(oldBlocks)).flatMap((i) => (i.taskId !== null ? [{ key: i.title, id: i.taskId }] : []))
  // A `Term ::` line whose answer lines lie outside these blocks counts too, kept apart from whole card lines.
  const isOpen = (l: { front: string; back: string }): boolean => !l.back && !hasCloze(l.front)
  const oldLines = extractNoteCardLines(docOf(oldBlocks), true).flatMap((l) =>
    l.lineId !== null ? [{ key: l.front, id: l.lineId, open: isOpen(l) }] : []
  )
  let doc = docOf(newBlocks)
  doc = stampTaskIds(doc, matchIds(oldTasks, extractNoteTaskItems(doc).map((i) => i.title), inOrder))
  const lines = extractNoteCardLines(doc, true)
  const lineIds = matchIds(oldLines, lines.map((l) => l.front), inOrder, lines.map(isOpen))
  const perParagraph: number[] = []
  lines.forEach((l, i) => (perParagraph[l.paragraph] = lineIds[i]))
  return stampCardLines(doc, perParagraph).content
}

type Mark = { type: string }

const marksOf = (n: Block): Mark[] => (Array.isArray(n.marks) ? (n.marks as Mark[]) : [])
const TEXTBLOCKS = new Set(['paragraph', 'heading', 'codeBlock'])

/** The text of blocks, a line end after each paragraph, heading and code block, and which characters are underlined. */
function underlined(blocks: Block[]): { text: string; flags: boolean[] } {
  let text = ''
  const flags: boolean[] = []
  const walk = (n: Block): void => {
    if (typeof n.text === 'string') {
      const on = marksOf(n).some((m) => m.type === 'underline')
      text += n.text
      for (let i = 0; i < n.text.length; i++) flags.push(on)
      return
    }
    if (Array.isArray(n.content)) (n.content as Block[]).forEach(walk)
    if (n.type === 'hardBreak' || TEXTBLOCKS.has(n.type as string)) {
      text += '\n'
      flags.push(false)
    }
  }
  blocks.forEach(walk)
  return { text, flags }
}

/** A text node with `text` and the underline set as given, its marks kept in the editor's order. */
function withUnderline(n: Block, text: string, on: boolean): Block {
  const marks = marksOf(n).filter((m) => m.type !== 'underline')
  if (on) {
    const at = marks.findIndex((m) => m.type === 'highlight')
    marks.splice(at === -1 ? marks.length : at, 0, { type: 'underline' })
  }
  const out: Block = { ...n, text, marks }
  if (marks.length === 0) delete out.marks
  return out
}

/**
 * Underline has no Markdown form, so blocks rebuilt from Markdown lose it. Gives it back to
 * the text an edit left as it was: the same characters before and after the changed part.
 */
function carryUnderline(oldBlocks: Block[], newBlocks: Block[]): Block[] {
  const was = underlined(oldBlocks)
  if (!was.flags.includes(true)) return newBlocks
  const now = underlined(newBlocks).text
  let head = 0
  while (head < Math.min(was.text.length, now.length) && was.text[head] === now[head]) head++
  let tail = 0
  while (tail < Math.min(was.text.length, now.length) - head && was.text[was.text.length - 1 - tail] === now[now.length - 1 - tail]) tail++
  const flag = (i: number): boolean => (i < head ? was.flags[i] : i >= now.length - tail ? was.flags[i - now.length + was.text.length] : false)

  let at = 0
  const visit = (n: Block, inCode: boolean): Block[] => {
    if (typeof n.text === 'string') {
      const start = at
      at += n.text.length
      // Code takes no other marks in the editor.
      if (inCode || marksOf(n).some((m) => m.type === 'code')) return [n]
      const out: Block[] = []
      let from = 0
      for (let i = 1; i <= n.text.length; i++) {
        if (i < n.text.length && flag(start + i) === flag(start + from)) continue
        out.push(withUnderline(n, n.text.slice(from, i), flag(start + from)))
        from = i
      }
      return out
    }
    const copy = Array.isArray(n.content) ? { ...n, content: (n.content as Block[]).flatMap((c) => visit(c, inCode || n.type === 'codeBlock')) } : n
    if (n.type === 'hardBreak' || TEXTBLOCKS.has(n.type as string)) at++
    return [copy]
  }
  return newBlocks.flatMap((b) => visit(b, false))
}

/** Drops blank lines at the end of a run of blocks. */
export function trimBlankEnd(blocks: Block[]): Block[] {
  const out = [...blocks]
  while (out.length > 0 && isBlank(out[out.length - 1])) out.pop()
  return out
}

/** The doc with `md` added at the end of the section under `heading`, or of the note without one. */
export function appendBlocks(blocks: Block[], md: string, heading?: string): Block[] {
  const added = parseBlocks(md)
  if (heading === undefined) return [...trimBlankEnd(blocks), ...added]
  const s = findSection(blocks, heading)
  const body = trimBlankEnd(blocks.slice(s.heading + 1, s.end))
  return [...blocks.slice(0, s.heading + 1), ...body, ...added, ...blocks.slice(s.end)]
}

/** The doc with the section under `heading` holding `md` instead, and what it held before. */
export function replaceSection(blocks: Block[], heading: string, md: string): { blocks: Block[]; previous: string } {
  const s = findSection(blocks, heading)
  const old = blocks.slice(s.heading + 1, s.end)
  const next = carryUnderline(old, carryIds(old, parseBlocks(md)))
  return { blocks: [...blocks.slice(0, s.heading + 1), ...next, ...blocks.slice(s.end)], previous: docMarkdown(old) }
}

/** The section under `heading`, heading line included, as Markdown. */
export function sectionMarkdown(blocks: Block[], heading: string): string {
  const s = findSection(blocks, heading)
  return docMarkdown(blocks.slice(s.heading, s.end))
}

type Span = { index: number; start: number; end: number }

/** The note's Markdown with where each block sits in it, ended as read_note ends it: trimmed, then one line break. */
function layOut(blocks: Block[], render: (b: Block) => string): { spans: Span[]; full: string } {
  const spans: Span[] = []
  let full = ''
  blocks.forEach((b, index) => {
    const md = render(b)
    if (!md) return
    if (full) full += '\n\n'
    spans.push({ index, start: full.length, end: full.length + md.length })
    full += md
  })
  const body = full.trimEnd()
  while (spans.length > 0 && spans[spans.length - 1].start >= body.length) spans.pop()
  if (spans.length > 0) spans[spans.length - 1].end = Math.min(spans[spans.length - 1].end, body.length)
  return { spans, full: body ? `${body}\n` : '' }
}

/** Where `part` starts in `full`, each match after the end of the one before. */
function findAll(full: string, part: string): number[] {
  const at: number[] = []
  for (let i = full.indexOf(part); i !== -1; i = full.indexOf(part, i + part.length)) at.push(i)
  return at
}

/**
 * The doc with `oldText` swapped for `newText`, both in the Markdown read_note shows.
 * The text must be found exactly once unless `all` is set. Returns how many were swapped.
 */
export function replaceText(blocks: Block[], oldText: string, newText: string, all = false): { blocks: Block[]; count: number } {
  if (!oldText.trim()) throw new Error('oldText cannot be empty or only spaces.')
  let { spans, full } = layOut(blocks, blockMarkdownInDoc)
  let matches = findAll(full, oldText)
  // Spaces at a line's end cannot be seen, so text typed without them still counts when nothing matches exactly.
  if (matches.length === 0) {
    ;({ spans, full } = layOut(blocks, blockMarkdown))
    matches = findAll(full, oldText)
  }
  if (matches.length === 0) {
    throw new Error('oldText is not in the note. Copy it from read_note exactly, Markdown marks and line breaks included.')
  }
  if (matches.length > 1 && !all) {
    throw new Error(`oldText is in the note ${matches.length} times. Add more of the text around it so it matches once, or set replaceAll.`)
  }

  // Each match touches a run of blocks; overlapping runs are rebuilt together.
  const runs: Array<{ first: number; last: number; matches: number[] }> = []
  for (const m of matches) {
    // A match that starts or ends in the blank line between two blocks takes in both of them.
    const first = spans.findIndex((s, i) => (i + 1 < spans.length ? spans[i + 1].start : full.length) > m)
    let last = first
    while (last + 1 < spans.length && spans[last].end < m + oldText.length) last++
    const prev = runs[runs.length - 1]
    if (prev && first <= prev.last) {
      prev.last = Math.max(prev.last, last)
      prev.matches.push(m)
    } else runs.push({ first, last, matches: [m] })
  }

  let out = [...blocks]
  for (const run of [...runs].reverse()) {
    const from = spans[run.first]
    const to = spans[run.last]
    const was = full.slice(from.start, to.end)
    let text = was
    for (const m of [...run.matches].reverse()) {
      const at = m - from.start
      text = text.slice(0, at) + newText + text.slice(at + oldText.length)
    }
    // The blocks whose text the edit left as it was, counted from the run's first block.
    let head = 0
    while (head < Math.min(was.length, text.length) && was[head] === text[head]) head++
    let tail = 0
    while (tail < Math.min(was.length, text.length) - head && was[was.length - 1 - tail] === text[text.length - 1 - tail]) tail++
    const intact = new Set(
      spans
        .slice(run.first, run.last + 1)
        .filter((s) => s.end - from.start <= head || s.start - from.start >= was.length - tail)
        .map((s) => s.index - from.index)
    )
    out = [...out.slice(0, from.index), ...rebuildRun(out.slice(from.index, to.index + 1), parseBlocks(text), intact), ...out.slice(to.index + 1)]
  }
  return { blocks: out, count: matches.length }
}

/**
 * A run of stored blocks rebuilt from its edited Markdown. The blocks at either end whose
 * Markdown did not change stay as stored, and so do the blank lines read_note does not show.
 * A block whose text the edit changed, not in `intact`, stays only if its spaces at a line end are the same too.
 */
function rebuildRun(old: Block[], fresh: Block[], intact: Set<number>): Block[] {
  const solid = old.flatMap((b, i) => (isBlank(b) ? [] : [i]))
  const most = Math.min(solid.length, fresh.length)
  const same = (i: number, j: number): boolean =>
    blockMarkdown(old[solid[i]]) === blockMarkdown(fresh[j]) &&
    (intact.has(solid[i]) || blockMarkdownInDoc(old[solid[i]]) === blockMarkdownInDoc(fresh[j]))
  let head = 0
  while (head < most && same(head, head)) head++
  let tail = 0
  while (tail < most - head && same(solid.length - 1 - tail, fresh.length - 1 - tail)) tail++

  const start = head > 0 ? solid[head - 1] + 1 : 0
  const end = tail > 0 ? solid[solid.length - tail] : old.length
  const gap = old.slice(start, end)
  const changed = carryUnderline(gap, carryIds(gap, fresh.slice(head, fresh.length - tail), true))
  const firstSolid = gap.findIndex((b) => !isBlank(b))
  const lead = firstSolid === -1 ? gap : gap.slice(0, firstSolid)
  let middle: Block[]
  if (changed.length === gap.length - gap.filter(isBlank).length) {
    // As many blocks as before: each takes the place of the one it replaced.
    let k = 0
    middle = gap.map((b) => (isBlank(b) ? b : changed[k++]))
  } else if (changed.length === 0) {
    // Blocks removed: the blank lines before them stay only between two kept blocks.
    middle = tail > 0 ? lead : []
  } else {
    const trail = firstSolid === -1 ? [] : gap.slice(gap.length - [...gap].reverse().findIndex((b) => !isBlank(b)))
    middle = [...lead, ...changed, ...trail]
  }
  return [...old.slice(0, start), ...middle, ...old.slice(end)]
}
