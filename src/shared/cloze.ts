/**
 * Cloze deletions: `{{c1::answer}}` or `{{c1::answer::hint}}` inside a card's text.
 * Each cloze number is its own card; asking card n hides every `cN` span and shows
 * the others as plain text. Pure, so both processes use it and it is unit-tested.
 */

const OPEN = /\{\{c(\d+)::/g

/** Where a cloze ends: at the first `}}`, or as many braces later as its answer opened and left open, as in `{{c1::x^{2}}}`. */
function closeAt(text: string, from: number): number {
  const first = text.indexOf('}}', from)
  if (first === -1) return -1
  let depth = 0
  for (let i = from; i < first; i++) {
    if (text[i] === '{') depth++
    else if (text[i] === '}' && --depth < 0) return first
  }
  let run = 0
  while (text[first + 2 + run] === '}') run++
  return depth > 0 && depth <= run ? first + depth : first
}

interface ClozeSpan {
  start: number
  end: number
  n: number
  answer: string
  hint: string | null
}

/** Every piece of cloze markup, including the ones that ask nothing. */
function markup(text: string): ClozeSpan[] {
  const found: ClozeSpan[] = []
  const open = new RegExp(OPEN)
  for (let m = open.exec(text); m; m = open.exec(text)) {
    const from = m.index + m[0].length
    const close = closeAt(text, from)
    if (close === -1) break
    const inner = text.slice(from, close)
    const cut = inner.indexOf('::')
    const answer = (cut === -1 ? inner : inner.slice(0, cut)).trim()
    const hint = cut === -1 ? null : inner.slice(cut + 2).trim() || null
    found.push({ start: m.index, end: close + 2, n: Number(m[1]), answer, hint })
    open.lastIndex = close + 2
  }
  return found
}

function spans(text: string): ClozeSpan[] {
  return markup(text).filter((s) => s.n >= 1 && s.answer)
}

/** The cloze numbers in `text`, ascending and without repeats. Empty for a plain card. */
export function clozeNumbers(text: string): number[] {
  return [...new Set(spans(text).map((s) => s.n))].sort((a, b) => a - b)
}

export function hasCloze(text: string): boolean {
  return spans(text).length > 0
}

export interface ClozePart {
  text: string
  /** `blank` is a hidden answer, `answer` the same span once revealed. */
  kind: 'plain' | 'blank' | 'answer'
}

/**
 * Split `text` for asking cloze `n`. Spans of `n` come back as `blank` (the hint, or an
 * ellipsis) or, when `reveal` is set, as `answer`; other clozes read as plain text.
 */
export function renderCloze(text: string, n: number, reveal: boolean): ClozePart[] {
  const parts: ClozePart[] = []
  const push = (t: string, kind: ClozePart['kind']): void => {
    if (!t) return
    const last = parts[parts.length - 1]
    if (last && last.kind === 'plain' && kind === 'plain') last.text += t
    else parts.push({ text: t, kind })
  }
  let at = 0
  for (const s of spans(text)) {
    push(text.slice(at, s.start), 'plain')
    if (s.n !== n) push(s.answer, 'plain')
    else if (reveal) push(s.answer, 'answer')
    else push(s.hint ? `[${s.hint}]` : '[…]', 'blank')
    at = s.end
  }
  push(text.slice(at), 'plain')
  return parts
}

/**
 * Where `::` separates front from back, ignoring the ones inside cloze markup.
 * -1 when the line has no separator of its own.
 */
export function separatorIndex(text: string): number {
  let from = 0
  for (const s of markup(text)) {
    const idx = text.slice(from, s.start).indexOf('::')
    if (idx !== -1) return from + idx
    from = s.end
  }
  const idx = text.slice(from).indexOf('::')
  return idx === -1 ? -1 : from + idx
}
