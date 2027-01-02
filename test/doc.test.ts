import { describe, it, expect } from 'vitest'
import { appendBlocks, findSection, replaceSection, replaceText, sectionMarkdown, type Block } from '../src/main/mcp/doc'

type Mark = { type: string }
const text = (t: string, ...marks: string[]): Block => (marks.length > 0 ? { type: 'text', text: t, marks: marks.map((type): Mark => ({ type })) } : { type: 'text', text: t })
const para = (...content: Block[]): Block => ({ type: 'paragraph', content })
const p = (t: string): Block => para(text(t))
const blank: Block = { type: 'paragraph' }
const heading = (t: string, level = 1): Block => ({ type: 'heading', attrs: { level }, content: [text(t)] })

describe('findSection', () => {
  it('says so when a note has no headings at all', () => {
    expect(() => findSection([p('a')], 'Plan')).toThrow(new Error('This note has no headings. Use append_to_note or edit_note instead.'))
  })

  it('lists the first 30 headings, the first one included', () => {
    const blocks = Array.from({ length: 31 }, (_, i) => heading(`H${i + 1}`))
    const listed = Array.from({ length: 30 }, (_, i) => `"H${i + 1}"`).join(', ')
    expect(() => findSection(blocks, 'Nope')).toThrow(new Error(`There is no heading "Nope" in this note. Its headings: ${listed}.`))
  })
})

describe('appendBlocks and sectionMarkdown', () => {
  const doc = [p('Intro'), heading('A'), p('one'), blank, heading('B'), p('two')]

  it('adds to the end of a section and leaves every other block where it was', () => {
    expect(appendBlocks(doc, 'three', 'A')).toEqual([p('Intro'), heading('A'), p('one'), p('three'), heading('B'), p('two')])
  })

  it('counts a paragraph with an empty content list as a blank line', () => {
    expect(appendBlocks([p('a'), { type: 'paragraph', content: [] }], 'b')).toEqual([p('a'), p('b')])
  })

  it('reads a section up to the next heading, not past it', () => {
    expect(sectionMarkdown(doc, 'A')).toBe('# A\n\none\n')
  })
})

describe('card line ids', () => {
  it('stay with their lines when a section is replaced', () => {
    const term = { ...p('Term :: one'), attrs: { cardLine: 7 } }
    const other = { ...p('Other :: two'), attrs: { cardLine: 8 } }
    const { blocks } = replaceSection([heading('Cards'), term, other], 'Cards', 'Other :: two\nTerm :: one\nNew :: three')
    expect(blocks.map((b) => (b.attrs as Record<string, unknown> | undefined)?.cardLine ?? null)).toEqual([null, 8, 7, null])
  })
})

describe('replaceText', () => {
  it('swaps two matches in one block', () => {
    expect(replaceText([p('agar and agar')], 'agar', 'gel', true)).toEqual({ blocks: [p('gel and gel')], count: 2 })
  })

  it('keeps the stored block when an edit repeats it', () => {
    expect(replaceText([p('A'), p('B')], 'A\n\nB', 'A\n\nA\n\nB').blocks).toEqual([p('A'), p('A'), p('B')])
  })

  it('keeps the underline after a broken line the edit left as it was', () => {
    const before = [para(text('a'), { type: 'hardBreak' }, text('b', 'underline'))]
    expect(replaceText(before, 'a', 'x').blocks).toEqual([para(text('x'), { type: 'hardBreak' }, text('b', 'underline'))])
  })

  it('puts no underline on a letter added beside an underlined one like it', () => {
    expect(replaceText([para(text('a', 'underline'))], 'a', 'aa').blocks).toEqual([para(text('a', 'underline'), text('a'))])
  })

  it('leaves a block between two matches as stored', () => {
    const middle = para(text('middle', 'underline'))
    expect(replaceText([p('agar'), middle, p('agar')], 'agar', 'gel', true).blocks).toEqual([p('gel'), middle, p('gel')])
  })

  it('puts no underline on text that became code', () => {
    expect(replaceText([para(text('foo', 'underline'))], 'foo', '`foo`').blocks).toEqual([para(text('foo', 'code'))])
    expect(replaceText([para(text('foo', 'underline'))], 'foo', '```\nfoo\n```').blocks).toEqual([
      { type: 'codeBlock', attrs: { language: null }, content: [text('foo')] }
    ])
  })

  it('keeps the blank line before blocks an edit added', () => {
    expect(replaceText([p('A'), blank, p('B')], 'A\n\nB', 'A\n\nB1\n\nB2').blocks).toEqual([p('A'), blank, p('B1'), p('B2')])
  })

  it('keeps a blank line between two blocks it changed', () => {
    expect(replaceText([p('A'), p('B'), blank, p('C'), p('D')], 'B\n\nC', 'B1\n\nC1').blocks).toEqual([p('A'), p('B1'), blank, p('C1'), p('D')])
  })

  it('keeps the blank lines on both sides of blocks it changed into more', () => {
    expect(replaceText([p('A'), blank, p('B'), blank, p('C')], 'A\n\nB\n\nC', 'A\n\nB1\n\nB2\n\nC').blocks).toEqual([
      p('A'),
      blank,
      p('B1'),
      p('B2'),
      blank,
      p('C')
    ])
  })

  it('keeps a blank line before removed blocks only between two kept ones', () => {
    expect(replaceText([p('A'), blank, p('B')], 'A\n\nB', 'A').blocks).toEqual([p('A')])
    expect(replaceText([p('A'), blank, p('B'), p('C')], 'A\n\nB\n\nC', 'A\n\nC').blocks).toEqual([p('A'), blank, p('C')])
  })
})
